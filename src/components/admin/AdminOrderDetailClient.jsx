"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileUp,
  Layers,
  Loader2,
  Lock,
  Palette,
  Unlock,
} from "lucide-react";
import { formatCurrency } from "@/lib/config";
import {
  ORDER_PIPELINE_STAGES,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from "@/lib/orders";
import { PROOF_STATUS_META } from "@/lib/proofs";
import AdminProductionPanel from "@/components/admin/AdminProductionPanel";
import AdminProofPrepPanel from "@/components/admin/AdminProofPrepPanel";

function formatDateTime(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function summarizeCanvasArtwork(canvasData) {
  const objects = Array.isArray(canvasData?.objects) ? canvasData.objects : [];
  const textSnippets = objects
    .filter((o) => typeof o?.text === "string" && o.text.trim())
    .map((o) => o.text.trim())
    .slice(0, 4);
  return { objectCount: objects.length, textSnippets };
}

export default function AdminOrderDetailClient({
  order,
  productionFiles = [],
  csvJobs = [],
}) {
  const router = useRouter();
  const [selectedStatus, setSelectedStatus] = useState(order.status || "order");
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState({ type: "", text: "" });

  // Proof upload form state
  const fileInputRef = useRef(null);
  const [selectedItemId, setSelectedItemId] = useState("");
  const [proofFile, setProofFile] = useState(null);
  const [stagedFromPrep, setStagedFromPrep] = useState(false);
  const [proofNotes, setProofNotes] = useState("");
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState({ type: "", text: "" });

  const prodJob = Array.isArray(order.production_jobs)
    ? order.production_jobs[0] || null
    : order.production_jobs || null;

  const proofs = [...(order.proofs || [])].sort(
    (a, b) => (Number(b.version) || 0) - (Number(a.version) || 0)
  );
  const items = Array.isArray(order.order_items) ? order.order_items : [];
  const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.order;
  const paymentMeta = PAYMENT_STATUS_META[order.payment_status] || PAYMENT_STATUS_META.unpaid;
  const addrBundle = order.shipping_address || {};
  const contact = addrBundle.contact || {};
  const shipping = addrBundle.shipping || {};

  async function handleStatusUpdate(e) {
    e.preventDefault();
    setIsUpdatingStatus(true);
    setStatusFeedback({ type: "", text: "" });

    try {
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: selectedStatus }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatusFeedback({
          type: "error",
          text: data.error || "Unable to update order status.",
        });
      } else {
        setStatusFeedback({
          type: "success",
          text: `Order status updated to "${ORDER_STATUS_META[selectedStatus]?.label || selectedStatus}".`,
        });
        router.refresh();
      }
    } catch {
      setStatusFeedback({ type: "error", text: "Network error while updating status." });
    } finally {
      setIsUpdatingStatus(false);
    }
  }

  function handleStagePreparedProof({ file, orderItemId, suggestedNotes }) {
    setProofFile(file);
    setStagedFromPrep(true);
    if (orderItemId) setSelectedItemId(orderItemId);
    if (!proofNotes.trim() && suggestedNotes) {
      setProofNotes(suggestedNotes);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setUploadFeedback({ type: "", text: "" });
  }

  async function handleUploadProof(e) {
    e.preventDefault();
    if (!proofFile) {
      setUploadFeedback({ type: "error", text: "Please select a PNG, JPEG, or PDF proof file." });
      return;
    }

    setIsUploadingProof(true);
    setUploadFeedback({ type: "", text: "" });

    try {
      const formData = new FormData();
      formData.append("file", proofFile);
      if (selectedItemId) formData.append("orderItemId", selectedItemId);
      if (proofNotes.trim()) formData.append("notes", proofNotes.trim());

      const res = await fetch(`/api/admin/orders/${order.id}/proofs`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setUploadFeedback({
          type: "error",
          text: data.error || "Unable to upload proof file.",
        });
      } else {
        setUploadFeedback({
          type: "success",
          text: `Proof v${data.proof.version} uploaded to private storage and sent for customer review.`,
        });
        setProofFile(null);
        setStagedFromPrep(false);
        setProofNotes("");
        setSelectedItemId("");
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        router.refresh();
      }
    } catch {
      setUploadFeedback({ type: "error", text: "Network error during proof upload." });
    } finally {
      setIsUploadingProof(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      <Link
        href="/admin"
        className="inline-flex items-center gap-1.5 font-mono text-xs text-muted hover:text-navy"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Admin Console
      </Link>

      {/* Header */}
      <div className="mt-4 flex flex-col justify-between gap-4 rounded-xl border border-white/10 bg-navy p-6 text-cream sm:flex-row sm:items-center sm:p-8">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-accent px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white uppercase">
              Admin Order Record
            </span>
            <span
              className={`rounded px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                prodJob?.files_unlocked
                  ? "bg-forest text-sage-soft"
                  : "border border-cream/25 bg-white/10 text-cream"
              }`}
            >
              {prodJob?.files_unlocked ? "Production Unlocked" : "Production Locked"}
            </span>
          </div>
          <h1 className="font-heading mt-2 text-2xl font-bold text-cream sm:text-3xl">
            {order.order_number || order.id.slice(0, 8)}
          </h1>
          <p className="mt-1 font-mono text-xs text-cream/70">
            Customer: {order.profiles?.full_name || contact.fullName || "—"} (
            {order.profiles?.email || contact.email || "—"}) · Placed {formatDateTime(order.created_at)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`rounded px-3 py-1 font-mono text-xs font-semibold ${statusMeta.badgeClass}`}>
            {statusMeta.label}
          </span>
          <span className={`rounded px-3 py-1 font-mono text-xs font-medium ${paymentMeta.badgeClass}`}>
            {paymentMeta.label}
          </span>
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-12">
        {/* Left: Items + Artwork Inspection + Proof Upload & History */}
        <div className="space-y-6 lg:col-span-8">
          {/* Items & Customer Artwork Inspection */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <Palette className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-lg font-bold text-navy">
                Order Items &amp; Customer Artwork ({items.length})
              </h2>
            </div>

            <div className="mt-4 divide-y divide-cream-dark">
              {items.map((item, idx) => {
                const cfg = item.configuration || {};
                const snap = item.product_snapshot || {};
                const design = item.designs || null;
                const canvasSummary = design ? summarizeCanvasArtwork(design.canvas_data) : null;
                const hasUploadedArtwork = Boolean(design?.uploaded_file_path);
                const artworkStreamUrl = hasUploadedArtwork
                  ? `/api/artwork/signed-url?path=${encodeURIComponent(design.uploaded_file_path)}&mode=stream`
                  : null;

                return (
                  <div key={item.id} className="space-y-3 py-5 first:pt-1 last:pb-1">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-[10px] text-sage uppercase">
                          Item #{idx + 1} · {snap.division_code || "Print"}
                        </span>
                        <h3 className="font-heading text-base font-bold text-navy">
                          {cfg.productName || snap.name || "Configured Product"}
                        </h3>
                        <p className="mt-1 font-mono text-xs text-muted">
                          {cfg.widthMm} × {cfg.heightMm} mm · {cfg.orientation} · {cfg.material} ·{" "}
                          {item.quantity} units · {cfg.bleedMm ?? 3}mm bleed · {cfg.dpi ?? 300} DPI
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <p className="text-sm font-bold text-navy">
                          {formatCurrency(item.line_total, { showDecimals: true })}
                        </p>
                        <p className="text-[10px] text-muted">ex-GST line total</p>
                      </div>
                    </div>

                    {/* Customer Artwork Box */}
                    <div className="rounded-lg border border-cream-dark bg-cream/50 p-4 text-xs">
                      {design ? (
                        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                          <div className="space-y-1">
                            <p className="font-semibold text-navy">
                              Attached Design: {design.name}
                            </p>
                            <p className="font-mono text-[11px] text-muted">
                              Source:{" "}
                              {design.source_type === "upload"
                                ? `Private Upload (${design.uploaded_file_type || "file"})`
                                : `In-Browser Canvas (${canvasSummary.objectCount} element${
                                    canvasSummary.objectCount === 1 ? "" : "s"
                                  })`}
                            </p>
                            {canvasSummary?.textSnippets?.length > 0 && (
                              <p className="font-mono text-[11px] text-ink">
                                Canvas text: {canvasSummary.textSnippets.map((t) => `"${t}"`).join(", ")}
                              </p>
                            )}
                          </div>

                          {hasUploadedArtwork && artworkStreamUrl && (
                            <a
                              href={artworkStreamUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-navy/25 bg-paper px-3 py-1.5 font-mono text-[11px] font-semibold text-navy hover:border-navy"
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-accent" />
                              Inspect Private File
                            </a>
                          )}
                        </div>
                      ) : snap.design ? (
                        <p className="text-muted">
                          Snapshot reference: <strong>{snap.design.name}</strong> (original design record
                          was removed or unlinked).
                        </p>
                      ) : (
                        <p className="text-muted">
                          No customer design attached to this item.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Pre-Press Proof Preparation (Clean Full-Bleed Preview & Staging) */}
          <AdminProofPrepPanel
            order={order}
            onStagePreparedProof={handleStagePreparedProof}
          />

          {/* Upload New Proof Form */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <FileUp className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-lg font-bold text-navy">
                Upload Proof Version (v{proofs.length + 1})
              </h2>
            </div>

            <form onSubmit={handleUploadProof} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                    Line Item Scope (Optional)
                  </label>
                  <select
                    value={selectedItemId}
                    onChange={(e) => setSelectedItemId(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none"
                  >
                    <option value="">Entire Order Proof</option>
                    {items.map((item, idx) => (
                      <option key={item.id} value={item.id}>
                        Item #{idx + 1}: {item.configuration?.productName || item.product_snapshot?.name} (
                        {item.quantity} qty)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                    Proof File (PNG, JPEG, PDF · Max 25 MB) *
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,application/pdf"
                    onChange={(e) => {
                      setProofFile(e.target.files?.[0] || null);
                      setStagedFromPrep(false);
                    }}
                    className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-1.5 text-xs text-ink file:mr-3 file:rounded file:border-0 file:bg-navy file:px-2.5 file:py-1 file:font-mono file:text-[11px] file:text-cream"
                  />
                  {proofFile && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded border border-sage/40 bg-sage-soft/50 px-2.5 py-1.5 font-mono text-[11px] text-forest">
                      <span className="truncate">
                        {stagedFromPrep ? "Staged clean proof: " : "Selected: "}
                        {proofFile.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setProofFile(null);
                          setStagedFromPrep(false);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }}
                        className="shrink-0 underline hover:text-navy"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Pre-press Notes for Customer (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={proofNotes}
                  onChange={(e) => setProofNotes(e.target.value)}
                  placeholder="e.g., Added 3mm bleed and converted text to print outlines for review."
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-ink focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              {uploadFeedback.text && (
                <div
                  role="alert"
                  className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                    uploadFeedback.type === "error"
                      ? "border-red-300 bg-red-50 text-red-800"
                      : "border-sage/40 bg-sage-soft text-forest"
                  }`}
                >
                  {uploadFeedback.type === "error" ? (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{uploadFeedback.text}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isUploadingProof}
                className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
              >
                {isUploadingProof ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Uploading Proof...
                  </>
                ) : (
                  <>
                    <FileUp className="h-3.5 w-3.5" />
                    Upload Proof v{proofs.length + 1}
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Proof Version History */}
          <section className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
              <FileCheck2 className="h-4 w-4 text-sage" />
              <h2 className="font-heading text-lg font-bold text-navy">
                Proof Version History ({proofs.length})
              </h2>
            </div>

            {proofs.length === 0 ? (
              <p className="mt-4 text-xs text-muted">
                No proof versions have been uploaded for this order yet.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {proofs.map((proof) => {
                  const pMeta = PROOF_STATUS_META[proof.status] || PROOF_STATUS_META.pending;
                  return (
                    <div
                      key={proof.id}
                      className="rounded-lg border border-cream-dark bg-cream/40 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-navy">
                            Proof v{proof.version}
                          </span>
                          <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${pMeta.badgeClass}`}>
                            {pMeta.label}
                          </span>
                        </div>
                        <a
                          href={`/api/proofs/${proof.id}/file?mode=stream`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-navy/20 bg-paper px-2.5 py-1 font-mono text-[11px] font-semibold text-navy hover:border-navy"
                        >
                          <ExternalLink className="h-3 w-3 text-accent" />
                          View Proof File
                        </a>
                      </div>

                      <p className="mt-1.5 font-mono text-[11px] text-muted">
                        Uploaded {formatDateTime(proof.created_at)}
                        {proof.approved_at ? ` · Approved ${formatDateTime(proof.approved_at)}` : ""}
                      </p>

                      {proof.notes && (
                        <p className="mt-2 text-ink">
                          <span className="font-semibold text-navy">Admin notes:</span> {proof.notes}
                        </p>
                      )}
                      {proof.customer_feedback && (
                        <p className="mt-1.5 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">
                          <span className="font-semibold">Customer feedback:</span>{" "}
                          {proof.customer_feedback}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <AdminProductionPanel
            order={order}
            latestProof={proofs[0] || null}
            productionFiles={productionFiles}
            csvJobs={csvJobs}
          />
        </div>

        {/* Right: Status Control + Approval Gate + Totals + Customer Info */}
        <aside className="space-y-6 lg:col-span-4">
          <div className="rounded-xl border border-cream-dark bg-paper p-6">
            <div className="flex items-center justify-between border-b border-cream-dark pb-4">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-accent" />
                <h2 className="font-heading text-base font-bold text-navy">Pipeline Control</h2>
              </div>
              {prodJob?.files_unlocked ? (
                <Unlock className="h-4 w-4 text-forest" />
              ) : (
                <Lock className="h-4 w-4 text-muted" />
              )}
            </div>

            <form onSubmit={handleStatusUpdate} className="mt-4 space-y-3">
              <div>
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Order Stage
                </label>
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs font-medium text-navy focus:border-navy focus:outline-none"
                >
                  {ORDER_PIPELINE_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {ORDER_STATUS_META[stage].label}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-[11px] leading-relaxed text-muted">
                {prodJob?.files_unlocked
                  ? "Customer approval recorded. Order may move into Production and Completed."
                  : "Production & Completed stages remain locked until a customer-approved proof is saved."}
              </p>

              {statusFeedback.text && (
                <div
                  role="alert"
                  className={`rounded-lg border p-2.5 text-xs ${
                    statusFeedback.type === "error"
                      ? "border-red-300 bg-red-50 text-red-800"
                      : "border-sage/40 bg-sage-soft text-forest"
                  }`}
                >
                  {statusFeedback.text}
                </div>
              )}

              <button
                type="submit"
                disabled={isUpdatingStatus}
                className="w-full rounded-md bg-navy px-4 py-2 text-xs font-semibold text-cream hover:bg-navy-soft disabled:opacity-60"
              >
                {isUpdatingStatus ? "Updating..." : "Update Pipeline Status"}
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-cream-dark bg-paper p-6">
            <h2 className="font-heading border-b border-cream-dark pb-3 text-base font-bold text-navy">
              Financial &amp; Delivery Summary
            </h2>
            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex justify-between text-muted">
                <dt>Subtotal (ex-GST)</dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(order.subtotal, { showDecimals: true })}
                </dd>
              </div>
              <div className="flex justify-between text-muted">
                <dt>GST ({Math.round((Number(order.tax_rate) || 0.18) * 100)}%)</dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(order.tax_total, { showDecimals: true })}
                </dd>
              </div>
              <div className="flex justify-between border-t border-cream-dark pt-2 text-sm font-bold text-navy">
                <dt>Total</dt>
                <dd className="font-mono text-accent">
                  {formatCurrency(order.total_amount, { showDecimals: true })}
                </dd>
              </div>
            </dl>

            <div className="mt-4 border-t border-cream-dark pt-4 text-xs leading-relaxed text-ink">
              <p className="font-mono text-[10px] text-muted uppercase">Shipping Address</p>
              <p className="mt-1 font-semibold text-navy">{contact.fullName || order.profiles?.full_name || "—"}</p>
              <p>{shipping.line1 || "—"}</p>
              {shipping.line2 && <p>{shipping.line2}</p>}
              <p>{[shipping.city, shipping.state, shipping.postalCode].filter(Boolean).join(", ")}</p>
              {shipping.country && <p className="text-muted">{shipping.country}</p>}
              {order.notes && (
                <p className="mt-3 rounded bg-cream/70 p-2.5 text-ink">
                  <span className="font-semibold text-navy">Customer note:</span> {order.notes}
                </p>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
