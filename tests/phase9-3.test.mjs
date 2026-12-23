import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const loadModule = (relPath) => import(pathToFileURL(path.join(root, relPath)).href);

const {
  extractProfileAddressFields,
  buildCheckoutFieldsFromProfile,
  getProfilePrefillSignature,
  mergeCheckoutFieldsWithProfile,
} = await loadModule("src/lib/checkout-prefill.js");

const { validateAndSanitizeCheckoutPayload } = await loadModule("src/lib/orders.js");

const SAMPLE_BD_PROFILE = {
  id: "user-123",
  full_name: "Salma Akter",
  company_name: "Digital Heroes",
  phone: "01748979987",
  email: "salma@example.com",
  shipping_address: {
    line1: "Gobindapur, Hazi Bari",
    line2: "",
    city: "Chandpur",
    state: "Chattogram",
    postalCode: "3600",
    country: "Bangladesh",
  },
};

test("1. Saved JSONB address maps cleanly including Bangladesh country without string parsing", () => {
  const addr = extractProfileAddressFields(SAMPLE_BD_PROFILE.shipping_address);
  assert.deepEqual(addr, {
    line1: "Gobindapur, Hazi Bari",
    line2: "",
    city: "Chandpur",
    state: "Chattogram",
    postalCode: "3600",
    country: "Bangladesh",
  });

  // Nested shipping/contact shape from existing profile or order address object
  const nested = buildCheckoutFieldsFromProfile(
    {
      full_name: "Profile Fallback",
      shipping_address: {
        contact: { fullName: "Salma Akter", phone: "01748979987" },
        shipping: { line1: "Gobindapur", city: "Chandpur", country: "Bangladesh" },
      },
    },
    "salma@example.com"
  );
  assert.equal(nested.fullName, "Salma Akter");
  assert.equal(nested.email, "salma@example.com");
  assert.equal(nested.phone, "01748979987");
  assert.equal(nested.line1, "Gobindapur");
  assert.equal(nested.city, "Chandpur");
  assert.equal(nested.country, "Bangladesh");
  assert.equal(nested.billingCountry, "Bangladesh");

  // Non-object string value is safely ignored (no speculative string parsing)
  const nonObj = extractProfileAddressFields("Gobindapur, Hazi Bari, Chandpur, Bangladesh");
  assert.equal(nonObj.line1, "");
  assert.equal(nonObj.country, "");
});

test("2. Missing country never falls back to hardcoded India", () => {
  const noCountryProfile = {
    full_name: "Salma Akter",
    phone: "01748979987",
    shipping_address: {
      line1: "Gobindapur, Hazi Bari",
      city: "Chandpur",
    },
  };

  const fields = buildCheckoutFieldsFromProfile(noCountryProfile, "salma@example.com");
  assert.equal(fields.country, "");
  assert.equal(fields.billingCountry, "");

  const nullFields = buildCheckoutFieldsFromProfile(null, "salma@example.com");
  assert.equal(nullFields.country, "");
  assert.equal(nullFields.billingCountry, "");
  assert.equal(nullFields.email, "salma@example.com");
});

test("3. Late-arriving or refreshed customerProfile fills blank untouched fields", () => {
  const initial = buildCheckoutFieldsFromProfile(null, "salma@example.com");
  assert.equal(initial.fullName, "");
  assert.equal(initial.line1, "");
  assert.equal(initial.country, "");

  const merged = mergeCheckoutFieldsWithProfile(
    initial,
    {},
    SAMPLE_BD_PROFILE,
    "salma@example.com"
  );

  assert.equal(merged.fullName, "Salma Akter");
  assert.equal(merged.companyName, "Digital Heroes");
  assert.equal(merged.phone, "01748979987");
  assert.equal(merged.line1, "Gobindapur, Hazi Bari");
  assert.equal(merged.city, "Chandpur");
  assert.equal(merged.state, "Chattogram");
  assert.equal(merged.postalCode, "3600");
  assert.equal(merged.country, "Bangladesh");
  assert.equal(merged.billingCountry, "Bangladesh");
});

test("4. User-entered non-empty values are never overwritten when fresh profile arrives", () => {
  const initial = buildCheckoutFieldsFromProfile(null, "salma@example.com");

  // Simulate customer manually typing fullName, line1, and country before profile sync settles
  const userEditedState = {
    ...initial,
    fullName: "Custom Recipient",
    line1: "77 Custom Street",
    country: "Nepal",
  };
  const editedFlags = {
    fullName: true,
    line1: true,
    country: true,
  };

  const merged = mergeCheckoutFieldsWithProfile(
    userEditedState,
    editedFlags,
    SAMPLE_BD_PROFILE,
    "salma@example.com"
  );

  // Edited values stay preserved
  assert.equal(merged.fullName, "Custom Recipient");
  assert.equal(merged.line1, "77 Custom Street");
  assert.equal(merged.country, "Nepal");

  // Untouched blank fields still get populated from fresh profile
  assert.equal(merged.companyName, "Digital Heroes");
  assert.equal(merged.phone, "01748979987");
  assert.equal(merged.city, "Chandpur");
  assert.equal(merged.state, "Chattogram");
  assert.equal(merged.postalCode, "3600");
  assert.equal(merged.billingCountry, "Nepal");
});

test("5. Untouched fields update when profile changes on dashboard and signature reflects change", () => {
  const sig1 = getProfilePrefillSignature(null, "salma@example.com");
  const sig2 = getProfilePrefillSignature(SAMPLE_BD_PROFILE, "salma@example.com");
  assert.notEqual(sig1, sig2);

  const oldFields = buildCheckoutFieldsFromProfile(
    {
      ...SAMPLE_BD_PROFILE,
      shipping_address: { ...SAMPLE_BD_PROFILE.shipping_address, city: "Dhaka" },
    },
    "salma@example.com"
  );
  const synced = mergeCheckoutFieldsWithProfile(
    oldFields,
    {},
    SAMPLE_BD_PROFILE,
    "salma@example.com"
  );
  assert.equal(synced.city, "Chandpur");
});

test("6. Billing country stays consistent when sameAsShipping is true and preserves manual edit when false", () => {
  const initial = buildCheckoutFieldsFromProfile(SAMPLE_BD_PROFILE, "salma@example.com");
  assert.equal(initial.sameAsShipping, true);
  assert.equal(initial.billingCountry, "Bangladesh");

  // Separate billing country manually edited stays independent
  const separateEdited = {
    ...initial,
    sameAsShipping: false,
    billingCountry: "India",
  };
  const merged = mergeCheckoutFieldsWithProfile(
    separateEdited,
    { sameAsShipping: true, billingCountry: true },
    SAMPLE_BD_PROFILE,
    "salma@example.com"
  );
  assert.equal(merged.country, "Bangladesh");
  assert.equal(merged.billingCountry, "India");
});

test("7. Backend checkout validation rejects missing shipping country instead of defaulting to India", () => {
  const payload = {
    idempotencyKey: "123e4567-e89b-12d3-a456-426614174000",
    items: [
      {
        productId: "123e4567-e89b-12d3-a456-426614174001",
        widthMm: 80,
        heightMm: 50,
        material: "Matte Vinyl",
        orientation: "Landscape",
        quantity: 25,
      },
    ],
    contact: {
      fullName: "Salma Akter",
      email: "salma@example.com",
      phone: "01748979987",
      companyName: "Digital Heroes",
    },
    shipping: {
      line1: "Gobindapur, Hazi Bari",
      line2: "",
      city: "Chandpur",
      state: "Chattogram",
      postalCode: "3600",
      country: "",
    },
    billing: {
      sameAsShipping: true,
    },
  };

  const missingCountry = validateAndSanitizeCheckoutPayload(payload);
  assert.equal(missingCountry.ok, false);
  assert.match(missingCountry.error, /country is required/i);

  payload.shipping.country = "Bangladesh";
  const validBd = validateAndSanitizeCheckoutPayload(payload);
  assert.equal(validBd.ok, true);
  assert.equal(validBd.shippingAddress.shipping.country, "Bangladesh");
  assert.equal(validBd.shippingAddress.billing.country, "Bangladesh");
});

test("8. Checkout page, Navbar, Auth, API profile, CheckoutWorkspace, and ProfileEditorCard wiring checks", () => {
  const checkoutPage = fs.readFileSync(path.join(root, "src/app/checkout/page.jsx"), "utf8");
  const authLib = fs.readFileSync(path.join(root, "src/lib/auth.js"), "utf8");
  const profileRoute = fs.readFileSync(path.join(root, "src/app/api/profile/route.js"), "utf8");
  const navbar = fs.readFileSync(path.join(root, "src/components/layout/Navbar.jsx"), "utf8");
  const workspace = fs.readFileSync(
    path.join(root, "src/components/checkout/CheckoutWorkspace.jsx"),
    "utf8"
  );
  const profileCard = fs.readFileSync(
    path.join(root, "src/components/dashboard/ProfileEditorCard.jsx"),
    "utf8"
  );

  // Request-time evaluation & diagnostics
  assert.match(checkoutPage, /await connection\(\)/);
  assert.match(checkoutPage, /profileLoadError=\{profileError \|\| ""\}/);
  assert.match(authLib, /console\.error\("\[auth\] Failed to query customer profile:"/);
  assert.match(authLib, /profileError: "Unable to load saved profile details\."/);
  assert.match(profileRoute, /Cache-Control": "no-store, max-age=0"/);
  assert.match(profileRoute, /if \(profileError\)/);

  // Prefetch disabled on /checkout links + mount refresh
  assert.match(navbar, /href="\/checkout"\s+prefetch=\{false\}/);
  assert.match(workspace, /fetch\("\/api\/profile"/);
  assert.match(workspace, /mergeCheckoutFieldsWithProfile/);
  assert.doesNotMatch(workspace, /useState\([^)]*"India"\)/);
  assert.doesNotMatch(profileCard, /src\.country \|\| "India"/);

  // Line-item ex-GST primary + GST-inclusive secondary + combined GST note
  assert.match(workspace, /priced\.breakdown\.subtotal/);
  assert.match(workspace, /\(ex-\{priced\.taxLabel\}\)/);
  assert.match(workspace, /priced\.breakdown\.effectiveUnitExGst/);
  assert.match(workspace, /\/ unit ex-\{priced\.taxLabel\}/);
  assert.match(workspace, /priced\.breakdown\.finalTotal/);
  assert.match(workspace, /incl\. \{priced\.taxRatePercent\}% \{priced\.taxLabel\}/);
  assert.match(workspace, /calculated on the combined\s+ex-\{summary\.taxLabel\} order subtotal/);

  // ProfileEditorCard labeled multi-line shipping view
  assert.match(profileCard, /Street:/);
  assert.match(profileCard, /City \/ State:/);
  assert.match(profileCard, /Country:/);
});

test("9. Combined ex-GST subtotal GST calculation explains 1-paisa line estimate variance without altering totals", () => {
  // Reproduces DH-2026-1001 pricing items:
  // Item 1 ex-GST = 292.12 (line incl GST = 344.70), Item 2 ex-GST = 184.13 (line incl GST = 217.27)
  const item1SubPaise = 29212;
  const item2SubPaise = 18413;
  const rateBps = 1800;

  const item1TotalPaise = item1SubPaise + Math.round((item1SubPaise * rateBps) / 10000);
  const item2TotalPaise = item2SubPaise + Math.round((item2SubPaise * rateBps) / 10000);
  const combinedSubPaise = item1SubPaise + item2SubPaise;
  const combinedGstPaise = Math.round((combinedSubPaise * rateBps) / 10000);
  const combinedTotalPaise = combinedSubPaise + combinedGstPaise;

  assert.equal(item1TotalPaise, 34470);
  assert.equal(item2TotalPaise, 21727);
  assert.equal(item1TotalPaise + item2TotalPaise, 56197);
  assert.equal(combinedTotalPaise, 56198);
});
