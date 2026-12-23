/**
 * Checkout Profile Prefill & Address Mapping Helpers.
 *
 * Centralizes customer profile -> checkout field mapping, removes hardcoded
 * country fallbacks, keeps billing country aligned with shipping when
 * `sameAsShipping` is enabled, and merges fresh profile updates safely without
 * overwriting any field the customer has manually edited.
 */

export const CHECKOUT_PROFILE_FIELD_KEYS = [
  "fullName",
  "email",
  "phone",
  "companyName",
  "line1",
  "line2",
  "city",
  "state",
  "postalCode",
  "country",
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function trimOrEmpty(value) {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Extracts normalized JSONB address fields without falling back to a hardcoded country.
 */
export function extractProfileAddressFields(rawShippingAddress) {
  const root = isPlainObject(rawShippingAddress) ? rawShippingAddress : {};
  const src = isPlainObject(root.shipping) ? root.shipping : root;

  return {
    line1: trimOrEmpty(src.line1),
    line2: trimOrEmpty(src.line2),
    city: trimOrEmpty(src.city),
    state: trimOrEmpty(src.state),
    postalCode: trimOrEmpty(src.postalCode),
    country: trimOrEmpty(src.country),
  };
}

/**
 * Builds the initial checkout contact, delivery, and billing field values
 * from the verified `profiles` row and `auth.user.email`.
 */
export function buildCheckoutFieldsFromProfile(customerProfile, customerEmail = "") {
  const savedAddr = isPlainObject(customerProfile?.shipping_address)
    ? customerProfile.shipping_address
    : {};
  const savedShipping = extractProfileAddressFields(savedAddr);
  const savedContact = isPlainObject(savedAddr.contact) ? savedAddr.contact : {};

  return {
    fullName: trimOrEmpty(savedContact.fullName) || trimOrEmpty(customerProfile?.full_name),
    email:
      trimOrEmpty(savedContact.email) ||
      trimOrEmpty(customerEmail) ||
      trimOrEmpty(customerProfile?.email),
    phone: trimOrEmpty(savedContact.phone) || trimOrEmpty(customerProfile?.phone),
    companyName:
      trimOrEmpty(savedContact.companyName) || trimOrEmpty(customerProfile?.company_name),
    line1: savedShipping.line1,
    line2: savedShipping.line2,
    city: savedShipping.city,
    state: savedShipping.state,
    postalCode: savedShipping.postalCode,
    country: savedShipping.country,
    sameAsShipping: true,
    billingName: "",
    billingLine1: "",
    billingCity: "",
    billingState: "",
    billingPostalCode: "",
    billingCountry: savedShipping.country,
  };
}

/**
 * Stable signature used to detect updated `customerProfile` / `customerEmail` props.
 */
export function getProfilePrefillSignature(customerProfile, customerEmail = "") {
  return JSON.stringify({
    hasProfile: isPlainObject(customerProfile),
    fields: buildCheckoutFieldsFromProfile(customerProfile, customerEmail),
  });
}

/**
 * Merges incoming profile data into existing checkout fields:
 * - Never overwrites any manually edited field (`editedFields[key] === true`)
 *   or any non-empty user-entered value.
 * - Fills blank, untouched fields when fresh profile data arrives and keeps
 *   untouched fields in sync with updated profile data.
 * - Keeps `billingCountry` synchronized with shipping `country` when
 *   `sameAsShipping` is enabled and `billingCountry` was not edited separately.
 */
export function mergeCheckoutFieldsWithProfile(
  currentFields,
  editedFields = {},
  customerProfile,
  customerEmail = ""
) {
  const base = currentFields || buildCheckoutFieldsFromProfile(null, "");
  const hasProfile = isPlainObject(customerProfile);

  if (!hasProfile && !trimOrEmpty(customerEmail)) {
    return base;
  }

  const incoming = buildCheckoutFieldsFromProfile(customerProfile, customerEmail);
  const next = { ...base };

  for (const key of CHECKOUT_PROFILE_FIELD_KEYS) {
    const isEdited = Boolean(editedFields?.[key]);
    const currentVal = String(base[key] ?? "");
    const nextVal = incoming[key];

    if (isEdited) {
      continue;
    }

    if (currentVal.trim() === "") {
      if (nextVal !== "") {
        next[key] = nextVal;
      }
      continue;
    }

    if (hasProfile) {
      if (key === "email" && nextVal === "") {
        continue;
      }
      next[key] = nextVal;
    }
  }

  if (next.sameAsShipping !== false && !editedFields?.billingCountry) {
    next.billingCountry = next.country;
  }

  return next;
}
