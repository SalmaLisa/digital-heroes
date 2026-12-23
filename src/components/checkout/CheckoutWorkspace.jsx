"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CreditCard,
  Layers,
  Loader2,
  MapPin,
  PackageCheck,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { useCart } from "@/components/cart/CartProvider";
import { formatCurrency, getTaxInclusiveLabel } from "@/lib/config";
import {
  formatShortOrderReference,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from "@/lib/orders";
import {
  buildCheckoutFieldsFromProfile,
  getProfilePrefillSignature,
  mergeCheckoutFieldsWithProfile,
} from "@/lib/checkout-prefill";

function createIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dh-order-${Math.random().toString(36).slice(2, 14)}`;
}

export default function CheckoutWorkspace({
  customerProfile,
  customerEmail,
  profileLoadError = "",
}) {
  const {
    items,
    reorderNotice,
    dismissReorderNotice,
    updateItemQuantity,
    removeItem,
    clearCart,
  } = useCart();

  // Contact, shipping, and billing fields synced cleanly from verified profile
  // without overwriting any non-empty values the customer has manually edited.
  const [formFields, setFormFields] = useState(() =>
    buildCheckoutFieldsFromProfile(customerProfile, customerEmail)
  );
  const [editedFields, setEditedFields] = useState(() => ({}));
  const editedFieldsRef = useRef({});
  const [prevProfileSignature, setPrevProfileSignature] = useState(() =>
    getProfilePrefillSignature(customerProfile, customerEmail)
  );
  const [profileSyncError, setProfileSyncError] = useState(profileLoadError || "");

  // Adjust form prefill when `customerProfile` / `customerEmail` props update
  const currentProfileSignature = getProfilePrefillSignature(customerProfile, customerEmail);
  if (currentProfileSignature !== prevProfileSignature) {
    setPrevProfileSignature(currentProfileSignature);
    setFormFields((prev) =>
      mergeCheckoutFieldsWithProfile(prev, editedFields, customerProfile, customerEmail)
    );
  }

  // Always refresh latest profile on mount so Next.js client navigation cache
  // never leaves customer details blank after editing on the dashboard.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function syncLatestProfile() {
      try {
        const res = await fetch("/api/profile", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!active) return;

        if (!res.ok || !data?.ok || !data?.profile) {
          if (res.status >= 500) {
            setProfileSyncError(
              data?.error ||
                "Unable to load your saved profile details. You can still enter your delivery details below."
            );
          }
          return;
        }

        setProfileSyncError("");
        setFormFields((prev) =>
          mergeCheckoutFieldsWithProfile(
            prev,
            editedFieldsRef.current,
            data.profile,
            customerEmail
          )
        );
      } catch (err) {
        if (active && err.name !== "AbortError") {
          setProfileSyncError(
            "Unable to refresh your saved profile details right now. Any entries you type below will be preserved."
          );
        }
      }
    }

    syncLatestProfile();
    return () => {
      active = false;
      controller.abort();
    };
  }, [customerEmail]);

  function updateField(field, value) {
    const nextEdited = { ...editedFieldsRef.current, [field]: true };
    editedFieldsRef.current = nextEdited;
    setEditedFields(nextEdited);

    setFormFields((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "country" && prev.sameAsShipping && !nextEdited.billingCountry) {
        next.billingCountry = value;
      }
      return next;
    });
  }

  function handleToggleSameAsShipping(checked) {
    const nextEdited = { ...editedFieldsRef.current, sameAsShipping: true };
    editedFieldsRef.current = nextEdited;
    setEditedFields(nextEdited);

    setFormFields((prev) => ({
      ...prev,
      sameAsShipping: checked,
      billingCountry: checked ? prev.country : prev.billingCountry || prev.country,
    }));
  }

  const {
    fullName,
    email,
    phone,
    companyName,
    line1,
    line2,
    city,
    state: stateName,
    postalCode,
    country,
    sameAsShipping,
    billingName,
    billingLine1,
    billingCity,
    billingState,
    billingPostalCode,
    billingCountry,
  } = formFields;

  const [gstin, setGstin] = useState("");
  const [notes, setNotes] = useState("");

  // Authoritative server-calculated quote for the current cart
  const [quoteData, setQuoteData] = useState(null);
  const [isQuoting, setIsQuoting] = useState(false);
  const [quoteError, setQuoteError] = useState("");

  // Submission & confirmation state
  const idempotencyKeyRef = useRef(createIdempotencyKey());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [confirmedOrder, setConfirmedOrder] = useState(null);

  // Sync authoritative server quote whenever cart items change
  useEffect(() => {
    if (items.length === 0) return undefined;

    let active = true;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      setIsQuoting(true);
      setQuoteError("");

      try {
        const res = await fetch("/api/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            items: items.map((item) => ({
              cartItemId: item.cartItemId,
              productId: item.productId,
              slug: item.slug,
              widthMm: item.widthMm,
              heightMm: item.heightMm,
              material: item.material,
              orientation: item.orientation,
              quantity: item.quantity,
              designId: item.designId,
            })),
          }),
        });

        const data = await res.json();
        if (!active) return;

        if (!res.ok || !data.ok) {
          setQuoteError(data.error || "Unable to verify cart pricing.");
          setQuoteData(null);
        } else {
          setQuoteData(data);
        }
      } catch (err) {
        if (active && err.name !== "AbortError") {
          setQuoteError("Unable to reach pricing server. Please retry.");
        }
      } finally {
        if (active) {
          setIsQuoting(false);
        }
      }
    }, 120);

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [items]);

  async function handleSubmitOrder(event) {
    event.preventDefault();
    if (isSubmitting || items.length === 0) return;

    setSubmitError("");
    setIsSubmitting(true);

    try {
      const payload = {
        idempotencyKey: idempotencyKeyRef.current,
        items: items.map((item) => ({
          productId: item.productId,
          slug: item.slug,
          widthMm: item.widthMm,
          heightMm: item.heightMm,
          material: item.material,
          orientation: item.orientation,
          quantity: item.quantity,
          designId: item.designId || null,
        })),
        contact: {
          fullName,
          email,
          phone,
          companyName,
        },
        shipping: {
          line1,
          line2,
          city,
          state: stateName,
          postalCode,
          country,
        },
        billing: {
          sameAsShipping,
          billingName,
          line1: billingLine1,
          city: billingCity,
          state: billingState,
          postalCode: billingPostalCode,
          country: sameAsShipping ? country : billingCountry,
          gstin,
        },
        notes,
      };

      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok || !data.ok) {
        setSubmitError(data.error || "Unable to submit order. Please review your details.");
        setIsSubmitting(false);
        return;
      }

      setConfirmedOrder(data.order);
      clearCart();
      // Issue a fresh idempotency key for any future order
      idempotencyKeyRef.current = createIdempotencyKey();
    } catch {
      setSubmitError(
        "Network error while submitting your order. Your cart and form entries are preserved — you can safely retry."
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  // 1. Order Confirmation View
  if (confirmedOrder) {
    const statusMeta = ORDER_STATUS_META[confirmedOrder.status] || ORDER_STATUS_META.order;
    const paymentMeta =
      PAYMENT_STATUS_META[confirmedOrder.payment_status] || PAYMENT_STATUS_META.unpaid;

    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="overflow-hidden rounded-xl border border-sage/40 bg-paper shadow-sm">
          <div className="bg-navy px-6 py-7 text-cream sm:px-8">
            <div className="inline-flex items-center gap-2 rounded-full bg-forest px-3 py-1 font-mono text-xs text-sage-soft">
              <CheckCircle2 className="h-4 w-4 text-sage" />
              Order Submitted Successfully
            </div>
            <h1 className="font-heading mt-3 text-2xl font-bold text-cream sm:text-3xl">
              Order {confirmedOrder.order_number}
            </h1>
            {formatShortOrderReference(confirmedOrder.id) && (
              <p
                title={confirmedOrder.id}
                className="mt-1 font-mono text-xs text-cream/65"
              >
                Order ID Ref: {formatShortOrderReference(confirmedOrder.id)}
              </p>
            )}
            <p className="mt-1 text-sm text-cream/75">
              Your print specifications and server-verified pricing have been saved to your
              Digital Heroes account.
            </p>
          </div>

          <div className="space-y-6 p-6 sm:p-8">
            <div className="grid gap-4 rounded-lg border border-cream-dark bg-cream/60 p-4 sm:grid-cols-3">
              <div>
                <p className="font-mono text-[10px] text-muted uppercase">Order Status</p>
                <span
                  className={`mt-1.5 inline-block rounded px-2.5 py-0.5 font-mono text-xs font-semibold ${statusMeta.badgeClass}`}
                >
                  {statusMeta.label}
                </span>
              </div>
              <div>
                <p className="font-mono text-[10px] text-muted uppercase">Payment Status</p>
                <span
                  className={`mt-1.5 inline-block rounded px-2.5 py-0.5 font-mono text-xs font-semibold ${paymentMeta.badgeClass}`}
                >
                  {paymentMeta.shortLabel}
                </span>
              </div>
              <div>
                <p className="font-mono text-[10px] text-muted uppercase">
                  Verified Total ({getTaxInclusiveLabel()})
                </p>
                <p className="font-mono mt-1 text-lg font-bold text-navy">
                  {formatCurrency(confirmedOrder.total_amount, { showDecimals: true })}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
              <strong>Payment Notice:</strong> Online payment processing is not configured in
              this environment. No card charge has occurred — your order is saved with status{" "}
              <span className="font-mono font-semibold">Order Submitted · Unpaid</span> for
              artwork &amp; proof preparation.
            </div>

            {Array.isArray(confirmedOrder.order_items) && confirmedOrder.order_items.length > 0 && (
              <div>
                <h2 className="font-heading text-sm font-bold text-navy uppercase">
                  Submitted Line Items
                </h2>
                <ul className="mt-3 divide-y divide-cream-dark rounded-lg border border-cream-dark bg-cream/40">
                  {confirmedOrder.order_items.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-navy">
                          {item.configuration?.productName || item.product_snapshot?.name}
                        </p>
                        <p className="font-mono text-xs text-muted">
                          {item.configuration?.widthMm}×{item.configuration?.heightMm} mm ·{" "}
                          {item.configuration?.material} · {item.quantity} units
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-semibold text-navy">
                          {formatCurrency(item.line_total, { showDecimals: true })}
                        </span>
                        <span className="block font-mono text-[10px] text-muted">
                          ex-GST line subtotal
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href={`/dashboard/orders/${confirmedOrder.id}`}
                className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
              >
                View Order Details
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-md border border-navy/20 bg-cream px-5 py-2.5 text-sm font-medium text-navy hover:bg-cream-dark/60"
              >
                Go to Dashboard
              </Link>
              <Link
                href="/products"
                className="inline-flex items-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium text-muted hover:text-navy"
              >
                Configure Another Product
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Empty Cart View
  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <div className="rounded-xl border border-cream-dark bg-paper p-8 text-center sm:p-12">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-navy text-cream">
            <ShoppingBag className="h-6 w-6 text-accent" />
          </div>
          <h1 className="font-heading mt-5 text-2xl font-bold text-navy">
            Your order cart is empty
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
            Configure a print product across any of our six divisions, optionally attach saved
            artwork from the Designer, and return here to submit your order.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            <Link
              href="/products"
              className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover"
            >
              Browse Print Divisions
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-md border border-navy/20 bg-cream px-5 py-2.5 text-sm font-medium text-navy hover:bg-cream-dark/60"
            >
              View Order History
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const summary = quoteData?.summary;
  const pricedByIndex = quoteData?.items || [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      <div className="border-b border-cream-dark pb-6">
        <p className="font-mono text-xs tracking-wider text-sage uppercase">
          Checkout &amp; Order Submission
        </p>
        <h1 className="font-heading mt-1.5 text-3xl font-bold text-navy">
          Review Cart &amp; Submit Order
        </h1>
        <p className="mt-1.5 text-sm text-muted">
          All line prices, volume discounts, and 18% GST are verified dynamically on the server
          before your order is recorded.
        </p>
      </div>

      {reorderNotice?.warnings?.length > 0 && (
        <div
          role="status"
          className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
        >
          <div>
            <p className="font-mono text-[11px] font-bold uppercase">
              Reorder Notice{reorderNotice.orderNumber ? ` · ${reorderNotice.orderNumber}` : ""}
            </p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {reorderNotice.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            onClick={dismissReorderNotice}
            className="font-mono text-[11px] font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <form onSubmit={handleSubmitOrder} className="mt-8 grid gap-8 lg:grid-cols-12">
        {/* Left Column: Cart Items + Customer/Shipping/Billing Form */}
        <div className="space-y-6 lg:col-span-7">
          {/* Cart Line Items */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center justify-between border-b border-cream-dark pb-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-accent" />
                <h2 className="font-heading text-lg font-bold text-navy">
                  1. Configured Print Items ({items.length})
                </h2>
              </div>
              <Link
                href="/products"
                className="font-mono text-xs font-medium text-navy hover:text-accent"
              >
                + Add another product
              </Link>
            </div>

            <ul className="mt-4 divide-y divide-cream-dark">
              {items.map((item, idx) => {
                const priced = pricedByIndex[idx]?.pricing;
                const editQuery = new URLSearchParams({
                  product: item.slug,
                  width: String(item.widthMm),
                  height: String(item.heightMm),
                  material: item.material,
                  orientation: item.orientation,
                  qty: String(item.quantity),
                }).toString();

                return (
                  <li key={item.cartItemId} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-heading text-base font-bold text-navy">
                            {item.productName}
                          </h3>
                          {item.designId && (
                            <span className="inline-flex items-center gap-1 rounded bg-sage-soft px-2 py-0.5 font-mono text-[11px] text-forest">
                              <Layers className="h-3 w-3" />
                              {item.designName || "Design attached"}
                            </span>
                          )}
                        </div>

                        <p className="font-mono text-xs text-muted">
                          {item.widthMm} × {item.heightMm} mm · {item.orientation} ·{" "}
                          {item.material}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 pt-1">
                          <label className="inline-flex items-center gap-2 font-mono text-xs text-navy">
                            <span>Qty:</span>
                            <input
                              type="number"
                              min={1}
                              max={100000}
                              value={item.quantity}
                              onChange={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (!Number.isNaN(val) && val >= 1 && val <= 100000) {
                                  updateItemQuantity(item.cartItemId, val);
                                }
                              }}
                              className="w-24 rounded border border-cream-dark bg-cream/60 px-2.5 py-1 font-mono text-xs font-semibold text-navy focus:border-navy focus:outline-none"
                            />
                          </label>

                          <Link
                            href={`/designer?${editQuery}${
                              item.designId ? `&designId=${item.designId}` : ""
                            }`}
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-muted hover:text-navy"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            {item.designId ? "Edit Artwork" : "Attach Artwork"}
                          </Link>

                          <button
                            type="button"
                            onClick={() => removeItem(item.cartItemId)}
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-red-700 hover:underline"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove
                          </button>
                        </div>
                      </div>

                      <div className="text-left sm:text-right">
                        {priced ? (
                          <>
                            <p className="font-mono text-base font-bold text-navy">
                              {formatCurrency(priced.breakdown.subtotal, {
                                showDecimals: true,
                              })}
                              <span className="ml-1.5 text-[11px] font-medium text-muted">
                                (ex-{priced.taxLabel})
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-muted">
                              {formatCurrency(priced.breakdown.effectiveUnitExGst, {
                                showDecimals: true,
                              })}{" "}
                              / unit ex-{priced.taxLabel}
                            </p>
                            <p className="font-mono text-[11px] text-muted">
                              Est.{" "}
                              {formatCurrency(priced.breakdown.finalTotal, {
                                showDecimals: true,
                              })}{" "}
                              incl. {priced.taxRatePercent}% {priced.taxLabel}
                            </p>
                            {priced.breakdown.discountPercent > 0 && (
                              <p className="font-mono text-[11px] font-medium text-forest">
                                {priced.breakdown.discountPercent}% volume discount
                              </p>
                            )}
                          </>
                        ) : (
                          <span className="font-mono text-xs text-muted">Calculating...</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Contact & Shipping Details */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <MapPin className="h-4 w-4 text-sage" />
              <h2 className="font-heading text-lg font-bold text-navy">
                2. Contact &amp; Delivery Details
              </h2>
            </div>

            {profileSyncError && (
              <div
                role="status"
                className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>{profileSyncError}</span>
              </div>
            )}

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => updateField("fullName", e.target.value)}
                  placeholder="Aarav Sharma"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Contact Email *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => updateField("email", e.target.value)}
                  placeholder="you@company.com"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => updateField("phone", e.target.value)}
                  placeholder="+91 98765 43210"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Company / Club (Optional)
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => updateField("companyName", e.target.value)}
                  placeholder="Deccan Trail Runners"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Street Address *
                </label>
                <input
                  type="text"
                  required
                  value={line1}
                  onChange={(e) => updateField("line1", e.target.value)}
                  placeholder="Plot 14, Industrial Estate, Indiranagar"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Apartment, Suite, Landmark (Optional)
                </label>
                <input
                  type="text"
                  value={line2}
                  onChange={(e) => updateField("line2", e.target.value)}
                  placeholder="Floor 2, Unit B"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  City *
                </label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => updateField("city", e.target.value)}
                  placeholder="Bengaluru"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  State *
                </label>
                <input
                  type="text"
                  required
                  value={stateName}
                  onChange={(e) => updateField("state", e.target.value)}
                  placeholder="Karnataka"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  PIN / Postal Code *
                </label>
                <input
                  type="text"
                  required
                  value={postalCode}
                  onChange={(e) => updateField("postalCode", e.target.value)}
                  placeholder="560038"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 font-mono text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Country *
                </label>
                <input
                  type="text"
                  required
                  value={country}
                  onChange={(e) => updateField("country", e.target.value)}
                  placeholder="Enter delivery country"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Billing & Order Notes */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-accent" />
                <h2 className="font-heading text-lg font-bold text-navy">
                  3. Billing &amp; Production Notes
                </h2>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-navy">
                <input
                  type="checkbox"
                  checked={sameAsShipping}
                  onChange={(e) => handleToggleSameAsShipping(e.target.checked)}
                  className="accent-navy"
                />
                Billing address same as delivery
              </label>
            </div>

            <div className="mt-5 space-y-4">
              {!sameAsShipping && (
                <div className="grid gap-4 rounded-lg border border-cream-dark bg-cream/40 p-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing Name / Entity *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingName}
                      onChange={(e) => updateField("billingName", e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing Street Address *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingLine1}
                      onChange={(e) => updateField("billingLine1", e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing City *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingCity}
                      onChange={(e) => updateField("billingCity", e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing State *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingState}
                      onChange={(e) => updateField("billingState", e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing PIN / Postal Code *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingPostalCode}
                      onChange={(e) => updateField("billingPostalCode", e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 font-mono text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                      Billing Country *
                    </label>
                    <input
                      type="text"
                      required={!sameAsShipping}
                      value={billingCountry}
                      onChange={(e) => updateField("billingCountry", e.target.value)}
                      placeholder="Enter billing country"
                      className="mt-1.5 w-full rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  GSTIN (Optional · 15 characters)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 font-mono text-sm text-ink uppercase focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Special Instructions / Finishing Notes (Optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g., Please include safety-pin corner punches, or deliver before Friday race briefing."
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-sm text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: Sticky Verified Order Summary & Submit */}
        <aside className="lg:col-span-5">
          <div className="sticky top-24 rounded-xl border border-cream-dark bg-paper shadow-sm">
            <div className="flex items-center justify-between rounded-t-xl bg-navy px-6 py-4 text-cream">
              <div>
                <p className="font-mono text-[10px] tracking-wider text-sage uppercase">
                  Authoritative Summary
                </p>
                <h2 className="font-heading text-lg font-bold text-cream">Order Total</h2>
              </div>
              {isQuoting ? (
                <span className="inline-flex items-center gap-1.5 rounded bg-white/10 px-2.5 py-1 font-mono text-[11px] text-cream">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Verifying
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-forest px-2.5 py-1 font-mono text-[11px] text-sage-soft">
                  <PackageCheck className="h-3 w-3" />
                  Server Verified
                </span>
              )}
            </div>

            <div className="space-y-5 p-6">
              {(quoteError || submitError) && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{submitError || quoteError}</span>
                </div>
              )}

              {summary ? (
                <dl className="space-y-2.5 text-sm">
                  <div className="flex justify-between gap-4 text-muted">
                    <dt>Gross print &amp; setup total</dt>
                    <dd className="font-mono font-medium text-navy">
                      {formatCurrency(summary.grossSubtotal, { showDecimals: true })}
                    </dd>
                  </div>

                  {summary.discountTotal > 0 && (
                    <div className="flex justify-between gap-4 text-forest">
                      <dt>Volume discounts applied</dt>
                      <dd className="font-mono font-semibold">
                        -{formatCurrency(summary.discountTotal, { showDecimals: true })}
                      </dd>
                    </div>
                  )}

                  <div className="flex justify-between gap-4 border-t border-cream-dark pt-2.5 font-medium text-navy">
                    <dt>Subtotal (ex-{summary.taxLabel})</dt>
                    <dd className="font-mono">
                      {formatCurrency(summary.subtotal, { showDecimals: true })}
                    </dd>
                  </div>

                  <div className="flex justify-between gap-4 text-muted">
                    <dt>
                      {summary.taxLabel} ({summary.taxRatePercent}%)
                    </dt>
                    <dd className="font-mono font-medium text-navy">
                      {formatCurrency(summary.gstAmount, { showDecimals: true })}
                    </dd>
                  </div>

                  <div className="flex justify-between gap-4 border-t border-navy/20 pt-3 text-lg font-bold text-navy">
                    <dt>Grand Total</dt>
                    <dd className="font-mono text-accent">
                      {formatCurrency(summary.finalTotal, { showDecimals: true })}
                    </dd>
                  </div>

                  <p className="pt-1 text-[11px] leading-relaxed text-muted">
                    {summary.taxLabel} ({summary.taxRatePercent}%) is calculated on the combined
                    ex-{summary.taxLabel} order subtotal, so per-line tax-inclusive estimates may
                    differ by ₹0.01 from the grand total.
                  </p>
                </dl>
              ) : (
                <div className="py-6 text-center font-mono text-xs text-muted">
                  Calculating verified order breakdown...
                </div>
              )}

              <div className="rounded-lg border border-cream-dark bg-cream/70 p-3.5 text-xs leading-relaxed text-muted">
                <strong className="text-navy">Order-Submission Mode:</strong> Online card
                processing is not configured. Submitting creates an official order record marked{" "}
                <span className="font-mono font-semibold text-navy">Unpaid</span> — no payment is
                collected at this step.
              </div>

              <button
                type="submit"
                disabled={isSubmitting || isQuoting || Boolean(quoteError) || !summary}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting Verified Order...
                  </>
                ) : (
                  <>
                    Submit Print Order
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}
