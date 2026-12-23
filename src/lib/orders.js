/**
 * Order Validation, Sanitization, Status Metadata & Rate-Limiting Helpers.
 *
 * Shared across `/api/orders`, `/api/orders/[id]`, `/dashboard`, and `/checkout`.
 */

export const ORDER_PIPELINE_STAGES = [
  "quote",
  "order",
  "artwork",
  "proof",
  "production",
  "completed",
];

export const ORDER_STATUS_META = {
  quote: {
    label: "Quote",
    description: "Draft pricing quote saved.",
    badgeClass: "bg-cream text-muted border border-cream-dark",
  },
  order: {
    label: "Order Submitted",
    description: "Order received and queued for artwork review.",
    badgeClass: "bg-accent-soft text-accent border border-accent/30",
  },
  artwork: {
    label: "Artwork Check",
    description: "Checking customer artwork dimensions and bleed.",
    badgeClass: "bg-sage-soft text-forest border border-sage/40",
  },
  proof: {
    label: "Proof Review",
    description: "Awaiting customer proof approval before production.",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-300",
  },
  production: {
    label: "In Production",
    description: "Approved print job is on press / fabrication.",
    badgeClass: "bg-navy text-cream border border-navy",
  },
  completed: {
    label: "Completed",
    description: "Printed, packed, and fulfilled.",
    badgeClass: "bg-forest text-cream border border-forest",
  },
};

export const PAYMENT_STATUS_META = {
  unpaid: {
    label: "Payment Pending (No Online Charge)",
    shortLabel: "Unpaid",
    badgeClass: "bg-cream text-muted border border-cream-dark",
  },
  pending: {
    label: "Payment Processing",
    shortLabel: "Pending",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-300",
  },
  paid: {
    label: "Paid",
    shortLabel: "Paid",
    badgeClass: "bg-sage-soft text-forest border border-sage/40",
  },
  demo_paid: {
    label: "Demo Paid",
    shortLabel: "Demo Paid",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-300",
  },
  refunded: {
    label: "Refunded",
    shortLabel: "Refunded",
    badgeClass: "bg-cream text-muted border border-cream-dark",
  },
  failed: {
    label: "Payment Failed",
    shortLabel: "Failed",
    badgeClass: "bg-red-50 text-red-700 border border-red-200",
  },
};

export const FORBIDDEN_ORDER_FIELDS = [
  "userId",
  "user_id",
  "status",
  "paymentStatus",
  "payment_status",
  "orderNumber",
  "order_number",
  "isArchived",
  "is_archived",
  "externalAccountingRef",
  "external_accounting_ref",
];

// Lightweight per-user sliding-window rate limiter (10 order submissions / 60s)
const ORDER_RATE_WINDOW_MS = 60 * 1000;
const ORDER_RATE_MAX = 10;
const orderAttemptsByUser = new Map();

export function checkOrderRateLimit(userId) {
  const now = Date.now();
  const timestamps = (orderAttemptsByUser.get(userId) || []).filter(
    (ts) => now - ts < ORDER_RATE_WINDOW_MS
  );

  if (timestamps.length >= ORDER_RATE_MAX) {
    orderAttemptsByUser.set(userId, timestamps);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((ORDER_RATE_WINDOW_MS - (now - timestamps[0])) / 1000)),
    };
  }

  timestamps.push(now);
  orderAttemptsByUser.set(userId, timestamps);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Rejects control characters and `<` / `>` markup characters so user-supplied text
 * matches database-level validation and prevents unsafe downstream rendering.
 */
export function sanitizePlainText(value, maxLength = 200) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLength);
}

function validateStrictText(rawValue, fieldLabel, minLen, maxLen, required = true) {
  if (rawValue === undefined || rawValue === null) {
    if (required) return { ok: false, error: `${fieldLabel} is required.` };
    return { ok: true, value: "" };
  }
  if (typeof rawValue !== "string") {
    return { ok: false, error: `${fieldLabel} must be text.` };
  }
  if (/[\x00-\x1f\x7f]/.test(rawValue)) {
    return { ok: false, error: `${fieldLabel} contains invalid control characters.` };
  }
  if (/[<>]/.test(rawValue)) {
    return { ok: false, error: `${fieldLabel} cannot contain < or > characters.` };
  }
  const trimmed = rawValue.trim();
  if (!trimmed) {
    if (required) return { ok: false, error: `${fieldLabel} is required.` };
    return { ok: true, value: "" };
  }
  if (trimmed.length < minLen) {
    return { ok: false, error: `${fieldLabel} must be at least ${minLen} characters.` };
  }
  if (trimmed.length > maxLen) {
    return { ok: false, error: `${fieldLabel} must not exceed ${maxLen} characters.` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Validates and normalizes contact, shipping, billing, notes, and idempotency key.
 */
export function validateAndSanitizeCheckoutPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid checkout payload." };
  }

  const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) {
    return {
      ok: false,
      error: "A valid submission idempotency key is required.",
    };
  }

  const contactRaw = body.contact || {};
  const shippingRaw = body.shipping || {};
  const billingRaw = body.billing || {};

  const fullNameCheck = validateStrictText(contactRaw.fullName, "Contact full name", 2, 120, true);
  if (!fullNameCheck.ok) return fullNameCheck;

  const emailCheck = validateStrictText(contactRaw.email, "Contact email", 5, 160, true);
  if (!emailCheck.ok) return emailCheck;
  const email = emailCheck.value.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Please enter a valid contact email address." };
  }

  const phoneCheck = validateStrictText(contactRaw.phone, "Contact phone", 7, 30, true);
  if (!phoneCheck.ok) return phoneCheck;
  if (phoneCheck.value.replace(/\D/g, "").length < 7) {
    return { ok: false, error: "Please enter a valid contact phone number (at least 7 digits)." };
  }

  const companyCheck = validateStrictText(contactRaw.companyName, "Company name", 0, 120, false);
  if (!companyCheck.ok) return companyCheck;

  const line1Check = validateStrictText(shippingRaw.line1, "Shipping street address", 4, 180, true);
  if (!line1Check.ok) return line1Check;
  const line2Check = validateStrictText(shippingRaw.line2, "Shipping address line 2", 0, 180, false);
  if (!line2Check.ok) return line2Check;
  const cityCheck = validateStrictText(shippingRaw.city, "Shipping city", 2, 80, true);
  if (!cityCheck.ok) return cityCheck;
  const stateCheck = validateStrictText(shippingRaw.state, "Shipping state", 2, 80, true);
  if (!stateCheck.ok) return stateCheck;
  const postalCheck = validateStrictText(shippingRaw.postalCode, "Shipping postal code", 4, 20, true);
  if (!postalCheck.ok) return postalCheck;
  const countryCheck = validateStrictText(
    shippingRaw.country,
    "Shipping country",
    2,
    80,
    true
  );
  if (!countryCheck.ok) return countryCheck;

  const sameAsShipping = Boolean(billingRaw.sameAsShipping);
  const gstinCheck = validateStrictText(billingRaw.gstin, "GSTIN", 0, 20, false);
  if (!gstinCheck.ok) return gstinCheck;
  const gstin = gstinCheck.value.toUpperCase();
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) {
    return {
      ok: false,
      error: "If provided, GSTIN must be a valid 15-character alphanumeric code.",
    };
  }

  let billingName = companyCheck.value || fullNameCheck.value;
  let billingLine1 = line1Check.value;
  let billingCity = cityCheck.value;
  let billingState = stateCheck.value;
  let billingPostalCode = postalCheck.value;
  let billingCountry = countryCheck.value;

  if (!sameAsShipping) {
    const bNameCheck = validateStrictText(
      billingRaw.billingName || fullNameCheck.value,
      "Billing name",
      2,
      120,
      true
    );
    if (!bNameCheck.ok) return bNameCheck;
    const bLine1Check = validateStrictText(billingRaw.line1, "Billing street address", 4, 180, true);
    if (!bLine1Check.ok) return bLine1Check;
    const bCityCheck = validateStrictText(billingRaw.city, "Billing city", 2, 80, true);
    if (!bCityCheck.ok) return bCityCheck;
    const bStateCheck = validateStrictText(billingRaw.state, "Billing state", 2, 80, true);
    if (!bStateCheck.ok) return bStateCheck;
    const bPostalCheck = validateStrictText(billingRaw.postalCode, "Billing postal code", 4, 20, true);
    if (!bPostalCheck.ok) return bPostalCheck;
    const bCountryCheck = validateStrictText(
      billingRaw.country,
      "Billing country",
      2,
      80,
      true
    );
    if (!bCountryCheck.ok) return bCountryCheck;

    billingName = bNameCheck.value;
    billingLine1 = bLine1Check.value;
    billingCity = bCityCheck.value;
    billingState = bStateCheck.value;
    billingPostalCode = bPostalCheck.value;
    billingCountry = bCountryCheck.value;
  }

  let notes = "";
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") {
      return { ok: false, error: "Order notes must be text." };
    }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.notes)) {
      return { ok: false, error: "Order notes contain invalid control characters." };
    }
    if (/[<>]/.test(body.notes)) {
      return { ok: false, error: "Order notes cannot contain < or > characters." };
    }
    notes = body.notes.trim();
    if (notes.length > 1000) {
      return { ok: false, error: "Order notes must not exceed 1000 characters." };
    }
  }

  return {
    ok: true,
    idempotencyKey,
    notes,
    shippingAddress: {
      contact: {
        fullName: fullNameCheck.value,
        email,
        phone: phoneCheck.value,
        companyName: companyCheck.value,
      },
      shipping: {
        line1: line1Check.value,
        line2: line2Check.value,
        city: cityCheck.value,
        state: stateCheck.value,
        postalCode: postalCheck.value,
        country: countryCheck.value,
      },
      billing: {
        sameAsShipping,
        billingName,
        line1: billingLine1,
        city: billingCity,
        state: billingState,
        postalCode: billingPostalCode,
        country: billingCountry,
        gstin,
      },
    },
  };
}

export function formatShortOrderReference(orderId) {
  if (!orderId || typeof orderId !== "string") return "";
  const clean = orderId.trim();
  if (!clean) return "";
  return clean.slice(0, 8);
}

/**
 * Validates allowed pipeline status transitions for admin updates.
 */
export function isValidStatusTransition(currentStatus, nextStatus) {
  if (!ORDER_PIPELINE_STAGES.includes(nextStatus)) return false;
  if (currentStatus === nextStatus) return true;
  const currentIdx = ORDER_PIPELINE_STAGES.indexOf(currentStatus);
  const nextIdx = ORDER_PIPELINE_STAGES.indexOf(nextStatus);
  return currentIdx !== -1 && nextIdx >= currentIdx;
}
