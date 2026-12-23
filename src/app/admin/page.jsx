import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Boxes, ClipboardList, Lock, ShieldCheck, Users } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import SignOutButton from "@/components/auth/SignOutButton";
import AdminOrdersWorkspace from "@/components/admin/AdminOrdersWorkspace";

export const metadata = {
  title: "Admin Production Console",
  description: "Protected administrator dashboard for Digital Heroes print production.",
};

const PIPELINE_STAGES = ["Quote", "Order", "Artwork", "Proof", "Production", "Completed"];

async function AdminContent() {
  // Independent server-side authorization check (never relies on proxy.js alone)
  const { user, profile, supabase } = await requireAdmin("/admin");

  const [
    { count: productsCount },
    { count: customersCount },
    { count: ordersCount },
    { count: jobsCount },
    ordersListRes,
  ] = await Promise.all([
    supabase.from("products").select("id", { count: "exact", head: true }),
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "customer"),
    supabase.from("orders").select("id", { count: "exact", head: true }),
    supabase.from("production_jobs").select("id", { count: "exact", head: true }),
    supabase
      .from("orders")
      .select(
        "id, user_id, order_number, currency, total_amount, status, payment_status, created_at, profiles!orders_user_id_fkey(id, full_name, email, company_name), order_items(id, quantity), proofs(id, version, status, created_at), production_jobs(id, production_status, files_unlocked)"
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      {/* Admin Header */}
      <div className="flex flex-col justify-between gap-6 rounded-xl border border-white/10 bg-navy p-6 text-cream sm:flex-row sm:items-center sm:p-8">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded bg-accent px-2.5 py-1 font-mono text-[11px] font-semibold text-white uppercase">
              <ShieldCheck className="h-3.5 w-3.5" />
              Administrator Console
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-sage/40 bg-forest px-2.5 py-1 font-mono text-[11px] text-sage-soft">
              <Lock className="h-3 w-3" />
              Server Role Verified
            </span>
          </div>
          <h1 className="font-heading mt-3 text-2xl font-bold text-cream sm:text-3xl">
            Production Control Room
          </h1>
          <p className="mt-1 font-mono text-xs text-cream/70">
            Signed in as {profile?.full_name || "Administrator"} ({user.email})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-md border border-cream/25 bg-white/5 px-4 py-2 text-sm font-medium text-cream transition-colors hover:bg-white/10"
          >
            Customer View
          </Link>
          <SignOutButton className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover" />
        </div>
      </div>

      {/* Database Health & Operational Counts */}
      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Print Divisions</span>
            <Boxes className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{productsCount ?? 0}</p>
          <p className="mt-1 font-mono text-xs text-muted">Seeded parameter products</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Customers</span>
            <Users className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{customersCount ?? 0}</p>
          <p className="mt-1 font-mono text-xs text-muted">Registered customer accounts</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Total Orders</span>
            <ClipboardList className="h-4 w-4 text-accent" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{ordersCount ?? 0}</p>
          <p className="mt-1 font-mono text-xs text-muted">Across all 6 divisions</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Production Jobs</span>
            <Lock className="h-4 w-4 text-accent" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{jobsCount ?? 0}</p>
          <p className="mt-1 font-mono text-xs text-muted">Gated by proof approvals</p>
        </div>
      </div>

      {/* Admin Orders & Proof Queue */}
      <AdminOrdersWorkspace
        initialOrders={ordersListRes.data || []}
        loadError={
          ordersListRes.error
            ? "Unable to load administrator orders. Ensure Phases 6 & 7 SQL migrations have been executed."
            : ""
        }
      />

      {/* Pipeline Overview */}
      <div className="mt-8 rounded-xl border border-cream-dark bg-paper p-6">
        <div className="flex flex-col justify-between gap-2 border-b border-cream-dark pb-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-heading text-lg font-bold text-navy">
              Production Pipeline Stages
            </h2>
            <p className="text-sm text-muted">
              Manage customer orders, inspect private artwork, prepare and review versioned proofs,
              track customer approvals, generate production files, and process CSV variable-data
              batches. Production remains locked until the latest proof is approved.
            </p>
          </div>
          <Link
            href="/products"
            className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-navy hover:text-accent"
          >
            View Catalogue
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_STAGES.map((stage, index) => (
            <div
              key={stage}
              className="rounded-lg border border-cream-dark bg-cream/60 p-3.5"
            >
              <p className="font-mono text-[10px] text-muted">STAGE 0{index + 1}</p>
              <p className="font-heading mt-1 text-sm font-bold text-navy">{stage}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-16 text-center font-mono text-sm text-muted">
          Verifying administrator permissions...
        </div>
      }
    >
      <AdminContent />
    </Suspense>
  );
}
