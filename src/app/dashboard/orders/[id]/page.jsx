import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Layers,
  MapPin,
  Package,
  Palette,
  Receipt,
} from "lucide-react";
import { requireUser } from "@/lib/auth";
import { formatCurrency } from "@/lib/config";
import { resolveOrderInvoiceSummary } from "@/lib/invoice";
import {
  ORDER_PIPELINE_STAGES,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from "@/lib/orders";
import CustomerProofReviewSection from "@/components/orders/CustomerProofReviewSection";
import ReorderOrderButton from "@/components/orders/ReorderOrderButton";

export const metadata = {
  title: "Order Details",
  description: "View full configuration, pricing breakdown, delivery details, and status for your order.",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function formatDateTime(isoString) {
  if (!isoString) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(isoString));
}

async function OrderDetailContent({ params }) {
  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    notFound();
  }

  const { user, profile, supabase } = await requireUser(`/dashboard/orders/${id}`);

  // Enforce strict ownership in the query alongside Supabase RLS (IDOR protection)
  const { data: order, error } = await supabase
    .from("orders")
    .select(
      "id, user_id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, shipping_address, notes, created_at, order_items(id, product_id, design_id, quantity, unit_price, discount_percent, line_total, configuration, product_snapshot, designs(id, name, source_type, preview_url)), proofs(id, order_item_id, version, status, customer_feedback, approved_at, approved_by, notes, created_at)"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !order) {
    notFound();
  }

  const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.order;
  const paymentMeta =
    PAYMENT_STATUS_META[order.payment_status] || PAYMENT_STATUS_META.unpaid;
  const currentStageIdx = ORDER_PIPELINE_STAGES.indexOf(order.status);

  const items = Array.isArray(order.order_items) ? order.order_items : [];
  const addrBundle = order.shipping_address || {};
  const contact = addrBundle.contact || {};
  const shipping = addrBundle.shipping || {};
  const billing = addrBundle.billing || {};
  const taxLabel = order.tax_label || "GST";
  const pricingSummary = resolveOrderInvoiceSummary(order);
  const taxPercent = pricingSummary.taxPercent;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1.5 font-mono text-xs text-muted hover:text-navy"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Customer Dashboard
      </Link>

      {/* Order Header */}
      <div className="mt-4 flex flex-col justify-between gap-4 rounded-xl border border-cream-dark bg-navy p-6 text-cream sm:flex-row sm:items-center sm:p-8">
        <div>
          <p className="font-mono text-xs text-sage uppercase">Customer Order Record</p>
          <h1 className="font-heading mt-1 text-2xl font-bold text-cream sm:text-3xl">
            {order.order_number || `Order ${order.id.slice(0, 8)}`}
          </h1>
          <p className="mt-1 font-mono text-xs text-cream/70">
            Placed on {formatDateTime(order.created_at)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`rounded-md px-3 py-1.5 font-mono text-xs font-semibold ${statusMeta.badgeClass}`}
          >
            {statusMeta.label}
          </span>
          <span
            className={`rounded-md px-3 py-1.5 font-mono text-xs font-medium ${paymentMeta.badgeClass}`}
          >
            {paymentMeta.label}
          </span>
          <a
            href={`/api/orders/${order.id}/invoice`}
            className="inline-flex items-center gap-1.5 rounded-md border border-cream/25 bg-white/10 px-3.5 py-2 font-mono text-xs font-semibold text-cream transition-colors hover:bg-white/20"
          >
            <Download className="h-3.5 w-3.5 text-accent" />
            Download Invoice (PDF)
          </a>
          <ReorderOrderButton orderId={order.id} />
        </div>
      </div>

      {/* Production Pipeline Tracker */}
      <div className="mt-6 rounded-xl border border-cream-dark bg-paper p-5">
        <p className="mb-3 font-mono text-[11px] tracking-wider text-muted uppercase">
          Order Lifecycle Status
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {ORDER_PIPELINE_STAGES.map((stage, idx) => {
            const meta = ORDER_STATUS_META[stage];
            const isCompleteOrCurrent = currentStageIdx >= idx;
            const isCurrent = stage === order.status;

            return (
              <div
                key={stage}
                className={`rounded-lg border px-3 py-2.5 text-xs ${
                  isCurrent
                    ? "border-accent bg-accent-soft/60 text-navy"
                    : isCompleteOrCurrent
                    ? "border-sage/40 bg-sage-soft/60 text-forest"
                    : "border-cream-dark bg-cream/50 text-muted"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[10px]">
                  <span>0{idx + 1}</span>
                  {isCompleteOrCurrent && <CheckCircle2 className="h-3.5 w-3.5 text-sage" />}
                </div>
                <p className="font-heading mt-1 font-bold">{meta.label}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted">{statusMeta.description}</p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Left: Ordered Items & Attached Designs */}
        <div className="space-y-6 lg:col-span-8">
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <Package className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-lg font-bold text-navy">
                Ordered Items ({items.length})
              </h2>
            </div>

            <div className="mt-4 divide-y divide-cream-dark">
              {items.map((item) => {
                const cfg = item.configuration || {};
                const snap = item.product_snapshot || {};
                const designInfo = item.designs || snap.design || null;

                return (
                  <div key={item.id} className="space-y-4 py-5 first:pt-1 last:pb-1">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div>
                        <span className="font-mono text-[10px] text-sage uppercase">
                          {snap.division_code || "Print Division"}
                        </span>
                        <h3 className="font-heading text-lg font-bold text-navy">
                          {cfg.productName || snap.name || "Configured Print Product"}
                        </h3>
                        <p className="mt-1 font-mono text-xs text-muted">
                          {cfg.widthMm} × {cfg.heightMm} mm · {cfg.orientation} · {cfg.material} ·{" "}
                          {cfg.bleedMm ?? 3}mm bleed · {cfg.dpi ?? 300} DPI
                        </p>
                      </div>

                      <div className="text-left sm:text-right">
                        <p className="font-mono text-base font-bold text-navy">
                          {formatCurrency(item.line_total, { showDecimals: true })}
                        </p>
                        <p className="font-mono text-[10px] text-muted">
                          ex-{taxLabel} net line total
                        </p>
                        <p className="font-mono text-xs text-muted">
                          {item.quantity.toLocaleString("en-IN")} units ×{" "}
                          {formatCurrency(item.unit_price, { showDecimals: true })}
                        </p>
                        {snap.pricing?.finalTotal !== undefined && (
                          <p className="font-mono text-[11px] text-navy/80">
                            {formatCurrency(snap.pricing.finalTotal, { showDecimals: true })} incl. {taxLabel}
                          </p>
                        )}
                        {Number(item.discount_percent) > 0 && (
                          <p className="font-mono text-[11px] font-medium text-forest">
                            {item.discount_percent}% volume discount included in line total
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Associated Design / Artwork */}
                    <div className="rounded-lg border border-cream-dark bg-cream/50 p-3.5 text-xs">
                      {designInfo ? (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <Palette className="h-4 w-4 shrink-0 text-accent" />
                            <div>
                              <p className="font-semibold text-navy">
                                Artwork: {designInfo.name}
                              </p>
                              <p className="font-mono text-[11px] text-muted">
                                Source:{" "}
                                {designInfo.source_type === "upload"
                                  ? "Uploaded print artwork"
                                  : "In-browser canvas design"}
                              </p>
                            </div>
                          </div>

                          {item.design_id && (
                            <Link
                              href={`/designer?designId=${item.design_id}`}
                              className="inline-flex items-center gap-1 rounded border border-navy/20 bg-paper px-3 py-1 font-mono text-[11px] font-semibold text-navy hover:border-navy/40"
                            >
                              <Layers className="h-3 w-3 text-sage" />
                              Open in Designer
                            </Link>
                          )}
                        </div>
                      ) : (
                        <p className="text-muted">
                          No saved artwork attached to this line item yet.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <CustomerProofReviewSection
            proofs={order.proofs || []}
            customerName={profile?.full_name || user.email}
          />

          {order.notes && (
            <section className="rounded-xl border border-cream-dark bg-paper p-6">
              <h2 className="font-heading text-base font-bold text-navy">
                Customer Production Notes
              </h2>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink">
                {order.notes}
              </p>
            </section>
          )}
        </div>

        {/* Right: Pricing Breakdown & Delivery/Contact Info */}
        <aside className="space-y-6 lg:col-span-4">
          <div className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <Receipt className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-base font-bold text-navy">
                Pricing Breakdown
              </h2>
            </div>

            <dl className="mt-4 space-y-2.5 text-sm">
              {pricingSummary.hasDiscount && (
                <>
                  <div className="flex justify-between gap-4 text-muted">
                    <dt>Gross Print Total (ex-{taxLabel})</dt>
                    <dd className="font-mono font-medium text-navy">
                      {formatCurrency(pricingSummary.grossTotal, { showDecimals: true })}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 text-forest">
                    <dt className="text-xs leading-snug">
                      Less: Volume Discounts
                      <span className="block font-mono text-[10px] text-forest/80">
                        already applied to line totals
                      </span>
                    </dt>
                    <dd className="shrink-0 font-mono font-semibold">
                      -{formatCurrency(pricingSummary.discountTotal, { showDecimals: true })}
                    </dd>
                  </div>
                </>
              )}

              <div className="flex justify-between gap-4 border-t border-cream-dark pt-2.5 text-muted">
                <dt>Subtotal (ex-{taxLabel})</dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(pricingSummary.subtotal, { showDecimals: true })}
                </dd>
              </div>

              <div className="flex justify-between gap-4 text-muted">
                <dt>
                  {taxLabel} ({taxPercent}%)
                </dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(pricingSummary.taxTotal, { showDecimals: true })}
                </dd>
              </div>

              <div className="flex justify-between gap-4 border-t border-navy/20 pt-3 text-base font-bold text-navy">
                <dt>Grand Total</dt>
                <dd className="font-mono text-accent">
                  {formatCurrency(pricingSummary.totalAmount, { showDecimals: true })}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <MapPin className="h-4 w-4 text-sage" />
              <h2 className="font-heading text-base font-bold text-navy">
                Delivery &amp; Billing Info
              </h2>
            </div>

            <div className="mt-4 space-y-4 text-xs leading-relaxed">
              <div>
                <p className="font-mono text-[10px] text-muted uppercase">Contact</p>
                <p className="mt-1 font-semibold text-navy">{contact.fullName || "—"}</p>
                {contact.companyName && <p className="text-ink">{contact.companyName}</p>}
                <p className="font-mono text-muted">{contact.email || user.email}</p>
                {contact.phone && <p className="font-mono text-muted">{contact.phone}</p>}
              </div>

              <div className="border-t border-cream-dark pt-3">
                <p className="font-mono text-[10px] text-muted uppercase">Shipping Address</p>
                <p className="mt-1 text-ink">{shipping.line1 || "—"}</p>
                {shipping.line2 && <p className="text-ink">{shipping.line2}</p>}
                <p className="text-ink">
                  {[shipping.city, shipping.state, shipping.postalCode].filter(Boolean).join(", ")}
                </p>
                {shipping.country && <p className="text-muted">{shipping.country}</p>}
              </div>

              <div className="border-t border-cream-dark pt-3">
                <p className="font-mono text-[10px] text-muted uppercase">Billing Details</p>
                {billing.sameAsShipping ? (
                  <p className="mt-1 text-muted">Same as shipping address</p>
                ) : (
                  <>
                    <p className="mt-1 font-semibold text-navy">{billing.billingName || "—"}</p>
                    <p className="text-ink">{billing.line1 || "—"}</p>
                    <p className="text-ink">
                      {[billing.city, billing.state, billing.postalCode].filter(Boolean).join(", ")}
                    </p>
                  </>
                )}
                {billing.gstin && (
                  <p className="mt-1 font-mono text-navy">GSTIN: {billing.gstin}</p>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function OrderDetailPage({ params }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-4 py-20 text-center font-mono text-sm text-muted">
          Loading order details...
        </div>
      }
    >
      <OrderDetailContent params={params} />
    </Suspense>
  );
}
