import { Suspense } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  IndianRupee,
  Layers,
  Package,
  Palette,
  Shield,
  ShoppingBag,
} from "lucide-react";
import { requireUser } from "@/lib/auth";
import SignOutButton from "@/components/auth/SignOutButton";
import ProfileEditorCard from "@/components/dashboard/ProfileEditorCard";
import { formatCurrency } from "@/lib/config";
import { ORDER_STATUS_META, PAYMENT_STATUS_META } from "@/lib/orders";

export const metadata = {
  title: "Customer Dashboard",
  description: "View your Digital Heroes profile, order history, saved designs, and status updates.",
};

function formatDate(isoString) {
  if (!isoString) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(isoString));
}

async function DashboardContent() {
  // Independent server-side auth check (never relies on proxy.js alone)
  const { user, profile, supabase } = await requireUser("/dashboard");

  const [ordersRes, designsRes, proofsRes] = await Promise.all([
    supabase
      .from("orders")
      .select(
        "id, order_number, total_amount, currency, status, payment_status, created_at, order_items(id, quantity, configuration, product_snapshot)"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    supabase
      .from("designs")
      .select("id, name, source_type, configuration, updated_at, products(name, slug)")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(8),
    supabase.from("proofs").select("id", { count: "exact", head: true }),
  ]);

  const orders = ordersRes.data || [];
  const designs = designsRes.data || [];
  const proofsCount = proofsRes.count ?? 0;

  const totalOrdersCount = orders.length;
  const activeOrdersCount = orders.filter((o) => o.status !== "completed").length;
  const totalOrderValue = orders.reduce(
    (sum, order) => sum + (Number(order.total_amount) || 0),
    0
  );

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
            href="/checkout"
            className="inline-flex items-center gap-1.5 rounded-md border border-cream/25 bg-white/5 px-4 py-2 text-sm font-medium text-cream transition-colors hover:bg-white/10"
          >
            <ShoppingBag className="h-4 w-4 text-accent" />
            Order Cart
          </Link>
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

      {/* Customer KPI Cards (RLS-scoped to current user) */}
      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Total Orders</span>
            <Package className="h-4 w-4 text-accent" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{totalOrdersCount}</p>
          <p className="mt-1 font-mono text-xs text-muted">{activeOrdersCount} active in queue</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Order Value</span>
            <IndianRupee className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">
            {formatCurrency(totalOrderValue, { showDecimals: totalOrderValue > 0 })}
          </p>
          <p className="mt-1 font-mono text-xs text-muted">Verified GST-inclusive total</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Saved Designs</span>
            <Layers className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{designs.length}</p>
          <p className="mt-1 font-mono text-xs text-muted">Ready for print orders</p>
        </div>

        <div className="rounded-xl border border-cream-dark bg-paper p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs text-muted uppercase">Proof Reviews</span>
            <FileCheck2 className="h-4 w-4 text-sage" />
          </div>
          <p className="font-heading mt-3 text-3xl font-bold text-navy">{proofsCount}</p>
          <p className="mt-1 font-mono text-xs text-muted">Available in order details</p>
        </div>
      </div>

      {/* Main Content Grid: Order History + Profile & Saved Designs */}
      <div className="mt-8 grid gap-6 lg:grid-cols-12">
        {/* Order History Table / List */}
        <section className="rounded-xl border border-cream-dark bg-paper p-6 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
            <div>
              <h2 className="font-heading text-lg font-bold text-navy">Order History</h2>
              <p className="text-xs text-muted">
                Track your submitted print jobs, pricing totals, and configurations.
              </p>
            </div>
            <Link
              href="/products"
              className="font-mono text-xs font-semibold text-accent hover:underline"
            >
              + Place New Order
            </Link>
          </div>

          {ordersRes.error ? (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              Unable to load orders right now. If Phase 6 SQL migration (
              <code>04_phase6_orders.sql</code>) has not been executed yet, apply it in Supabase
              SQL Editor first.
            </div>
          ) : orders.length === 0 ? (
            <div className="py-12 text-center">
              <Package className="mx-auto h-10 w-10 text-muted/50" />
              <h3 className="font-heading mt-3 text-base font-bold text-navy">
                No orders submitted yet
              </h3>
              <p className="mx-auto mt-1 max-w-sm text-xs text-muted">
                Configure any print division, design your artwork, and submit your first order from
                checkout.
              </p>
              <Link
                href="/products"
                className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-navy px-4 py-2 text-xs font-semibold text-cream hover:bg-navy-soft"
              >
                Configure a Product
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-cream-dark">
              {orders.map((order) => {
                const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.order;
                const paymentMeta =
                  PAYMENT_STATUS_META[order.payment_status] || PAYMENT_STATUS_META.unpaid;
                const itemList = Array.isArray(order.order_items) ? order.order_items : [];
                const firstItem = itemList[0];
                const itemSummary = firstItem
                  ? `${firstItem.configuration?.productName || firstItem.product_snapshot?.name || "Print Item"} (${firstItem.quantity} qty)${
                      itemList.length > 1 ? ` + ${itemList.length - 1} more` : ""
                    }`
                  : "Print order";

                return (
                  <div
                    key={order.id}
                    className="flex flex-col justify-between gap-4 py-4 first:pt-2 last:pb-0 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/dashboard/orders/${order.id}`}
                          className="font-mono text-sm font-bold text-navy hover:text-accent"
                        >
                          {order.order_number || order.id.slice(0, 8)}
                        </Link>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium ${paymentMeta.badgeClass}`}
                        >
                          {paymentMeta.shortLabel}
                        </span>
                      </div>
                      <p className="text-sm text-ink">{itemSummary}</p>
                      <p className="font-mono text-[11px] text-muted">
                        Placed {formatDate(order.created_at)}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="text-left sm:text-right">
                        <p className="font-mono text-base font-bold text-navy">
                          {formatCurrency(order.total_amount, { showDecimals: true })}
                        </p>
                        <p className="font-mono text-[10px] text-muted">incl. GST</p>
                      </div>
                      <Link
                        href={`/dashboard/orders/${order.id}`}
                        className="inline-flex items-center gap-1 rounded-md border border-navy/20 bg-cream px-3 py-1.5 font-mono text-xs font-semibold text-navy transition-colors hover:border-navy/40 hover:bg-cream-dark/50"
                      >
                        Details
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Sidebar: Editable Account Summary & Saved Designs */}
        <aside className="space-y-6 lg:col-span-4">
          <ProfileEditorCard initialProfile={profile} userEmail={user.email} role={role} />

          <div className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center justify-between border-b border-cream-dark pb-4">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-accent" />
                <h2 className="font-heading text-base font-bold text-navy">Saved Designs</h2>
              </div>
              <Link
                href="/designer"
                className="font-mono text-xs font-semibold text-navy hover:text-accent"
              >
                Open Studio
              </Link>
            </div>

            {designs.length === 0 ? (
              <p className="mt-4 text-xs leading-relaxed text-muted">
                No saved designs yet. Open the{" "}
                <Link href="/designer" className="font-semibold text-navy underline">
                  Artwork Designer
                </Link>{" "}
                to save artwork for your orders.
              </p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {designs.map((design) => (
                  <li
                    key={design.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-cream-dark bg-cream/50 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-navy">{design.name}</p>
                      <p className="font-mono text-[10px] text-muted">
                        {design.products?.name || design.configuration?.productName || "Print"} ·{" "}
                        {design.source_type === "upload" ? "Uploaded" : "Canvas"}
                      </p>
                    </div>
                    <Link
                      href={`/designer?designId=${design.id}`}
                      className="shrink-0 font-mono text-[11px] font-semibold text-accent hover:underline"
                    >
                      Open →
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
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
