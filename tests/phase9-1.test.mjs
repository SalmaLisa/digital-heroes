import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const loadModule = (relPath) => import(pathToFileURL(path.join(root, relPath)).href);

const {
  createInitialPreviewState,
  reducePreviewMediaError,
  reducePreviewRetry,
  reducePreviewStreamResult,
} = await loadModule("src/lib/artwork-preview.js");

const {
  resolveInvoiceTaxRate,
  getInvoicePaymentStatusDisplay,
  buildInvoiceFilename,
  buildOrderInvoicePdf,
} = await loadModule("src/lib/invoice.js");

const { validateProfileUpdatePayload } = await loadModule("src/lib/profile.js");
const { buildReorderItemsFromOrder } = await loadModule("src/lib/reorder.js");
const { PDFDocument } = await loadModule("node_modules/pdf-lib/cjs/index.js");

// ---------------------------------------------------------------------------
// 1. Artwork Preview State Machine & Cleanup Tests
// ---------------------------------------------------------------------------

test("Artwork preview: initial signed URL succeeds cleanly", () => {
  const state = createInitialPreviewState({
    storagePath: "user-1/art.png",
    signedUrl: "https://example.supabase.co/storage/v1/object/sign/...",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fart.png&mode=stream",
  });

  assert.equal(state.sourceKind, "signed");
  assert.equal(state.status, "loading");
  assert.equal(state.needsStreamFetch, false);
  assert.equal(state.previewSrc.startsWith("https://"), true);
});

test("Artwork preview: signed URL failure falls back once to stream and succeeds", () => {
  const init = createInitialPreviewState({
    storagePath: "user-1/art.png",
    signedUrl: "https://broken-signed-url",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fart.png&mode=stream",
  });

  const errRes = reducePreviewMediaError(init, {
    eventAttemptId: init.attemptId,
    hasStreamUrl: true,
    isPdf: false,
  });
  assert.equal(errRes.shouldFetchStream, true);
  assert.equal(errRes.nextState.sourceKind, "stream");
  assert.equal(errRes.nextState.previewSrc, "");
  assert.equal(errRes.nextState.attemptId, 2);

  const streamRes = reducePreviewStreamResult(errRes.nextState, {
    responseAttemptId: 2,
    ok: true,
    blobUrl: "blob:http://localhost/png-1",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fart.png&mode=stream",
    isPdf: false,
  });
  assert.equal(streamRes.accepted, true);
  assert.equal(streamRes.nextState.previewSrc, "blob:http://localhost/png-1");
  assert.equal(streamRes.nextState.status, "loading");
});

test("Artwork preview: retry clears stale previewSrc and ignores stale onError & stale responses", () => {
  const failedState = {
    sourceKind: "stream",
    previewSrc: "blob:http://localhost/stale-blob",
    openFileHref: "/api/artwork/signed-url?path=u%2Fa.png&mode=stream",
    status: "error",
    error: "HTTP 500",
    attemptId: 2,
    needsStreamFetch: false,
  };

  const retry = reducePreviewRetry(failedState, { hasStreamUrl: true });
  assert.equal(retry.shouldFetchStream, true);
  assert.equal(retry.nextState.previewSrc, "");
  assert.equal(retry.nextState.status, "loading");
  assert.equal(retry.nextState.attemptId, 3);

  // Stale <img onError> from attempt 2 MUST be ignored
  const staleErr = reducePreviewMediaError(retry.nextState, {
    eventAttemptId: 2,
    hasStreamUrl: true,
    isPdf: false,
  });
  assert.equal(staleErr.nextState, retry.nextState);
  assert.equal(staleErr.shouldFetchStream, false);

  // Stale fetch result from attempt 2 MUST be rejected
  const staleStream = reducePreviewStreamResult(retry.nextState, {
    responseAttemptId: 2,
    ok: false,
    error: "HTTP 404 stale",
  });
  assert.equal(staleStream.accepted, false);
  assert.equal(staleStream.nextState.status, "loading");

  // Current attempt 3 success applies cleanly
  const freshStream = reducePreviewStreamResult(retry.nextState, {
    responseAttemptId: 3,
    ok: true,
    blobUrl: "blob:http://localhost/fresh-blob",
    streamUrl: "/api/artwork/signed-url?path=u%2Fa.png&mode=stream",
    isPdf: false,
  });
  assert.equal(freshStream.accepted, true);
  assert.equal(freshStream.nextState.previewSrc, "blob:http://localhost/fresh-blob");
});

test("Artwork preview: failed stream response surfaces HTTP error cleanly", () => {
  const init = createInitialPreviewState({
    storagePath: "user-1/art.png",
    signedUrl: null,
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fart.png&mode=stream",
  });
  assert.equal(init.sourceKind, "stream");
  assert.equal(init.needsStreamFetch, true);

  const failed = reducePreviewStreamResult(init, {
    responseAttemptId: init.attemptId,
    ok: false,
    error: "HTTP 403: Storage access denied for this artwork file.",
    isPdf: false,
  });
  assert.equal(failed.accepted, true);
  assert.equal(failed.nextState.status, "error");
  assert.match(failed.nextState.error, /HTTP 403/);
});

test("Artwork preview: avoids duplicate stream fetch when signedUrl was initially null and image fails decode", () => {
  const init = createInitialPreviewState({
    storagePath: "user-1/corrupt.png",
    signedUrl: null,
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fcorrupt.png&mode=stream",
  });
  const afterStream = reducePreviewStreamResult(init, {
    responseAttemptId: init.attemptId,
    ok: true,
    blobUrl: "blob:http://localhost/corrupt",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fcorrupt.png&mode=stream",
  }).nextState;

  // Browser <img onError> triggers on already-streamed blob: must NOT fetch stream a second time
  const errRes = reducePreviewMediaError(afterStream, {
    eventAttemptId: afterStream.attemptId,
    hasStreamUrl: true,
    isPdf: false,
  });
  assert.equal(errRes.shouldFetchStream, false);
  assert.equal(errRes.nextState.status, "error");
});

test("Artwork preview: PDF signed URL failure recovers via stream fallback", () => {
  const init = createInitialPreviewState({
    storagePath: "user-1/proof.pdf",
    signedUrl: "https://broken-pdf-signed-url",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fproof.pdf&mode=stream",
  });

  const pdfErr = reducePreviewMediaError(init, {
    eventAttemptId: init.attemptId,
    hasStreamUrl: true,
    isPdf: true,
  });
  assert.equal(pdfErr.shouldFetchStream, true);

  const recovered = reducePreviewStreamResult(pdfErr.nextState, {
    responseAttemptId: pdfErr.nextState.attemptId,
    ok: true,
    blobUrl: "blob:http://localhost/pdf-blob",
    streamUrl: "/api/artwork/signed-url?path=user-1%2Fproof.pdf&mode=stream",
    isPdf: true,
  });
  assert.equal(recovered.accepted, true);
  assert.equal(recovered.nextState.status, "loaded");
  assert.equal(recovered.nextState.previewSrc, "blob:http://localhost/pdf-blob");
});

test("Artwork preview component contains Blob URL revocation, abort cleanup, and PDF fallback UI", () => {
  const panelSource = fs.readFileSync(
    path.join(root, "src/components/designer/UploadArtworkPanel.jsx"),
    "utf8"
  );
  assert.match(panelSource, /URL\.revokeObjectURL/);
  assert.match(panelSource, /AbortController/);
  assert.match(panelSource, /Load Stream Fallback/);
  assert.match(panelSource, /Unable to display inline PDF preview/);
});

// ---------------------------------------------------------------------------
// 2. Invoice Layout & Tax-Rate Tests
// ---------------------------------------------------------------------------

test("Invoice: preserves valid 0% tax rate and falls back only on missing/invalid tax_rate", () => {
  assert.equal(resolveInvoiceTaxRate(0), 0);
  assert.equal(resolveInvoiceTaxRate("0"), 0);
  assert.equal(resolveInvoiceTaxRate(0.12), 0.12);
  assert.equal(resolveInvoiceTaxRate(null), 0.18);
  assert.equal(resolveInvoiceTaxRate(undefined), 0.18);
  assert.equal(resolveInvoiceTaxRate(""), 0.18);
  assert.equal(resolveInvoiceTaxRate("invalid"), 0.18);
  assert.equal(resolveInvoiceTaxRate(-0.1), 0.18);
});

test("Invoice: renders long billing/shipping addresses, long unbroken tokens, long titles, and zero tax rate cleanly", async () => {
  const longOrder = {
    id: "11111111-1111-4111-8111-111111111111",
    order_number: "DH-2026-2001",
    currency: "INR",
    subtotal: 2500,
    discount_total: 0,
    tax_label: "GST",
    tax_rate: 0,
    tax_total: 0,
    total_amount: 2500,
    status: "order",
    payment_status: "unpaid",
    created_at: "2026-12-23T06:00:00Z",
    shipping_address: {
      contact: {
        fullName: "Very Long Customer Organization Representative Name Exceeding Normal Column Width",
        email: "very.long.corporate.procurement.department.alias+printjobs2026@digitalheroes-enterprise.co.in",
        phone: "+91 98765 43210",
        companyName: "UltraMegaLongPrintEngineeringAndFabricationEnterprisesPrivateLimited",
      },
      shipping: {
        line1: "Building 42B, Outer Ring Road Industrial Logistics Complex, Phase III, Sector 19",
        line2: "Opposite Freight Terminal Gate 7, Near Metro Pillar 214",
        city: "Bengaluru",
        state: "Karnataka",
        postalCode: "560001",
        country: "India",
      },
      billing: {
        sameAsShipping: false,
        billingName: "Accounts Payable Division — UltraMegaLongPrintEngineeringAndFabricationEnterprisesPrivateLimited",
        line1: "Tower C, 14th Floor, Corporate Financial Park, Bandra Kurla Complex",
        city: "Mumbai",
        state: "Maharashtra",
        postalCode: "400051",
        country: "India",
        gstin: "27ABCDE1234F1Z5",
      },
    },
    order_items: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        quantity: 500,
        unit_price: 5,
        discount_percent: 0,
        line_total: 2500,
        configuration: {
          productName:
            "Custom Die-Cut Weatherproof Industrial Vinyl Labels & Serialized Asset Tags (Special Outdoor Laminate Finish)",
          widthMm: 120,
          heightMm: 80,
          orientation: "Landscape",
          material: "Outdoor Matte Vinyl",
          bleedMm: 3,
          dpi: 300,
        },
        product_snapshot: { name: "Labels & Stickers" },
      },
    ],
  };

  assert.deepEqual(getInvoicePaymentStatusDisplay("unpaid"), {
    label: "UNPAID",
    isPaid: false,
  });
  assert.equal(
    buildInvoiceFilename(longOrder),
    "DigitalHeroes-Invoice-DH-2026-2001.pdf"
  );

  const bytes = await buildOrderInvoicePdf({ order: longOrder });
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 1000);
  const loaded = await PDFDocument.load(bytes);
  assert.ok(loaded.getPageCount() >= 1);
});

// ---------------------------------------------------------------------------
// 3. Partial Profile PATCH Tests
// ---------------------------------------------------------------------------

test("Profile PATCH: updating only fullName preserves omitted fields", () => {
  const res = validateProfileUpdatePayload({ fullName: "  Salma Lisa  " });
  assert.equal(res.ok, true);
  assert.deepEqual(res.updateFields, { full_name: "Salma Lisa" });
  assert.equal("company_name" in res.updateFields, false);
  assert.equal("phone" in res.updateFields, false);
  assert.equal("shipping_address" in res.updateFields, false);
});

test("Profile PATCH: updating only shippingAddress succeeds without fullName and leaves other columns untouched", () => {
  const res = validateProfileUpdatePayload({
    shippingAddress: {
      line1: "42 MG Road",
      city: "Bengaluru",
      state: "Karnataka",
      postalCode: "560001",
      country: "India",
    },
  });
  assert.equal(res.ok, true);
  assert.deepEqual(Object.keys(res.updateFields), ["shipping_address"]);
  assert.equal(res.updateFields.shipping_address.line1, "42 MG Road");
  assert.equal("full_name" in res.updateFields, false);
});

test("Profile PATCH: updating only phone succeeds and omits other fields", () => {
  const res = validateProfileUpdatePayload({ phone: "+91 9876543210" });
  assert.equal(res.ok, true);
  assert.deepEqual(res.updateFields, { phone: "+91 9876543210" });
});

test("Profile PATCH: explicitly clearing optional fields sets null / empty object", () => {
  const res = validateProfileUpdatePayload({
    companyName: "",
    phone: null,
    shippingAddress: null,
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.updateFields, {
    company_name: null,
    phone: null,
    shipping_address: {},
  });
});

test("Profile PATCH: rejects empty payload, role escalation, and privileged fields", () => {
  const empty = validateProfileUpdatePayload({});
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 400);

  const role = validateProfileUpdatePayload({ fullName: "Test", role: "admin" });
  assert.equal(role.ok, false);
  assert.equal(role.status, 403);

  const idField = validateProfileUpdatePayload({ id: "00000000-0000-4000-8000-000000000000" });
  assert.equal(idField.ok, false);
  assert.equal(idField.status, 400);
});

// ---------------------------------------------------------------------------
// 4. Reorder Compatibility & Security Tests
// ---------------------------------------------------------------------------

test("Reorder: valid historical configuration preserved without prices", () => {
  const product = {
    id: "prod-1",
    slug: "race-event-numbers",
    name: "Race & Event Numbers",
    is_active: true,
    default_width_mm: 210,
    default_height_mm: 150,
    min_width_mm: 100,
    max_width_mm: 350,
    min_height_mm: 80,
    max_height_mm: 250,
    materials: [{ name: "Tyvek Waterproof", multiplier: 1.15 }],
    orientations: ["Landscape", "Portrait"],
  };

  const res = buildReorderItemsFromOrder({
    orderItems: [
      {
        product_id: "prod-1",
        design_id: "design-1",
        quantity: 200,
        unit_price: 15,
        line_total: 3000,
        discount_percent: 20,
        configuration: {
          widthMm: 210,
          heightMm: 150,
          material: "Tyvek Waterproof",
          orientation: "Landscape",
        },
      },
    ],
    activeProductsById: { "prod-1": product },
    ownedDesignsById: { "design-1": { id: "design-1", name: "Marathon Bib" } },
  });

  assert.equal(res.items.length, 1);
  assert.equal(res.warnings.length, 0);
  assert.equal(res.items[0].hasIncompatibleConfig, false);
  assert.equal("unit_price" in res.items[0], false);
  assert.equal("line_total" in res.items[0], false);
});

test("Reorder: flags discontinued material, out-of-range dimensions, and unsupported orientation without silently mutating specs", () => {
  const product = {
    id: "prod-2",
    slug: "mtb-boards",
    name: "MTB Number Boards",
    is_active: true,
    default_width_mm: 200,
    default_height_mm: 180,
    min_width_mm: 120,
    max_width_mm: 300,
    min_height_mm: 120,
    max_height_mm: 260,
    materials: [{ name: "Rigid HDPE", multiplier: 1.2 }],
    orientations: ["Portrait"],
  };

  const res = buildReorderItemsFromOrder({
    orderItems: [
      {
        product_id: "prod-2",
        design_id: null,
        quantity: 75,
        configuration: {
          widthMm: 95,
          heightMm: 180,
          material: "Legacy PVC",
          orientation: "Landscape",
        },
      },
    ],
    activeProductsById: { "prod-2": product },
    ownedDesignsById: {},
  });

  assert.equal(res.items.length, 1);
  // Specs MUST NOT be silently modified
  assert.equal(res.items[0].widthMm, 95);
  assert.equal(res.items[0].material, "Legacy PVC");
  assert.equal(res.items[0].orientation, "Landscape");
  assert.equal(res.items[0].hasIncompatibleConfig, true);
  assert.equal(res.items[0].incompatibleReasons.length, 3);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /MTB Number Boards/);
  assert.match(res.warnings[0], /Legacy PVC/);
  assert.match(res.warnings[0], /width 95 mm/);
  assert.match(res.warnings[0], /orientation "Landscape"/);
});
