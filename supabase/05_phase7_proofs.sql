-- ============================================================================
-- Digital Heroes — Phase 7 Migration: 05_phase7_proofs.sql
-- Purpose: Add narrowly scoped, SECURITY DEFINER RPCs for admin proof upload,
--          admin production/order status updates (enforcing the production
--          approval gate), and customer proof approval / revision responses,
--          plus minimum Phase 7 SELECT grant on `production_jobs`.
--
-- Safety guarantees:
--   - Does NOT drop or recreate any tables, columns, triggers, or RLS policies.
--   - Does NOT weaken RLS or make storage buckets public.
--   - Does NOT grant broad INSERT/UPDATE/DELETE privileges on `orders`,
--     `proofs`, or `production_jobs` to `authenticated` or `anon`.
--   - Uses fixed search_path (`pg_catalog, public, pg_temp`) and validates
--     `auth.uid()`, `profiles.role = 'admin'`, order ownership, file existence
--     in `storage.objects`, and state transitions inside PostgreSQL.
--   - Do NOT execute automatically; review and run manually in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Minimum Phase 7 table privilege (`production_jobs` SELECT is still
--    strictly restricted to admins via `production_jobs_admin_all` RLS).
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.production_jobs TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. RPC: public.admin_create_proof
--    Allows an administrator to record a newly uploaded private proof version
--    (`proofs` bucket) for an order (and optional order item), advancing the
--    order pipeline to `'proof'` and re-locking `files_unlocked = false`.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_proof(
  p_order_id uuid,
  p_order_item_id uuid DEFAULT NULL,
  p_file_path text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_admin_id uuid;
  v_order record;
  v_clean_path text;
  v_clean_notes text := NULL;
  v_next_version integer;
  v_proof record;
  v_next_order_status text;
BEGIN
  -- 1. Require authenticated administrator
  v_admin_id := auth.uid();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_admin_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
  END IF;

  -- 2. Lock parent order to serialize proof version numbering
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'Order ID is required.' USING ERRCODE = '22023';
  END IF;

  SELECT id, user_id, status
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status = 'completed' THEN
    RAISE EXCEPTION 'Cannot upload a new proof for a completed order.' USING ERRCODE = '22023';
  END IF;

  -- 3. Verify optional order_item_id belongs to this order
  IF p_order_item_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.order_items oi
      WHERE oi.id = p_order_item_id
        AND oi.order_id = p_order_id
    ) THEN
      RAISE EXCEPTION 'Referenced order item does not belong to this order.' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 4. Validate proof file path matches private `proofs` bucket convention `{user_id}/{order_id}/{filename}`
  IF p_file_path IS NULL THEN
    RAISE EXCEPTION 'Proof storage file path is required.' USING ERRCODE = '22023';
  END IF;

  v_clean_path := pg_catalog.btrim(p_file_path);
  IF v_clean_path = ''
     OR pg_catalog.char_length(v_clean_path) > 512
     OR v_clean_path LIKE '/%'
     OR v_clean_path LIKE '%..%'
     OR v_clean_path !~ ('^' || v_order.user_id::text || '/' || v_order.id::text || '/[A-Za-z0-9._-]+\.(png|jpg|jpeg|pdf)$')
  THEN
    RAISE EXCEPTION 'Invalid proof storage path.' USING ERRCODE = '22023';
  END IF;

  -- Verify the object actually exists inside the private `proofs` storage bucket
  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects obj
    WHERE obj.bucket_id = 'proofs'
      AND obj.name = v_clean_path
  ) THEN
    RAISE EXCEPTION 'Uploaded proof file was not found in private storage.' USING ERRCODE = 'P0002';
  END IF;

  -- 5. Validate optional admin notes
  IF p_notes IS NOT NULL THEN
    v_clean_notes := NULLIF(
      public._dh_validate_text(
        pg_catalog.replace(
          pg_catalog.replace(
            pg_catalog.replace(p_notes, pg_catalog.chr(9), ' '),
            pg_catalog.chr(10),
            ' '
          ),
          pg_catalog.chr(13),
          ' '
        ),
        'Proof notes',
        0,
        1000,
        false
      ),
      ''
    );
  END IF;

  -- 6. Allocate next sequential proof version for this order
  SELECT COALESCE(MAX(pr.version), 0) + 1
  INTO v_next_version
  FROM public.proofs pr
  WHERE pr.order_id = p_order_id;

  INSERT INTO public.proofs (
    order_id,
    order_item_id,
    version,
    file_url,
    status,
    created_by,
    notes
  )
  VALUES (
    p_order_id,
    p_order_item_id,
    v_next_version,
    v_clean_path,
    'pending',
    v_admin_id,
    v_clean_notes
  )
  RETURNING id, order_id, order_item_id, version, file_url, status, created_by, notes, created_at
  INTO v_proof;

  -- 7. Advance order/production workflow to 'proof' & lock production files until this proof is approved
  v_next_order_status := 'proof';

  UPDATE public.orders
  SET status = v_next_order_status
  WHERE id = p_order_id;

  INSERT INTO public.production_jobs (
    order_id,
    production_status,
    files_unlocked,
    approved_proof_id
  )
  VALUES (
    p_order_id,
    'proof',
    false,
    NULL
  )
  ON CONFLICT (order_id) DO UPDATE SET
    production_status = 'proof',
    files_unlocked = false,
    approved_proof_id = NULL;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_proof.id,
    'order_id', v_proof.order_id,
    'order_item_id', v_proof.order_item_id,
    'version', v_proof.version,
    'file_url', v_proof.file_url,
    'status', v_proof.status,
    'notes', v_proof.notes,
    'created_at', v_proof.created_at,
    'order_status', v_next_order_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_proof(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_proof(uuid, uuid, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. RPC: public.admin_update_order_status
--    Allows an administrator to advance order/production workflow status while
--    strictly enforcing the PRD Production Approval Gate: an order cannot enter
--    `'production'` or `'completed'` until a valid approved proof exists.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_order_status(
  p_order_id uuid,
  p_next_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_admin_id uuid;
  v_order record;
  v_latest_proof record;
  v_approved_proof_id uuid;
  v_clean_next text;
  v_prod_status text;
  v_stage_order text[] := ARRAY['quote', 'order', 'artwork', 'proof', 'production', 'completed'];
  v_curr_idx integer;
  v_next_idx integer;
BEGIN
  -- 1. Require authenticated administrator
  v_admin_id := auth.uid();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_admin_id
      AND p.role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Administrator privileges required.' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL OR p_next_status IS NULL THEN
    RAISE EXCEPTION 'Order ID and target status are required.' USING ERRCODE = '22023';
  END IF;

  v_clean_next := pg_catalog.btrim(p_next_status);
  v_next_idx := pg_catalog.array_position(v_stage_order, v_clean_next);
  IF v_next_idx IS NULL THEN
    RAISE EXCEPTION 'Invalid target order status "%".', v_clean_next USING ERRCODE = '22023';
  END IF;

  -- 2. Lock order row and check forward pipeline transition
  SELECT id, order_number, status, updated_at
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0002';
  END IF;

  v_curr_idx := COALESCE(pg_catalog.array_position(v_stage_order, v_order.status), 1);
  IF v_next_idx < v_curr_idx THEN
    RAISE EXCEPTION 'Cannot move order backward from "%" to "%".', v_order.status, v_clean_next USING ERRCODE = '22023';
  END IF;

  -- 3. Enforce Production Approval Gate before 'production' or 'completed'
  --    Requires the exact LATEST proof version for this order to be approved.
  IF v_clean_next IN ('production', 'completed') THEN
    SELECT pr.id, pr.version, pr.status, pr.approved_at, pr.approved_by
    INTO v_latest_proof
    FROM public.proofs pr
    WHERE pr.order_id = p_order_id
    ORDER BY pr.version DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Production files remain locked until a proof is uploaded and approved by the customer.' USING ERRCODE = '42501';
    END IF;

    IF v_latest_proof.status <> 'approved'
       OR v_latest_proof.approved_at IS NULL
       OR v_latest_proof.approved_by IS NULL THEN
      RAISE EXCEPTION 'Latest proof v% has status "%" and is not approved by the customer.',
        v_latest_proof.version, v_latest_proof.status USING ERRCODE = '42501';
    END IF;

    v_approved_proof_id := v_latest_proof.id;
  END IF;

  v_prod_status := CASE
    WHEN v_clean_next IN ('quote', 'order', 'artwork') THEN 'artwork'
    ELSE v_clean_next
  END;

  UPDATE public.orders
  SET status = v_clean_next
  WHERE id = p_order_id
  RETURNING id, order_number, status, updated_at
  INTO v_order;

  INSERT INTO public.production_jobs (
    order_id,
    production_status,
    files_unlocked,
    approved_proof_id
  )
  VALUES (
    p_order_id,
    v_prod_status,
    v_approved_proof_id IS NOT NULL,
    v_approved_proof_id
  )
  ON CONFLICT (order_id) DO UPDATE SET
    production_status = v_prod_status,
    files_unlocked = CASE
      WHEN v_approved_proof_id IS NOT NULL THEN true
      ELSE public.production_jobs.files_unlocked
    END,
    approved_proof_id = COALESCE(v_approved_proof_id, public.production_jobs.approved_proof_id);

  RETURN pg_catalog.jsonb_build_object(
    'id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_order.status,
    'production_status', v_prod_status,
    'files_unlocked', v_approved_proof_id IS NOT NULL,
    'updated_at', v_order.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_order_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_order_status(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. RPC: public.customer_respond_to_proof
--    Allows ONLY the owning customer of the order to approve or request changes
--    on the latest `'pending'` proof version, recording audit fields & unlocking
--    production ONLY upon explicit customer approval.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.customer_respond_to_proof(
  p_proof_id uuid,
  p_decision text,
  p_feedback text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_clean_decision text;
  v_clean_feedback text := NULL;
  v_proof record;
  v_latest_version integer;
  v_next_order_status text;
BEGIN
  -- 1. Require authenticated user
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
    RAISE EXCEPTION 'Customer profile not found.' USING ERRCODE = '42501';
  END IF;

  IF p_proof_id IS NULL OR p_decision IS NULL THEN
    RAISE EXCEPTION 'Proof ID and decision are required.' USING ERRCODE = '22023';
  END IF;

  v_clean_decision := pg_catalog.btrim(p_decision);
  IF v_clean_decision NOT IN ('approved', 'changes_requested') THEN
    RAISE EXCEPTION 'Proof decision must be "approved" or "changes_requested".' USING ERRCODE = '22023';
  END IF;

  -- 2. Lock proof & verify order ownership (strict anti-IDOR)
  SELECT
    pr.id,
    pr.order_id,
    pr.version,
    pr.status,
    o.user_id AS owner_user_id,
    o.status AS order_status
  INTO v_proof
  FROM public.proofs pr
  JOIN public.orders o ON o.id = pr.order_id
  WHERE pr.id = p_proof_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proof not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_proof.owner_user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'You are not authorized to respond to this proof.' USING ERRCODE = '42501';
  END IF;

  -- 3. Only the latest pending proof version can be reviewed
  SELECT MAX(version)
  INTO v_latest_version
  FROM public.proofs
  WHERE order_id = v_proof.order_id;

  IF v_proof.version <> v_latest_version THEN
    RAISE EXCEPTION 'Only the latest proof version can be reviewed.' USING ERRCODE = '22023';
  END IF;

  IF v_proof.status <> 'pending' THEN
    RAISE EXCEPTION 'Proof v% has already been finalized with status "%".', v_proof.version, v_proof.status USING ERRCODE = '22023';
  END IF;

  -- 4. Validate feedback text (required for change requests, optional on approval)
  IF v_clean_decision = 'changes_requested' THEN
    v_clean_feedback := public._dh_validate_text(
      pg_catalog.replace(
        pg_catalog.replace(
          pg_catalog.replace(COALESCE(p_feedback, ''), pg_catalog.chr(9), ' '),
          pg_catalog.chr(10),
          ' '
        ),
        pg_catalog.chr(13),
        ' '
      ),
      'Revision feedback',
      5,
      1000,
      true
    );
  ELSIF p_feedback IS NOT NULL THEN
    v_clean_feedback := NULLIF(
      public._dh_validate_text(
        pg_catalog.replace(
          pg_catalog.replace(
            pg_catalog.replace(p_feedback, pg_catalog.chr(9), ' '),
            pg_catalog.chr(10),
            ' '
          ),
          pg_catalog.chr(13),
          ' '
        ),
        'Approval note',
        0,
        1000,
        false
      ),
      ''
    );
  END IF;

  -- 5. Apply decision atomically
  IF v_clean_decision = 'approved' THEN
    UPDATE public.proofs
    SET
      status = 'approved',
      customer_feedback = v_clean_feedback,
      approved_at = pg_catalog.now(),
      approved_by = v_user_id
    WHERE id = p_proof_id
    RETURNING id, order_id, version, status, customer_feedback, approved_at, approved_by
    INTO v_proof;

    v_next_order_status := 'production';
    UPDATE public.orders
    SET status = v_next_order_status
    WHERE id = v_proof.order_id
      AND status IN ('quote', 'order', 'artwork', 'proof');

    INSERT INTO public.production_jobs (
      order_id,
      production_status,
      files_unlocked,
      approved_proof_id
    )
    VALUES (
      v_proof.order_id,
      'production',
      true,
      v_proof.id
    )
    ON CONFLICT (order_id) DO UPDATE SET
      production_status = CASE
        WHEN public.production_jobs.production_status IN ('artwork', 'proof', 'production') THEN 'production'
        ELSE public.production_jobs.production_status
      END,
      files_unlocked = true,
      approved_proof_id = v_proof.id;
  ELSE
    UPDATE public.proofs
    SET
      status = 'changes_requested',
      customer_feedback = v_clean_feedback,
      approved_at = NULL,
      approved_by = NULL
    WHERE id = p_proof_id
    RETURNING id, order_id, version, status, customer_feedback, approved_at, approved_by
    INTO v_proof;

    v_next_order_status := 'proof';
    INSERT INTO public.production_jobs (
      order_id,
      production_status,
      files_unlocked,
      approved_proof_id
    )
    VALUES (
      v_proof.order_id,
      'proof',
      false,
      NULL
    )
    ON CONFLICT (order_id) DO UPDATE SET
      production_status = 'proof',
      files_unlocked = false,
      approved_proof_id = NULL;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_proof.id,
    'order_id', v_proof.order_id,
    'version', v_proof.version,
    'status', v_proof.status,
    'customer_feedback', v_proof.customer_feedback,
    'approved_at', v_proof.approved_at,
    'approved_by', v_proof.approved_by,
    'order_status', v_next_order_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.customer_respond_to_proof(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_respond_to_proof(uuid, text, text) TO authenticated;
