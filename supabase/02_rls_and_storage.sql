-- ============================================================================
-- Digital Heroes — Phase 3, Script 2 of 3: 02_rls_and_storage.sql
-- Purpose: Configure helper function public.is_admin(), Row Level Security (RLS)
--          policies on all 11 tables, and 3 private Supabase Storage buckets.
--
-- Security model (important for interviews):
--   1. public.is_admin() uses SECURITY DEFINER to check profiles.role without
--      causing infinite RLS recursion when a policy on `profiles` checks itself.
--   2. Customers CANNOT directly INSERT or UPDATE `orders`, `order_items`,
--      `payments`, or `proofs` from the browser. Those writes happen strictly
--      through server-side API routes that recalculate prices, verify ownership,
--      and validate proof approval gates.
--   3. Customers have ZERO access to `production_jobs`, `production_files`,
--      `csv_jobs`, and the `production-files` storage bucket.
--   4. All 3 storage buckets are private (public = false). Files are served via
--      ownership-checked policies and short-lived signed URLs.
--
-- Run order: 1st -> 01_migration.sql
--            2nd -> 02_rls_and_storage.sql
--            3rd -> 03_seed.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper: safe admin role check for RLS policies
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. Ensure RLS is enabled on ALL 11 tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_rules    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.designs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proofs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_jobs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.csv_jobs         ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. `profiles` policies
--    - Customers read & update only their own row (role locked by trigger too)
--    - Admins read & update all rows
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (
    id = auth.uid() OR public.is_admin()
  )
  WITH CHECK (
    id = auth.uid() OR public.is_admin()
  );

-- ----------------------------------------------------------------------------
-- 4. `products` policies
--    - Public visitors & customers can read active products only
--    - Admins manage all products
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "products_select_active" ON public.products;
CREATE POLICY "products_select_active"
  ON public.products FOR SELECT
  TO anon, authenticated
  USING (is_active = true OR public.is_admin());

DROP POLICY IF EXISTS "products_admin_all" ON public.products;
CREATE POLICY "products_admin_all"
  ON public.products FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. `pricing_rules` policies
--    - Public visitors & customers can read volume discount rules
--    - Admins manage pricing rules
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "pricing_rules_select_all" ON public.pricing_rules;
CREATE POLICY "pricing_rules_select_all"
  ON public.pricing_rules FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "pricing_rules_admin_all" ON public.pricing_rules;
CREATE POLICY "pricing_rules_admin_all"
  ON public.pricing_rules FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 6. `designs` policies
--    - Customers can CRUD only their own saved designs
--    - Admins can read all designs (to prepare proofs & production files)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "designs_select_own_or_admin" ON public.designs;
CREATE POLICY "designs_select_own_or_admin"
  ON public.designs FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "designs_insert_own" ON public.designs;
CREATE POLICY "designs_insert_own"
  ON public.designs FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "designs_update_own" ON public.designs;
CREATE POLICY "designs_update_own"
  ON public.designs FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "designs_delete_own" ON public.designs;
CREATE POLICY "designs_delete_own"
  ON public.designs FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 7. `orders` policies
--    - Customers can ONLY read their own orders.
--    - NO direct customer INSERT/UPDATE/DELETE policy! Orders must be created
--      by server-side API routes that recalculate prices, discounts, and GST.
--    - Admins have full access.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "orders_select_own_or_admin" ON public.orders;
CREATE POLICY "orders_select_own_or_admin"
  ON public.orders FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "orders_admin_all" ON public.orders;
CREATE POLICY "orders_admin_all"
  ON public.orders FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. `order_items` policies
--    - Customers can ONLY read items belonging to their own orders.
--    - Server-side API routes handle inserts with verified unit prices.
--    - Admins have full access.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "order_items_select_own_or_admin" ON public.order_items;
CREATE POLICY "order_items_select_own_or_admin"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id AND o.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "order_items_admin_all" ON public.order_items;
CREATE POLICY "order_items_admin_all"
  ON public.order_items FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 9. `proofs` policies
--    - Customers can read proofs belonging to their own orders.
--    - Approvals / change requests run through validated server API routes so
--      approved_by, approved_at, and production unlock flags stay tamper-proof.
--    - Admins have full access.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "proofs_select_own_or_admin" ON public.proofs;
CREATE POLICY "proofs_select_own_or_admin"
  ON public.proofs FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = proofs.order_id AND o.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "proofs_admin_all" ON public.proofs;
CREATE POLICY "proofs_admin_all"
  ON public.proofs FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 10. `payments` policies
--     - Customers can ONLY read their own payment records.
--     - Only server API routes / admins create or update payments.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "payments_select_own_or_admin" ON public.payments;
CREATE POLICY "payments_select_own_or_admin"
  ON public.payments FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "payments_admin_all" ON public.payments;
CREATE POLICY "payments_admin_all"
  ON public.payments FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 11. Internal admin-only tables: `production_jobs`, `production_files`, `csv_jobs`
--     Customers have ZERO access to these tables.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "production_jobs_admin_all" ON public.production_jobs;
CREATE POLICY "production_jobs_admin_all"
  ON public.production_jobs FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "production_files_admin_all" ON public.production_files;
CREATE POLICY "production_files_admin_all"
  ON public.production_files FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "csv_jobs_admin_all" ON public.csv_jobs;
CREATE POLICY "csv_jobs_admin_all"
  ON public.csv_jobs FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 12. Private Storage Buckets
--     Path convention:
--       customer-artwork:  {user_id}/{filename}
--       proofs:            {order_owner_user_id}/{order_id}/v{n}.{ext}
--       production-files:  {order_number}/{OrderID_ProductType_Date_Output}
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'customer-artwork',
    'customer-artwork',
    false,
    26214400, -- 25 MB
    ARRAY['image/png', 'image/jpeg', 'image/svg+xml', 'application/pdf', 'text/csv']
  ),
  (
    'proofs',
    'proofs',
    false,
    26214400, -- 25 MB
    ARRAY['image/png', 'image/jpeg', 'application/pdf']
  ),
  (
    'production-files',
    'production-files',
    false,
    52428800, -- 50 MB
    ARRAY['image/png', 'application/pdf', 'application/zip', 'text/csv']
  )
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage policies: `customer-artwork`
DROP POLICY IF EXISTS "customer_artwork_select_own_or_admin" ON storage.objects;
CREATE POLICY "customer_artwork_select_own_or_admin"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'customer-artwork'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS "customer_artwork_insert_own" ON storage.objects;
CREATE POLICY "customer_artwork_insert_own"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'customer-artwork'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "customer_artwork_update_own" ON storage.objects;
CREATE POLICY "customer_artwork_update_own"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'customer-artwork'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'customer-artwork'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "customer_artwork_delete_own_or_admin" ON storage.objects;
CREATE POLICY "customer_artwork_delete_own_or_admin"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'customer-artwork'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

-- Storage policies: `proofs`
-- Admins upload/manage proofs; customers can read only proofs under their own
-- {user_id}/{order_id}/filename path where order_id belongs to auth.uid().
DROP POLICY IF EXISTS "proofs_storage_select_own_or_admin" ON storage.objects;
CREATE POLICY "proofs_storage_select_own_or_admin"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'proofs'
    AND (
      public.is_admin()
      OR (
        (storage.foldername(name))[1] = auth.uid()::text
        AND EXISTS (
          SELECT 1
          FROM public.orders o
          WHERE o.id::text = (storage.foldername(name))[2]
            AND o.user_id = auth.uid()
        )
      )
    )
  );

DROP POLICY IF EXISTS "proofs_storage_admin_write" ON storage.objects;
CREATE POLICY "proofs_storage_admin_write"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'proofs' AND public.is_admin());

DROP POLICY IF EXISTS "proofs_storage_admin_update" ON storage.objects;
CREATE POLICY "proofs_storage_admin_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'proofs' AND public.is_admin())
  WITH CHECK (bucket_id = 'proofs' AND public.is_admin());

DROP POLICY IF EXISTS "proofs_storage_admin_delete" ON storage.objects;
CREATE POLICY "proofs_storage_admin_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'proofs' AND public.is_admin());

-- Storage policies: `production-files` (STRICTLY ADMIN ONLY)
DROP POLICY IF EXISTS "production_files_storage_admin_all" ON storage.objects;
CREATE POLICY "production_files_storage_admin_all"
  ON storage.objects FOR ALL
  TO authenticated
  USING (bucket_id = 'production-files' AND public.is_admin())
  WITH CHECK (bucket_id = 'production-files' AND public.is_admin());

-- ============================================================================
-- MANUAL ADMIN PROMOTION (Run ONLY after registering your admin account)
-- Replace the email below and run manually in the Supabase SQL Editor:
--
--   UPDATE public.profiles
--   SET role = 'admin'
--   WHERE email = 'your-admin-email@example.com';
--
-- ============================================================================
