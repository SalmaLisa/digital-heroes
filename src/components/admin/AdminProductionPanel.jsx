"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Lock,
  Printer,
  Unlock,
} from "lucide-react";
import { getDefaultPlaceholders } from "@/lib/csv-merge";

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

const FILE_TYPE_LABELS = {
  pdf: { label: "Print PDF", badgeClass: "bg-navy text-cream" },
  png: { label: "Hi-Res PNG", badgeClass: "bg-forest text-sage-soft" },
  csv_row_pdf: { label: "CSV Row PDF", badgeClass: "bg-accent text-white" },
  csv_row_png: { label: "CSV Row PNG", badgeClass: "bg-sage-soft text-forest border border-sage/40" },
};

export default function AdminProductionPanel({
  order,
  latestProof,
  productionFiles = [],
  csvJobs = [],
}) {
  const router = useRouter();
  const items = Array.isArray(order.order_items) ? order.order_items : [];

  const isProductionUnlocked =
    latestProof?.status === "approved" &&
    Boolean(latestProof?.approved_at) &&
    Boolean(latestProof?.approved_by);

  // Standard PrintMaster generation state
  const [selectedItemId, setSelectedItemId] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [genMessage, setGenMessage] = useState({ type: "", text: "", warnings: [] });

  // CSV Variable-Data batch state
  const [csvTargetItemId, setCsvTargetItemId] = useState(items[0]?.id || "");
  const initialTargetItem = items.find((i) => i.id === (items[0]?.id || "")) || items[0] || {};
  const [csvFile, setCsvFile] = useState(null);
  const [placeholders, setPlaceholders] = useState(() =>
    getDefaultPlaceholders(
      initialTargetItem.configuration || {},
      initialTargetItem.products?.print_area_config || {}
    )
  );
  const [isProcessingCsv, setIsProcessingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState(null);
  const [csvError, setCsvError] = useState("");

  function handleCsvItemChange(nextItemId) {
    setCsvTargetItemId(nextItemId);
    const matched = items.find((i) => i.id === nextItemId);
    if (matched) {
      setPlaceholders(
        getDefaultPlaceholders(
          matched.configuration || {},
          matched.products?.print_area_config || {}
        )
      );
    }
  }

  function updatePlaceholderField(idx, field, value) {
    setPlaceholders((prev) =>
      prev.map((ph, i) => (i === idx ? { ...ph, [field]: value } : ph))
    );
  }

  async function handleGenerateMaster() {
    if (!isProductionUnlocked || isGenerating) return;
    setIsGenerating(true);
    setGenMessage({ type: "", text: "", warnings: [] });

    try {
      const res = await fetch(`/api/admin/orders/${order.id}/production`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderItemId: selectedItemId || null,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setGenMessage({
          type: "error",
          text: data.error || "Unable to generate print production files.",
          warnings: [],
        });
      } else {
        setGenMessage({
          type: "success",
          text: `Generated ${data.files?.length || 0} print production output file(s) from approved Proof v${latestProof.version}.`,
          warnings: data.warnings || [],
        });
        router.refresh();
      }
    } catch {
      setGenMessage({
        type: "error",
        text: "Network error while generating production files.",
        warnings: [],
      });
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleProcessCsv(e) {
    e.preventDefault();
    if (!isProductionUnlocked || isProcessingCsv) return;

    if (!csvFile) {
      setCsvError("Please select a UTF-8 .csv file to process.");
      return;
    }

    setIsProcessingCsv(true);
    setCsvError("");
    setCsvResult(null);

    try {
      const formData = new FormData();
      formData.append("file", csvFile);
      if (csvTargetItemId) formData.append("orderItemId", csvTargetItemId);
      formData.append("placeholders", JSON.stringify(placeholders));

      const res = await fetch(`/api/admin/orders/${order.id}/csv`, {
        method: "POST",
        body: formData,
      });
      const data = await res.json();

      if (!res.ok && !data.totalRows) {
        setCsvError(data.error || "Unable to process CSV batch.");
      } else {
        setCsvResult(data);
        if (!data.ok && data.error) {
          setCsvError(data.error);
        }
        router.refresh();
      }
    } catch {
      setCsvError("Network error while processing CSV batch.");
    } finally {
      setIsProcessingCsv(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* 1. Standard Server-Side Print Production Generator */}
      <section className="rounded-xl border border-cream-dark bg-paper p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
          <div className="flex items-center gap-2">
            <Printer className="h-4 w-4 text-accent" />
            <h2 className="font-heading text-lg font-bold text-navy">
              Print Production Files Engine
            </h2>
          </div>

          <span
            className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
              isProductionUnlocked
                ? "bg-sage-soft text-forest"
                : "border border-amber-200 bg-amber-50 text-amber-800"
            }`}
          >
            {isProductionUnlocked ? (
              <>
                <Unlock className="h-3 w-3" />
                Unlocked · Proof v{latestProof.version} Approved
              </>
            ) : (
              <>
                <Lock className="h-3 w-3" />
                Locked Pending Proof Approval
              </>
            )}
          </span>
        </div>

        {!isProductionUnlocked ? (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
            <strong>Approval Gate Active:</strong> Production PDF/PNG generation and CSV
            variable-data processing remain locked until the customer approves the{" "}
            <strong>latest proof version</strong>.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                  Target Line Item
                </label>
                <select
                  value={selectedItemId}
                  onChange={(e) => setSelectedItemId(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none"
                >
                  <option value="">All Order Items ({items.length})</option>
                  {items.map((item, idx) => (
                    <option key={item.id} value={item.id}>
                      Item #{idx + 1}: {item.configuration?.productName || item.product_snapshot?.name}{" "}
                      ({item.configuration?.widthMm}×{item.configuration?.heightMm}mm ·{" "}
                      {item.configuration?.dpi ?? 300} DPI)
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={isGenerating}
                onClick={handleGenerateMaster}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-navy px-5 py-2.5 text-xs font-semibold text-cream hover:bg-navy-soft disabled:opacity-60"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Rendering PDF &amp; PNG...
                  </>
                ) : (
                  <>
                    <Printer className="h-3.5 w-3.5 text-accent" />
                    Generate Production Files
                  </>
                )}
              </button>
            </div>

            {genMessage.text && (
              <div
                role="alert"
                className={`rounded-lg border p-3 text-xs ${
                  genMessage.type === "error"
                    ? "border-red-300 bg-red-50 text-red-800"
                    : "border-sage/40 bg-sage-soft text-forest"
                }`}
              >
                <p className="font-medium">{genMessage.text}</p>
                {genMessage.warnings?.map((w, idx) => (
                  <p key={idx} className="mt-1 font-mono text-[11px] opacity-90">
                    Note: {w}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Server-Side CSV Variable-Data Merge */}
      <section className="rounded-xl border border-cream-dark bg-paper p-6">
        <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
          <FileSpreadsheet className="h-4 w-4 text-sage" />
          <div>
            <h2 className="font-heading text-lg font-bold text-navy">
              CSV Variable-Data Batch Merge
            </h2>
            <p className="text-xs text-muted">
              Generates one print-ready output per valid CSV row with automatic shrink-to-fit and
              horizontal tracking.
            </p>
          </div>
        </div>

        <form onSubmit={handleProcessCsv} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                Template Line Item
              </label>
              <select
                disabled={!isProductionUnlocked}
                value={csvTargetItemId}
                onChange={(e) => handleCsvItemChange(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy disabled:opacity-60"
              >
                {items.map((item, idx) => (
                  <option key={item.id} value={item.id}>
                    Item #{idx + 1}: {item.configuration?.productName || item.product_snapshot?.name}{" "}
                    ({item.configuration?.widthMm}×{item.configuration?.heightMm}mm)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-[11px] font-medium text-navy uppercase">
                CSV Batch File (.csv · UTF-8 · Max 2 MB / 250 rows)
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                disabled={!isProductionUnlocked}
                onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-1.5 text-xs text-ink file:mr-3 file:rounded file:border-0 file:bg-navy file:px-2.5 file:py-1 file:font-mono file:text-[11px] file:text-cream disabled:opacity-60"
              />
            </div>
          </div>

          {/* Placeholder Mapping & Shrink-to-Fit Rules */}
          <div className="space-y-3 rounded-lg border border-cream-dark bg-cream/40 p-4">
            <p className="font-mono text-[11px] font-semibold text-navy uppercase">
              Placeholder Mapping &amp; Text-Fitting Rules
            </p>
            <div className="space-y-3">
              {placeholders.map((ph, idx) => (
                <div
                  key={ph.id}
                  className="grid gap-2.5 rounded border border-cream-dark bg-paper p-3 text-xs sm:grid-cols-6"
                >
                  <div>
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      Placeholder
                    </label>
                    <input
                      type="text"
                      value={ph.id}
                      onChange={(e) => updatePlaceholderField(idx, "id", e.target.value)}
                      className="mt-1 w-full rounded border border-cream-dark px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      CSV Column *
                    </label>
                    <input
                      type="text"
                      value={ph.csvColumn}
                      onChange={(e) => updatePlaceholderField(idx, "csvColumn", e.target.value)}
                      className="mt-1 w-full rounded border border-cream-dark px-2 py-1 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      X / Y (mm)
                    </label>
                    <div className="mt-1 flex gap-1">
                      <input
                        type="number"
                        step="0.5"
                        value={ph.xMm}
                        onChange={(e) => updatePlaceholderField(idx, "xMm", Number(e.target.value))}
                        className="w-1/2 rounded border border-cream-dark px-1.5 py-1 font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={ph.yMm}
                        onChange={(e) => updatePlaceholderField(idx, "yMm", Number(e.target.value))}
                        className="w-1/2 rounded border border-cream-dark px-1.5 py-1 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      Box W / H (mm)
                    </label>
                    <div className="mt-1 flex gap-1">
                      <input
                        type="number"
                        step="0.5"
                        value={ph.boxWidthMm}
                        onChange={(e) =>
                          updatePlaceholderField(idx, "boxWidthMm", Number(e.target.value))
                        }
                        className="w-1/2 rounded border border-cream-dark px-1.5 py-1 font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.5"
                        value={ph.boxHeightMm}
                        onChange={(e) =>
                          updatePlaceholderField(idx, "boxHeightMm", Number(e.target.value))
                        }
                        className="w-1/2 rounded border border-cream-dark px-1.5 py-1 font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      Font Min / Init / Max (pt)
                    </label>
                    <div className="mt-1 flex gap-1">
                      <input
                        type="number"
                        value={ph.minFontSizePt}
                        onChange={(e) =>
                          updatePlaceholderField(idx, "minFontSizePt", Number(e.target.value))
                        }
                        className="w-1/3 rounded border border-cream-dark px-1 py-1 font-mono text-[11px]"
                      />
                      <input
                        type="number"
                        value={ph.initialFontSizePt}
                        onChange={(e) =>
                          updatePlaceholderField(idx, "initialFontSizePt", Number(e.target.value))
                        }
                        className="w-1/3 rounded border border-cream-dark px-1 py-1 font-mono text-[11px]"
                      />
                      <input
                        type="number"
                        value={ph.maxFontSizePt}
                        onChange={(e) =>
                          updatePlaceholderField(idx, "maxFontSizePt", Number(e.target.value))
                        }
                        className="w-1/3 rounded border border-cream-dark px-1 py-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col justify-between">
                    <label className="block font-mono text-[10px] text-muted uppercase">
                      Align &amp; Fit
                    </label>
                    <div className="mt-1 flex items-center gap-2">
                      <select
                        value={ph.align}
                        onChange={(e) => updatePlaceholderField(idx, "align", e.target.value)}
                        className="rounded border border-cream-dark px-1.5 py-1 font-mono text-[11px]"
                      >
                        <option value="center">Center</option>
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                      <label className="inline-flex items-center gap-1 font-mono text-[10px]">
                        <input
                          type="checkbox"
                          checked={ph.shrinkToFit !== false}
                          onChange={(e) =>
                            updatePlaceholderField(idx, "shrinkToFit", e.target.checked)
                          }
                        />
                        Shrink
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {csvError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{csvError}</span>
            </div>
          )}

          {csvResult && (
            <div className="rounded-lg border border-sage/40 bg-sage-soft/60 p-3.5 text-xs text-forest">
              <p className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                CSV Batch Summary: {csvResult.successfulRows} succeeded ·{" "}
                {csvResult.rejectedRows} rejected (of {csvResult.totalRows} rows)
              </p>
              {Array.isArray(csvResult.rowErrors) && csvResult.rowErrors.length > 0 && (
                <ul className="mt-2 space-y-1 font-mono text-[11px] text-red-800">
                  {csvResult.rowErrors.slice(0, 10).map((err, i) => (
                    <li key={i}>
                      Row {err.rowNumber}
                      {err.column ? ` (${err.column})` : ""}: {err.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={!isProductionUnlocked || isProcessingCsv}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-5 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-60"
          >
            {isProcessingCsv ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Processing Variable-Data CSV...
              </>
            ) : (
              <>
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Process CSV Batch
              </>
            )}
          </button>
        </form>

        {csvJobs.length > 0 && (
          <div className="mt-5 border-t border-cream-dark pt-4">
            <p className="font-mono text-[11px] font-semibold text-navy uppercase">
              Previous CSV Batches ({csvJobs.length})
            </p>
            <ul className="mt-2 space-y-2 text-xs">
              {csvJobs.map((job) => (
                <li
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-cream-dark bg-cream/40 px-3 py-2 font-mono text-[11px]"
                >
                  <span>
                    {formatDateTime(job.created_at)} · {job.processed_count}/{job.row_count} rows
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      job.status === "completed"
                        ? "bg-sage-soft text-forest"
                        : "bg-red-50 text-red-700"
                    }`}
                  >
                    {job.status}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 3. Final Print Production Files List (Private Admin-Only Downloads) */}
      <section className="rounded-xl border border-cream-dark bg-paper p-6">
        <div className="flex items-center justify-between border-b border-cream-dark pb-4">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-accent" />
            <h2 className="font-heading text-lg font-bold text-navy">
              Generated Production Files ({productionFiles.length})
            </h2>
          </div>
          <span className="font-mono text-[10px] text-muted uppercase">
            Private Storage · Admin Only
          </span>
        </div>

        {productionFiles.length === 0 ? (
          <p className="mt-4 text-xs text-muted">
            No final print production files have been generated for this order yet.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-cream-dark">
            {productionFiles.map((file) => {
              const meta = FILE_TYPE_LABELS[file.file_type] || FILE_TYPE_LABELS.pdf;
              return (
                <li
                  key={file.id}
                  className="flex flex-col justify-between gap-3 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-navy">
                        {file.file_name}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-muted">
                      {file.width_mm} × {file.height_mm} mm · {file.bleed_mm}mm bleed · {file.dpi}{" "}
                      DPI · Generated {formatDateTime(file.created_at)}
                    </p>
                  </div>

                  <a
                    href={`/api/admin/production-files/${file.id}?mode=stream`}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded border border-navy/25 bg-cream px-3 py-1.5 font-mono text-[11px] font-semibold text-navy hover:border-navy"
                  >
                    <Download className="h-3.5 w-3.5 text-accent" />
                    Download
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
