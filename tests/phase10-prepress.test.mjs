import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const loadModule = (relPath) => import(pathToFileURL(path.join(root, relPath)).href);

import sharp from "sharp";
const { computeProductionPrintSpecs } = await loadModule("src/lib/production.js");
const { detectProofSignature } = await loadModule("src/lib/proofs.js");
const {
  validateArtworkStoragePath,
  detectPrepressSourceSignature,
  validatePrepressOptions,
  analyzePrepressLayout,
  preparePrepressProofBuffer,
} = await loadModule("src/lib/prepress.js");

async function createSolidJpeg(width, height, color = { r: 220, g: 40, b: 40 }) {
  return sharp({
    create: { width, height, channels: 3, background: color },
  })
    .jpeg({ quality: 95 })
    .toBuffer();
}

test("1. Reuses computeProductionPrintSpecs for 50x50mm, 3mm bleed, 300 DPI -> 661x661px full-bleed PNG & JPEG", async () => {
  const specsCheck = computeProductionPrintSpecs({
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
  });
  assert.equal(specsCheck.ok, true);
  assert.equal(specsCheck.specs.totalWidthMm, 56);
  assert.equal(specsCheck.specs.totalHeightMm, 56);
  assert.equal(specsCheck.specs.pngWidthPx, 661);
  assert.equal(specsCheck.specs.pngHeightPx, 661);

  const srcJpeg = await createSolidJpeg(800, 800);
  const srcCopy = Buffer.from(srcJpeg);

  for (const outputFormat of ["png", "jpeg"]) {
    const res = await preparePrepressProofBuffer({
      sourceBytes: srcJpeg,
      widthMm: 50,
      heightMm: 50,
      bleedMm: 3,
      dpi: 300,
      fitMode: "trim_extend_bleed",
      bleedHandling: "extend_edge",
      outputFormat,
      orderNumber: "DH-2026-1001",
      itemIndex: 2,
    });

    assert.equal(res.ok, true);
    assert.equal(res.report.output.widthPx, 661);
    assert.equal(res.report.output.heightPx, 661);
    assert.equal(res.report.output.widthMm, 56);
    assert.equal(res.report.output.heightMm, 56);
    assert.equal(res.report.output.trimWidthMm, 50);
    assert.equal(res.report.output.trimHeightMm, 50);
    assert.equal(res.report.output.effectiveDpi, 300);

    const outMeta = await sharp(res.outputBuffer).metadata();
    assert.equal(outMeta.width, 661);
    assert.equal(outMeta.height, 661);
    assert.equal(outMeta.density, 300);

    // Proof upload validator accepts the generated clean buffer
    const proofSig = detectProofSignature(new Uint8Array(res.outputBuffer));
    assert.equal(proofSig.ok, true);
    assert.equal(proofSig.mimeType, outputFormat === "png" ? "image/png" : "image/jpeg");
  }

  // Original source bytes remain untouched
  assert.equal(Buffer.compare(srcJpeg, srcCopy), 0);
});

test("2. Detects aspect-ratio mismatch and applies explicit center crop or non-cropping pad without stretching", async () => {
  const wideJpeg = await createSolidJpeg(1200, 600);

  const cropped = await preparePrepressProofBuffer({
    sourceBytes: wideJpeg,
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
    fitMode: "cover_crop",
    outputFormat: "png",
  });
  assert.equal(cropped.ok, true);
  assert.equal(cropped.report.output.widthPx, 661);
  assert.equal(cropped.report.output.heightPx, 661);
  assert.equal(cropped.report.transformations.aspectRatioMismatch, true);
  assert.equal(cropped.report.transformations.cropApplied, true);
  assert.equal(cropped.report.transformations.croppedSourcePxX, 600);
  assert.equal(cropped.report.transformations.cropPercentX, 50);

  const padded = await preparePrepressProofBuffer({
    sourceBytes: wideJpeg,
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
    fitMode: "contain_pad",
    bleedHandling: "white_margin",
    outputFormat: "png",
  });
  assert.equal(padded.ok, true);
  assert.equal(padded.report.output.widthPx, 661);
  assert.equal(padded.report.output.heightPx, 661);
  assert.equal(padded.report.transformations.cropApplied, false);
  assert.equal(padded.report.transformations.paddingApplied, true);
  assert.equal(padded.report.transformations.padTopPx + padded.report.transformations.padBottomPx > 300, true);
});

test("3. Detects insufficient resolution and genuine-bleed gap with clear admin warnings", async () => {
  const lowResJpeg = await createSolidJpeg(200, 200);

  const res = await preparePrepressProofBuffer({
    sourceBytes: lowResJpeg,
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
    fitMode: "trim_extend_bleed",
    bleedHandling: "extend_edge",
    outputFormat: "png",
  });

  assert.equal(res.ok, true);
  assert.equal(res.report.transformations.requiresUpscaling, true);
  assert.equal(res.report.transformations.isLowResolution, true);
  assert.equal(res.report.output.effectiveSourceDpi < 120, true);
  assert.equal(res.report.transformations.syntheticBleedApplied, true);

  const warningText = res.report.transformations.warnings.join(" ");
  assert.match(warningText, /Insufficient source resolution/i);
  assert.match(warningText, /bleed/i);
});

test("4. Preview overlays are kept completely separate and NEVER baked into exported proof pixels", async () => {
  // Pure solid green JPEG -> after trim_extend_bleed + extend_edge, trim border & bleed pixels
  // must stay uniformly greenish without red/amber dashed guide lines baked into the raster.
  const solidGreen = await createSolidJpeg(700, 700, { r: 20, g: 180, b: 60 });

  const res = await preparePrepressProofBuffer({
    sourceBytes: solidGreen,
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
    fitMode: "trim_extend_bleed",
    bleedHandling: "extend_edge",
    outputFormat: "png",
  });

  assert.equal(res.ok, true);
  assert.ok(res.report.geometryOverlay.bleedInsetPctX > 4);
  assert.ok(res.report.geometryOverlay.safeInsetPctX > 10);

  // Sample pixels across the trim boundary (y = 35 px) and outer bleed (y = 2 px)
  const { data } = await sharp(res.outputBuffer).raw().toBuffer({ resolveWithObject: true });
  const width = 661;
  for (const [x, y] of [
    [2, 2],
    [35, 35],
    [330, 35],
    [330, 330],
    [625, 35],
  ]) {
    const idx = (y * width + x) * 3;
    const [r, g, b] = [data[idx], data[idx + 1], data[idx + 2]];
    assert.ok(g > 150 && r < 50 && b < 90, `Unexpected guide pixel color (${r},${g},${b}) at (${x},${y})`);
  }

  // White margin mode puts white outside trim rather than colored overlays
  const whiteBleed = await preparePrepressProofBuffer({
    sourceBytes: solidGreen,
    widthMm: 50,
    heightMm: 50,
    bleedMm: 3,
    dpi: 300,
    fitMode: "trim_extend_bleed",
    bleedHandling: "white_margin",
    outputFormat: "png",
  });
  assert.equal(whiteBleed.ok, true);
  const { data: whiteData } = await sharp(whiteBleed.outputBuffer)
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([whiteData[0], whiteData[1], whiteData[2]], [255, 255, 255]);
});

test("5. Rejects path traversal, cross-owner paths, invalid options, and non-raster/corrupt signatures", () => {
  const userId = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(validateArtworkStoragePath(`${userId}/art.jpg`, userId).ok, true);
  assert.equal(validateArtworkStoragePath("../secret.jpg", userId).ok, false);
  assert.equal(validateArtworkStoragePath(`/${userId}/art.jpg`, userId).ok, false);
  assert.equal(
    validateArtworkStoragePath("999e4567-e89b-12d3-a456-426614174999/art.jpg", userId).ok,
    false
  );

  assert.equal(validatePrepressOptions({ fitMode: "stretch" }).ok, false);
  assert.equal(validatePrepressOptions({ bleedHandling: "transparent" }).ok, false);
  assert.equal(validatePrepressOptions({ outputFormat: "pdf" }).ok, false);

  assert.equal(detectPrepressSourceSignature(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])).ok, false);
  assert.equal(detectPrepressSourceSignature(new TextEncoder().encode("<svg width='10'></svg>")).ok, false);
  assert.equal(detectPrepressSourceSignature(new Uint8Array([1, 2, 3])).ok, false);

  const badDims = analyzePrepressLayout({
    sourceWidthPx: 0,
    sourceHeightPx: 100,
    specs: computeProductionPrintSpecs({ widthMm: 50, heightMm: 50, bleedMm: 3, dpi: 300 }).specs,
  });
  assert.equal(badDims.ok, false);
});

test("6. Pre-press API & UI enforce admin auth, never modify customer-artwork, and never auto-create proofs or unlock production", () => {
  const apiSource = fs.readFileSync(
    path.join(root, "src/app/api/admin/orders/[id]/prepress/route.js"),
    "utf8"
  );
  const panelSource = fs.readFileSync(
    path.join(root, "src/components/admin/AdminProofPrepPanel.jsx"),
    "utf8"
  );
  const adminClientSource = fs.readFileSync(
    path.join(root, "src/components/admin/AdminOrderDetailClient.jsx"),
    "utf8"
  );

  // Admin auth + server-side item lookup (never trusts client paths/dimensions)
  assert.match(apiSource, /requireApiAdmin\(\)/);
  assert.match(apiSource, /\.from\("orders"\)/);
  assert.match(apiSource, /\.from\(CUSTOMER_ARTWORK_BUCKET\)\s*\.download\(/);
  assert.doesNotMatch(apiSource, /body\.storagePath|body\.uploaded_file_path|body\.widthMm/);

  // Zero mutations to customer-artwork, proofs, orders, or production_jobs during preparation
  assert.doesNotMatch(apiSource, /admin_create_proof/);
  assert.doesNotMatch(apiSource, /admin_update_order_status/);
  assert.doesNotMatch(apiSource, /customer_respond_to_proof/);
  assert.doesNotMatch(apiSource, /from\(["']proofs["']\)|from\(PROOFS_BUCKET\)/);
  assert.doesNotMatch(apiSource, /\.upload\(|\.update\(|\.insert\(|\.remove\(/);
  assert.doesNotMatch(apiSource, /SERVICE_ROLE/i);

  // UI renders separate pointer-events-none overlays and stages without auto-uploading
  assert.match(panelSource, /pointer-events-none/);
  assert.match(panelSource, /Stage Clean Proof for Upload/);
  assert.doesNotMatch(panelSource, /\/api\/admin\/orders\/.*\/proofs/);
  assert.match(adminClientSource, /AdminProofPrepPanel/);
  assert.match(adminClientSource, /onStagePreparedProof=\{handleStagePreparedProof\}/);
});
