import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FileCheck2, Layers, Package, Shield, User } from "lucide-react";
import { requireUser } from "@/lib/auth";
import SignOutButton from "@/components/auth/SignOutButton";

export const metadata = {
  title: "Customer Dashboard",
  description: "View your Digital Heroes profile, orders, saved designs, and proof approvals.",
};

async function DashboardContent() {
  // Independent server-side auth check (never relies on proxy.js alone)
  const { user, profile, supabase } = await requireUser("/dashboard");

  const [{ count: ordersCount }, { count: designsCount }, { count: proofsCount }] =
    await Promise.all([
      supabase.from("orders").select("id", { count: "exact", head: true }),
      supabase.from("designs").select("id", { count: "exact", head: true }),
      supabase.from("proofs").select("id", { count: "exact", head: true }),
    ]);

  const role = profile?.role || "customer";
  const displayName = profile?.full_name || user.email?.split("@")[0] || "Customer";

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-6 rounded-xl border border-cream-dark bg-navy p-6 text-cream sm:flex-row sm:items-center sm:p-8">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded bg-forest px-2.5 py-1 font-mono text-[11px] font-medium text-sage-soft uppercase">
              <CheckCircle2 className="h-3.5 w-3.5 text-sage" />
              Verified Session
            </span>
            <span className="rounded border border-cream/20 px-2.5 py-1 font-mono text-[11px] text-cream/80 uppercase">
              Role: {role}
            </span>
          </div>
          <h1 className="font-heading mt-3 text-2xl font-bold text-cream sm:text-3xl">
            Welcome, {displayName}
          </h1>
          <p className="mt-1 font-mono text-xs text-cream/65">{user.email}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {role === "admin" && (
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 rounded-md border border-sage/50 bg-forest px-4 py-2 text-sm font-medium text-cream transition-colors hover:bg-forest/80"
            >
              <Shield className="h-4 w-4 text-accent" />
              Admin Console
            </Link>
          )}
          <Link
            href="/products"
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
          >
            New Print Order
            <ArrowRight className="h-4 w-4" />
          </Link>
          <SignOutButton className="inline-flex items-center justify-center gap-1.5 rounded-md border border-cream/25 bg-white/5 px-4 py-2 text-sm font-medium text-cream transition-colors hover:bg-white/10" />
        </div>
      </div>

      {/* Live Account Stats (RLS-scoped to the current user) */}
      <div className="mt-8 grid gap-5 sm:grid-cols-3">
        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Your Orders</span>
            <Package className="h-4 w-4 text-accent" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{ordersCount ?? 0}</p>
          <p className="mt-1 text-xs text-muted">
            Order history, invoices &amp; reorder workflows arrive in Phase 6.
          </p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Saved Designs</span>
            <Layers className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{designsCount ?? 0}</p>
          <p className="mt-1 text-xs text-muted">
            In-browser artwork editor &amp; file uploads arrive in Phase 5.
          </p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Proof Reviews</span>
            <FileCheck2 className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{proofsCount ?? 0}</p>
          <p className="mt-1 text-xs text-muted">
            Versioned proof approvals &amp; change requests arrive in Phase 7.
          </p>
        </div>
      </div>

      {/* Account Profile Summary & Quick Start */}
      <div className="mt-8 grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-cream-dark bg-paper p-6 lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
            <User className="h-4 w-4 text-sage" />
            <h2 className="font-heading text-lg font-bold text-navy">Account Details</h2>
          </div>

          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="font-mono text-xs text-muted uppercase">Full Name</dt>
              <dd className="font-medium text-navy">{profile?.full_name || "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="font-mono text-xs text-muted uppercase">Email</dt>
              <dd className="font-mono text-xs text-ink">{user.email}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="font-mono text-xs text-muted uppercase">Account Role</dt>
              <dd className="rounded bg-sage-soft px-2 py-0.5 font-mono text-xs font-medium text-forest uppercase">
                {role}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="font-mono text-xs text-muted uppercase">Company</dt>
              <dd className="text-muted">{profile?.company_name || "Not set yet"}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-6 lg:col-span-7">
          <h2 className="font-heading text-lg font-bold text-navy">Ready to start a print job?</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Your customer session is active and protected by Supabase SSR authentication and
            Row Level Security. You can browse all six print divisions right now; dynamic product
            configuration, artwork design, and checkout will connect directly to this dashboard in
            Phases 4–7.
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/products"
              className="inline-flex items-center gap-2 rounded-md bg-navy px-4 py-2.5 text-sm font-semibold text-cream transition-colors hover:bg-navy-soft"
            >
              Explore Product Catalogue
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-md border border-cream-dark bg-cream px-4 py-2.5 text-sm font-medium text-navy transition-colors hover:bg-cream-dark/60"
            >
              Return to Storefront
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-16 text-center font-mono text-sm text-muted">
          Verifying customer session...
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
