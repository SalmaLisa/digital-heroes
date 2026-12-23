# Digital Heroes — Custom Web-to-Print Platform

A full-stack web-to-print storefront, browser artwork designer, pre-press proof approval system, and server-side print production platform built for **Digital Heroes** using **Next.js (App Router)**, **React**, **Tailwind CSS**, and **Supabase**.

Customers configure dynamic print specifications with live volume-discount and GST calculation, create constrained artwork or upload private print files, place verified orders, review versioned proofs, download PDF invoices, and reorder past jobs in one click. Administrators manage orders, prepare clean full-bleed pre-press proofs, upload versioned proof files, generate press-ready PDF/PNG outputs behind a strict approval gate, and process CSV variable-data merge batches.

---

## Six Print Divisions

All products use a parameter-driven catalogue (`products` + `pricing_rules` tables) rather than separate SKUs per size:

1. **Labels & Stickers** (`labels-stickers`) — Custom dimensions, vinyl/film/paper materials, roll or sheet specs.
2. **Race & Event Numbers** (`race-event-numbers`) — Tear-proof Tyvek bibs with CSV variable-data numbering support.
3. **MTB Boards** (`mtb-boards`) — Mountain bike handlebar number plates.
4. **Stamps** (`stamps`) — Custom rubber and self-inking stamps.
5. **Trophies** (`trophies`) — Engraved and printed awards.
6. **Laser-Cut Work** (`laser-cut-work`) — Custom acrylic, wood, and anodized laser-cut parts.

---

## Technology Stack & Architecture Overview

- **Frontend:** Next.js `16.5.3` (App Router, Cache Components & Partial Prefetching enabled), React `19.3.1`, Tailwind CSS `4.3.3`, Lucide icons, `Fabric.js` `7.4.0` (browser artwork editor).
- **Backend & Server Processing:** Next.js Route Handlers (`src/app/api/**`), `Sharp` `0.35.6` (server-side raster resizing, EXIF normalization, bleed edge extension, PNG output), `pdf-lib` `1.17.1` (PDF `MediaBox`/`BleedBox`/`TrimBox` production files & customer PDF invoices), `PapaParse` `5.7.2` (CSV batch parsing & validation).
- **Database, Auth & Storage:** Supabase (`@supabase/ssr` `0.12.7`, `@supabase/supabase-js` `2.121.0`) with PostgreSQL Row Level Security (RLS), `SECURITY DEFINER` RPCs, and three private storage buckets (`customer-artwork`, `proofs`, `production-files`).

### Key Server Modules
- [src/lib/pricing.js](src/lib/pricing.js) — Centralized server-side integer-paise pricing calculator (`base_price`, `area_cm2 * price_per_sq_cm`, material multipliers, `setup_fee`, `pricing_rules` volume discounts, `18% GST`).
- [src/lib/auth.js](src/lib/auth.js) — Server verification (`supabase.auth.getUser()`), `getCurrentUser()`, `requireUser()`, `requireAdmin()`, `requireApiUser()`, `requireApiAdmin()`.
- [src/lib/orders.js](src/lib/orders.js) & [src/lib/checkout-prefill.js](src/lib/checkout-prefill.js) — Strict checkout sanitization and safe non-destructive profile prefill/country handling.
- [src/lib/prepress.js](src/lib/prepress.js) — Admin pre-press layout diagnostics (`trim_extend_bleed`, `cover_crop`, `contain_pad`), aspect/DPI warnings, and clean full-bleed proof preparation reusing `computeProductionPrintSpecs()`.
- [src/lib/production.js](src/lib/production.js) & [src/lib/approval-gate.js](src/lib/approval-gate.js) — Server-side production PDF/PNG generation (`OrderID_ProductType_Date_Output`) gated strictly behind customer approval of the latest proof version.
- [src/lib/csv-merge.js](src/lib/csv-merge.js) — CSV sanitization (formula-injection neutralization), placeholder mapping validation, shrink-to-fit (`fitTextToPlaceholder`), and horizontal tracking compression.
- [src/lib/invoice.js](src/lib/invoice.js) & [src/lib/reorder.js](src/lib/reorder.js) — Persisted-snapshot PDF invoice builder and configuration-validated reorder builder (discards historical prices).

---

## Local Installation & Startup

```bash
npm install
cp .env.example .env.local
# Populate NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local
npm run dev
```

Open `http://localhost:3000`.

---

## Environment Variables

See [`.env.example`](file:///e:/digital-heroes/.env.example) for safe placeholders:

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Base Supabase project URL (`https://<project-ref>.supabase.co`, without `/rest/v1` or `/auth/v1`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public Supabase anonymous/publishable key used with SSR cookies + RLS. |
| `NEXT_PUBLIC_CURRENCY_CODE` | No | Display/order currency code (defaults to `INR`). |
| `NEXT_PUBLIC_CURRENCY_SYMBOL` | No | Currency symbol (defaults to `₹`). |
| `NEXT_PUBLIC_LOCALE` | No | Formatting locale (defaults to `en-IN`). |
| `NEXT_PUBLIC_TAX_LABEL` | No | Tax label shown in UI and invoices (defaults to `GST`). |
| `NEXT_PUBLIC_TAX_RATE` | No | Decimal tax rate (defaults to `0.18` for 18% GST). |

No Supabase service-role key is required or used in frontend or API route code; privileged workflows run through authenticated SSR sessions and audited PostgreSQL `SECURITY DEFINER` RPCs.

---

## Supabase Setup & Auth Redirect Configuration

1. Create a new Supabase project.
2. In **Authentication → URL Configuration**:
   - Set **Site URL** to your application origin (e.g., `http://localhost:3000` locally or your Vercel URL in production).
   - Add `<your-origin>/auth/callback` to **Redirect URLs** so email confirmation and PKCE callbacks succeed.
3. Run all SQL scripts manually in the **Supabase SQL Editor** in exact order (below).

### SQL Migration Execution Order (`supabase/`)

Run these scripts sequentially in the Supabase SQL Editor (all are written to be idempotent):

1. [`supabase/01_migration.sql`](file:///e:/digital-heroes/supabase/01_migration.sql) — Extends core tables (`profiles`, `products`, `pricing_rules`, `designs`, `orders`, `order_items`, `proofs`, `production_jobs`), creates `payments`, `production_files`, and `csv_jobs`, and installs `handle_new_user()` and `prevent_role_escalation()`.
2. [`supabase/02_rls_and_storage.sql`](file:///e:/digital-heroes/supabase/02_rls_and_storage.sql) — Creates `public.is_admin()`, enables RLS across all 11 tables, creates policies, and provisions 3 private storage buckets (`customer-artwork`, `proofs`, `production-files`).
3. [`supabase/03_seed.sql`](file:///e:/digital-heroes/supabase/03_seed.sql) — Seeds the 6 parameter-driven product divisions (`products`) and 30 volume discount tiers (`pricing_rules`).
4. [`supabase/04_phase6_orders.sql`](file:///e:/digital-heroes/supabase/04_phase6_orders.sql) — Adds order idempotency/request fingerprinting, reconciled `order_number_seq`, and `create_customer_order` RPC with DB-level validation & pricing verification.
5. [`supabase/05_phase7_proofs.sql`](file:///e:/digital-heroes/supabase/05_phase7_proofs.sql) — Adds `admin_create_proof`, `admin_update_order_status` (enforcing latest-proof approval gate), and `customer_respond_to_proof` RPCs.
6. [`supabase/06_phase8_production.sql`](file:///e:/digital-heroes/supabase/06_phase8_production.sql) — Adds concurrency-safe order locking and `admin_record_production_file`, `admin_create_csv_job`, and `admin_finalize_csv_job` RPCs.

---

## Customer & Admin Roles

- **Customer (`role = 'customer'`):** All public signups at `/register` receive `'customer'` via `handle_new_user()` regardless of request metadata, and `prevent_role_escalation()` blocks client-side role updates. Customers can configure prints, design/upload private artwork, submit orders, edit their profile/default shipping address, download PDF invoices, review/approve/reject proofs on their own orders, and reorder past jobs.
- **Administrator (`role = 'admin'`):** Must be promoted manually in the Supabase SQL Editor after account registration (see the commented SQL snippet at the bottom of `supabase/02_rls_and_storage.sql`):
  ```sql
  UPDATE public.profiles
  SET role = 'admin'
  WHERE email = 'your-admin-email@example.com';
  ```
  Admins access `/admin` and `/admin/orders/[id]` to inspect customer artwork, prepare and preview clean pre-press proofs, upload versioned proofs, advance pipeline status behind the approval gate, generate/download high-resolution PDF/PNG production files, and run CSV variable-data merge jobs.

---

## Verification Commands

```bash
# Run all automated unit & integration tests (Node built-in test runner)
node --test tests/phase9-1.test.mjs tests/phase9-2.test.mjs tests/phase9-3.test.mjs tests/phase10-prepress.test.mjs

# Run ESLint
npm run lint

# Build for production
npm run build
```

---

## Application & API Route Overview

### Key Pages
- `/` — Storefront hero, 6 product divisions, featured work gallery, workflow overview.
- `/products`, `/products/[slug]` — Six-division catalogue and live parameter configurator.
- `/designer` — Constrained Fabric.js artwork editor, private file upload, design persistence.
- `/checkout` — Cart review, ex-GST line subtotals + order-level GST, profile prefill, verified order creation.
- `/dashboard`, `/dashboard/orders/[id]` — Customer profile editor, saved designs, order history, PDF invoice download, proof review/approval, one-click reorder.
- `/admin`, `/admin/orders/[id]` — Admin queue with search/status filter, artwork inspection, pre-press proof prep, proof upload/history, pipeline status gate, production PDF/PNG engine, CSV batch merge.
- `/login`, `/register`, `/auth/callback` — Authentication routes.

### Key API Routes
- Pricing & Cart: `POST /api/pricing/calculate`, `POST /api/cart/quote`
- Designs & Private Artwork: `GET/POST /api/designs`, `GET/PATCH/DELETE /api/designs/[id]`, `POST /api/artwork/upload`, `GET /api/artwork/signed-url`
- Profile & Auth: `GET/PATCH /api/profile`, `POST /api/auth/logout`
- Orders, Invoices, Reorder & Customer Proofs: `GET/POST /api/orders`, `GET/PATCH /api/orders/[id]`, `GET /api/orders/[id]/invoice`, `POST /api/orders/[id]/reorder`, `GET /api/proofs/[id]/file`, `POST /api/proofs/[id]/respond`
- Admin Operations: `GET /api/admin/orders`, `GET /api/admin/orders/[id]`, `POST /api/admin/orders/[id]/prepress`, `POST /api/admin/orders/[id]/proofs`, `POST /api/admin/orders/[id]/production`, `POST /api/admin/orders/[id]/csv`, `GET /api/admin/production-files/[id]`

---

## Implementation & Verification Status

- **Implemented and manually browser-verified earlier:** Public storefront and 6 product divisions, parameter configurator and server pricing/discounts/GST, signup/login/callback, private artwork upload & preview fixes, order submission (`DH-2026-1001`), customer dashboard order & invoice display, and one-click reorder cart loading.
- **Implemented and verified via automated tests + Next.js production build (not yet walked through end-to-end in a live browser):** Phase 9.3 checkout soft-navigation profile sync & ex-GST line pricing display, Admin Pre-Press Proof Preparation (`/api/admin/orders/[id]/prepress`), admin proof upload & version history UI, customer proof approval/revision RPC flow, server production PDF/PNG generation & download, and CSV variable-data merge + shrink-to-fit.
- **Security Controls Verified in Code & SQL:** RLS enabled across all 11 tables; all 3 storage buckets private (`public = false`); `getUser()` SSR auth on pages and APIs; strict server-side pricing recalculation rejecting client totals/discounts/tax fields; idempotency + payload fingerprinting on order creation; latest-proof approval gate enforced inside PostgreSQL before production files or completed stages unlock.

---

## Current Limitations

- **Payment Gateway Not Configured:** Checkout operates in verified order-submission mode (`payment_status = 'unpaid'`). No Stripe keys or payment collection flow is active.
- **Automated Email Delivery Not Configured:** Order updates, proof uploads, approvals, and completions appear in the customer/admin web dashboards; no external email provider (e.g., Resend/Postmark/SendGrid) is integrated.
- **Partial Admin Reporting & User Management UI:** `/admin` provides order search (order #, customer name, email, company), status filters, and summary counts, but does not include date-range/product-type filters, revenue analytics charts, an archived-orders UI view (`orders.is_archived`), or an admin UI for promoting/managing users.
- **File Format Constraints:** `.ai` uploads are rejected with guidance to export PDF/SVG/PNG; admin raster pre-press prep accepts PNG and JPEG uploads; production PNG generation from PDF proofs is skipped cleanly (PDF vector output still succeeds) because no Poppler/Ghostscript binary runs in Node; raster outputs cap at `4800 px` max edge.
