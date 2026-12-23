import sharp from "sharp";
import { computeProductionPrintSpecs, MAX_SERVER_PNG_EDGE_PX } from "./production.js";

/**
 * Server-Side Admin Pre-Press Proof Preparation Helpers.
 *
 * Reuses `computeProductionPrintSpecs()` from `src/lib/production.js` so
 * proof preparation and final production PDF/PNG generation share identical
 * trim, bleed, and pixel-dimension geometry.
 *
 * Produces clean, full-bleed PNG or JPEG buffers WITHOUT baked-in dashed
 * cut lines, labels, or visual guides—preventing preview annotations from
 * appearing on physical printed output after customer approval.
 */

export const CUSTOMER_ARTWORK_BUCKET = "customer-artwork";
export const MAX_PREPRESS_SOURCE_BYTES = 25 * 1024 * 1024; // 25 MB (matches bucket limit)
export const MAX_PREPRESS_OUTPUT_BYTES = 25 * 1024 * 1024; // 25 MB (matches proofs bucket limit)
export const MAX_PREPRESS_SOURCE_PX = 16000;
export const MAX_PREPRESS_SOURCE_PIXELS = 100_000_000;

export const PREPRESS_FIT_MODES = [
  "trim_extend_bleed",
  "cover_crop",
  "contain_pad",
];

export const PREPRESS_BLEED_HANDLINGS = ["extend_edge", "white_margin"];
export const PREPRESS_OUTPUT_FORMATS = ["png", "jpeg"];

const ARTWORK_PATH_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[A-Za-z0-9._/-]+$/i;

/**
 * Validates private `customer-artwork` storage paths against traversal or invalid characters.
 */
export function validateArtworkStoragePath(storagePath, expectedUserId = null) {
  if (typeof storagePath !== "string") {
    return { ok: false, error: "Artwork storage path is missing." };
  }

  const clean = storagePath.trim();
  if (
    !clean ||
    clean.length > 512 ||
    clean.startsWith("/") ||
    clean.includes("..") ||
    clean.includes("\\") ||
    /[\x00-\x1f\x7f]/.test(clean) ||
    !ARTWORK_PATH_REGEX.test(clean)
  ) {
    return { ok: false, error: "Invalid private artwork storage path." };
  }

  if (expectedUserId && !clean.toLowerCase().startsWith(`${String(expectedUserId).toLowerCase()}/`)) {
    return { ok: false, error: "Artwork storage path does not match design ownership." };
  }

  return { ok: true, path: clean };
}

/**
 * Inspects binary magic bytes (never trusting client MIME type or filename).
 * Raster pre-press preparation supports PNG and JPEG sources cleanly.
 */
export function detectPrepressSourceSignature(bytes) {
  if (!bytes || bytes.length < 8) {
    return { ok: false, error: "Source artwork file is empty or corrupted." };
  }

  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ok: true, format: "png", mimeType: "image/png" };
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, format: "jpeg", mimeType: "image/jpeg" };
  }

  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return {
      ok: false,
      error:
        "Source artwork is a PDF. Because PDF rasterization is unavailable here, review it directly via Inspect Private File and upload a clean print-ready PDF or PNG proof.",
    };
  }

  const head = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.slice(0, 4096))
    .trimStart();
  if ((head.startsWith("<svg") || head.startsWith("<?xml")) && /<svg[\s>]/i.test(head)) {
    return {
      ok: false,
      error:
        "Source artwork is an SVG vector file. Export it at print DPI in the Designer or vector tool before uploading a proof.",
    };
  }

  return {
    ok: false,
    error: "Unsupported source artwork format for raster proof preparation (expected PNG or JPEG).",
  };
}

/**
 * Normalizes and validates preparation options with safe defaults.
 */
export function validatePrepressOptions(input = {}) {
  const fitMode =
    typeof input.fitMode === "string" && input.fitMode.trim()
      ? input.fitMode.trim()
      : "trim_extend_bleed";
  if (!PREPRESS_FIT_MODES.includes(fitMode)) {
    return { ok: false, error: "Invalid fit/crop preparation mode." };
  }

  const bleedHandling =
    typeof input.bleedHandling === "string" && input.bleedHandling.trim()
      ? input.bleedHandling.trim()
      : "extend_edge";
  if (!PREPRESS_BLEED_HANDLINGS.includes(bleedHandling)) {
    return { ok: false, error: "Invalid bleed handling option." };
  }

  const outputFormat =
    typeof input.outputFormat === "string" && input.outputFormat.trim()
      ? input.outputFormat.trim().toLowerCase()
      : "png";
  if (!PREPRESS_OUTPUT_FORMATS.includes(outputFormat)) {
    return { ok: false, error: "Output proof format must be PNG or JPEG." };
  }

  return {
    ok: true,
    options: { fitMode, bleedHandling, outputFormat },
  };
}

/**
 * Computes exact non-distorting crop/pad geometry, bleed checks, resolution
 * diagnostics, and separate CSS overlay coordinates for a source image and specs.
 */
export function analyzePrepressLayout({
  sourceWidthPx,
  sourceHeightPx,
  specs,
  fitMode = "trim_extend_bleed",
  bleedHandling = "extend_edge",
}) {
  const srcW = Number(sourceWidthPx);
  const srcH = Number(sourceHeightPx);
  if (!Number.isFinite(srcW) || srcW <= 0 || !Number.isFinite(srcH) || srcH <= 0) {
    return { ok: false, error: "Invalid source artwork dimensions." };
  }

  const targetW = specs.pngWidthPx;
  const targetH = specs.pngHeightPx;
  const bleedPxX = Math.round(specs.bleedMm * specs.pxPerMm);
  const bleedPxY = Math.round(specs.bleedMm * specs.pxPerMm);
  const trimAreaW = Math.max(16, targetW - bleedPxX * 2);
  const trimAreaH = Math.max(16, targetH - bleedPxY * 2);

  const sourceAspect = srcW / srcH;
  const targetAspect = specs.totalWidthMm / specs.totalHeightMm;
  const trimAspect = specs.widthMm / specs.heightMm;
  const referenceAspect = fitMode === "trim_extend_bleed" ? trimAspect : targetAspect;
  const aspectDiffRatio = Math.abs(sourceAspect - referenceAspect) / referenceAspect;
  const aspectRatioMismatch = aspectDiffRatio > 0.02;

  let innerW = targetW;
  let innerH = targetH;
  let padLeft = 0;
  let padRight = 0;
  let padTop = 0;
  let padBottom = 0;
  let cropApplied = false;
  let croppedSourcePxX = 0;
  let croppedSourcePxY = 0;
  let cropPercentX = 0;
  let cropPercentY = 0;
  let scale = 1;

  if (fitMode === "cover_crop") {
    scale = Math.max(targetW / srcW, targetH / srcH);
    const scaledW = Math.round(srcW * scale);
    const scaledH = Math.round(srcH * scale);
    const excessW = Math.max(0, scaledW - targetW);
    const excessH = Math.max(0, scaledH - targetH);
    croppedSourcePxX = Math.round(excessW / scale);
    croppedSourcePxY = Math.round(excessH / scale);
    cropPercentX = Number(((croppedSourcePxX / srcW) * 100).toFixed(1));
    cropPercentY = Number(((croppedSourcePxY / srcH) * 100).toFixed(1));
    cropApplied = croppedSourcePxX > 1 || croppedSourcePxY > 1;
  } else {
    const boxW = fitMode === "trim_extend_bleed" ? trimAreaW : targetW;
    const boxH = fitMode === "trim_extend_bleed" ? trimAreaH : targetH;
    scale = Math.min(boxW / srcW, boxH / srcH);
    innerW = Math.max(1, Math.min(boxW, Math.round(srcW * scale)));
    innerH = Math.max(1, Math.min(boxH, Math.round(srcH * scale)));

    const totalPadX = Math.max(0, targetW - innerW);
    const totalPadY = Math.max(0, targetH - innerH);
    padLeft = Math.floor(totalPadX / 2);
    padRight = totalPadX - padLeft;
    padTop = Math.floor(totalPadY / 2);
    padBottom = totalPadY - padTop;
  }

  const paddingApplied = padLeft + padRight > 0 || padTop + padBottom > 0;
  const effectiveSourceDpi = Math.max(1, Math.round(specs.effectiveDpi / scale));
  const requiresUpscaling = scale > 1.02;
  const lowResolutionThreshold = Math.min(200, Math.round(specs.effectiveDpi * 0.75));
  const isLowResolution = effectiveSourceDpi < lowResolutionThreshold;

  const warnings = [];

  if (specs.dpiCapped) {
    warnings.push(
      `Proof raster dimensions were capped at ${MAX_SERVER_PNG_EDGE_PX}px (${specs.effectiveDpi} effective DPI instead of ${specs.requestedDpi} DPI) for safe browser preview.`
    );
  }

  if (aspectRatioMismatch) {
    warnings.push(
      fitMode === "cover_crop"
        ? `Source aspect ratio (${sourceAspect.toFixed(2)}:1) differs from target (${referenceAspect.toFixed(
            2
          )}:1). Center crop removes ${croppedSourcePxX} px width / ${croppedSourcePxY} px height (${Math.max(
            cropPercentX,
            cropPercentY
          )}%) instead of stretching.`
        : `Source aspect ratio (${sourceAspect.toFixed(2)}:1) differs from target (${referenceAspect.toFixed(
            2
          )}:1). Proportional fit preserved the full image with outer ${
            bleedHandling === "white_margin" ? "white padding" : "edge extension"
          }.`
    );
  }

  if (fitMode === "trim_extend_bleed" && specs.bleedMm > 0) {
    warnings.push(
      bleedHandling === "white_margin"
        ? `Source artwork was fitted inside the ${specs.widthMm} × ${specs.heightMm} mm trim box with white ${specs.bleedMm} mm margins. No colored bleed extends past the cut line—die-cut shifts may show a white edge.`
        : `Source artwork did not include separate ${specs.bleedMm} mm bleed artwork; fitted inside the ${specs.widthMm} × ${specs.heightMm} mm trim box and synthetically extended outer edge pixels by ${specs.bleedMm} mm.`
    );
  } else if (fitMode === "contain_pad" && paddingApplied) {
    warnings.push(
      bleedHandling === "white_margin"
        ? "Padding added around the artwork in white because source proportions/bleed did not fill the full-bleed canvas."
        : "Padding added around the artwork using outer edge pixel extension to fill the full-bleed canvas."
    );
  } else if (fitMode === "cover_crop" && specs.bleedMm > 0) {
    warnings.push(
      `Artwork fills the full ${specs.totalWidthMm} × ${specs.totalHeightMm} mm bleed area. Verify no critical text or logos sit inside the outer ${specs.bleedMm} mm cut margin.`
    );
  }

  if (isLowResolution) {
    warnings.push(
      `Insufficient source resolution: effective print density is ~${effectiveSourceDpi} DPI (below recommended ${specs.requestedDpi} DPI for crisp ${specs.totalWidthMm} × ${specs.totalHeightMm} mm printing).`
    );
  } else if (requiresUpscaling) {
    warnings.push(
      `Source pixels (${srcW} × ${srcH} px) are slightly smaller than ${targetW} × ${targetH} px (~${effectiveSourceDpi} DPI effective vs ${specs.effectiveDpi} DPI target); mild upscaling applied.`
    );
  }

  const bleedInsetPctX = Number(((bleedPxX / targetW) * 100).toFixed(3));
  const bleedInsetPctY = Number(((bleedPxY / targetH) * 100).toFixed(3));
  const safePxX = Math.round((specs.bleedMm + specs.safeMarginMm) * specs.pxPerMm);
  const safePxY = Math.round((specs.bleedMm + specs.safeMarginMm) * specs.pxPerMm);
  const safeInsetPctX = Number(((safePxX / targetW) * 100).toFixed(3));
  const safeInsetPctY = Number(((safePxY / targetH) * 100).toFixed(3));

  return {
    ok: true,
    plan: {
      targetW,
      targetH,
      trimAreaW,
      trimAreaH,
      innerW,
      innerH,
      padLeft,
      padRight,
      padTop,
      padBottom,
      cropApplied,
      croppedSourcePxX,
      croppedSourcePxY,
      cropPercentX,
      cropPercentY,
      paddingApplied,
      syntheticBleedApplied:
        (fitMode === "trim_extend_bleed" && specs.bleedMm > 0) ||
        (fitMode === "contain_pad" && paddingApplied),
      aspectRatioMismatch,
      sourceAspectRatio: Number(sourceAspect.toFixed(3)),
      targetAspectRatio: Number(referenceAspect.toFixed(3)),
      effectiveSourceDpi,
      requiresUpscaling,
      isLowResolution,
      geometryOverlay: {
        bleedInsetPctX,
        bleedInsetPctY,
        safeInsetPctX,
        safeInsetPctY,
      },
      warnings,
    },
  };
}

/**
 * Generates a clean full-bleed PNG or JPEG buffer suitable for `POST /api/admin/orders/[id]/proofs`
 * and downstream Phase 8 `generateProductionOutputs()`.
 */
export async function preparePrepressProofBuffer({
  sourceBytes,
  widthMm,
  heightMm,
  bleedMm = 3,
  dpi = 300,
  safeMarginMm = 4,
  fitMode = "trim_extend_bleed",
  bleedHandling = "extend_edge",
  outputFormat = "png",
  orderNumber = "",
  itemIndex = 1,
}) {
  const bytes = sourceBytes instanceof Uint8Array ? sourceBytes : new Uint8Array(sourceBytes || 0);
  if (bytes.length === 0 || bytes.length > MAX_PREPRESS_SOURCE_BYTES) {
    return {
      ok: false,
      status: bytes.length > MAX_PREPRESS_SOURCE_BYTES ? 413 : 400,
      error:
        bytes.length > MAX_PREPRESS_SOURCE_BYTES
          ? "Source artwork exceeds the 25 MB processing limit."
          : "Source artwork file is empty.",
    };
  }

  const sig = detectPrepressSourceSignature(bytes);
  if (!sig.ok) {
    return { ok: false, status: 422, error: sig.error };
  }

  const optCheck = validatePrepressOptions({ fitMode, bleedHandling, outputFormat });
  if (!optCheck.ok) {
    return { ok: false, status: 400, error: optCheck.error };
  }
  const opts = optCheck.options;

  const specCheck = computeProductionPrintSpecs({
    widthMm,
    heightMm,
    bleedMm,
    dpi,
    safeMarginMm,
  });
  if (!specCheck.ok) {
    return { ok: false, status: 400, error: specCheck.error };
  }
  const { specs } = specCheck;

  let meta;
  try {
    meta = await sharp(Buffer.from(bytes), {
      limitInputPixels: MAX_PREPRESS_SOURCE_PIXELS,
    }).metadata();
  } catch {
    return {
      ok: false,
      status: 422,
      error: "Unable to read source image metadata. The image may be corrupted or exceed pixel limits.",
    };
  }

  const rawW = Number(meta?.width) || 0;
  const rawH = Number(meta?.height) || 0;
  const swapOrientation = Number(meta?.orientation) >= 5 && Number(meta?.orientation) <= 8;
  const sourceWidthPx = swapOrientation ? rawH : rawW;
  const sourceHeightPx = swapOrientation ? rawW : rawH;

  if (
    sourceWidthPx <= 0 ||
    sourceHeightPx <= 0 ||
    sourceWidthPx > MAX_PREPRESS_SOURCE_PX ||
    sourceHeightPx > MAX_PREPRESS_SOURCE_PX
  ) {
    return {
      ok: false,
      status: 422,
      error: `Source artwork dimensions (${sourceWidthPx} × ${sourceHeightPx} px) are invalid or exceed ${MAX_PREPRESS_SOURCE_PX} px.`,
    };
  }

  const analysis = analyzePrepressLayout({
    sourceWidthPx,
    sourceHeightPx,
    specs,
    fitMode: opts.fitMode,
    bleedHandling: opts.bleedHandling,
  });
  if (!analysis.ok) {
    return { ok: false, status: 400, error: analysis.error };
  }
  const { plan } = analysis;

  let pipeline = sharp(Buffer.from(bytes), {
    limitInputPixels: MAX_PREPRESS_SOURCE_PIXELS,
  })
    .rotate()
    .toColorspace("srgb");

  if (opts.fitMode === "cover_crop") {
    pipeline = pipeline.resize(plan.targetW, plan.targetH, {
      fit: "cover",
      position: "centre",
      kernel: sharp.kernel.lanczos3,
    });
  } else {
    pipeline = pipeline.resize(plan.innerW, plan.innerH, {
      fit: "fill",
      kernel: sharp.kernel.lanczos3,
    });

    if (plan.paddingApplied) {
      pipeline = pipeline.extend({
        top: plan.padTop,
        bottom: plan.padBottom,
        left: plan.padLeft,
        right: plan.padRight,
        extendWith: opts.bleedHandling === "white_margin" ? "background" : "copy",
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      });
    }
  }

  let outputBuffer;
  let mimeType;
  let extension;

  if (opts.outputFormat === "jpeg") {
    outputBuffer = await pipeline
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .withMetadata({ density: specs.effectiveDpi })
      .toBuffer();
    mimeType = "image/jpeg";
    extension = "jpg";
  } else {
    outputBuffer = await pipeline
      .png({ compressionLevel: 6 })
      .withMetadata({ density: specs.effectiveDpi })
      .toBuffer();
    mimeType = "image/png";
    extension = "png";
  }

  if (outputBuffer.length > MAX_PREPRESS_OUTPUT_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "Prepared proof file exceeds the 25 MB upload limit. Try JPEG format.",
    };
  }

  const cleanOrderToken =
    String(orderNumber || "ORDER")
      .replace(/[^A-Za-z0-9-]+/g, "")
      .slice(0, 32) || "ORDER";
  const filename = `${cleanOrderToken}-item${itemIndex}-prepress-${specs.widthMm}x${specs.heightMm}mm.${extension}`;

  return {
    ok: true,
    outputBuffer,
    mimeType,
    extension,
    filename,
    report: {
      source: {
        widthPx: sourceWidthPx,
        heightPx: sourceHeightPx,
        format: sig.format,
        mimeType: sig.mimeType,
        bytes: bytes.length,
        aspectRatio: plan.sourceAspectRatio,
      },
      output: {
        widthPx: plan.targetW,
        heightPx: plan.targetH,
        trimWidthMm: specs.widthMm,
        trimHeightMm: specs.heightMm,
        bleedMm: specs.bleedMm,
        safeMarginMm: specs.safeMarginMm,
        widthMm: specs.totalWidthMm,
        heightMm: specs.totalHeightMm,
        requestedDpi: specs.requestedDpi,
        effectiveDpi: specs.effectiveDpi,
        effectiveSourceDpi: plan.effectiveSourceDpi,
        format: opts.outputFormat,
        mimeType,
        bytes: outputBuffer.length,
      },
      geometryOverlay: plan.geometryOverlay,
      transformations: {
        fitMode: opts.fitMode,
        bleedHandling: opts.bleedHandling,
        cropApplied: plan.cropApplied,
        croppedSourcePxX: plan.croppedSourcePxX,
        croppedSourcePxY: plan.croppedSourcePxY,
        cropPercentX: plan.cropPercentX,
        cropPercentY: plan.cropPercentY,
        paddingApplied: plan.paddingApplied,
        padLeftPx: plan.padLeft,
        padRightPx: plan.padRight,
        padTopPx: plan.padTop,
        padBottomPx: plan.padBottom,
        syntheticBleedApplied: plan.syntheticBleedApplied,
        aspectRatioMismatch: plan.aspectRatioMismatch,
        requiresUpscaling: plan.requiresUpscaling,
        isLowResolution: plan.isLowResolution,
        warnings: plan.warnings,
      },
    },
  };
}
