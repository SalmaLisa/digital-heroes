-- ============================================================================
-- Digital Heroes — Phase 6 Migration: 04_phase6_orders.sql
-- Purpose: Add idempotency + request fingerprinting, collision-safe order
--          number sequence reconciliation, hardened SECURITY DEFINER order
--          creation RPC with full DB-level input/pricing/ownership validation,
--          and minimum Phase 6 PostgreSQL read privileges.
--
-- Safety guarantees:
--   - Does NOT modify or drop existing tables, columns, triggers, or RLS policies.
--   - Does NOT grant direct INSERT/UPDATE/DELETE on `orders`, `order_items`,
--     `payments`, or `production_jobs` to `anon` or `authenticated`.
--   - Every statement is idempotent and preserves existing data.
--   - Do NOT execute automatically; review and run manually in Supabase SQL Editor.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Idempotency key & canonical request fingerprint on `orders`
--    Prevents duplicate orders on retries AND rejects reusing the same
--    idempotency key with a different order payload.
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS request_fingerprint text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency_unique
  ON public.orders (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Concurrency-safe order number sequence reconciled with existing rows
--    Format: DH-YYYY-NNNN (unique index `idx_orders_order_number_unique` already exists)
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.order_number_seq
  START WITH 1001
  INCREMENT BY 1
  NO MINVALUE
  NO MAXVALUE
  CACHE 1;

DO $$
DECLARE
  v_max_suffix bigint := 1000;
  v_seq_last bigint := 0;
  v_seq_called boolean := false;
  v_target bigint;
BEGIN
  -- Inspect existing order numbers matching DH-YYYY-<digits> without touching any row
  SELECT COALESCE(
    MAX((pg_catalog.regexp_match(order_number, '^DH-\d{4}-(\d+)$'))[1]::bigint),
    1000
  )
  INTO v_max_suffix
  FROM public.orders
  WHERE order_number ~ '^DH-\d{4}-\d+$';

  -- Read current sequence state safely (last_value / is_called)
  SELECT last_value, is_called
  INTO v_seq_last, v_seq_called
  FROM public.order_number_seq;

  -- Advance sequence only if existing order numbers are ahead of current sequence state
  v_target := CASE WHEN v_seq_called THEN v_seq_last ELSE v_seq_last - 1 END;
  IF v_max_suffix > v_target THEN
    PERFORM pg_catalog.setval('public.order_number_seq', v_max_suffix, true);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Helper: validate plain text fields inside PostgreSQL
--    Rejects control characters and `<` / `>` while preserving normal
--    punctuation (.,;:!?-/&()'").
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._dh_validate_text(
  p_value text,
  p_field_name text,
  p_min_len integer,
  p_max_len integer,
  p_required boolean DEFAULT true
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_trimmed text;
BEGIN
  IF p_value IS NULL THEN
    IF p_required THEN
      RAISE EXCEPTION '% is required.', p_field_name USING ERRCODE = '22023';
    END IF;
    RETURN '';
  END IF;

  -- Reject ASCII control characters (0x00-0x1F and 0x7F) using POSIX class
  IF p_value ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION '% contains invalid control characters.', p_field_name USING ERRCODE = '22023';
  END IF;

  -- Prevent unsafe HTML/tag markup from being stored
  IF p_value ~ '[<>]' THEN
    RAISE EXCEPTION '% cannot contain < or > characters.', p_field_name USING ERRCODE = '22023';
  END IF;

  v_trimmed := pg_catalog.btrim(p_value);

  IF pg_catalog.char_length(v_trimmed) = 0 THEN
    IF p_required THEN
      RAISE EXCEPTION '% is required.', p_field_name USING ERRCODE = '22023';
    END IF;
    RETURN '';
  END IF;

  IF pg_catalog.char_length(v_trimmed) < p_min_len THEN
    RAISE EXCEPTION '% must be at least % characters.', p_field_name, p_min_len USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.char_length(v_trimmed) > p_max_len THEN
    RAISE EXCEPTION '% must not exceed % characters.', p_field_name, p_max_len USING ERRCODE = '22023';
  END IF;

  RETURN v_trimmed;
END;
$$;

REVOKE ALL ON FUNCTION public._dh_validate_text(text, text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Atomic, server-verified order creation function (SECURITY DEFINER)
--
--    Hardening details:
--      - Fixed `search_path = pg_catalog, public, pg_temp` with pg_temp last
--        and explicit schema qualification on all tables, sequences, and calls.
--      - Full DB-level validation of `p_items`, `p_shipping_address`, and
--        `p_notes` even if invoked directly via Supabase RPC.
--      - Canonical SHA-256 request fingerprint prevents idempotency key reuse
--        with a different payload.
--      - Integer-paise arithmetic matches `src/lib/pricing.js` to the paisa.
--      - Stores ex-GST `line_total` and `unit_price` on `order_items` so:
--          SUM(order_items.line_total) = orders.subtotal
--          orders.subtotal + orders.tax_total = orders.total_amount
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_customer_order(
  p_items jsonb,
  p_shipping_address jsonb DEFAULT '{}'::jsonb,
  p_notes text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_existing_order record;
  v_clean_idempotency_key text;
  v_clean_notes text := NULL;

  -- Address validation variables
  v_key text;
  v_contact_obj jsonb;
  v_shipping_obj jsonb;
  v_billing_obj jsonb;
  v_full_name text;
  v_email text;
  v_phone text;
  v_company_name text;
  v_ship_line1 text;
  v_ship_line2 text;
  v_ship_city text;
  v_ship_state text;
  v_ship_postal text;
  v_ship_country text;
  v_same_as_shipping boolean;
  v_bill_name text;
  v_bill_line1 text;
  v_bill_city text;
  v_bill_state text;
  v_bill_postal text;
  v_bill_country text;
  v_gstin text;
  v_clean_shipping_address jsonb;

  -- Item & pricing variables
  v_item jsonb;
  v_item_count integer;
  v_product record;
  v_design_snapshot jsonb := NULL;
  v_design_id uuid;
  v_product_id uuid;
  v_slug text;
  v_width_raw text;
  v_height_raw text;
  v_qty_raw text;
  v_width_mm integer;
  v_height_mm integer;
  v_quantity integer;
  v_orientation text;
  v_material text;
  v_material_entry jsonb;
  v_multiplier_text text;
  v_material_multiplier numeric := 1;
  v_material_found boolean := false;
  v_orientation_found boolean := false;
  v_discount_percent numeric := 0;
  v_tax_rate constant numeric := 0.18;

  -- Paise integer pricing variables (1 INR = 100 paise)
  v_area_mm2 bigint;
  v_area_cm2 numeric;
  v_base_unit_paise bigint;
  v_price_sqcm_scaled bigint;
  v_area_unit_paise bigint;
  v_standard_unit_paise bigint;
  v_multiplier_bps bigint;
  v_material_delta_paise bigint;
  v_unit_mfg_paise bigint;
  v_setup_fee_paise bigint;
  v_gross_subtotal_paise bigint;
  v_discount_bps bigint;
  v_volume_discount_paise bigint;
  v_item_subtotal_paise bigint;
  v_item_gst_paise bigint;
  v_item_total_paise bigint;
  v_effective_unit_incl_paise bigint;
  v_effective_unit_ex_paise bigint;

  v_order_subtotal_paise bigint := 0;
  v_order_discount_paise bigint := 0;
  v_order_tax_paise bigint := 0;
  v_order_total_paise bigint := 0;

  v_prepared_items jsonb := '[]'::jsonb;
  v_canonical_items jsonb := '[]'::jsonb;
  v_prep jsonb;
  v_request_fingerprint text;

  v_order_id uuid;
  v_order_number text;
  v_seq_val bigint;
  v_retry_count integer := 0;
BEGIN
  -- 1. Require authenticated user
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
    RAISE EXCEPTION 'Customer profile not found.' USING ERRCODE = '42501';
  END IF;

  -- 2. Validate idempotency key
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'A valid idempotency key is required.' USING ERRCODE = '22023';
  END IF;

  v_clean_idempotency_key := pg_catalog.btrim(p_idempotency_key);
  IF v_clean_idempotency_key !~ '^[A-Za-z0-9_-]{8,128}$' THEN
    RAISE EXCEPTION 'Idempotency key must be 8-128 alphanumeric, hyphen, or underscore characters.' USING ERRCODE = '22023';
  END IF;

  -- 3. Validate p_notes (allow normal punctuation + newlines, reject control chars & < >)
  IF p_notes IS NOT NULL THEN
    IF pg_catalog.replace(
      pg_catalog.replace(
        pg_catalog.replace(p_notes, pg_catalog.chr(9), ''),
        pg_catalog.chr(10),
        ''
      ),
      pg_catalog.chr(13),
      ''
    ) ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'Order notes contain invalid control characters.' USING ERRCODE = '22023';
    END IF;
    IF p_notes ~ '[<>]' THEN
      RAISE EXCEPTION 'Order notes cannot contain < or > characters.' USING ERRCODE = '22023';
    END IF;
    v_clean_notes := pg_catalog.btrim(p_notes);
    IF pg_catalog.char_length(v_clean_notes) > 1000 THEN
      RAISE EXCEPTION 'Order notes must not exceed 1000 characters.' USING ERRCODE = '22023';
    END IF;
    v_clean_notes := NULLIF(v_clean_notes, '');
  END IF;

  -- 4. Validate p_shipping_address strictly inside PostgreSQL
  IF p_shipping_address IS NULL OR pg_catalog.jsonb_typeof(p_shipping_address) <> 'object' THEN
    RAISE EXCEPTION 'Shipping and contact information must be a JSON object.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.octet_length(p_shipping_address::text) > 8192 THEN
    RAISE EXCEPTION 'Shipping address payload exceeds maximum allowed size.' USING ERRCODE = '22023';
  END IF;

  FOR v_key IN SELECT t.k FROM pg_catalog.jsonb_object_keys(p_shipping_address) AS t(k)
  LOOP
    IF v_key NOT IN ('contact', 'shipping', 'billing') THEN
      RAISE EXCEPTION 'Unexpected field "%" in shipping address payload.', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 4a. Contact object
  v_contact_obj := p_shipping_address->'contact';
  IF v_contact_obj IS NULL OR pg_catalog.jsonb_typeof(v_contact_obj) <> 'object' THEN
    RAISE EXCEPTION 'Contact details object is required.' USING ERRCODE = '22023';
  END IF;

  FOR v_key IN SELECT t.k FROM pg_catalog.jsonb_object_keys(v_contact_obj) AS t(k)
  LOOP
    IF v_key NOT IN ('fullName', 'email', 'phone', 'companyName') THEN
      RAISE EXCEPTION 'Unexpected contact field "%".', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF pg_catalog.jsonb_typeof(v_contact_obj->'fullName') <> 'string'
     OR pg_catalog.jsonb_typeof(v_contact_obj->'email') <> 'string'
     OR pg_catalog.jsonb_typeof(v_contact_obj->'phone') <> 'string' THEN
    RAISE EXCEPTION 'Contact fullName, email, and phone must be text values.' USING ERRCODE = '22023';
  END IF;

  IF (v_contact_obj ? 'companyName') AND pg_catalog.jsonb_typeof(v_contact_obj->'companyName') NOT IN ('string', 'null') THEN
    RAISE EXCEPTION 'Company name must be a text value.' USING ERRCODE = '22023';
  END IF;

  v_full_name := public._dh_validate_text(v_contact_obj->>'fullName', 'Contact full name', 2, 120, true);
  v_email := pg_catalog.lower(public._dh_validate_text(v_contact_obj->>'email', 'Contact email', 5, 160, true));
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Contact email address is invalid.' USING ERRCODE = '22023';
  END IF;

  v_phone := public._dh_validate_text(v_contact_obj->>'phone', 'Contact phone', 7, 30, true);
  IF pg_catalog.char_length(pg_catalog.regexp_replace(v_phone, '[^0-9]', '', 'g')) < 7 THEN
    RAISE EXCEPTION 'Contact phone must contain at least 7 digits.' USING ERRCODE = '22023';
  END IF;

  v_company_name := public._dh_validate_text(v_contact_obj->>'companyName', 'Company name', 0, 120, false);

  -- 4b. Shipping object
  v_shipping_obj := p_shipping_address->'shipping';
  IF v_shipping_obj IS NULL OR pg_catalog.jsonb_typeof(v_shipping_obj) <> 'object' THEN
    RAISE EXCEPTION 'Shipping address object is required.' USING ERRCODE = '22023';
  END IF;

  FOR v_key IN SELECT t.k FROM pg_catalog.jsonb_object_keys(v_shipping_obj) AS t(k)
  LOOP
    IF v_key NOT IN ('line1', 'line2', 'city', 'state', 'postalCode', 'country') THEN
      RAISE EXCEPTION 'Unexpected shipping field "%".', v_key USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.jsonb_typeof(v_shipping_obj->v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Shipping field "%" must be text.', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_ship_line1 := public._dh_validate_text(v_shipping_obj->>'line1', 'Shipping street address', 4, 180, true);
  v_ship_line2 := public._dh_validate_text(v_shipping_obj->>'line2', 'Shipping address line 2', 0, 180, false);
  v_ship_city := public._dh_validate_text(v_shipping_obj->>'city', 'Shipping city', 2, 80, true);
  v_ship_state := public._dh_validate_text(v_shipping_obj->>'state', 'Shipping state', 2, 80, true);
  v_ship_postal := public._dh_validate_text(v_shipping_obj->>'postalCode', 'Shipping postal code', 4, 20, true);
  v_ship_country := public._dh_validate_text(COALESCE(NULLIF(v_shipping_obj->>'country', ''), 'India'), 'Shipping country', 2, 80, true);

  -- 4c. Billing object (optional; defaults to shipping)
  v_billing_obj := COALESCE(p_shipping_address->'billing', '{"sameAsShipping": true}'::jsonb);
  IF pg_catalog.jsonb_typeof(v_billing_obj) <> 'object' THEN
    RAISE EXCEPTION 'Billing details must be a JSON object.' USING ERRCODE = '22023';
  END IF;

  FOR v_key IN SELECT t.k FROM pg_catalog.jsonb_object_keys(v_billing_obj) AS t(k)
  LOOP
    IF v_key NOT IN ('sameAsShipping', 'billingName', 'line1', 'city', 'state', 'postalCode', 'country', 'gstin') THEN
      RAISE EXCEPTION 'Unexpected billing field "%".', v_key USING ERRCODE = '22023';
    END IF;
    IF v_key = 'sameAsShipping' THEN
      IF pg_catalog.jsonb_typeof(v_billing_obj->'sameAsShipping') NOT IN ('boolean', 'null') THEN
        RAISE EXCEPTION 'Billing sameAsShipping must be boolean.' USING ERRCODE = '22023';
      END IF;
    ELSIF pg_catalog.jsonb_typeof(v_billing_obj->v_key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Billing field "%" must be text.', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_same_as_shipping := COALESCE((v_billing_obj->>'sameAsShipping')::boolean, true);
  v_gstin := pg_catalog.upper(public._dh_validate_text(v_billing_obj->>'gstin', 'GSTIN', 0, 20, false));
  IF v_gstin <> '' AND v_gstin !~ '^[0-9A-Z]{15}$' THEN
    RAISE EXCEPTION 'GSTIN must be a valid 15-character alphanumeric code.' USING ERRCODE = '22023';
  END IF;

  IF v_same_as_shipping THEN
    v_bill_name := COALESCE(NULLIF(v_company_name, ''), v_full_name);
    v_bill_line1 := v_ship_line1;
    v_bill_city := v_ship_city;
    v_bill_state := v_ship_state;
    v_bill_postal := v_ship_postal;
    v_bill_country := v_ship_country;
  ELSE
    v_bill_name := public._dh_validate_text(COALESCE(NULLIF(v_billing_obj->>'billingName', ''), v_full_name), 'Billing name', 2, 120, true);
    v_bill_line1 := public._dh_validate_text(v_billing_obj->>'line1', 'Billing street address', 4, 180, true);
    v_bill_city := public._dh_validate_text(v_billing_obj->>'city', 'Billing city', 2, 80, true);
    v_bill_state := public._dh_validate_text(v_billing_obj->>'state', 'Billing state', 2, 80, true);
    v_bill_postal := public._dh_validate_text(v_billing_obj->>'postalCode', 'Billing postal code', 4, 20, true);
    v_bill_country := public._dh_validate_text(COALESCE(NULLIF(v_billing_obj->>'country', ''), v_ship_country), 'Billing country', 2, 80, true);
  END IF;

  v_clean_shipping_address := pg_catalog.jsonb_build_object(
    'contact', pg_catalog.jsonb_build_object(
      'fullName', v_full_name,
      'email', v_email,
      'phone', v_phone,
      'companyName', v_company_name
    ),
    'shipping', pg_catalog.jsonb_build_object(
      'line1', v_ship_line1,
      'line2', v_ship_line2,
      'city', v_ship_city,
      'state', v_ship_state,
      'postalCode', v_ship_postal,
      'country', v_ship_country
    ),
    'billing', pg_catalog.jsonb_build_object(
      'sameAsShipping', v_same_as_shipping,
      'billingName', v_bill_name,
      'line1', v_bill_line1,
      'city', v_bill_city,
      'state', v_bill_state,
      'postalCode', v_bill_postal,
      'country', v_bill_country,
      'gstin', v_gstin
    )
  );

  -- 5. Validate p_items array shape and payload size
  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Order items must be a non-empty array.' USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.octet_length(p_items::text) > 32768 THEN
    RAISE EXCEPTION 'Order items payload exceeds maximum allowed size.' USING ERRCODE = '22023';
  END IF;

  v_item_count := pg_catalog.jsonb_array_length(p_items);
  IF v_item_count < 1 OR v_item_count > 25 THEN
    RAISE EXCEPTION 'Order must contain between 1 and 25 line items.' USING ERRCODE = '22023';
  END IF;

  -- 6. Validate and price each line item from authoritative DB tables
  FOR v_item IN SELECT t.val FROM pg_catalog.jsonb_array_elements(p_items) AS t(val)
  LOOP
    IF pg_catalog.jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Each order item must be a JSON object.' USING ERRCODE = '22023';
    END IF;

    -- Strictly allow only configuration & reference keys (reject prices, tax, discounts, status, userId)
    FOR v_key IN SELECT t.k FROM pg_catalog.jsonb_object_keys(v_item) AS t(k)
    LOOP
      IF v_key NOT IN ('productId', 'slug', 'widthMm', 'heightMm', 'material', 'orientation', 'quantity', 'designId') THEN
        RAISE EXCEPTION 'Unexpected or forbidden field "%" in order item.', v_key USING ERRCODE = '22023';
      END IF;
    END LOOP;

    v_product_id := NULL;
    v_slug := NULL;

    IF (v_item ? 'slug') AND pg_catalog.jsonb_typeof(v_item->'slug') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Product slug must be a string.' USING ERRCODE = '22023';
    END IF;
    v_slug := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'slug', '')), '');

    IF (v_item ? 'productId') AND pg_catalog.jsonb_typeof(v_item->'productId') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Product ID must be a UUID string.' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(pg_catalog.btrim(COALESCE(v_item->>'productId', '')), '') IS NOT NULL THEN
      BEGIN
        v_product_id := pg_catalog.btrim(v_item->>'productId')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Invalid product ID format.' USING ERRCODE = '22023';
      END;
    END IF;

    IF v_product_id IS NULL AND v_slug IS NULL THEN
      RAISE EXCEPTION 'Each order item requires a valid productId or slug.' USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_product
    FROM public.products
    WHERE is_active = true
      AND (
        (v_product_id IS NOT NULL AND id = v_product_id)
        OR (v_product_id IS NULL AND v_slug IS NOT NULL AND slug = v_slug)
      )
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found or currently unavailable.' USING ERRCODE = 'P0002';
    END IF;

    -- Parse and validate whole-number quantity, widthMm, heightMm (reject decimals/booleans)
    IF NOT (v_item ? 'quantity') OR pg_catalog.jsonb_typeof(v_item->'quantity') <> 'number' THEN
      RAISE EXCEPTION 'Quantity must be a whole number.' USING ERRCODE = '22023';
    END IF;
    v_qty_raw := v_item->>'quantity';
    IF v_qty_raw !~ '^\d{1,6}$' THEN
      RAISE EXCEPTION 'Quantity must be a whole integer between 1 and 100,000.' USING ERRCODE = '22023';
    END IF;
    v_quantity := v_qty_raw::integer;
    IF v_quantity < 1 OR v_quantity > 100000 THEN
      RAISE EXCEPTION 'Quantity must be between 1 and 100,000.' USING ERRCODE = '22023';
    END IF;

    IF (v_item ? 'widthMm') AND pg_catalog.jsonb_typeof(v_item->'widthMm') <> 'null' THEN
      IF pg_catalog.jsonb_typeof(v_item->'widthMm') <> 'number' THEN
        RAISE EXCEPTION 'Width must be a whole number in mm.' USING ERRCODE = '22023';
      END IF;
      v_width_raw := v_item->>'widthMm';
      IF v_width_raw !~ '^\d{1,5}$' THEN
        RAISE EXCEPTION 'Width must be a whole integer in mm.' USING ERRCODE = '22023';
      END IF;
      v_width_mm := v_width_raw::integer;
    ELSE
      v_width_mm := v_product.default_width_mm;
    END IF;

    IF (v_item ? 'heightMm') AND pg_catalog.jsonb_typeof(v_item->'heightMm') <> 'null' THEN
      IF pg_catalog.jsonb_typeof(v_item->'heightMm') <> 'number' THEN
        RAISE EXCEPTION 'Height must be a whole number in mm.' USING ERRCODE = '22023';
      END IF;
      v_height_raw := v_item->>'heightMm';
      IF v_height_raw !~ '^\d{1,5}$' THEN
        RAISE EXCEPTION 'Height must be a whole integer in mm.' USING ERRCODE = '22023';
      END IF;
      v_height_mm := v_height_raw::integer;
    ELSE
      v_height_mm := v_product.default_height_mm;
    END IF;

    IF v_width_mm < v_product.min_width_mm OR v_width_mm > v_product.max_width_mm THEN
      RAISE EXCEPTION 'Width out of allowed range for %.', v_product.name USING ERRCODE = '22023';
    END IF;

    IF v_height_mm < v_product.min_height_mm OR v_height_mm > v_product.max_height_mm THEN
      RAISE EXCEPTION 'Height out of allowed range for %.', v_product.name USING ERRCODE = '22023';
    END IF;

    -- Validate orientation
    IF (v_item ? 'orientation') AND pg_catalog.jsonb_typeof(v_item->'orientation') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Orientation must be text.' USING ERRCODE = '22023';
    END IF;
    v_orientation := COALESCE(NULLIF(pg_catalog.btrim(COALESCE(v_item->>'orientation', '')), ''), v_product.orientations->>0, 'Landscape');

    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_product.orientations, '["Landscape"]'::jsonb)) AS o(val)
      WHERE o.val = v_orientation
    ) INTO v_orientation_found;

    IF NOT v_orientation_found THEN
      RAISE EXCEPTION 'Invalid orientation for %.', v_product.name USING ERRCODE = '22023';
    END IF;

    IF v_orientation = 'Square' AND v_width_mm <> v_height_mm THEN
      RAISE EXCEPTION 'Square orientation requires equal width and height.' USING ERRCODE = '22023';
    END IF;

    -- Validate material and look up authoritative multiplier safely
    IF (v_item ? 'material') AND pg_catalog.jsonb_typeof(v_item->'material') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Material must be text.' USING ERRCODE = '22023';
    END IF;
    v_material := NULLIF(pg_catalog.btrim(COALESCE(v_item->>'material', '')), '');
    IF v_material IS NULL THEN
      SELECT CASE
        WHEN pg_catalog.jsonb_typeof(t.elem) = 'string' THEN t.elem #>> '{}'
        ELSE t.elem->>'name'
      END
      INTO v_material
      FROM pg_catalog.jsonb_array_elements(COALESCE(v_product.materials, '[]'::jsonb)) AS t(elem)
      LIMIT 1;
      v_material := COALESCE(v_material, 'Standard');
    END IF;

    v_material_found := false;
    v_material_multiplier := 1;

    IF pg_catalog.jsonb_array_length(COALESCE(v_product.materials, '[]'::jsonb)) = 0 AND v_material = 'Standard' THEN
      v_material_found := true;
      v_material_multiplier := 1;
    ELSE
      FOR v_material_entry IN SELECT t.val FROM pg_catalog.jsonb_array_elements(COALESCE(v_product.materials, '[]'::jsonb)) AS t(val)
      LOOP
        IF pg_catalog.jsonb_typeof(v_material_entry) = 'string' THEN
          IF (v_material_entry #>> '{}') = v_material THEN
            v_material_found := true;
            v_material_multiplier := 1;
            EXIT;
          END IF;
        ELSIF pg_catalog.jsonb_typeof(v_material_entry) = 'object' AND (v_material_entry->>'name') = v_material THEN
          v_material_found := true;
          IF NOT (v_material_entry ? 'multiplier') OR pg_catalog.jsonb_typeof(v_material_entry->'multiplier') <> 'number' THEN
            RAISE EXCEPTION 'Invalid product material multiplier configuration.' USING ERRCODE = '22023';
          END IF;
          v_multiplier_text := v_material_entry->>'multiplier';
          BEGIN
            v_material_multiplier := v_multiplier_text::numeric;
          EXCEPTION WHEN OTHERS THEN
            RAISE EXCEPTION 'Invalid product material multiplier configuration.' USING ERRCODE = '22023';
          END;
          IF v_material_multiplier IS NULL OR v_material_multiplier <= 0 OR v_material_multiplier > 100 THEN
            RAISE EXCEPTION 'Product material multiplier out of valid range.' USING ERRCODE = '22023';
          END IF;
          EXIT;
        END IF;
      END LOOP;
    END IF;

    IF NOT v_material_found THEN
      RAISE EXCEPTION 'Invalid material % for %.', v_material, v_product.name USING ERRCODE = '22023';
    END IF;

    -- Validate optional design reference belongs to the authenticated customer
    v_design_id := NULL;
    v_design_snapshot := NULL;
    IF (v_item ? 'designId') AND pg_catalog.jsonb_typeof(v_item->'designId') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Design ID must be a UUID string.' USING ERRCODE = '22023';
    END IF;

    IF NULLIF(pg_catalog.btrim(COALESCE(v_item->>'designId', '')), '') IS NOT NULL THEN
      BEGIN
        v_design_id := pg_catalog.btrim(v_item->>'designId')::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'Invalid design ID format.' USING ERRCODE = '22023';
      END;

      SELECT pg_catalog.jsonb_build_object(
        'id', d.id,
        'name', d.name,
        'source_type', d.source_type
      )
      INTO v_design_snapshot
      FROM public.designs d
      WHERE d.id = v_design_id
        AND d.user_id = v_user_id
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced design not found or unauthorized.' USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Authoritative integer-paise arithmetic matching `src/lib/pricing.js`
    v_area_mm2 := v_width_mm::bigint * v_height_mm::bigint;
    v_area_cm2 := pg_catalog.round((v_area_mm2::numeric / 100.0), 2);

    v_base_unit_paise := pg_catalog.floor((v_product.base_price * 100.0) + 0.5)::bigint;
    v_price_sqcm_scaled := pg_catalog.floor((COALESCE(v_product.price_per_sq_cm, 0) * 10000.0) + 0.5)::bigint;
    v_area_unit_paise := pg_catalog.floor(((v_area_mm2::numeric * v_price_sqcm_scaled::numeric) / 10000.0) + 0.5)::bigint;
    v_standard_unit_paise := v_base_unit_paise + v_area_unit_paise;

    v_multiplier_bps := pg_catalog.floor((v_material_multiplier * 10000.0) + 0.5)::bigint;
    v_material_delta_paise := pg_catalog.floor(((v_standard_unit_paise::numeric * (v_multiplier_bps - 10000)::numeric) / 10000.0) + 0.5)::bigint;
    v_unit_mfg_paise := v_standard_unit_paise + v_material_delta_paise;

    v_setup_fee_paise := pg_catalog.floor((COALESCE(v_product.setup_fee, 0) * 100.0) + 0.5)::bigint;
    v_gross_subtotal_paise := (v_unit_mfg_paise * v_quantity::bigint) + v_setup_fee_paise;

    SELECT COALESCE(r.discount_percent, 0)
    INTO v_discount_percent
    FROM public.pricing_rules r
    WHERE r.product_id = v_product.id
      AND r.quantity_floor <= v_quantity
    ORDER BY r.quantity_floor DESC
    LIMIT 1;

    v_discount_percent := COALESCE(v_discount_percent, 0);
    v_discount_bps := pg_catalog.floor((v_discount_percent * 100.0) + 0.5)::bigint;
    v_volume_discount_paise := pg_catalog.floor(((v_gross_subtotal_paise::numeric * v_discount_bps::numeric) / 10000.0) + 0.5)::bigint;

    v_item_subtotal_paise := v_gross_subtotal_paise - v_volume_discount_paise;
    v_item_gst_paise := pg_catalog.floor(((v_item_subtotal_paise::numeric * 1800.0) / 10000.0) + 0.5)::bigint;
    v_item_total_paise := v_item_subtotal_paise + v_item_gst_paise;
    v_effective_unit_ex_paise := pg_catalog.floor((v_item_subtotal_paise::numeric / v_quantity::numeric) + 0.5)::bigint;
    v_effective_unit_incl_paise := pg_catalog.floor((v_item_total_paise::numeric / v_quantity::numeric) + 0.5)::bigint;

    v_order_subtotal_paise := v_order_subtotal_paise + v_item_subtotal_paise;
    v_order_discount_paise := v_order_discount_paise + v_volume_discount_paise;

    v_canonical_items := v_canonical_items || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'productId', v_product.id,
        'widthMm', v_width_mm,
        'heightMm', v_height_mm,
        'material', v_material,
        'orientation', v_orientation,
        'quantity', v_quantity,
        'designId', v_design_id
      )
    );

    -- Note on reconciliation:
    -- `order_items.unit_price` and `order_items.line_total` store ex-GST amounts
    -- (`effectiveUnitExGst` and item `subtotal`) so SUM(order_items.line_total) = orders.subtotal
    -- holds to the exact paisa. Full GST-inclusive line amounts are also preserved in
    -- `product_snapshot.pricing`.
    v_prep := pg_catalog.jsonb_build_object(
      'product_id', v_product.id,
      'design_id', v_design_id,
      'quantity', v_quantity,
      'unit_price', pg_catalog.round(v_effective_unit_ex_paise::numeric / 100.0, 2),
      'discount_percent', v_discount_percent,
      'line_total', pg_catalog.round(v_item_subtotal_paise::numeric / 100.0, 2),
      'configuration', pg_catalog.jsonb_build_object(
        'productId', v_product.id,
        'slug', v_product.slug,
        'productName', v_product.name,
        'widthMm', v_width_mm,
        'heightMm', v_height_mm,
        'areaCm2', v_area_cm2,
        'material', v_material,
        'materialMultiplier', v_material_multiplier,
        'orientation', v_orientation,
        'quantity', v_quantity,
        'bleedMm', COALESCE(v_product.default_bleed_mm, 3),
        'dpi', COALESCE(v_product.default_dpi, 300)
      ),
      'product_snapshot', pg_catalog.jsonb_build_object(
        'name', v_product.name,
        'slug', v_product.slug,
        'division_code', v_product.division_code,
        'turnaround', v_product.turnaround,
        'base_price', v_product.base_price,
        'price_per_sq_cm', v_product.price_per_sq_cm,
        'setup_fee', v_product.setup_fee,
        'pricing', pg_catalog.jsonb_build_object(
          'grossSubtotal', pg_catalog.round(v_gross_subtotal_paise::numeric / 100.0, 2),
          'discountPercent', v_discount_percent,
          'volumeDiscount', pg_catalog.round(v_volume_discount_paise::numeric / 100.0, 2),
          'subtotal', pg_catalog.round(v_item_subtotal_paise::numeric / 100.0, 2),
          'gstAmount', pg_catalog.round(v_item_gst_paise::numeric / 100.0, 2),
          'finalTotal', pg_catalog.round(v_item_total_paise::numeric / 100.0, 2),
          'effectiveUnitExGst', pg_catalog.round(v_effective_unit_ex_paise::numeric / 100.0, 2),
          'effectiveUnitPrice', pg_catalog.round(v_effective_unit_incl_paise::numeric / 100.0, 2)
        ),
        'design', v_design_snapshot
      )
    );

    v_prepared_items := v_prepared_items || pg_catalog.jsonb_build_array(v_prep);
  END LOOP;

  -- 7. Compute canonical SHA-256 request fingerprint and enforce idempotency under advisory lock
  v_request_fingerprint := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'items', v_canonical_items,
          'shippingAddress', v_clean_shipping_address,
          'notes', COALESCE(v_clean_notes, '')
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_user_id::text),
    pg_catalog.hashtext(v_clean_idempotency_key)
  );

  SELECT id, order_number, total_amount, status, payment_status, created_at, request_fingerprint
  INTO v_existing_order
  FROM public.orders
  WHERE user_id = v_user_id
    AND idempotency_key = v_clean_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_order.request_fingerprint IS DISTINCT FROM v_request_fingerprint THEN
      RAISE EXCEPTION 'Idempotency key has already been used for a different order request.' USING ERRCODE = '23505';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'order_id', v_existing_order.id,
      'order_number', v_existing_order.order_number,
      'total_amount', v_existing_order.total_amount,
      'status', v_existing_order.status,
      'payment_status', v_existing_order.payment_status,
      'created_at', v_existing_order.created_at,
      'already_existed', true
    );
  END IF;

  -- 8. Order-level 18% GST & total (subtotal + tax_total = total_amount to the paisa)
  v_order_tax_paise := pg_catalog.floor(((v_order_subtotal_paise::numeric * 1800.0) / 10000.0) + 0.5)::bigint;
  v_order_total_paise := v_order_subtotal_paise + v_order_tax_paise;

  -- 9. Generate unique order number safely (guarded against pre-existing numbers)
  LOOP
    v_seq_val := pg_catalog.nextval('public.order_number_seq');
    v_order_number := 'DH-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-' || pg_catalog.lpad(v_seq_val::text, 4, '0');
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.orders o WHERE o.order_number = v_order_number
    );
    v_retry_count := v_retry_count + 1;
    IF v_retry_count > 100 THEN
      RAISE EXCEPTION 'Unable to allocate unique order number.' USING ERRCODE = '55000';
    END IF;
  END LOOP;

  -- 10. Insert order, order_items, and production_jobs atomically
  INSERT INTO public.orders (
    user_id,
    order_number,
    currency,
    subtotal,
    discount_total,
    tax_label,
    tax_rate,
    tax_total,
    total_amount,
    status,
    payment_status,
    shipping_address,
    notes,
    idempotency_key,
    request_fingerprint
  )
  VALUES (
    v_user_id,
    v_order_number,
    'INR',
    pg_catalog.round(v_order_subtotal_paise::numeric / 100.0, 2),
    pg_catalog.round(v_order_discount_paise::numeric / 100.0, 2),
    'GST',
    v_tax_rate,
    pg_catalog.round(v_order_tax_paise::numeric / 100.0, 2),
    pg_catalog.round(v_order_total_paise::numeric / 100.0, 2),
    'order',
    'unpaid',
    v_clean_shipping_address,
    v_clean_notes,
    v_clean_idempotency_key,
    v_request_fingerprint
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (
    order_id,
    product_id,
    design_id,
    quantity,
    configuration,
    unit_price,
    discount_percent,
    line_total,
    product_snapshot
  )
  SELECT
    v_order_id,
    (t.elem->>'product_id')::uuid,
    NULLIF(t.elem->>'design_id', '')::uuid,
    (t.elem->>'quantity')::integer,
    t.elem->'configuration',
    (t.elem->>'unit_price')::numeric,
    (t.elem->>'discount_percent')::numeric,
    (t.elem->>'line_total')::numeric,
    t.elem->'product_snapshot'
  FROM pg_catalog.jsonb_array_elements(v_prepared_items) AS t(elem);

  INSERT INTO public.production_jobs (
    order_id,
    production_status,
    files_unlocked
  )
  VALUES (
    v_order_id,
    'artwork',
    false
  );

  RETURN pg_catalog.jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'total_amount', pg_catalog.round(v_order_total_paise::numeric / 100.0, 2),
    'status', 'order',
    'payment_status', 'unpaid',
    'already_existed', false
  );
END;
$$;

-- Restrict RPC execution strictly to authenticated users
REVOKE ALL ON FUNCTION public.create_customer_order(jsonb, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_customer_order(jsonb, jsonb, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Minimum PostgreSQL table grants for Phase 6 customer reads (still gated by RLS)
--    Customers get SELECT ONLY on orders, order_items, and proofs.
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.orders, public.order_items, public.proofs TO authenticated;
