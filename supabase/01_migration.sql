-- ============================================================================
-- Digital Heroes — Phase 3, Script 1 of 3: 01_migration.sql
-- Purpose: Safely extend the 8 existing tables, create 3 missing tables,
--          add constraints, indexes, helper functions, and triggers.
--
-- Safety guarantees:
--   - NO DROP TABLE, NO TRUNCATE, NO destructive column removals/renames.
--   - Every statement is idempotent (safe to re-run multiple times).
--   - Preserves all existing columns, primary keys, and foreign keys.
--   - Baseline assumption: CREATE TABLE IF NOT EXISTS and ADD COLUMN IF NOT EXISTS
--     assume the inspected 8-table baseline schema (designs, order_items, orders,
--     pricing_rules, production_jobs, products, profiles, proofs). They do NOT
--     automatically alter or repair an already-existing table/column whose type,
--     nullability, default, or foreign key differs from this migration.
--
-- Run order: 1st -> 01_migration.sql
--            2nd -> 02_rls_and_storage.sql
--            3rd -> 03_seed.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper: keep updated_at timestamps accurate automatically
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Extend existing `profiles` table
--    Existing columns: id (PK & FK -> auth.users), full_name, email, role, created_at
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS company_name text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS shipping_address jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Extend existing `products` table (parameter-driven, no SKU per size)
--    Existing columns: id, name, slug (UNIQUE), category, description, base_price, is_active, created_at
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS division_code text,
  ADD COLUMN IF NOT EXISTS tagline text,
  ADD COLUMN IF NOT EXISTS price_per_sq_cm numeric(10, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS setup_fee numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS default_width_mm integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS default_height_mm integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS min_width_mm integer NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS max_width_mm integer NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS min_height_mm integer NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS max_height_mm integer NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS default_bleed_mm numeric(5, 2) NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS default_dpi integer NOT NULL DEFAULT 300,
  ADD COLUMN IF NOT EXISTS turnaround text,
  ADD COLUMN IF NOT EXISTS materials jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS orientations jsonb NOT NULL DEFAULT '["Landscape","Portrait"]'::jsonb,
  ADD COLUMN IF NOT EXISTS print_area_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS highlights jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Extend existing `pricing_rules` table (volume discount tiers)
--    Existing columns: id, product_id (FK -> products), quantity_floor, discount_percent
--    Unique index ensures re-running seed.sql never creates duplicate tiers.
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_rules_product_qty_unique
  ON public.pricing_rules (product_id, quantity_floor);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pricing_rules_discount_range_check'
      AND conrelid = 'public.pricing_rules'::regclass
  ) THEN
    ALTER TABLE public.pricing_rules
      ADD CONSTRAINT pricing_rules_discount_range_check
      CHECK (discount_percent >= 0 AND discount_percent <= 90);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pricing_rules_quantity_floor_check'
      AND conrelid = 'public.pricing_rules'::regclass
  ) THEN
    ALTER TABLE public.pricing_rules
      ADD CONSTRAINT pricing_rules_quantity_floor_check
      CHECK (quantity_floor >= 1);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Extend existing `designs` table (saved artwork + config snapshots)
--    Existing columns: id, user_id (FK -> profiles), product_id (FK -> products), name, canvas_data, created_at
-- ----------------------------------------------------------------------------
ALTER TABLE public.designs
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'canvas',
  ADD COLUMN IF NOT EXISTS configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS uploaded_file_path text,
  ADD COLUMN IF NOT EXISTS uploaded_file_type text,
  ADD COLUMN IF NOT EXISTS preview_url text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'designs_source_type_check'
      AND conrelid = 'public.designs'::regclass
  ) THEN
    ALTER TABLE public.designs
      ADD CONSTRAINT designs_source_type_check
      CHECK (source_type IN ('canvas', 'upload'));
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_designs_updated_at ON public.designs;
CREATE TRIGGER trg_designs_updated_at
  BEFORE UPDATE ON public.designs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Extend existing `orders` table (Xero-ready structure + pipeline status)
--    Existing columns: id, user_id (FK -> profiles), total_amount, status, created_at
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_number text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS subtotal numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_total numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_label text NOT NULL DEFAULT 'GST',
  ADD COLUMN IF NOT EXISTS tax_rate numeric(6, 4) NOT NULL DEFAULT 0.18,
  ADD COLUMN IF NOT EXISTS tax_total numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS shipping_address jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS external_accounting_ref text,
  ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_number_unique
  ON public.orders (order_number)
  WHERE order_number IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_status_pipeline_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_status_pipeline_check
      CHECK (status IN ('quote', 'order', 'artwork', 'proof', 'production', 'completed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_payment_status_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_payment_status_check
      CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'demo_paid', 'refunded', 'failed'));
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Extend existing `order_items` table
--    Existing columns: id, order_id (FK -> orders), product_id (FK -> products),
--                      quantity, configuration, unit_price
-- ----------------------------------------------------------------------------
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS design_id uuid REFERENCES public.designs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS discount_percent numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS line_total numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'order_items_quantity_check'
      AND conrelid = 'public.order_items'::regclass
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_quantity_check
      CHECK (quantity >= 1);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Extend existing `proofs` table (versioned proofs + approval audit log)
--    Existing columns: id, order_id (FK -> orders), version, file_url, status, approved_at, created_at
-- ----------------------------------------------------------------------------
ALTER TABLE public.proofs
  ADD COLUMN IF NOT EXISTS order_item_id uuid REFERENCES public.order_items(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS customer_feedback text,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'proofs_status_check'
      AND conrelid = 'public.proofs'::regclass
  ) THEN
    ALTER TABLE public.proofs
      ADD CONSTRAINT proofs_status_check
      CHECK (status IN ('pending', 'approved', 'changes_requested'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_proofs_order_version_unique
  ON public.proofs (order_id, version)
  WHERE order_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 9. Extend existing `production_jobs` table (approval gate + admin tracking)
--    Existing columns: id, order_id (FK -> orders, UNIQUE), production_status, created_at
--
--    PRODUCTION APPROVAL GATE (enforced server-side in Phases 7–8):
--      Before setting `files_unlocked = true` or generating/downloading final
--      print-ready files, the backend MUST verify that:
--        1. `approved_proof_id` exists in `public.proofs`,
--        2. that proof's `order_id` matches `production_jobs.order_id`, AND
--        3. that proof's `status` is `'approved'` (with `approved_by` and
--           `approved_at` recorded).
--      A simple foreign key alone cannot enforce cross-table ownership or
--      approved status, so the server API validates both conditions explicitly.
-- ----------------------------------------------------------------------------
ALTER TABLE public.production_jobs
  ADD COLUMN IF NOT EXISTS files_unlocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_proof_id uuid REFERENCES public.proofs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'production_jobs_status_check'
      AND conrelid = 'public.production_jobs'::regclass
  ) THEN
    ALTER TABLE public.production_jobs
      ADD CONSTRAINT production_jobs_status_check
      CHECK (production_status IN ('artwork', 'proof', 'production', 'completed'));
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_production_jobs_updated_at ON public.production_jobs;
CREATE TRIGGER trg_production_jobs_updated_at
  BEFORE UPDATE ON public.production_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Create missing table: `payments`
--     Tracks Stripe test transactions OR clearly flagged Demo Checkout records.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'demo' CHECK (provider IN ('stripe', 'demo')),
  provider_ref text,
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'refunded')),
  is_demo boolean NOT NULL DEFAULT false,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 11. Create missing table: `production_files`
--     Stores metadata for server-generated print-ready PDF/PNG/CSV outputs.
--     Naming convention: OrderID_ProductType_Date_Output
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid REFERENCES public.order_items(id) ON DELETE SET NULL,
  proof_id uuid REFERENCES public.proofs(id) ON DELETE SET NULL,
  file_type text NOT NULL CHECK (file_type IN ('pdf', 'png', 'csv_row_pdf', 'csv_row_png')),
  file_name text NOT NULL,
  storage_path text NOT NULL,
  width_mm numeric(8, 2),
  height_mm numeric(8, 2),
  bleed_mm numeric(5, 2),
  dpi integer,
  generated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 12. Create missing table: `csv_jobs`
--     Tracks variable-data CSV merge batches for race numbers and bulk runs.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.csv_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id uuid REFERENCES public.order_items(id) ON DELETE SET NULL,
  uploaded_csv_path text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  processed_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'processing', 'completed', 'failed')),
  field_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_csv_jobs_updated_at ON public.csv_jobs;
CREATE TRIGGER trg_csv_jobs_updated_at
  BEFORE UPDATE ON public.csv_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 13. Indexes for fast dashboard filtering and joins
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_designs_user_id ON public.designs (user_id);
CREATE INDEX IF NOT EXISTS idx_designs_product_id ON public.designs (product_id);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders (status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items (product_id);
CREATE INDEX IF NOT EXISTS idx_proofs_order_id ON public.proofs (order_id);
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON public.payments (order_id);
CREATE INDEX IF NOT EXISTS idx_payments_user_id ON public.payments (user_id);
CREATE INDEX IF NOT EXISTS idx_production_files_order_id ON public.production_files (order_id);
CREATE INDEX IF NOT EXISTS idx_csv_jobs_order_id ON public.csv_jobs (order_id);

-- ----------------------------------------------------------------------------
-- 14. Auto-create a `profiles` row whenever a user registers in auth.users
--     SECURITY: ALWAYS forces role = 'customer'. Any role sent in signup
--     metadata from the frontend is intentionally ignored.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''),
    'customer'
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 15. Prevent role self-escalation
--     Even if a customer sends a direct API update trying to set role='admin',
--     this database trigger blocks it. Manual SQL Editor updates (where no
--     anon/authenticated JWT role is present) still work for promoting an admin.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF COALESCE(auth.role(), '') IN ('anon', 'authenticated')
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles
         WHERE id = auth.uid() AND role = 'admin'
       ) THEN
      RAISE EXCEPTION 'Permission denied: only administrators can change user roles.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_prevent_role_escalation ON public.profiles;
CREATE TRIGGER trg_profiles_prevent_role_escalation
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_role_escalation();
