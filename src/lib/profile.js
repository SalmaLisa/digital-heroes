/**
 * Customer Profile Validation & Partial-PATCH Sanitization Helpers.
 *
 * Enforces a strict field allowlist so customers can update ONLY the specific
 * fields they submit (`fullName`, `companyName`, `phone`, `shippingAddress`)
 * without overwriting omitted fields or modifying `role`, `id`, or `email`.
 */

export const ALLOWED_PROFILE_KEYS = [
  "fullName",
  "companyName",
  "phone",
  "shippingAddress",
];

export const FORBIDDEN_PROFILE_KEYS = [
  "id",
  "userId",
  "user_id",
  "role",
  "email",
  "createdAt",
  "created_at",
  "updatedAt",
  "updated_at",
];

const ALLOWED_SHIPPING_KEYS = [
  "line1",
  "line2",
  "city",
  "state",
  "postalCode",
  "country",
];

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function checkCleanText(value, label, { required = false, minLen = 0, maxLen = 120 } = {}) {
  if (value === undefined || value === null) {
    if (required) {
      return { ok: false, error: `${label} cannot be empty.` };
    }
    return { ok: true, value: null };
  }

  if (typeof value !== "string") {
    return { ok: false, error: `${label} must be text.` };
  }

  if (/[\x00-\x1f\x7f]/.test(value)) {
    return { ok: false, error: `${label} contains invalid control characters.` };
  }

  if (/[<>]/.test(value)) {
    return { ok: false, error: `${label} cannot contain < or > characters.` };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    if (required) {
      return { ok: false, error: `${label} cannot be empty.` };
    }
    return { ok: true, value: null };
  }

  if (trimmed.length < minLen) {
    return { ok: false, error: `${label} must be at least ${minLen} characters.` };
  }

  if (trimmed.length > maxLen) {
    return { ok: false, error: `${label} must not exceed ${maxLen} characters.` };
  }

  return { ok: true, value: trimmed };
}

/**
 * Validates and builds a strict partial-update payload for `PATCH /api/profile`.
 * Only keys present on `body` are added to `updateFields`, so omitted DB columns
 * retain their existing values.
 */
export function validateProfileUpdatePayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Request body must be a JSON object." };
  }

  const bodyKeys = Object.keys(body);
  if (bodyKeys.length === 0) {
    return {
      ok: false,
      status: 400,
      error: "At least one profile field must be provided to update.",
    };
  }

  const forbiddenKey = bodyKeys.find((k) => FORBIDDEN_PROFILE_KEYS.includes(k));
  if (forbiddenKey) {
    return {
      ok: false,
      status: forbiddenKey === "role" ? 403 : 400,
      error: `Field "${forbiddenKey}" cannot be modified from your profile.`,
    };
  }

  const unknownKey = bodyKeys.find((k) => !ALLOWED_PROFILE_KEYS.includes(k));
  if (unknownKey) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported profile field "${unknownKey}".`,
    };
  }

  const updateFields = {};

  if (hasOwn(body, "fullName")) {
    const fullNameRes = checkCleanText(body.fullName, "Full name", {
      required: true,
      minLen: 2,
      maxLen: 120,
    });
    if (!fullNameRes.ok) return { ...fullNameRes, status: 400 };
    updateFields.full_name = fullNameRes.value;
  }

  if (hasOwn(body, "companyName")) {
    const companyRes = checkCleanText(body.companyName, "Company name", {
      required: false,
      minLen: 0,
      maxLen: 120,
    });
    if (!companyRes.ok) return { ...companyRes, status: 400 };
    updateFields.company_name = companyRes.value;
  }

  if (hasOwn(body, "phone")) {
    const phoneRes = checkCleanText(body.phone, "Phone number", {
      required: false,
      minLen: 0,
      maxLen: 30,
    });
    if (!phoneRes.ok) return { ...phoneRes, status: 400 };
    if (phoneRes.value) {
      const digits = phoneRes.value.replace(/\D/g, "");
      if (digits.length < 7 || phoneRes.value.length < 7) {
        return {
          ok: false,
          status: 400,
          error: "Phone number must contain at least 7 digits.",
        };
      }
    }
    updateFields.phone = phoneRes.value;
  }

  if (hasOwn(body, "shippingAddress")) {
    if (body.shippingAddress === null) {
      updateFields.shipping_address = {};
    } else {
      if (typeof body.shippingAddress !== "object" || Array.isArray(body.shippingAddress)) {
        return { ok: false, status: 400, error: "Shipping address must be an object." };
      }

      const addrKeys = Object.keys(body.shippingAddress);
      const badAddrKey = addrKeys.find((k) => !ALLOWED_SHIPPING_KEYS.includes(k));
      if (badAddrKey) {
        return {
          ok: false,
          status: 400,
          error: `Unsupported shipping address field "${badAddrKey}".`,
        };
      }

      const line1 = checkCleanText(body.shippingAddress.line1, "Street address line 1", {
        maxLen: 180,
      });
      if (!line1.ok) return { ...line1, status: 400 };
      const line2 = checkCleanText(body.shippingAddress.line2, "Street address line 2", {
        maxLen: 180,
      });
      if (!line2.ok) return { ...line2, status: 400 };
      const city = checkCleanText(body.shippingAddress.city, "City", { maxLen: 80 });
      if (!city.ok) return { ...city, status: 400 };
      const state = checkCleanText(body.shippingAddress.state, "State", { maxLen: 80 });
      if (!state.ok) return { ...state, status: 400 };
      const postalCode = checkCleanText(body.shippingAddress.postalCode, "PIN / Postal code", {
        maxLen: 20,
      });
      if (!postalCode.ok) return { ...postalCode, status: 400 };
      const country = checkCleanText(body.shippingAddress.country, "Country", { maxLen: 80 });
      if (!country.ok) return { ...country, status: 400 };

      updateFields.shipping_address = {
        line1: line1.value || "",
        line2: line2.value || "",
        city: city.value || "",
        state: state.value || "",
        postalCode: postalCode.value || "",
        country: country.value || "",
      };
    }
  }

  return {
    ok: true,
    updateFields,
  };
}
