import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { SITE_CONFIG } from "./config.js";

/**
 * WinAnsi-safe customer PDF invoice generator using `pdf-lib`.
 *
 * Security & correctness guarantees:
 *  - Uses ONLY persisted order & order_item snapshot fields (never current product prices).
 *  - Never generates false "Paid" receipts for unpaid orders.
 *  - Sanitizes user-supplied text for WinAnsi PDF Type1 encoding and strips `<`/`>`/control chars.
 *  - Never embeds internal production files or private storage references.
 */

const PAGE_WIDTH = 595.28; // A4 width in pt
const PAGE_HEIGHT = 841.89; // A4 height in pt
const MARGIN = 44;

const NAVY = rgb(13 / 255, 14 / 255, 27 / 255);
const INK = rgb(28 / 255, 31 / 255, 42 / 255);
const MUTED = rgb(95 / 255, 102 / 255, 118 / 255);
const ACCENT = rgb(235 / 255, 94 / 255, 40 / 255);
const FOREST = rgb(32 / 255, 50 / 255, 48 / 255);
const BORDER = rgb(224 / 255, 220 / 255, 211 / 255);
const CREAM_BG = rgb(247 / 255, 245 / 255, 240 / 255);
const RED = rgb(185 / 255, 28 / 255, 28 / 255);

/**
 * Converts text into clean, WinAnsi-safe plain text for `pdf-lib` Helvetica fonts.
 * Prevents injection/control sequences and avoids WinAnsi encoding crashes (e.g., `₹`).
 */
export function sanitizeInvoiceText(value, maxLen = 140) {
  if (value === null || value === undefined) return "";
  const cleaned = String(value)
    .replace(/\u20B9/g, "INR ")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/[<>]/g, "")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, maxLen);
}

export function formatInvoiceMoney(amount, currencyCode = "INR") {
  const code = sanitizeInvoiceText(currencyCode || "INR", 8) || "INR";
  const num = Number(amount);
  const safeNum = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safeNum);
  return `${code} ${formatted}`;
}

export function buildInvoiceFilename(order) {
  const rawToken = order?.order_number || String(order?.id || "ORDER").slice(0, 8);
  const safeToken =
    String(rawToken)
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "ORDER";
  return `DigitalHeroes-Invoice-${safeToken}.pdf`;
}

export function getInvoicePaymentStatusDisplay(paymentStatus) {
  const normalized = String(paymentStatus || "unpaid").toLowerCase();
  if (normalized === "paid") {
    return { label: "PAID", isPaid: true };
  }
  if (normalized === "demo_paid") {
    return { label: "DEMO PAID (TEST)", isPaid: false };
  }
  if (normalized === "refunded") {
    return { label: "REFUNDED", isPaid: false };
  }
  if (normalized === "pending") {
    return { label: "UNPAID - PENDING", isPaid: false };
  }
  if (normalized === "failed") {
    return { label: "UNPAID - FAILED", isPaid: false };
  }
  return { label: "UNPAID", isPaid: false };
}

function formatInvoiceDate(iso) {
  if (!iso) return "N/A";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "N/A";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function splitLongToken(token, maxWidth, font, size) {
  const parts = [];
  let current = "";
  for (const ch of token) {
    const candidate = `${current}${ch}`;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) parts.push(current);
      current = ch;
    }
  }
  if (current) parts.push(current);
  return parts.length > 0 ? parts : [""];
}

function wrapText(text, maxWidth, font, size, maxLen = 500) {
  const clean = sanitizeInvoiceText(text, maxLen);
  if (!clean) return [""];
  const words = clean.split(" ");
  const lines = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
    } else if (font.widthOfTextAtSize(word, size) > maxWidth) {
      if (line) {
        lines.push(line);
        line = "";
      }
      const chunks = splitLongToken(word, maxWidth, font, size);
      lines.push(...chunks.slice(0, -1));
      line = chunks[chunks.length - 1];
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function resolveInvoiceTaxRate(rawTaxRate) {
  if (rawTaxRate === null || rawTaxRate === undefined || rawTaxRate === "") {
    return 0.18;
  }
  const parsed = Number(rawTaxRate);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    return 0.18;
  }
  return parsed;
}

/**
 * Reconciles persisted order & item snapshots without modifying stored prices.
 * Because `order_items.line_total` and `orders.subtotal` are already net of
 * volume discounts, deriving `grossTotal` lets invoices and UI present:
 *   Gross Print Total - Volume Discounts = Subtotal -> + GST = Grand Total
 */
export function resolveOrderInvoiceSummary(order) {
  const toPaise = (val) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
  };
  const fromPaise = (p) => Number((p / 100).toFixed(2));

  const subtotalPaise = toPaise(order?.subtotal);
  const discountPaise = Math.max(0, toPaise(order?.discount_total));
  const taxPaise = toPaise(order?.tax_total);
  const totalPaise = toPaise(order?.total_amount);

  const items = Array.isArray(order?.order_items) ? order.order_items : [];
  const allHaveValidGrossSnapshot =
    items.length > 0 &&
    items.every((item) => {
      const raw = item?.product_snapshot?.pricing?.grossSubtotal;
      return (
        raw !== undefined &&
        raw !== null &&
        raw !== "" &&
        Number.isFinite(Number(raw)) &&
        Number(raw) >= 0
      );
    });

  const grossPaise = allHaveValidGrossSnapshot
    ? items.reduce((sum, item) => sum + toPaise(item.product_snapshot.pricing.grossSubtotal), 0)
    : subtotalPaise + discountPaise;

  const taxRate = resolveInvoiceTaxRate(order?.tax_rate);
  const taxPercent = Number((taxRate * 100).toFixed(2));

  return {
    grossTotal: fromPaise(grossPaise),
    discountTotal: fromPaise(discountPaise),
    hasDiscount: discountPaise > 0,
    subtotal: fromPaise(subtotalPaise),
    taxRate,
    taxPercent,
    taxTotal: fromPaise(taxPaise),
    totalAmount: fromPaise(totalPaise),
    grossSource: allHaveValidGrossSnapshot ? "item_snapshots" : "order_totals_fallback",
  };
}

/**
 * Generates an authoritative invoice PDF from persisted order & order_item data.
 */
export async function buildOrderInvoicePdf({ order, customerProfile = null }) {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const currency = sanitizeInvoiceText(order.currency || "INR", 8) || "INR";
  const orderNumber = sanitizeInvoiceText(
    order.order_number || String(order.id || "").slice(0, 8),
    48
  );
  const paymentDisplay = getInvoicePaymentStatusDisplay(order.payment_status);
  const taxLabel = sanitizeInvoiceText(order.tax_label || "GST", 16) || "GST";

  const addrBundle = order.shipping_address || {};
  const contact = addrBundle.contact || {};
  const shipping = addrBundle.shipping || {};
  const billing = addrBundle.billing || {};

  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;

  function drawHeaderBand() {
    page.drawRectangle({
      x: 0,
      y: PAGE_HEIGHT - 96,
      width: PAGE_WIDTH,
      height: 96,
      color: NAVY,
    });

    page.drawText("DIGITAL HEROES", {
      x: MARGIN,
      y: PAGE_HEIGHT - 44,
      size: 18,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    page.drawText("Commercial Web-to-Print Platform", {
      x: MARGIN,
      y: PAGE_HEIGHT - 62,
      size: 9,
      font: fontRegular,
      color: rgb(0.78, 0.82, 0.82),
    });

    page.drawText(sanitizeInvoiceText(SITE_CONFIG.supportEmail, 80), {
      x: MARGIN,
      y: PAGE_HEIGHT - 76,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.78, 0.82, 0.82),
    });

    const titleText = paymentDisplay.isPaid ? "TAX INVOICE / RECEIPT" : "ORDER INVOICE";
    const titleWidth = fontBold.widthOfTextAtSize(titleText, 14);
    page.drawText(titleText, {
      x: PAGE_WIDTH - MARGIN - titleWidth,
      y: PAGE_HEIGHT - 42,
      size: 14,
      font: fontBold,
      color: ACCENT,
    });

    const statusBadgeText = `PAYMENT STATUS: ${paymentDisplay.label}`;
    const badgeWidth = fontBold.widthOfTextAtSize(statusBadgeText, 9);
    page.drawText(statusBadgeText, {
      x: PAGE_WIDTH - MARGIN - badgeWidth,
      y: PAGE_HEIGHT - 60,
      size: 9,
      font: fontBold,
      color: paymentDisplay.isPaid ? rgb(0.62, 0.9, 0.72) : rgb(1, 0.76, 0.56),
    });

    const invNoText = `Invoice #: ${orderNumber}`;
    const invNoWidth = fontRegular.widthOfTextAtSize(invNoText, 9);
    page.drawText(invNoText, {
      x: PAGE_WIDTH - MARGIN - invNoWidth,
      y: PAGE_HEIGHT - 76,
      size: 9,
      font: fontRegular,
      color: rgb(0.92, 0.92, 0.92),
    });

    y = PAGE_HEIGHT - 122;
  }

  function ensureSpace(minY) {
    if (y >= minY) return;
    page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    y = PAGE_HEIGHT - MARGIN;
  }

  drawHeaderBand();

  // Order Metadata Summary Bar
  page.drawRectangle({
    x: MARGIN,
    y: y - 42,
    width: PAGE_WIDTH - MARGIN * 2,
    height: 44,
    color: CREAM_BG,
    borderColor: BORDER,
    borderWidth: 1,
  });

  page.drawText("Invoice / Order #", { x: MARGIN + 12, y: y - 16, size: 7.5, font: fontBold, color: MUTED });
  page.drawText(orderNumber, { x: MARGIN + 12, y: y - 30, size: 10, font: fontBold, color: NAVY });

  page.drawText("Order Date", { x: MARGIN + 170, y: y - 16, size: 7.5, font: fontBold, color: MUTED });
  page.drawText(formatInvoiceDate(order.created_at), {
    x: MARGIN + 170,
    y: y - 30,
    size: 10,
    font: fontRegular,
    color: INK,
  });

  page.drawText("Order Stage", { x: MARGIN + 290, y: y - 16, size: 7.5, font: fontBold, color: MUTED });
  page.drawText(sanitizeInvoiceText(String(order.status || "order").toUpperCase(), 24), {
    x: MARGIN + 290,
    y: y - 30,
    size: 10,
    font: fontRegular,
    color: INK,
  });

  page.drawText("Payment", { x: MARGIN + 400, y: y - 16, size: 7.5, font: fontBold, color: MUTED });
  page.drawText(paymentDisplay.label, {
    x: MARGIN + 400,
    y: y - 30,
    size: 9.5,
    font: fontBold,
    color: paymentDisplay.isPaid ? FOREST : RED,
  });

  y -= 66;

  // Customer Billing & Shipping Two-Column Block
  const colWidth = (PAGE_WIDTH - MARGIN * 2 - 20) / 2;
  const billingLines = [
    sanitizeInvoiceText(
      billing.sameAsShipping
        ? contact.companyName || contact.fullName || customerProfile?.full_name || "Customer"
        : billing.billingName || contact.fullName || "Customer",
      100
    ),
    sanitizeInvoiceText(billing.sameAsShipping ? shipping.line1 : billing.line1, 140),
    sanitizeInvoiceText(
      [
        billing.sameAsShipping ? shipping.city : billing.city,
        billing.sameAsShipping ? shipping.state : billing.state,
        billing.sameAsShipping ? shipping.postalCode : billing.postalCode,
      ]
        .filter(Boolean)
        .join(", "),
      120
    ),
    sanitizeInvoiceText(billing.sameAsShipping ? shipping.country : billing.country, 80),
    billing.gstin ? `GSTIN: ${sanitizeInvoiceText(billing.gstin, 24)}` : "",
    contact.email ? `Email: ${sanitizeInvoiceText(contact.email, 100)}` : "",
    contact.phone ? `Phone: ${sanitizeInvoiceText(contact.phone, 40)}` : "",
  ].filter(Boolean);

  const shippingLines = [
    sanitizeInvoiceText(contact.fullName || customerProfile?.full_name || "Recipient", 100),
    contact.companyName ? sanitizeInvoiceText(contact.companyName, 100) : "",
    sanitizeInvoiceText(shipping.line1 || "Not provided", 140),
    shipping.line2 ? sanitizeInvoiceText(shipping.line2, 140) : "",
    sanitizeInvoiceText(
      [shipping.city, shipping.state, shipping.postalCode].filter(Boolean).join(", "),
      120
    ),
    sanitizeInvoiceText(shipping.country || "", 80),
  ].filter(Boolean);

  const billingColWidth = colWidth - 6;
  const wrappedBillingRows = billingLines.flatMap((rawLine, idx) => {
    const font = idx === 0 ? fontBold : fontRegular;
    return wrapText(rawLine, billingColWidth, font, 8.5, 220).map((text) => ({
      text,
      font,
    }));
  });

  const wrappedShippingRows = shippingLines.flatMap((rawLine, idx) => {
    const font = idx === 0 ? fontBold : fontRegular;
    return wrapText(rawLine, billingColWidth, font, 8.5, 220).map((text) => ({
      text,
      font,
    }));
  });

  page.drawText("BILL TO", { x: MARGIN, y, size: 8, font: fontBold, color: NAVY });
  page.drawText("SHIP TO", { x: MARGIN + colWidth + 20, y, size: 8, font: fontBold, color: NAVY });
  y -= 14;

  const maxInfoRows = Math.max(wrappedBillingRows.length, wrappedShippingRows.length);
  for (let i = 0; i < maxInfoRows; i++) {
    ensureSpace(80);
    if (wrappedBillingRows[i]) {
      page.drawText(wrappedBillingRows[i].text, {
        x: MARGIN,
        y,
        size: 8.5,
        font: wrappedBillingRows[i].font,
        color: INK,
      });
    }
    if (wrappedShippingRows[i]) {
      page.drawText(wrappedShippingRows[i].text, {
        x: MARGIN + colWidth + 20,
        y,
        size: 8.5,
        font: wrappedShippingRows[i].font,
        color: INK,
      });
    }
    y -= 12;
  }

  y -= 16;

  // Line Items Table Header
  function drawTableHeader() {
    page.drawRectangle({
      x: MARGIN,
      y: y - 22,
      width: PAGE_WIDTH - MARGIN * 2,
      height: 24,
      color: NAVY,
    });
    page.drawText("ITEM & CONFIGURATION", { x: MARGIN + 8, y: y - 14, size: 8, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText("QTY", { x: MARGIN + 275, y: y - 14, size: 8, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText("UNIT (EX-TAX)", { x: MARGIN + 335, y: y - 14, size: 8, font: fontBold, color: rgb(1, 1, 1) });
    page.drawText("LINE TOTAL", { x: MARGIN + 432, y: y - 14, size: 8, font: fontBold, color: rgb(1, 1, 1) });
    y -= 32;
  }

  drawTableHeader();

  const itemColMaxWidth = 258;
  const items = Array.isArray(order.order_items) ? order.order_items : [];
  for (const item of items) {
    const cfg = item.configuration || {};
    const snap = item.product_snapshot || {};
    const title = sanitizeInvoiceText(
      cfg.productName || snap.name || "Custom Print Product",
      160
    );
    const wrappedTitles = wrapText(title, itemColMaxWidth, fontBold, 9, 160);
    const specLine = sanitizeInvoiceText(
      `${cfg.widthMm || "-"}x${cfg.heightMm || "-"}mm | ${cfg.orientation || "-"} | ${cfg.material || "-"} | Bleed ${cfg.bleedMm ?? 3}mm | ${cfg.dpi ?? 300} DPI`,
      200
    );
    const wrappedSpecs = wrapText(specLine, itemColMaxWidth, fontRegular, 7.5, 200);
    const discountNote =
      Number(item.discount_percent) > 0
        ? `Volume discount (${Number(item.discount_percent)}%) already deducted in line total`
        : "";
    const rowHeight =
      wrappedTitles.length * 11 +
      3 +
      wrappedSpecs.length * 10 +
      (discountNote ? 11 : 0) +
      10;

    if (y - rowHeight < 110) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
      drawTableHeader();
    }

    page.drawText(String(Number(item.quantity) || 0), {
      x: MARGIN + 275,
      y,
      size: 9,
      font: fontRegular,
      color: INK,
    });
    page.drawText(formatInvoiceMoney(item.unit_price, currency), {
      x: MARGIN + 335,
      y,
      size: 8.5,
      font: fontRegular,
      color: INK,
    });
    page.drawText(formatInvoiceMoney(item.line_total, currency), {
      x: MARGIN + 432,
      y,
      size: 9,
      font: fontBold,
      color: NAVY,
    });

    let lineY = y;
    for (const tLine of wrappedTitles) {
      page.drawText(tLine, { x: MARGIN + 8, y: lineY, size: 9, font: fontBold, color: NAVY });
      lineY -= 11;
    }
    lineY -= 2;

    for (const sLine of wrappedSpecs) {
      page.drawText(sLine, { x: MARGIN + 8, y: lineY, size: 7.5, font: fontRegular, color: MUTED });
      lineY -= 10;
    }

    if (discountNote) {
      page.drawText(discountNote, { x: MARGIN + 8, y: lineY, size: 7.5, font: fontBold, color: FOREST });
    }

    y -= rowHeight;
    page.drawLine({
      start: { x: MARGIN, y: y + 6 },
      end: { x: PAGE_WIDTH - MARGIN, y: y + 6 },
      thickness: 0.6,
      color: BORDER,
    });
  }

  // Totals Summary Box
  const pricingSummary = resolveOrderInvoiceSummary(order);
  ensureSpace(pricingSummary.hasDiscount ? 205 : 170);
  y -= 10;
  const summaryX = PAGE_WIDTH - MARGIN - 295;

  function drawTotalRow(label, value, { bold = false, accent = false, mutedColor = null } = {}) {
    page.drawText(label, {
      x: summaryX,
      y,
      size: bold ? 10.5 : 8.5,
      font: bold ? fontBold : fontRegular,
      color: mutedColor || (bold ? NAVY : MUTED),
    });
    const valWidth = (bold ? fontBold : fontRegular).widthOfTextAtSize(value, bold ? 10.5 : 9);
    page.drawText(value, {
      x: PAGE_WIDTH - MARGIN - valWidth,
      y,
      size: bold ? 10.5 : 9,
      font: bold ? fontBold : fontRegular,
      color: accent ? ACCENT : mutedColor || NAVY,
    });
    y -= 16;
  }

  if (pricingSummary.hasDiscount) {
    drawTotalRow(
      `Gross Print Total (ex-${taxLabel})`,
      formatInvoiceMoney(pricingSummary.grossTotal, currency)
    );
    drawTotalRow(
      "Less: Volume Discounts (applied to line totals)",
      `-${formatInvoiceMoney(pricingSummary.discountTotal, currency)}`,
      { mutedColor: FOREST }
    );
  }
  drawTotalRow(`Subtotal (ex-${taxLabel})`, formatInvoiceMoney(pricingSummary.subtotal, currency));
  drawTotalRow(
    `${taxLabel} (${pricingSummary.taxPercent}%)`,
    formatInvoiceMoney(pricingSummary.taxTotal, currency)
  );

  page.drawLine({
    start: { x: summaryX, y: y + 8 },
    end: { x: PAGE_WIDTH - MARGIN, y: y + 8 },
    thickness: 1,
    color: NAVY,
  });
  y -= 6;
  drawTotalRow("Grand Total", formatInvoiceMoney(pricingSummary.totalAmount, currency), {
    bold: true,
    accent: true,
  });

  // Unpaid Notice Box / Receipt Declaration
  ensureSpace(88);
  y -= 10;
  page.drawRectangle({
    x: MARGIN,
    y: y - 42,
    width: PAGE_WIDTH - MARGIN * 2,
    height: 44,
    color: CREAM_BG,
    borderColor: BORDER,
    borderWidth: 1,
  });

  const footerNote = paymentDisplay.isPaid
    ? "Payment verified against this invoice. Thank you for printing with Digital Heroes."
    : "UNPAID INVOICE: No online card payment has been processed. This invoice reflects your official order pricing snapshot.";

  page.drawText(footerNote, {
    x: MARGIN + 12,
    y: y - 20,
    size: 8,
    font: fontBold,
    color: paymentDisplay.isPaid ? FOREST : RED,
  });
  page.drawText("Prices shown are locked from your submitted order snapshot.", {
    x: MARGIN + 12,
    y: y - 34,
    size: 7.5,
    font: fontRegular,
    color: MUTED,
  });

  const pdfBytes = await pdfDoc.save();
  return pdfBytes;
}
