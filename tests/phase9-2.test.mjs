import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const loadModule = (relPath) => import(pathToFileURL(path.join(root, relPath)).href);

const { resolveOrderInvoiceSummary, buildOrderInvoicePdf } = await loadModule("src/lib/invoice.js");
const { formatShortOrderReference } = await loadModule("src/lib/orders.js");
const { PDFDocument } = await loadModule("node_modules/pdf-lib/cjs/index.js");

function makeBaseOrder(overrides = {}) {
  return {
    id: "8aa7b1bb-585c-4fb9-8a99-eb2b57128d9c",
    order_number: "DH-2026-1001",
    currency: "INR",
    subtotal: 850,
    discount_total: 150,
    tax_label: "GST",
    tax_rate: 0.18,
    tax_total: 153,
    total_amount: 1003,
    status: "order",
    payment_status: "unpaid",
    created_at: "2026-12-23T08:00:00Z",
    shipping_address: {
      contact: { fullName: "Aarav Sharma", email: "aarav@example.com", phone: "+91 98765 43210" },
      shipping: { line1: "42 MG Road", city: "Bengaluru", state: "Karnataka", postalCode: "560001", country: "India" },
      billing: { sameAsShipping: true },
    },
    order_items: [
      {
        id: "item-1",
        quantity: 100,
        unit_price: 8.5,
        discount_percent: 15,
        line_total: 850,
        configuration: {
          productName: "Vinyl Labels",
          widthMm: 80,
          heightMm: 50,
          orientation: "Landscape",
          material: "Matte Vinyl",
          bleedMm: 3,
          dpi: 300,
        },
        product_snapshot: {
          name: "Labels & Stickers",
          pricing: {
            grossSubtotal: 1000,
            discountPercent: 15,
            volumeDiscount: 150,
            subtotal: 850,
            gstAmount: 153,
            finalTotal: 1003,
          },
        },
      },
    ],
    ...overrides,
  };
}

test("Invoice summary: discounted order uses persisted grossSubtotal snapshots without double-deducting", async () => {
  const order = makeBaseOrder();
  const summary = resolveOrderInvoiceSummary(order);

  assert.equal(summary.grossSource, "item_snapshots");
  assert.equal(summary.hasDiscount, true);
  assert.equal(summary.grossTotal, 1000);
  assert.equal(summary.discountTotal, 150);
  assert.equal(summary.subtotal, 850);
  assert.equal(summary.taxTotal, 153);
  assert.equal(summary.totalAmount, 1003);
  assert.equal(Number((summary.grossTotal - summary.discountTotal).toFixed(2)), summary.subtotal);
  assert.equal(Number((summary.subtotal + summary.taxTotal).toFixed(2)), summary.totalAmount);

  const pdfBytes = await buildOrderInvoicePdf({ order });
  const doc = await PDFDocument.load(pdfBytes);
  assert.equal(doc.getPageCount(), 1);
});

test("Invoice summary: missing grossSubtotal snapshot falls back cleanly to subtotal + discount_total", async () => {
  const order = makeBaseOrder({
    order_items: [
      {
        id: "item-1",
        quantity: 100,
        unit_price: 8.5,
        discount_percent: 15,
        line_total: 850,
        configuration: { productName: "Vinyl Labels", widthMm: 80, heightMm: 50, orientation: "Landscape", material: "Matte Vinyl" },
        product_snapshot: { name: "Labels & Stickers" },
      },
    ],
  });

  const summary = resolveOrderInvoiceSummary(order);
  assert.equal(summary.grossSource, "order_totals_fallback");
  assert.equal(summary.hasDiscount, true);
  assert.equal(summary.grossTotal, 1000);
  assert.equal(summary.discountTotal, 150);
  assert.equal(summary.subtotal, 850);
  assert.equal(summary.totalAmount, 1003);

  const pdfBytes = await buildOrderInvoicePdf({ order });
  assert.ok(pdfBytes.byteLength > 1000);
});

test("Invoice summary: preserves zero-discount order cleanly", async () => {
  const order = makeBaseOrder({
    subtotal: 500,
    discount_total: 0,
    tax_total: 90,
    total_amount: 590,
    order_items: [
      {
        id: "item-1",
        quantity: 25,
        unit_price: 20,
        discount_percent: 0,
        line_total: 500,
        configuration: { productName: "Self-Inking Stamp", widthMm: 50, heightMm: 20, orientation: "Landscape", material: "Polymer" },
        product_snapshot: {
          name: "Stamps",
          pricing: { grossSubtotal: 500, discountPercent: 0, volumeDiscount: 0, subtotal: 500 },
        },
      },
    ],
  });

  const summary = resolveOrderInvoiceSummary(order);
  assert.equal(summary.hasDiscount, false);
  assert.equal(summary.grossTotal, 500);
  assert.equal(summary.discountTotal, 0);
  assert.equal(summary.subtotal, 500);
  assert.equal(summary.taxTotal, 90);
  assert.equal(summary.totalAmount, 590);

  const pdfBytes = await buildOrderInvoicePdf({ order });
  assert.ok(pdfBytes.byteLength > 1000);
});

test("Invoice summary: reconciles multiple order items with mixed discounts", async () => {
  // Item 1: gross 1200.00, 15% discount = 180.00 -> net 1020.00
  // Item 2: gross 330.00, 0% discount = 0.00 -> net 330.00
  // Order subtotal = 1350.00, discount_total = 180.00, grossTotal = 1530.00
  // GST 18% on 1350.00 = 243.00 -> Grand Total = 1593.00
  const order = makeBaseOrder({
    subtotal: 1350,
    discount_total: 180,
    tax_total: 243,
    total_amount: 1593,
    order_items: [
      {
        id: "item-1",
        quantity: 100,
        unit_price: 10.2,
        discount_percent: 15,
        line_total: 1020,
        configuration: { productName: "Race Bibs", widthMm: 210, heightMm: 150, orientation: "Landscape", material: "Tyvek" },
        product_snapshot: {
          name: "Race & Event Numbers",
          pricing: { grossSubtotal: 1200, discountPercent: 15, volumeDiscount: 180, subtotal: 1020 },
        },
      },
      {
        id: "item-2",
        quantity: 10,
        unit_price: 33,
        discount_percent: 0,
        line_total: 330,
        configuration: { productName: "Acrylic Trophy", widthMm: 100, heightMm: 180, orientation: "Portrait", material: "Clear Acrylic" },
        product_snapshot: {
          name: "Trophies",
          pricing: { grossSubtotal: 330, discountPercent: 0, volumeDiscount: 0, subtotal: 330 },
        },
      },
    ],
  });

  const summary = resolveOrderInvoiceSummary(order);
  assert.equal(summary.grossSource, "item_snapshots");
  assert.equal(summary.grossTotal, 1530);
  assert.equal(summary.discountTotal, 180);
  assert.equal(summary.subtotal, 1350);
  assert.equal(summary.taxTotal, 243);
  assert.equal(summary.totalAmount, 1593);
  assert.equal(Number((summary.grossTotal - summary.discountTotal).toFixed(2)), summary.subtotal);
  assert.equal(Number((summary.subtotal + summary.taxTotal).toFixed(2)), summary.totalAmount);

  const pdfBytes = await buildOrderInvoicePdf({ order });
  const doc = await PDFDocument.load(pdfBytes);
  assert.equal(doc.getPageCount(), 1);
});

test("Confirmation order reference uses persisted order_number and 8-char UUID reference cleanly", () => {
  assert.equal(
    formatShortOrderReference("8aa7b1bb-585c-4fb9-8a99-eb2b57128d9c"),
    "8aa7b1bb"
  );
  assert.equal(formatShortOrderReference(""), "");
  assert.equal(formatShortOrderReference(null), "");

  const checkoutSource = fs.readFileSync(
    path.join(root, "src/components/checkout/CheckoutWorkspace.jsx"),
    "utf8"
  );
  assert.match(checkoutSource, /Order \{confirmedOrder\.order_number\}/);
  assert.match(checkoutSource, /formatShortOrderReference\(confirmedOrder\.id\)/);
  assert.doesNotMatch(checkoutSource, /DH-2026-4001/);
});
