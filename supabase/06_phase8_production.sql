-- ============================================================================
-- Digital Heroes — Phase 8 Migration: 06_phase8_production.sql
-- Purpose: Add minimum SELECT privileges for admin production tables
--          (`production_files`, `csv_jobs`) and concurrency-safe, narrowly scoped
--          SECURITY DEFINER RPCs for recording generated print files and CSV
--          variable-data jobs strictly behind the Proof Approval Gate.
--
-- Locking & Concurrency Strategy (compatible with Phase 7 `05_phase7_proofs.sql`):
--   - `admin_create_proof`, `admin_update_order_status`, `admin_record_production_file`,
--     and `admin_create_csv_job` all acquire `FOR UPDATE` on `public.orders` FIRST,
--     then read `public.proofs` without acquiring row locks on `proofs`, and only
--     then interact with `public.production_jobs` (if applicable).
--   - Because `customer_respond_to_proof` locks `proofs -> orders -> production_jobs`,
--     and production RPCs NEVER acquire a lock on `proofs`, no AB-BA lock cycle exists.
--   - Serializing on `public.orders (FOR UPDATE)` ensures no newer proof can be
--     created or change approval status between the latest-proof check and
--     recording `production_files` or initializing `csv_jobs`.
--
-- Safety guarantees:
--   - Does NOT modify or drop existing tables, columns, triggers, or RLS policies.
--   - Does NOT grant broad INSERT/UPDATE/DELETE privileges to `authenticated`.
--   - Do NOT execute automatically; review and execute manually in Supabase.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Minimum Phase 8 table SELECT grants (gated by admin-only RLS policies)
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.production_files, public.csv_jobs TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. RPC: public.admin_record_production_file
--    Records a generated high-res PDF/PNG (or CSV row output) inside
--    `public.production_files` ONLY after verifying:
--      1. Caller is an authenticated administrator.
--      2. Parent order is locked (`FOR UPDATE`), is NOT `'completed'` or `'quote'`,
--         any existing `production_jobs` row is NOT `'completed'`, and the LATEST
--         proof version is `'approved'` with `approved_at` and `approved_by`.
--      3. File type, extension, filename, and `{order_id}/...` storage path are
--         consistent and verified in `storage.objects` (`production-files`).
--      4. Existing `production_jobs.production_status` never regresses, and
--         `orders.status` is NOT altered as a side effect.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_record_production_file(
  p_order_id uuid,
  p_order_item_id uuid DEFAULT NULL,
  p_proof_id uuid DEFAULT NULL,
  p_file_type text DEFAULT 'pdf',
  p_file_name text DEFAULT NULL,
  p_storage_path text DEFAULT NULL,
  p_width_mm numeric DEFAULT NULL,
  p_height_mm numeric DEFAULT NULL,
  p_bleed_mm numeric DEFAULT NULL,
  p_dpi integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_admin_id uuid;
  v_order record;
  v_existing_prod_status text;
  v_latest_proof record;
  v_clean_type text;
  v_expected_ext text;
  v_clean_name text;
  v_clean_path text;
  v_record record;
BEGIN
  -- 1. Require authenticated administrator
  v_admin_id := auth.uid();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = v_admin_id AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'Order ID is required.' USING ERRCODE = '22023';
  END IF;

  -- 2. Lock parent order FIRST to serialize against proof uploads / customer approvals
  SELECT id, order_number, status
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status = 'completed' THEN
    RAISE EXCEPTION 'Cannot generate or record production files for a completed order.' USING ERRCODE = '22023';
  END IF;

  IF v_order.status NOT IN ('order', 'artwork', 'proof', 'production') THEN
    RAISE EXCEPTION 'Order status "%" is not eligible for production file generation.', v_order.status USING ERRCODE = '22023';
  END IF;

  SELECT pj.production_status
  INTO v_existing_prod_status
  FROM public.production_jobs pj
  WHERE pj.order_id = p_order_id;

  IF v_existing_prod_status IS NOT NULL THEN
    IF v_existing_prod_status = 'completed' THEN
      RAISE EXCEPTION 'Cannot generate or record production files for a completed production job.' USING ERRCODE = '22023';
    END IF;
    IF v_existing_prod_status NOT IN ('artwork', 'proof', 'production') THEN
      RAISE EXCEPTION 'Production job status "%" is not eligible for file generation.', v_existing_prod_status USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 3. Verify the exact LATEST proof is approved (non-locking snapshot under order lock)
  SELECT pr.id, pr.version, pr.status, pr.approved_at, pr.approved_by
  INTO v_latest_proof
  FROM public.proofs pr
  WHERE pr.order_id = p_order_id
  ORDER BY pr.version DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Production files remain locked until a proof is uploaded and approved.' USING ERRCODE = '42501';
  END IF;

  IF v_latest_proof.status <> 'approved'
     OR v_latest_proof.approved_at IS NULL
     OR v_latest_proof.approved_by IS NULL THEN
    RAISE EXCEPTION 'Latest proof v% has status "%" and is not approved by the customer.',
      v_latest_proof.version, v_latest_proof.status USING ERRCODE = '42501';
  END IF;

  IF p_proof_id IS NOT NULL AND p_proof_id IS DISTINCT FROM v_latest_proof.id THEN
    RAISE EXCEPTION 'Only the latest approved proof (v%) may authorize production files.',
      v_latest_proof.version USING ERRCODE = '42501';
  END IF;

  -- 4. Verify optional order_item_id belongs to this order
  IF p_order_item_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.order_items oi WHERE oi.id = p_order_item_id AND oi.order_id = p_order_id
    ) THEN
      RAISE EXCEPTION 'Order item does not belong to this order.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 5. Validate file type, extension consistency, filename, and storage path
  IF p_file_type IS NULL THEN
    RAISE EXCEPTION 'Production file type is required.' USING ERRCODE = '22023';
  END IF;
  v_clean_type := pg_catalog.btrim(p_file_type);
  IF v_clean_type NOT IN ('pdf', 'png', 'csv_row_pdf', 'csv_row_png') THEN
    RAISE EXCEPTION 'Invalid production file type "%".', v_clean_type USING ERRCODE = '22023';
  END IF;

  v_expected_ext := CASE
    WHEN v_clean_type IN ('pdf', 'csv_row_pdf') THEN 'pdf'
    ELSE 'png'
  END;

  v_clean_name := public._dh_validate_text(p_file_name, 'Production file name', 6, 240, true);
  IF v_clean_name !~ '^[A-Za-z0-9._-]+$'
     OR pg_catalog.lower(v_clean_name) !~ ('\.' || v_expected_ext || '$') THEN
    RAISE EXCEPTION 'Production file name "%" does not match file type "%".', v_clean_name, v_clean_type USING ERRCODE = '22023';
  END IF;

  IF p_storage_path IS NULL THEN
    RAISE EXCEPTION 'Production storage path is required.' USING ERRCODE = '22023';
  END IF;
  v_clean_path := pg_catalog.btrim(p_storage_path);
  IF v_clean_path = ''
     OR pg_catalog.char_length(v_clean_path) > 512
     OR v_clean_path LIKE '/%'
     OR v_clean_path LIKE '%..%'
     OR v_clean_path LIKE '%//%'
     OR v_clean_path !~ ('^' || p_order_id::text || '/([A-Za-z0-9_-]+/)?[A-Za-z0-9._-]+\.' || v_expected_ext || '$') THEN
    RAISE EXCEPTION 'Invalid production storage path for file type "%".', v_clean_type USING ERRCODE = '22023';
  END IF;

  -- Ensure filename and storage path basename match strictly
  IF pg_catalog.regexp_replace(v_clean_path, '^.*/', '') <> v_clean_name THEN
    RAISE EXCEPTION 'Production file name must match the storage path filename.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects obj
    WHERE obj.bucket_id = 'production-files' AND obj.name = v_clean_path
  ) THEN
    RAISE EXCEPTION 'Generated file was not found in private production storage.' USING ERRCODE = 'P0002';
  END IF;

  -- 6. Validate physical print geometry & DPI
  IF p_width_mm IS NULL OR p_width_mm <= 0 OR p_width_mm > 5000
     OR p_height_mm IS NULL OR p_height_mm <= 0 OR p_height_mm > 5000
     OR p_bleed_mm IS NULL OR p_bleed_mm < 0 OR p_bleed_mm > 50
     OR p_dpi IS NULL OR p_dpi < 72 OR p_dpi > 1200 THEN
    RAISE EXCEPTION 'Invalid print dimensions, bleed, or DPI specification.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.production_files (
    order_id,
    order_item_id,
    proof_id,
    file_type,
    file_name,
    storage_path,
    width_mm,
    height_mm,
    bleed_mm,
    dpi,
    generated_by
  )
  VALUES (
    p_order_id,
    p_order_item_id,
    v_latest_proof.id,
    v_clean_type,
    v_clean_name,
    v_clean_path,
    p_width_mm,
    p_height_mm,
    p_bleed_mm,
    p_dpi,
    v_admin_id
  )
  RETURNING id, order_id, order_item_id, proof_id, file_type, file_name, storage_path, width_mm, height_mm, bleed_mm, dpi, created_at
  INTO v_record;

  -- Ensure production_jobs reflects unlocked approved proof state without altering
  -- an existing production_status (preserves workflow state and never alters orders.status).
  INSERT INTO public.production_jobs (order_id, production_status, files_unlocked, approved_proof_id)
  VALUES (p_order_id, 'production', true, v_latest_proof.id)
  ON CONFLICT (order_id) DO UPDATE SET
    files_unlocked = true,
    approved_proof_id = v_latest_proof.id;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_record.id,
    'order_id', v_record.order_id,
    'order_item_id', v_record.order_item_id,
    'proof_id', v_record.proof_id,
    'file_type', v_record.file_type,
    'file_name', v_record.file_name,
    'storage_path', v_record.storage_path,
    'width_mm', v_record.width_mm,
    'height_mm', v_record.height_mm,
    'bleed_mm', v_record.bleed_mm,
    'dpi', v_record.dpi,
    'created_at', v_record.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_record_production_file(uuid, uuid, uuid, text, text, text, numeric, numeric, numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_production_file(uuid, uuid, uuid, text, text, text, numeric, numeric, numeric, integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. RPC: public.admin_create_csv_job
--    Creates a CSV variable-data batch job after verifying:
--      - Admin role + order lock (`FOR UPDATE`) + non-completed eligibility
--      - Latest proof approval gate
--      - Order-item ownership & printable safe trim bounds (when item given)
--      - Unique placeholder IDs, unique CSV columns, positive box dimensions,
--        valid coordinates, font/tracking/alignment constraints matching
--        `src/lib/csv-merge.js`
--      - CSV file presence inside private `production-files` storage
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_csv_job(
  p_order_id uuid,
  p_order_item_id uuid DEFAULT NULL,
  p_uploaded_csv_path text DEFAULT NULL,
  p_row_count integer DEFAULT NULL,
  p_field_mapping jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_admin_id uuid;
  v_order record;
  v_existing_prod_status text;
  v_latest_proof record;
  v_clean_path text;
  v_item_cfg jsonb := NULL;
  v_product_pac jsonb := '{}'::jsonb;
  v_item_width_mm numeric := NULL;
  v_item_height_mm numeric := NULL;
  v_safe_mm numeric := 0;
  v_elem jsonb;
  v_key text;
  v_seen_ids text[] := ARRAY[]::text[];
  v_seen_cols text[] := ARRAY[]::text[];
  v_ph_id text;
  v_csv_col text;
  v_x_mm numeric;
  v_y_mm numeric;
  v_box_w numeric;
  v_box_h numeric;
  v_min_pt numeric;
  v_init_pt numeric;
  v_max_pt numeric;
  v_tracking numeric;
  v_job record;
BEGIN
  -- 1. Require authenticated administrator
  v_admin_id := auth.uid();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = v_admin_id AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'Order ID is required.' USING ERRCODE = '22023';
  END IF;

  -- 2. Lock parent order FIRST for concurrency-safe approval-gate verification
  SELECT id, status
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status = 'completed' THEN
    RAISE EXCEPTION 'Cannot create CSV production batch for a completed order.' USING ERRCODE = '22023';
  END IF;

  IF v_order.status NOT IN ('order', 'artwork', 'proof', 'production') THEN
    RAISE EXCEPTION 'Order status "%" is not eligible for CSV production processing.', v_order.status USING ERRCODE = '22023';
  END IF;

  SELECT pj.production_status
  INTO v_existing_prod_status
  FROM public.production_jobs pj
  WHERE pj.order_id = p_order_id;

  IF v_existing_prod_status IS NOT NULL THEN
    IF v_existing_prod_status = 'completed' THEN
      RAISE EXCEPTION 'Cannot create CSV production batch for a completed production job.' USING ERRCODE = '22023';
    END IF;
    IF v_existing_prod_status NOT IN ('artwork', 'proof', 'production') THEN
      RAISE EXCEPTION 'Production job status "%" is not eligible for CSV processing.', v_existing_prod_status USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT pr.id, pr.version, pr.status, pr.approved_at, pr.approved_by
  INTO v_latest_proof
  FROM public.proofs pr
  WHERE pr.order_id = p_order_id
  ORDER BY pr.version DESC
  LIMIT 1;

  IF NOT FOUND
     OR v_latest_proof.status <> 'approved'
     OR v_latest_proof.approved_at IS NULL
     OR v_latest_proof.approved_by IS NULL THEN
    RAISE EXCEPTION 'CSV production merge requires the latest proof version to be approved.' USING ERRCODE = '42501';
  END IF;

  -- 3. Verify optional order_item_id belongs to this order and inspect printable bounds
  IF p_order_item_id IS NOT NULL THEN
    SELECT oi.configuration, COALESCE(p.print_area_config, '{}'::jsonb)
    INTO v_item_cfg, v_product_pac
    FROM public.order_items oi
    LEFT JOIN public.products p ON p.id = oi.product_id
    WHERE oi.id = p_order_item_id
      AND oi.order_id = p_order_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order item does not belong to this order.' USING ERRCODE = '22023';
    END IF;

    IF v_item_cfg IS NOT NULL
       AND pg_catalog.jsonb_typeof(v_item_cfg->'widthMm') = 'number'
       AND pg_catalog.jsonb_typeof(v_item_cfg->'heightMm') = 'number' THEN
      v_item_width_mm := (v_item_cfg->>'widthMm')::numeric;
      v_item_height_mm := (v_item_cfg->>'heightMm')::numeric;
      IF pg_catalog.jsonb_typeof(v_product_pac->'safe_margin_mm') = 'number' THEN
        v_safe_mm := LEAST(
          GREATEST(1, (v_product_pac->>'safe_margin_mm')::numeric),
          LEAST(v_item_width_mm, v_item_height_mm) / 3.0
        );
      ELSE
        v_safe_mm := LEAST(8, LEAST(v_item_width_mm, v_item_height_mm) / 3.0);
      END IF;
    END IF;
  END IF;

  -- 4. Validate CSV storage path in private `production-files` bucket
  IF p_uploaded_csv_path IS NULL THEN
    RAISE EXCEPTION 'CSV storage path is required.' USING ERRCODE = '22023';
  END IF;
  v_clean_path := pg_catalog.btrim(p_uploaded_csv_path);
  IF v_clean_path = ''
     OR pg_catalog.char_length(v_clean_path) > 512
     OR v_clean_path LIKE '/%'
     OR v_clean_path LIKE '%..%'
     OR v_clean_path LIKE '%//%'
     OR v_clean_path !~ ('^' || p_order_id::text || '/([A-Za-z0-9_-]+/)?[A-Za-z0-9._-]+\.csv$') THEN
    RAISE EXCEPTION 'Invalid CSV storage path.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects obj WHERE obj.bucket_id = 'production-files' AND obj.name = v_clean_path
  ) THEN
    RAISE EXCEPTION 'Uploaded CSV file was not found in private storage.' USING ERRCODE = 'P0002';
  END IF;

  -- 5. Validate row count & placeholder field_mapping array structure
  IF p_row_count IS NULL OR p_row_count < 1 OR p_row_count > 250 THEN
    RAISE EXCEPTION 'CSV row count must be between 1 and 250.' USING ERRCODE = '22023';
  END IF;

  IF p_field_mapping IS NULL OR pg_catalog.jsonb_typeof(p_field_mapping) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Field mapping must be a non-empty JSON array of placeholder definitions.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.octet_length(p_field_mapping::text) > 16384 THEN
    RAISE EXCEPTION 'Field mapping exceeds maximum allowed payload size.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_array_length(p_field_mapping) < 1 OR pg_catalog.jsonb_array_length(p_field_mapping) > 10 THEN
    RAISE EXCEPTION 'Field mapping must define between 1 and 10 placeholders.' USING ERRCODE = '22023';
  END IF;

  FOR v_elem IN SELECT t.val FROM pg_catalog.jsonb_array_elements(p_field_mapping) AS t(val)
  LOOP
    IF v_elem IS NULL OR pg_catalog.jsonb_typeof(v_elem) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Each placeholder mapping must be a JSON object.' USING ERRCODE = '22023';
    END IF;

    -- Allow only keys defined by the application mapping model (`src/lib/csv-merge.js`)
    FOR v_key IN SELECT k.key FROM pg_catalog.jsonb_object_keys(v_elem) AS k(key)
    LOOP
      IF v_key IS NULL OR v_key NOT IN (
        'id', 'csvColumn', 'xMm', 'yMm', 'boxWidthMm', 'boxHeightMm',
        'fontFamily', 'bold', 'initialFontSizePt', 'minFontSizePt', 'maxFontSizePt',
        'trackingMin', 'align', 'colorHex', 'shrinkToFit'
      ) THEN
        RAISE EXCEPTION 'Unexpected key "%" in placeholder mapping.', v_key USING ERRCODE = '22023';
      END IF;
    END LOOP;

    -- NULL-safe required text property checks (reject missing, JSON null, blank, or non-string)
    IF NOT (v_elem ? 'id')
       OR pg_catalog.jsonb_typeof(v_elem->'id') IS DISTINCT FROM 'string'
       OR NOT (v_elem ? 'csvColumn')
       OR pg_catalog.jsonb_typeof(v_elem->'csvColumn') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Each placeholder mapping must include non-null text id and csvColumn.' USING ERRCODE = '22023';
    END IF;

    v_ph_id := pg_catalog.btrim(v_elem->>'id');
    v_csv_col := pg_catalog.btrim(v_elem->>'csvColumn');

    IF v_ph_id IS NULL OR v_ph_id = '' OR v_ph_id !~ '^[A-Za-z0-9_-]{1,48}$' THEN
      RAISE EXCEPTION 'Placeholder ID "%" is invalid.', COALESCE(v_ph_id, '(null)') USING ERRCODE = '22023';
    END IF;

    IF COALESCE(v_ph_id = ANY(v_seen_ids), false) THEN
      RAISE EXCEPTION 'Duplicate placeholder ID "%" in field mapping.', v_ph_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := v_seen_ids || v_ph_id;

    IF v_csv_col IS NULL
       OR v_csv_col = ''
       OR pg_catalog.char_length(v_csv_col) < 1
       OR pg_catalog.char_length(v_csv_col) > 120
       OR v_csv_col ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'CSV column name "%" for placeholder "%" is invalid.', COALESCE(v_csv_col, '(null)'), v_ph_id USING ERRCODE = '22023';
    END IF;

    IF COALESCE(v_csv_col = ANY(v_seen_cols), false) THEN
      RAISE EXCEPTION 'Duplicate CSV column "%" in field mapping.', v_csv_col USING ERRCODE = '22023';
    END IF;
    v_seen_cols := v_seen_cols || v_csv_col;

    -- NULL-safe required numeric property checks (reject missing, JSON null, or non-number)
    IF NOT (v_elem ? 'xMm') OR pg_catalog.jsonb_typeof(v_elem->'xMm') IS DISTINCT FROM 'number'
       OR NOT (v_elem ? 'yMm') OR pg_catalog.jsonb_typeof(v_elem->'yMm') IS DISTINCT FROM 'number'
       OR NOT (v_elem ? 'boxWidthMm') OR pg_catalog.jsonb_typeof(v_elem->'boxWidthMm') IS DISTINCT FROM 'number'
       OR NOT (v_elem ? 'boxHeightMm') OR pg_catalog.jsonb_typeof(v_elem->'boxHeightMm') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Placeholder "%" coordinates and box dimensions must be non-null numbers.', v_ph_id USING ERRCODE = '22023';
    END IF;

    v_x_mm := (v_elem->>'xMm')::numeric;
    v_y_mm := (v_elem->>'yMm')::numeric;
    v_box_w := (v_elem->>'boxWidthMm')::numeric;
    v_box_h := (v_elem->>'boxHeightMm')::numeric;

    IF v_x_mm IS NULL OR v_y_mm IS NULL OR v_box_w IS NULL OR v_box_h IS NULL
       OR v_x_mm < 0 OR v_x_mm > 2000
       OR v_y_mm < 0 OR v_y_mm > 2000
       OR v_box_w < 5 OR v_box_w > 2000
       OR v_box_h < 4 OR v_box_h > 2000
       OR (v_x_mm + v_box_w) > 2000
       OR (v_y_mm + v_box_h) > 2000 THEN
      RAISE EXCEPTION 'Placeholder "%" coordinates or box dimensions are out of valid bounds.', v_ph_id USING ERRCODE = '22023';
    END IF;

    -- Enforce printable trim & safe margin bounds when order item dimensions are available
    IF v_item_width_mm IS NOT NULL AND v_item_height_mm IS NOT NULL THEN
      IF v_x_mm < (v_safe_mm - 0.5)
         OR v_y_mm < (v_safe_mm - 0.5)
         OR (v_x_mm + v_box_w) > (v_item_width_mm - v_safe_mm + 0.5)
         OR (v_y_mm + v_box_h) > (v_item_height_mm - v_safe_mm + 0.5) THEN
        RAISE EXCEPTION 'Placeholder "%" extends outside the printable safe area for this item.', v_ph_id USING ERRCODE = '22023';
      END IF;
    END IF;

    -- NULL-safe optional typography / alignment / styling constraints matching `src/lib/csv-merge.js`
    IF (v_elem ? 'minFontSizePt') OR (v_elem ? 'maxFontSizePt') OR (v_elem ? 'initialFontSizePt') THEN
      IF ((v_elem ? 'minFontSizePt') AND pg_catalog.jsonb_typeof(v_elem->'minFontSizePt') IS DISTINCT FROM 'number')
         OR ((v_elem ? 'maxFontSizePt') AND pg_catalog.jsonb_typeof(v_elem->'maxFontSizePt') IS DISTINCT FROM 'number')
         OR ((v_elem ? 'initialFontSizePt') AND pg_catalog.jsonb_typeof(v_elem->'initialFontSizePt') IS DISTINCT FROM 'number') THEN
        RAISE EXCEPTION 'Font size limits for placeholder "%" must be numeric.', v_ph_id USING ERRCODE = '22023';
      END IF;

      v_min_pt := COALESCE((v_elem->>'minFontSizePt')::numeric, 6);
      v_max_pt := COALESCE((v_elem->>'maxFontSizePt')::numeric, 200);
      v_init_pt := COALESCE((v_elem->>'initialFontSizePt')::numeric, 32);

      IF v_min_pt IS NULL OR v_max_pt IS NULL OR v_init_pt IS NULL
         OR v_min_pt < 4 OR v_min_pt > v_max_pt OR v_max_pt > 300
         OR v_init_pt < v_min_pt OR v_init_pt > v_max_pt THEN
        RAISE EXCEPTION 'Placeholder "%" has invalid font size limits (4 <= min <= initial <= max <= 300).', v_ph_id USING ERRCODE = '22023';
      END IF;
    END IF;

    IF (v_elem ? 'trackingMin') THEN
      IF pg_catalog.jsonb_typeof(v_elem->'trackingMin') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Tracking limit for placeholder "%" must be numeric.', v_ph_id USING ERRCODE = '22023';
      END IF;
      v_tracking := (v_elem->>'trackingMin')::numeric;
      IF v_tracking IS NULL OR v_tracking < -0.2 OR v_tracking > 0 THEN
        RAISE EXCEPTION 'Tracking limit for placeholder "%" must be between -0.2 and 0.', v_ph_id USING ERRCODE = '22023';
      END IF;
    END IF;

    IF (v_elem ? 'fontFamily') AND (
       pg_catalog.jsonb_typeof(v_elem->'fontFamily') IS DISTINCT FROM 'string'
       OR COALESCE(v_elem->>'fontFamily', '') NOT IN ('helvetica', 'times', 'courier')
    ) THEN
      RAISE EXCEPTION 'Unsupported fontFamily for placeholder "%".', v_ph_id USING ERRCODE = '22023';
    END IF;

    IF (v_elem ? 'align') AND (
       pg_catalog.jsonb_typeof(v_elem->'align') IS DISTINCT FROM 'string'
       OR COALESCE(v_elem->>'align', '') NOT IN ('left', 'center', 'right')
    ) THEN
      RAISE EXCEPTION 'Unsupported alignment for placeholder "%".', v_ph_id USING ERRCODE = '22023';
    END IF;

    IF (v_elem ? 'colorHex') AND (
       pg_catalog.jsonb_typeof(v_elem->'colorHex') IS DISTINCT FROM 'string'
       OR COALESCE(v_elem->>'colorHex', '') !~ '^#[0-9A-Fa-f]{6}$'
    ) THEN
      RAISE EXCEPTION 'Invalid colorHex for placeholder "%".', v_ph_id USING ERRCODE = '22023';
    END IF;

    IF (v_elem ? 'bold') AND pg_catalog.jsonb_typeof(v_elem->'bold') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Placeholder "%" bold flag must be boolean.', v_ph_id USING ERRCODE = '22023';
    END IF;

    IF (v_elem ? 'shrinkToFit') AND pg_catalog.jsonb_typeof(v_elem->'shrinkToFit') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Placeholder "%" shrinkToFit flag must be boolean.', v_ph_id USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO public.csv_jobs (
    order_id,
    order_item_id,
    uploaded_csv_path,
    row_count,
    processed_count,
    status,
    field_mapping,
    created_by
  )
  VALUES (
    p_order_id,
    p_order_item_id,
    v_clean_path,
    p_row_count,
    0,
    'processing',
    p_field_mapping,
    v_admin_id
  )
  RETURNING id, order_id, order_item_id, uploaded_csv_path, row_count, processed_count, status, created_at
  INTO v_job;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_job.id,
    'order_id', v_job.order_id,
    'order_item_id', v_job.order_item_id,
    'uploaded_csv_path', v_job.uploaded_csv_path,
    'row_count', v_job.row_count,
    'status', v_job.status,
    'created_at', v_job.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_csv_job(uuid, uuid, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_csv_job(uuid, uuid, text, integer, jsonb) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC: public.admin_finalize_csv_job
--    Finalizes ONLY a CSV job currently in `'processing'` state, validating
--    `processed_count` bounds (`0..row_count`), target status (`completed`|`failed`),
--    and bounded JSON array `p_error_log`.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_finalize_csv_job(
  p_csv_job_id uuid,
  p_processed_count integer,
  p_status text,
  p_error_log jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_admin_id uuid;
  v_clean_status text;
  v_existing_job record;
  v_err_item jsonb;
  v_job record;
BEGIN
  -- 1. Require authenticated administrator
  v_admin_id := auth.uid();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = v_admin_id AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
  END IF;

  IF p_csv_job_id IS NULL THEN
    RAISE EXCEPTION 'CSV job ID is required.' USING ERRCODE = '22023';
  END IF;

  -- 2. Validate status and error log structure before locking
  IF p_status IS NULL THEN
    RAISE EXCEPTION 'CSV job final status is required.' USING ERRCODE = '22023';
  END IF;
  v_clean_status := pg_catalog.btrim(p_status);
  IF v_clean_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'CSV job status must be "completed" or "failed".' USING ERRCODE = '22023';
  END IF;

  IF p_error_log IS NULL OR pg_catalog.jsonb_typeof(p_error_log) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Error log must be a JSON array.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_array_length(p_error_log) > 250 THEN
    RAISE EXCEPTION 'Error log cannot exceed 250 entries.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.octet_length(p_error_log::text) > 65536 THEN
    RAISE EXCEPTION 'Error log payload exceeds 64 KB maximum size.' USING ERRCODE = '22023';
  END IF;

  FOR v_err_item IN SELECT t.val FROM pg_catalog.jsonb_array_elements(p_error_log) AS t(val)
  LOOP
    IF v_err_item IS NULL OR pg_catalog.jsonb_typeof(v_err_item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Each error log entry must be a JSON object.' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 3. Lock CSV job row and enforce single-transition from 'processing'
  SELECT id, order_id, row_count, status
  INTO v_existing_job
  FROM public.csv_jobs
  WHERE id = p_csv_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CSV job not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_existing_job.status <> 'processing' THEN
    RAISE EXCEPTION 'Only CSV jobs in "processing" state can be finalized (current status: "%").',
      v_existing_job.status USING ERRCODE = '22023';
  END IF;

  IF p_processed_count IS NULL
     OR p_processed_count < 0
     OR p_processed_count > v_existing_job.row_count THEN
    RAISE EXCEPTION 'Processed count must be between 0 and row count (%).',
      v_existing_job.row_count USING ERRCODE = '22023';
  END IF;

  UPDATE public.csv_jobs
  SET
    processed_count = p_processed_count,
    status = v_clean_status,
    error_log = p_error_log
  WHERE id = p_csv_job_id
  RETURNING id, order_id, row_count, processed_count, status, error_log, updated_at
  INTO v_job;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_job.id,
    'order_id', v_job.order_id,
    'row_count', v_job.row_count,
    'processed_count', v_job.processed_count,
    'status', v_job.status,
    'error_log', v_job.error_log,
    'updated_at', v_job.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_finalize_csv_job(uuid, integer, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_finalize_csv_job(uuid, integer, text, jsonb) TO authenticated;
