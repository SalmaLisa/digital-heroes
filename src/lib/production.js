import sharp from "sharp";
import { PDFDocument, StandardFonts, rgb, setCharacterSpacing } from "pdf-lib";

/**
 * Server-Side Print Production Engine for Digital Heroes.
 *
 * Uses `pdf-lib` (vector PDF dimensions, BleedBox, TrimBox, embedded raster or
 * copied proof pages, vector variable-data text) and `sharp` (SVG overlay
 * compositing and high-DPI PNG generation).
 *
 * Security & correctness guarantees:
 *  - Never imports browser Fabric.js into Node.js server routes.
 *  - Derives dimensions, bleed, and DPI from authoritative server order/product specs.
 *  - Uses the latest approved proof file as source of truth.
 */

export const PRODUCTION_BUCKET = "production-files";
export const PROOFS_BUCKET = "proofs";
export const MM_TO_PT = 72 / 25.4;
export const MAX_SERVER_PNG_EDGE_PX = 4800; // Prevents OOM on giant banners at high DPI

function sanitizeSlugToken(value, fallback = "Output", maxLen = 40) {
  const cleaned = String(value || "")
    .replace(/[^A-Za-z0-9-]+/g, "")
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function formatOrderDateToken(isoOrDate = new Date()) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const y = valid.getUTCFullYear();
  const m = String(valid.getUTCMonth() + 1).padStart(2, "0");
  const day = String(valid.getUTCDate()).padStart(2, "0");
  return `${y}${m}${day}`;
}

/**
 * Builds deterministic PRD filename: `OrderID_ProductType_Date_Output.{ext}`
 */
export function buildProductionFileName({
  orderNumber,
  orderId,
  productName,
  dateToken,
  outputLabel = "PrintMaster",
  extension = "pdf",
}) {
  const orderToken = sanitizeSlugToken(orderNumber || String(orderId).slice(0, 8), "ORDER", 32);
  const productToken = sanitizeSlugToken(productName || "Print", "Print", 32);
  const datePart = sanitizeSlugToken(dateToken || formatOrderDateToken(), "20260101", 8);
  const outputPart = sanitizeSlugToken(outputLabel, "Output", 48);
  const extPart = extension === "png" ? "png" : "pdf";
  return `${orderToken}_${productToken}_${datePart}_${outputPart}.${extPart}`;
}

export function buildProductionStoragePath(orderId, fileName, subDir = "") {
  const cleanSub = subDir
    ? subDir.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
    : "";
  return cleanSub ? `${orderId}/${cleanSub}/${fileName}` : `${orderId}/${fileName}`;
}

/**
 * Validates and computes print coordinates in PDF points (pt) and raster pixels (px).
 */
export function computeProductionPrintSpecs({
  widthMm,
  heightMm,
  bleedMm = 3,
  dpi = 300,
  safeMarginMm = 4,
}) {
  const wMm = Number(widthMm);
  const hMm = Number(heightMm);
  const bMm = Number(bleedMm);
  const targetDpi = Math.round(Number(dpi));
  const safeMm = Math.max(1, Number(safeMarginMm) || 4);

  if (!Number.isFinite(wMm) || wMm < 10 || wMm > 2000) {
    return { ok: false, error: "Invalid print width (must be 10–2000 mm)." };
  }
  if (!Number.isFinite(hMm) || hMm < 10 || hMm > 2000) {
    return { ok: false, error: "Invalid print height (must be 10–2000 mm)." };
  }
  if (!Number.isFinite(bMm) || bMm < 0 || bMm > 25) {
    return { ok: false, error: "Invalid bleed specification (must be 0–25 mm)." };
  }
  if (!Number.isFinite(targetDpi) || targetDpi < 72 || targetDpi > 1200) {
    return { ok: false, error: "Invalid DPI specification (must be 72–1200 DPI)." };
  }

  const totalWidthMm = Number((wMm + bMm * 2).toFixed(2));
  const totalHeightMm = Number((hMm + bMm * 2).toFixed(2));

  const trimWidthPt = wMm * MM_TO_PT;
  const trimHeightPt = hMm * MM_TO_PT;
  const bleedPt = bMm * MM_TO_PT;
  const totalWidthPt = totalWidthMm * MM_TO_PT;
  const totalHeightPt = totalHeightMm * MM_TO_PT;

  const rawWidthPx = Math.round((totalWidthMm / 25.4) * targetDpi);
  const rawHeightPx = Math.round((totalHeightMm / 25.4) * targetDpi);
  const maxEdge = Math.max(rawWidthPx, rawHeightPx);
  const scaleFactor = maxEdge > MAX_SERVER_PNG_EDGE_PX ? MAX_SERVER_PNG_EDGE_PX / maxEdge : 1;

  const pngWidthPx = Math.max(16, Math.round(rawWidthPx * scaleFactor));
  const pngHeightPx = Math.max(16, Math.round(rawHeightPx * scaleFactor));
  const effectiveDpi = Math.max(72, Math.round(targetDpi * scaleFactor));

  return {
    ok: true,
    specs: {
      widthMm: wMm,
      heightMm: hMm,
      bleedMm: bMm,
      safeMarginMm: Math.min(safeMm, Math.min(wMm, hMm) / 3),
      requestedDpi: targetDpi,
      effectiveDpi,
      dpiCapped: scaleFactor < 1,
      totalWidthMm,
      totalHeightMm,
      trimWidthPt,
      trimHeightPt,
      bleedPt,
      totalWidthPt,
      totalHeightPt,
      pngWidthPx,
      pngHeightPx,
      pxPerMm: pngWidthPx / totalWidthMm,
    },
  };
}

/**
 * Inspects proof magic bytes to determine rendering pipeline (`png` | `jpeg` | `pdf`).
 */
export function detectStoredProofFormat(bytes) {
  if (!bytes || bytes.length < 5) return "unknown";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "pdf";
  }
  return "unknown";
}

function parseHexColor(hex = "#0D0E1B") {
  const clean = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.slice(1) : "0D0E1B";
  return {
    hex: `#${clean.toUpperCase()}`,
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolvePdfFontName(fontFamily) {
  switch (fontFamily) {
    case "times":
      return { bold: StandardFonts.TimesRomanBold, normal: StandardFonts.TimesRoman, svg: "Georgia, serif" };
    case "courier":
      return { bold: StandardFonts.CourierBold, normal: StandardFonts.Courier, svg: "Courier New, monospace" };
    case "helvetica":
    default:
      return { bold: StandardFonts.HelveticaBold, normal: StandardFonts.Helvetica, svg: "Arial, Helvetica, sans-serif" };
  }
}

/**
 * Fits variable text into a placeholder bounding box inside the printable zone,
 * applying shrink-to-fit font sizing down to `minFontSizePt` and horizontal
 * tracking compression down to `trackingMin` (in em units) when needed.
 */
export function fitTextToPlaceholder({
  text,
  placeholder,
  font,
}) {
  const rawText = String(text || "").trim();
  if (!rawText) {
    return {
      fits: false,
      reason: "Value is empty.",
    };
  }

  const minFontPt = Math.max(4, Number(placeholder.minFontSizePt) || 8);
  const maxFontPt = Math.max(minFontPt, Math.min(300, Number(placeholder.maxFontSizePt) || 120));
  const initialPt = Math.max(
    minFontPt,
    Math.min(maxFontPt, Number(placeholder.initialFontSizePt) || 32)
  );
  const trackingMin = Math.max(-0.2, Math.min(0, Number(placeholder.trackingMin ?? -0.05)));
  const allowShrink = placeholder.shrinkToFit !== false;
  const boxWidthPt = Number(placeholder.boxWidthMm) * MM_TO_PT;

  const measure = (sizePt, trackingEm) => {
    const baseW = font.widthOfTextAtSize(rawText, sizePt);
    const gaps = Math.max(0, rawText.length - 1);
    return Math.max(1, baseW + gaps * (trackingEm * sizePt));
  };

  // Ensure standard PDF Type1 font can encode all characters before measuring
  try {
    font.widthOfTextAtSize(rawText, 12);
  } catch {
    return {
      fits: false,
      reason: `Text "${rawText}" contains characters not supported by standard print PDF fonts.`,
    };
  }

  // Step 1: Try initial font size with zero tracking
  const initialWidth = measure(initialPt, 0);
  if (initialWidth <= boxWidthPt) {
    return {
      fits: true,
      resized: false,
      trackingAdjusted: false,
      text: rawText,
      fontSizePt: initialPt,
      trackingEm: 0,
      charSpacingPt: 0,
      measuredWidthPt: Number(initialWidth.toFixed(2)),
      boxWidthPt: Number(boxWidthPt.toFixed(2)),
    };
  }

  if (!allowShrink) {
    return {
      fits: false,
      reason: `Text "${rawText}" (${initialWidth.toFixed(1)} pt) exceeds box (${boxWidthPt.toFixed(1)} pt) with shrink-to-fit disabled.`,
    };
  }

  // Step 2: Shrink font size in 0.5pt steps down to minFontPt
  for (let size = initialPt - 0.5; size >= minFontPt; size -= 0.5) {
    const roundedSize = Number(size.toFixed(1));
    const w = measure(roundedSize, 0);
    if (w <= boxWidthPt) {
      return {
        fits: true,
        resized: true,
        trackingAdjusted: false,
        text: rawText,
        fontSizePt: roundedSize,
        trackingEm: 0,
        charSpacingPt: 0,
        measuredWidthPt: Number(w.toFixed(2)),
        boxWidthPt: Number(boxWidthPt.toFixed(2)),
      };
    }
  }

  // Step 3: At minFontPt, compress horizontal tracking toward trackingMin
  if (trackingMin < 0) {
    for (let t = -0.005; t >= trackingMin - 0.0001; t -= 0.005) {
      const clampedT = Number(Math.max(trackingMin, t).toFixed(4));
      const w = measure(minFontPt, clampedT);
      if (w <= boxWidthPt) {
        return {
          fits: true,
          resized: true,
          trackingAdjusted: true,
          text: rawText,
          fontSizePt: minFontPt,
          trackingEm: clampedT,
          charSpacingPt: Number((clampedT * minFontPt).toFixed(3)),
          measuredWidthPt: Number(w.toFixed(2)),
          boxWidthPt: Number(boxWidthPt.toFixed(2)),
        };
      }
    }
  }

  const minWidth = measure(minFontPt, trackingMin);
  return {
    fits: false,
    reason: `Text "${rawText}" cannot fit inside ${Number(placeholder.boxWidthMm)} mm box even at minimum ${minFontPt} pt font size (${minWidth.toFixed(1)} pt > ${boxWidthPt.toFixed(1)} pt).`,
  };
}

/**
 * Generates SVG text layer for sharp PNG compositing matching PDF placeholder geometry.
 */
function buildPlaceholderSvgOverlay(specs, fittedOverlays) {
  const nodes = fittedOverlays
    .map((entry) => {
      const { placeholder, fit } = entry;
      const color = parseHexColor(placeholder.colorHex).hex;
      const fontInfo = resolvePdfFontName(placeholder.fontFamily);
      const fontWeight = placeholder.bold === false ? "normal" : "bold";
      const fontSizePx = (fit.fontSizePt / MM_TO_PT) * specs.pxPerMm;
      const letterSpacingPx = (fit.trackingEm || 0) * fontSizePx;

      // Coordinates relative to trim box (offset by bleedMm into full bleed canvas)
      const boxLeftPx = (specs.bleedMm + Number(placeholder.xMm)) * specs.pxPerMm;
      const boxWidthPx = Number(placeholder.boxWidthMm) * specs.pxPerMm;
      const boxTopPx = (specs.bleedMm + Number(placeholder.yMm)) * specs.pxPerMm;
      const boxHeightPx = Number(placeholder.boxHeightMm) * specs.pxPerMm;
      const baselineYPx = boxTopPx + boxHeightPx / 2 + fontSizePx * 0.35;

      let anchor = "middle";
      let xPx = boxLeftPx + boxWidthPx / 2;
      if (placeholder.align === "left") {
        anchor = "start";
        xPx = boxLeftPx;
      } else if (placeholder.align === "right") {
        anchor = "end";
        xPx = boxLeftPx + boxWidthPx;
      }

      return `<text x="${xPx.toFixed(2)}" y="${baselineYPx.toFixed(2)}" font-family="${escapeXml(
        fontInfo.svg
      )}" font-size="${fontSizePx.toFixed(2)}" font-weight="${fontWeight}" letter-spacing="${letterSpacingPx.toFixed(
        2
      )}px" text-anchor="${anchor}" fill="${color}">${escapeXml(fit.text)}</text>`;
    })
    .join("");

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${specs.pngWidthPx}" height="${specs.pngHeightPx}" viewBox="0 0 ${specs.pngWidthPx} ${specs.pngHeightPx}">${nodes}</svg>`
  );
}

/**
 * Generates final print-ready PDF (with MediaBox, BleedBox, TrimBox) and
 * high-resolution PNG (when approved proof is PNG/JPEG) on the server.
 */
export async function generateProductionOutputs({
  proofBytes,
  specs,
  overlays = [],
}) {
  const proofFormat = detectStoredProofFormat(proofBytes);
  if (proofFormat === "unknown") {
    return {
      ok: false,
      error: "Approved proof file format is unrecognized or corrupted.",
    };
  }

  const warnings = [];
  if (specs.dpiCapped) {
    warnings.push(
      `PNG output rasterized at ${specs.effectiveDpi} DPI (capped at ${MAX_SERVER_PNG_EDGE_PX}px max edge to prevent memory exhaustion); PDF retains exact vector dimensions.`
    );
  }

  // 1. Build target PDF document and embed/fit variable-data fonts cleanly
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle("Digital Heroes Print-Ready Production File");
  pdfDoc.setProducer("Digital Heroes Server Print Engine");

  const fontCache = new Map();
  async function getFont(family, bold = true) {
    const key = `${family || "helvetica"}:${bold ? "b" : "n"}`;
    if (fontCache.has(key)) return fontCache.get(key);
    const info = resolvePdfFontName(family);
    const embedded = await pdfDoc.embedFont(bold ? info.bold : info.normal);
    fontCache.set(key, embedded);
    return embedded;
  }

  // Fit all overlays using authoritative pdf-lib font metrics first
  const fittedOverlays = [];
  for (const overlay of overlays) {
    const font = await getFont(overlay.placeholder.fontFamily, overlay.placeholder.bold !== false);
    const fit = fitTextToPlaceholder({
      text: overlay.text,
      placeholder: overlay.placeholder,
      font,
    });
    if (!fit.fits) {
      return {
        ok: false,
        failedPlaceholder: overlay.placeholder,
        error: fit.reason,
      };
    }
    fittedOverlays.push({ placeholder: overlay.placeholder, font, fit });
  }

  const page = pdfDoc.addPage([specs.totalWidthPt, specs.totalHeightPt]);
  page.setMediaBox(0, 0, specs.totalWidthPt, specs.totalHeightPt);
  page.setBleedBox(0, 0, specs.totalWidthPt, specs.totalHeightPt);
  page.setTrimBox(specs.bleedPt, specs.bleedPt, specs.trimWidthPt, specs.trimHeightPt);

  let pngBuffer = null;

  if (proofFormat === "png" || proofFormat === "jpeg") {
    // Rasterize high-resolution base artwork at exact bleed pixel size
    const basePipeline = sharp(Buffer.from(proofBytes))
      .rotate()
      .resize(specs.pngWidthPx, specs.pngHeightPx, { fit: "fill" });

    let finalPngPipeline = basePipeline;
    if (fittedOverlays.length > 0) {
      const overlaySvg = buildPlaceholderSvgOverlay(specs, fittedOverlays);
      finalPngPipeline = sharp(await basePipeline.png().toBuffer()).composite([
        { input: overlaySvg, top: 0, left: 0 },
      ]);
    }

    pngBuffer = await finalPngPipeline
      .png({ compressionLevel: 6 })
      .withMetadata({ density: specs.effectiveDpi })
      .toBuffer();

    // Embed clean base raster (before text overlays) into PDF so variable text stays crisp vector!
    const cleanBasePng = await sharp(Buffer.from(proofBytes))
      .rotate()
      .resize(specs.pngWidthPx, specs.pngHeightPx, { fit: "fill" })
      .png()
      .toBuffer();
    const pdfBgImage = await pdfDoc.embedPng(cleanBasePng);
    page.drawImage(pdfBgImage, {
      x: 0,
      y: 0,
      width: specs.totalWidthPt,
      height: specs.totalHeightPt,
    });
  } else if (proofFormat === "pdf") {
    // Embed first page of approved proof PDF at exact full-bleed dimensions
    const sourcePdf = await PDFDocument.load(proofBytes);
    if (sourcePdf.getPageCount() < 1) {
      return { ok: false, error: "Approved proof PDF has zero pages." };
    }
    const sourcePage = sourcePdf.getPages()[0];
    if (sourcePage?.node?.Contents()) {
      const [embeddedPage] = await pdfDoc.embedPdf(sourcePdf, [0]);
      page.drawPage(embeddedPage, {
        x: 0,
        y: 0,
        width: specs.totalWidthPt,
        height: specs.totalHeightPt,
      });
    } else {
      // Blank proof PDF page (no /Contents stream): preserve clean white substrate
      page.drawRectangle({
        x: 0,
        y: 0,
        width: specs.totalWidthPt,
        height: specs.totalHeightPt,
        color: rgb(1, 1, 1),
      });
    }
    warnings.push(
      "Approved proof is a PDF; high-resolution vector print PDF generated. Raster PNG output is omitted because no PDF-to-raster engine (Poppler/Ghostscript) runs in this Node environment."
    );
  }

  // Draw fitted variable-data placeholders as crisp PDF vector text inside printable zone
  for (const entry of fittedOverlays) {
    const { placeholder, font, fit } = entry;
    const { r, g, b } = parseHexColor(placeholder.colorHex);
    const boxLeftPt = (specs.bleedMm + Number(placeholder.xMm)) * MM_TO_PT;
    const boxWidthPt = Number(placeholder.boxWidthMm) * MM_TO_PT;
    // PDF y=0 is bottom edge
    const boxBottomPt =
      specs.totalHeightPt -
      (specs.bleedMm + Number(placeholder.yMm) + Number(placeholder.boxHeightMm)) * MM_TO_PT;
    const boxHeightPt = Number(placeholder.boxHeightMm) * MM_TO_PT;
    const baselineYPt = boxBottomPt + boxHeightPt / 2 - fit.fontSizePt * 0.32;

    let xPt = boxLeftPt + (boxWidthPt - fit.measuredWidthPt) / 2;
    if (placeholder.align === "left") {
      xPt = boxLeftPt;
    } else if (placeholder.align === "right") {
      xPt = boxLeftPt + boxWidthPt - fit.measuredWidthPt;
    }

    if (fit.charSpacingPt !== 0) {
      page.pushOperators(setCharacterSpacing(fit.charSpacingPt));
    }
    page.drawText(fit.text, {
      x: xPt,
      y: baselineYPt,
      size: fit.fontSizePt,
      font,
      color: rgb(r, g, b),
    });
    if (fit.charSpacingPt !== 0) {
      page.pushOperators(setCharacterSpacing(0));
    }
  }

  const pdfBytes = await pdfDoc.save();

  return {
    ok: true,
    proofFormat,
    pdfBuffer: Buffer.from(pdfBytes),
    pngBuffer,
    fittedOverlays: fittedOverlays.map((f) => ({
      id: f.placeholder.id,
      csvColumn: f.placeholder.csvColumn,
      text: f.fit.text,
      fontSizePt: f.fit.fontSizePt,
      trackingEm: f.fit.trackingEm,
      resized: f.fit.resized,
      trackingAdjusted: f.fit.trackingAdjusted,
    })),
    warnings,
  };
}
