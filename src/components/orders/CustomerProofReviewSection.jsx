"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Loader2,
  MessageSquareWarning,
  ThumbsUp,
} from "lucide-react";
import { PROOF_STATUS_META } from "@/lib/proofs";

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

export default function CustomerProofReviewSection({ proofs = [], customerName = "" }) {
  const router = useRouter();
  const sortedProofs = [...proofs].sort(
    (a, b) => (Number(b.version) || 0) - (Number(a.version) || 0)
  );
  const latestProof = sortedProofs[0] || null;

  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionMessage, setActionMessage] = useState({ type: "", text: "" });

  async function submitDecision(decision) {
    if (!latestProof) return;
    setIsSubmitting(true);
    setActionMessage({ type: "", text: "" });

    try {
      const res = await fetch(`/api/proofs/${latestProof.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          feedback: feedbackText.trim() || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setActionMessage({
          type: "error",
          text: data.error || "Unable to submit your proof response.",
        });
      } else {
        setActionMessage({
          type: "success",
          text:
            decision === "approved"
              ? `Proof v${latestProof.version} approved. Your order is cleared for print production.`
              : `Revision request submitted for Proof v${latestProof.version}. Our pre-press team will upload an updated proof.`,
        });
        setShowRevisionForm(false);
        setFeedbackText("");
        router.refresh();
      }
    } catch {
      setActionMessage({
        type: "error",
        text: "Network error while submitting your response. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-cream-dark bg-paper p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
        <div className="flex items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-accent" />
          <h2 className="font-heading text-lg font-bold text-navy">
            Print Proofs &amp; Approval ({sortedProofs.length})
          </h2>
        </div>
        {latestProof && (
          <span
            className={`rounded px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              (PROOF_STATUS_META[latestProof.status] || PROOF_STATUS_META.pending).badgeClass
            }`}
          >
            Latest: v{latestProof.version} ·{" "}
            {(PROOF_STATUS_META[latestProof.status] || PROOF_STATUS_META.pending).shortLabel}
          </span>
        )}
      </div>

      {sortedProofs.length === 0 ? (
        <div className="mt-4 rounded-lg border border-cream-dark bg-cream/50 p-4 text-xs leading-relaxed text-muted">
          No print proof has been uploaded yet. Once our pre-press team prepares Proof v1 for
          your review, you will be able to inspect it here and approve or request edits before
          production begins.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {actionMessage.text && (
            <div
              role="alert"
              className={`flex items-start gap-2 rounded-lg border p-3 text-xs ${
                actionMessage.type === "error"
                  ? "border-red-300 bg-red-50 text-red-800"
                  : "border-sage/40 bg-sage-soft text-forest"
              }`}
            >
              {actionMessage.type === "error" ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{actionMessage.text}</span>
            </div>
          )}

          {sortedProofs.map((proof, index) => {
            const pMeta = PROOF_STATUS_META[proof.status] || PROOF_STATUS_META.pending;
            const isLatestPending = index === 0 && proof.status === "pending";
            const proofFileUrl = `/api/proofs/${proof.id}/file?mode=stream`;

            return (
              <div
                key={proof.id}
                className={`rounded-lg border p-4 text-xs ${
                  isLatestPending
                    ? "border-accent/50 bg-accent-soft/20"
                    : "border-cream-dark bg-cream/40"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-navy">
                      Proof v{proof.version}
                    </span>
                    <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${pMeta.badgeClass}`}>
                      {pMeta.label}
                    </span>
                  </div>

                  <a
                    href={proofFileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-navy/25 bg-paper px-3 py-1.5 font-mono text-[11px] font-semibold text-navy hover:border-navy"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-accent" />
                    Open Private Proof File
                  </a>
                </div>

                <p className="mt-2 font-mono text-[11px] text-muted">
                  Uploaded {formatDateTime(proof.created_at)}
                  {proof.approved_at
                    ? ` · Approved ${formatDateTime(proof.approved_at)}${
                        customerName ? ` by ${customerName}` : ""
                      }`
                    : ""}
                </p>

                {proof.notes && (
                  <p className="mt-2 text-ink">
                    <span className="font-semibold text-navy">Pre-press notes:</span> {proof.notes}
                  </p>
                )}

                {proof.customer_feedback && (
                  <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">
                    <span className="font-semibold">Your response:</span> {proof.customer_feedback}
                  </p>
                )}

                {/* Customer Approval / Change-Request Actions on Latest Pending Proof */}
                {isLatestPending && (
                  <div className="mt-4 space-y-3 border-t border-cream-dark pt-3">
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => submitDecision("approved")}
                        className="inline-flex items-center gap-1.5 rounded-md bg-forest px-4 py-2 text-xs font-semibold text-white hover:bg-forest/90 disabled:opacity-60"
                      >
                        {isSubmitting && !showRevisionForm ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ThumbsUp className="h-3.5 w-3.5" />
                        )}
                        Approve Proof for Production
                      </button>

                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => setShowRevisionForm((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-navy/25 bg-paper px-4 py-2 text-xs font-semibold text-navy hover:border-navy"
                      >
                        <MessageSquareWarning className="h-3.5 w-3.5 text-accent" />
                        {showRevisionForm ? "Cancel Revision" : "Request Changes"}
                      </button>
                    </div>

                    {showRevisionForm && (
                      <div className="space-y-2.5 rounded-lg border border-cream-dark bg-paper p-3.5">
                        <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                          Describe Required Changes *
                        </label>
                        <textarea
                          rows={3}
                          maxLength={1000}
                          value={feedbackText}
                          onChange={(e) => setFeedbackText(e.target.value)}
                          placeholder="e.g., Please enlarge the event logo by 15% and shift number text higher."
                          className="w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-ink focus:border-navy focus:bg-paper focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => submitDecision("changes_requested")}
                          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
                        >
                          {isSubmitting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : null}
                          Submit Change Request
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
