"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCheck,
  Loader2,
  Sliders,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

const FIT_MODE_OPTIONS = [
  {
    value: "trim_extend_bleed",
    label: "Fit Inside Trim + Extend Bleed",
    hint: "Preserves 100% of artwork inside the cut line; extends or pads outer bleed.",
  },
  {
    value: "cover_crop",
    label: "Fill Full Bleed (Center Crop)",
    hint: "Proportionally fills bleed edge-to-edge; center-crops excess if aspect ratios differ.",
  },
  {
    value: "contain_pad",
    label: "Contain Full Image (No Crop / Pad)",
    hint: "Fits entire image inside full bleed without cropping or stretching.",
  },
];

const BLEED_HANDLING_OPTIONS = [
  {
    value: "extend_edge",
    label: "Extend Outer Edge Pixels (Synthetic Bleed)",
  },
  {
    value: "white_margin",
    label: "Plain White Margin (#FFFFFF)",
  },
];

const ZOOM_LEVELS = [75, 100, 150, 200];

function dataUrlToFile(dataUrl, filename, mimeType) {
  const parts = String(dataUrl || "").split(",");
  const base64 = parts[1] || "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mimeType });
}

function formatKb(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Administrator-only Pre-Press Proof Preparation workspace.
 * Loads an item's private uploaded customer artwork on the server, generates a
 * clean full-bleed PNG/JPEG preview without baked-in guide markings, shows
 * separate Trim/Bleed/Safe overlays at configurable zoom, and stages the clean
 * file into the existing proof upload form without auto-uploading.
 */
export default function AdminProofPrepPanel({
  order,
  onStagePreparedProof,
}) {
  const items = Array.isArray(order?.order_items) ? order.order_items : [];
  const uploadItems = items
    .map((item, idx) => ({ item, itemNumber: idx + 1 }))
    .filter(
      ({ item }) =>
        item?.designs?.source_type === "upload" && Boolean(item?.designs?.uploaded_file_path)
    );

  const [selectedUploadItemId, setSelectedUploadItemId] = useState(
    () => uploadItems[0]?.item?.id || ""
  );
  const [fitMode, setFitMode] = useState("trim_extend_bleed");
  const [bleedHandling, setBleedHandling] = useState("extend_edge");
  const [outputFormat, setOutputFormat] = useState("png");

  const [isPreparing, setIsPreparing] = useState(false);
  const [prepError, setPrepError] = useState("");
  const [prepResult, setPrepResult] = useState(null);
  const [stagedSuccess, setStagedSuccess] = useState("");

  // Separate visual-only overlay & zoom state (never written into output bytes)
  const [zoomPct, setZoomPct] = useState(100);
  const [showBleedGuide, setShowBleedGuide] = useState(true);
  const [showTrimGuide, setShowTrimGuide] = useState(true);
  const [showSafeGuide, setShowSafeGuide] = useState(true);

  if (uploadItems.length === 0) {
    return (
      <section className="rounded-xl border border-cream-dark bg-paper p-6">
        <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
          <Sliders className="h-4 w-4 text-sage" />
          <h2 className="font-heading text-lg font-bold text-navy">
            Pre-Press Proof Preparation
          </h2>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          No order items currently reference a private uploaded image (`customer-artwork`). If an
          item uses a browser canvas design, upload your exported proof file directly below.
        </p>
      </section>
    );
  }

  async function handlePrepareProof(e) {
    e.preventDefault();
    if (!selectedUploadItemId || isPreparing) return;

    setIsPreparing(true);
    setPrepError("");
    setStagedSuccess("");

    try {
      const res = await fetch(`/api/admin/orders/${order.id}/prepress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderItemId: selectedUploadItemId,
          fitMode,
          bleedHandling,
          outputFormat,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setPrepError(data.error || "Unable to prepare pre-press proof.");
        return;
      }

      setPrepResult(data);
    } catch {
      setPrepError("Network error while preparing pre-press proof.");
    } finally {
      setIsPreparing(false);
    }
  }

  function handleStageFile() {
    if (!prepResult?.previewDataUrl) return;
    const cleanFile = dataUrlToFile(
      prepResult.previewDataUrl,
      prepResult.filename,
      prepResult.mimeType
    );
    const { output, transformations } = prepResult.report;
    const suggestedNotes = `Pre-press proof prepared (${output.trimWidthMm}x${output.trimHeightMm}mm trim, ${output.bleedMm}mm bleed, ${output.effectiveDpi} DPI, fit: ${transformations.fitMode}). Please verify edges and artwork before approving.`;

    onStagePreparedProof?.({
      file: cleanFile,
      orderItemId: prepResult.orderItemId,
      suggestedNotes,
      report: prepResult.report,
    });
    setStagedSuccess(
      `Staged clean file "${prepResult.filename}" into the Upload Proof form below. Review and click Upload Proof explicitly to send to the customer.`
    );
  }

  const report = prepResult?.report || null;
  const overlays = report?.geometryOverlay || null;
  const outW = report?.output?.widthPx || 1;
  const outH = report?.output?.heightPx || 1;
  const baseMaxPx = 360;
  const scaleToBase = baseMaxPx / Math.max(outW, outH);
  const frameWidthPx = Math.round(outW * scaleToBase * (zoomPct / 100));
  const frameHeightPx = Math.round(outH * scaleToBase * (zoomPct / 100));

  return (
    <section className="rounded-xl border border-cream-dark bg-paper p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-accent" />
          <div>
            <h2 className="font-heading text-lg font-bold text-navy">
              Pre-Press Proof Preparation
            </h2>
            <p className="text-xs text-muted">
              Inspect private customer uploads against print bleed/trim specs and stage a clean
              proof file before uploading.
            </p>
          </div>
        </div>
        <span className="rounded bg-cream px-2.5 py-1 font-mono text-[10px] font-semibold text-navy uppercase">
          Preview Only · No Auto-Upload
        </span>
      </div>

      <form onSubmit={handlePrepareProof} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block font-mono text-[11px] font-medium text-navy uppercase">
              Source Uploaded Item *
            </label>
            <select
              value={selectedUploadItemId}
              onChange={(e) => {
                setSelectedUploadItemId(e.target.value);
                setPrepResult(null);
                setStagedSuccess("");
              }}
              className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none"
            >
              {uploadItems.map(({ item, itemNumber }) => {
                const cfg = item.configuration || {};
                return (
                  <option key={item.id} value={item.id}>
                    Item #{itemNumber}: {cfg.productName || item.product_snapshot?.name} (
                    {cfg.widthMm}×{cfg.heightMm}mm · {cfg.bleedMm ?? 3}mm bleed ·{" "}
                    {cfg.dpi ?? 300} DPI)
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] font-medium text-navy uppercase">
              Fit &amp; Crop Mode
            </label>
            <select
              value={fitMode}
              onChange={(e) => setFitMode(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none"
            >
              {FIT_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-muted">
              {FIT_MODE_OPTIONS.find((o) => o.value === fitMode)?.hint}
            </p>
          </div>

          <div>
            <label className="block font-mono text-[11px] font-medium text-navy uppercase">
              Bleed / Margin Handling
            </label>
            <select
              value={bleedHandling}
              onChange={(e) => setBleedHandling(e.target.value)}
              disabled={fitMode === "cover_crop"}
              className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none disabled:opacity-60"
            >
              {BLEED_HANDLING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] font-medium text-navy uppercase">
              Clean Proof Output Format
            </label>
            <select
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 text-xs text-navy focus:border-navy focus:outline-none"
            >
              <option value="png">PNG (Lossless Print Master)</option>
              <option value="jpeg">JPEG (95% High Quality)</option>
            </select>
          </div>
        </div>

        {prepError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{prepError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isPreparing}
            className="inline-flex items-center gap-2 rounded-md bg-navy px-4 py-2 text-xs font-semibold text-cream hover:bg-navy-soft disabled:opacity-60"
          >
            {isPreparing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Preparing Clean Proof...
              </>
            ) : (
              <>
                <Eye className="h-3.5 w-3.5 text-accent" />
                Prepare &amp; Preview Proof
              </>
            )}
          </button>
        </div>
      </form>

      {prepResult && report && (
        <div className="mt-6 space-y-5 border-t border-cream-dark pt-6">
          {/* Separate Visual Preview Controls (Zoom & Guide Toggles) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cream-dark bg-cream/50 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-navy">
                <input
                  type="checkbox"
                  checked={showBleedGuide}
                  onChange={(e) => setShowBleedGuide(e.target.checked)}
                  className="accent-amber-600"
                />
                Bleed ({report.output.widthMm}×{report.output.heightMm}mm)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-navy">
                <input
                  type="checkbox"
                  checked={showTrimGuide}
                  onChange={(e) => setShowTrimGuide(e.target.checked)}
                  className="accent-red-600"
                />
                Trim ({report.output.trimWidthMm}×{report.output.trimHeightMm}mm)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-navy">
                <input
                  type="checkbox"
                  checked={showSafeGuide}
                  onChange={(e) => setShowSafeGuide(e.target.checked)}
                  className="accent-emerald-700"
                />
                Safe Area
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <ZoomOut className="h-3.5 w-3.5 text-muted" />
              {ZOOM_LEVELS.map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoomPct(z)}
                  className={`rounded px-2 py-1 font-mono text-[11px] font-semibold ${
                    zoomPct === z
                      ? "bg-navy text-cream"
                      : "border border-cream-dark bg-paper text-navy hover:border-navy/40"
                  }`}
                >
                  {z}%
                </button>
              ))}
              <ZoomIn className="h-3.5 w-3.5 text-muted" />
            </div>
          </div>

          {/* Scrollable Zoom Preview Stage with SEPARATE pointer-events-none overlays */}
          <div className="overflow-auto rounded-xl border border-cream-dark bg-[#eae6dc] p-6">
            <div
              className="relative mx-auto shadow-md"
              style={{
                width: `${frameWidthPx}px`,
                height: `${frameHeightPx}px`,
              }}
            >
              {/* Clean output image — contains ZERO lines, labels, or annotations */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={prepResult.previewDataUrl}
                alt="Prepared clean proof artwork"
                className="block h-full w-full select-none object-fill"
              />

              {/* Visual-only Bleed boundary overlay */}
              {showBleedGuide && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 border-2 border-dashed border-amber-500/90"
                />
              )}

              {/* Visual-only Trim/Cut line overlay */}
              {showTrimGuide && overlays && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute border-2 border-dashed border-red-600"
                  style={{
                    left: `${overlays.bleedInsetPctX}%`,
                    right: `${overlays.bleedInsetPctX}%`,
                    top: `${overlays.bleedInsetPctY}%`,
                    bottom: `${overlays.bleedInsetPctY}%`,
                  }}
                />
              )}

              {/* Visual-only Safe Zone overlay */}
              {showSafeGuide && overlays && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute border border-dotted border-emerald-700"
                  style={{
                    left: `${overlays.safeInsetPctX}%`,
                    right: `${overlays.safeInsetPctX}%`,
                    top: `${overlays.safeInsetPctY}%`,
                    bottom: `${overlays.safeInsetPctY}%`,
                  }}
                />
              )}
            </div>

            <p className="mt-3 text-center font-mono text-[11px] text-navy/80">
              Guides shown above are visual browser overlays only — the exported/staged proof file
              is clean edge-to-edge full-bleed artwork.
            </p>
          </div>

          {/* Pre-Press Dimensions, DPI & Transformation Diagnostics */}
          <div className="grid gap-4 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-cream-dark bg-cream/40 p-4">
              <p className="font-mono text-[10px] font-semibold text-muted uppercase">
                Source Private Upload
              </p>
              <dl className="mt-2 space-y-1">
                <div className="flex justify-between">
                  <dt className="text-muted">Dimensions</dt>
                  <dd className="font-mono font-semibold text-navy">
                    {report.source.widthPx} × {report.source.heightPx} px
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Aspect Ratio</dt>
                  <dd className="font-mono text-navy">{report.source.aspectRatio}:1</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Format / Size</dt>
                  <dd className="font-mono text-navy uppercase">
                    {report.source.format} · {formatKb(report.source.bytes)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-cream-dark bg-cream/40 p-4">
              <p className="font-mono text-[10px] font-semibold text-muted uppercase">
                Prepared Full-Bleed Output
              </p>
              <dl className="mt-2 space-y-1">
                <div className="flex justify-between">
                  <dt className="text-muted">Output Pixels</dt>
                  <dd className="font-mono font-semibold text-navy">
                    {report.output.widthPx} × {report.output.heightPx} px
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Print Size (incl. Bleed)</dt>
                  <dd className="font-mono text-navy">
                    {report.output.widthMm} × {report.output.heightMm} mm ({report.output.bleedMm}
                    mm bleed)
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Effective Source DPI</dt>
                  <dd className="font-mono font-semibold text-navy">
                    {report.output.effectiveSourceDpi} DPI (Target {report.output.effectiveDpi} DPI)
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Explicit Crop / Pad / Bleed / Resolution Warnings */}
          <div className="rounded-lg border border-cream-dark bg-cream/30 p-4 text-xs">
            <p className="font-mono text-[10px] font-semibold text-navy uppercase">
              Applied Transformations &amp; Checks
            </p>
            <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px]">
              <span className="rounded bg-paper px-2 py-0.5 text-navy border border-cream-dark">
                Mode: {report.transformations.fitMode}
              </span>
              {report.transformations.cropApplied && (
                <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900 border border-amber-200">
                  Cropped: {report.transformations.croppedSourcePxX}×
                  {report.transformations.croppedSourcePxY} px (
                  {Math.max(
                    report.transformations.cropPercentX,
                    report.transformations.cropPercentY
                  )}
                  %)
                </span>
              )}
              {report.transformations.paddingApplied && (
                <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900 border border-amber-200">
                  {report.transformations.bleedHandling === "white_margin"
                    ? "White Margin"
                    : "Synthetic Edge Bleed"}
                  : {report.transformations.padLeftPx + report.transformations.padRightPx}×
                  {report.transformations.padTopPx + report.transformations.padBottomPx} px
                </span>
              )}
              {report.transformations.requiresUpscaling && (
                <span className="rounded bg-red-50 px-2 py-0.5 text-red-800 border border-red-200">
                  Upscaled (~{report.output.effectiveSourceDpi} DPI source)
                </span>
              )}
            </div>

            {report.transformations.warnings?.length > 0 && (
              <ul className="mt-3 space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950">
                {report.transformations.warnings.map((w, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {stagedSuccess && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-sage/40 bg-sage-soft p-3 text-xs text-forest"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{stagedSuccess}</span>
            </div>
          )}

          {/* Stage or Download Actions (never auto-uploads) */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleStageFile}
              className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              <FileCheck className="h-3.5 w-3.5" />
              Stage Clean Proof for Upload
            </button>

            <a
              href={prepResult.previewDataUrl}
              download={prepResult.filename}
              className="inline-flex items-center gap-1.5 rounded-md border border-navy/25 bg-paper px-4 py-2 font-mono text-xs font-semibold text-navy hover:border-navy"
            >
              <Download className="h-3.5 w-3.5 text-accent" />
              Download Clean {report.output.format.toUpperCase()}
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
