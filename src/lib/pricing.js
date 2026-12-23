import { createClient } from "@/lib/supabase/server";
import { COMMERCE_CONFIG } from "@/lib/config";

/**
 * Centralized Server-Side Pricing Engine for Digital Heroes.
 *
 * IMPORTANT SECURITY RULE:
 *   This module is strictly server-side. Client components must NEVER compute
 *   authoritative prices, discounts, GST, or totals. All calculations read
 *   `products` and `pricing_rules` directly from Supabase on the server.
 *
 * ROUNDING POLICY (Decimal-Safe Integer Paise Arithmetic):
 *   - All monetary amounts are converted to integer paise (1 INR = 100 paise)
 *     before arithmetic so IEEE-754 floating-point drift (e.g. 0.1 + 0.2)
 *     cannot occur.
 *   - Standard half-up rounding (`Math.round`) to the nearest paisa (₹0.01) is
 *     applied at each step:
 *       1. Per-unit manufacturing cost = base_price + (area_cm2 * price_per_sq_cm),
 *          adjusted by the selected material multiplier.
 *       2. Gross subtotal = (unit_manufacturing_cost * quantity) + setup_fee.
 *       3. Volume discount = round(gross_subtotal * discount_percent / 100).
 *       4. Net subtotal (ex-GST) = gross_subtotal - volume_discount.
 *       5. GST (18% default) = round(net_subtotal * tax_rate).
 *       6. Final total (incl. GST) = net_subtotal + GST.
 *       7. Effective unit price = round(final_total / quantity).
 *   - Invariant guaranteed to the exact paisa:
 *       net_subtotal + gst_amount === final_total
 */

export const ROUNDING_POLICY = {
  unit: "paise (1/100 INR)",
  method: "half-up (Math.round to nearest ₹0.01)",
  taxRate: COMMERCE_CONFIG.taxRate,
  taxLabel: COMMERCE_CONFIG.taxLabel,
  currencyCode: COMMERCE_CONFIG.currencyCode,
};

export const MAX_ORDER_ITEMS = 25;

/**
 * Client-supplied fields that MUST NEVER be trusted or accepted by pricing,
 * cart quote, or order submission endpoints.
 */
export const FORBIDDEN_PRICE_KEYS = [
  "price",
  "basePrice",
  "base_price",
  "unitPrice",
  "unit_price",
  "total",
  "totalAmount",
  "total_amount",
  "finalTotal",
  "lineTotal",
  "line_total",
  "subtotal",
  "discount",
  "discountPercent",
  "discount_percent",
  "discountTotal",
  "discount_total",
  "gst",
  "gstAmount",
  "taxTotal",
  "tax_total",
  "taxRate",
  "tax_rate",
];

const MAX_QUANTITY = 100000;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toPaise(rupees) {
  const num = Number(rupees);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise) {
  return Number((paise / 100).toFixed(2));
}

/**
 * Normalizes `product.materials` JSONB into `[{ name, multiplier }]`.
 * Flags invalid/non-positive/unreasonably large multipliers (>100) so callers
 * never silently fall back to 1.0 on corrupt material configuration.
 */
export function normalizeMaterials(rawMaterials) {
  if (!Array.isArray(rawMaterials)) return [];
  return rawMaterials
    .map((item) => {
      if (typeof item === "string") {
        return { name: item, multiplier: 1, invalidMultiplier: false };
      }
      if (item && typeof item.name === "string") {
        const mult = Number(item.multiplier);
        const isValid = Number.isFinite(mult) && mult > 0 && mult <= 100;
        return {
          name: item.name,
          multiplier: isValid ? mult : null,
          invalidMultiplier: !isValid,
        };
      }
      return null;
    })
    .filter(Boolean);
}

/**
 * Normalizes `product.orientations` JSONB into an array of strings.
 */
export function normalizeOrientations(rawOrientations) {
  if (!Array.isArray(rawOrientations) || rawOrientations.length === 0) {
    return ["Landscape", "Portrait"];
  }
  return rawOrientations.filter((item) => typeof item === "string" && item.trim().length > 0);
}

/**
 * Pure calculation & validation function operating on an authoritative
 * Supabase `product` row and its `pricing_rules` rows.
 */
export function calculatePriceFromProduct({ product, pricingRules = [], input = {} }) {
  if (!product || product.is_active === false) {
    return { ok: false, status: 404, error: "Product not found or currently unavailable." };
  }

  const materials = normalizeMaterials(product.materials);
  const orientations = normalizeOrientations(product.orientations);

  // 1. Parse and validate quantity
  const rawQty = input.quantity ?? 1;
  const quantity = Number(rawQty);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    return {
      ok: false,
      status: 400,
      error: `Quantity must be a whole number between 1 and ${MAX_QUANTITY.toLocaleString("en-IN")}.`,
    };
  }

  // 2. Parse and validate width & height (in mm)
  const rawWidth = input.widthMm ?? product.default_width_mm;
  const rawHeight = input.heightMm ?? product.default_height_mm;
  const widthMm = Number(rawWidth);
  const heightMm = Number(rawHeight);

  if (
    !Number.isInteger(widthMm) ||
    widthMm < product.min_width_mm ||
    widthMm > product.max_width_mm
  ) {
    return {
      ok: false,
      status: 400,
      error: `Width must be a whole number between ${product.min_width_mm} mm and ${product.max_width_mm} mm.`,
    };
  }

  if (
    !Number.isInteger(heightMm) ||
    heightMm < product.min_height_mm ||
    heightMm > product.max_height_mm
  ) {
    return {
      ok: false,
      status: 400,
      error: `Height must be a whole number between ${product.min_height_mm} mm and ${product.max_height_mm} mm.`,
    };
  }

  // 3. Validate orientation against product's allowed orientations
  const orientation = input.orientation || orientations[0];
  if (!orientations.includes(orientation)) {
    return {
      ok: false,
      status: 400,
      error: `Invalid orientation "${orientation}". Allowed: ${orientations.join(", ")}.`,
    };
  }

  if (orientation === "Square" && widthMm !== heightMm) {
    return {
      ok: false,
      status: 400,
      error: "Square orientation requires equal width and height dimensions.",
    };
  }

  // 4. Validate material against product's configured materials (multiplier comes ONLY from DB)
  const defaultMaterial = materials[0]?.name || "Standard";
  const requestedMaterial = input.material || defaultMaterial;
  const matchedMaterial =
    materials.length > 0
      ? materials.find((m) => m.name === requestedMaterial)
      : { name: "Standard", multiplier: 1, invalidMultiplier: false };

  if (!matchedMaterial) {
    return {
      ok: false,
      status: 400,
      error: `Invalid material "${requestedMaterial}" for ${product.name}.`,
    };
  }

  if (
    matchedMaterial.invalidMultiplier ||
    !Number.isFinite(matchedMaterial.multiplier) ||
    matchedMaterial.multiplier <= 0 ||
    matchedMaterial.multiplier > 100
  ) {
    return {
      ok: false,
      status: 400,
      error: `Product material multiplier configuration for "${matchedMaterial.name}" is invalid.`,
    };
  }

  // 5. Area & per-unit manufacturing cost (in integer paise)
  const areaMm2 = widthMm * heightMm;
  const areaCm2 = Number((areaMm2 / 100).toFixed(2));

  const basePricePerUnitPaise = toPaise(product.base_price);
  // price_per_sq_cm has up to 4 decimal places -> scale by 10,000 for exact integer math
  const pricePerSqCmScaled = Math.round(Number(product.price_per_sq_cm || 0) * 10000);
  // (areaMm2 / 100) cm² * price_per_sq_cm * 100 paise/INR = areaMm2 * price_per_sq_cm paise
  const areaCostPerUnitPaise = Math.round((areaMm2 * pricePerSqCmScaled) / 10000);

  const standardUnitPaise = basePricePerUnitPaise + areaCostPerUnitPaise;
  const multiplierBps = Math.round(matchedMaterial.multiplier * 10000);
  const materialDeltaPerUnitPaise = Math.round(
    (standardUnitPaise * (multiplierBps - 10000)) / 10000
  );
  const unitManufacturingPaise = standardUnitPaise + materialDeltaPerUnitPaise;

  // 6. Batch pre-discount totals (in integer paise)
  const baseCostTotalPaise = basePricePerUnitPaise * quantity;
  const areaCostTotalPaise = areaCostPerUnitPaise * quantity;
  const materialCostTotalPaise = materialDeltaPerUnitPaise * quantity;
  const setupFeePaise = toPaise(product.setup_fee || 0);
  const grossSubtotalPaise = unitManufacturingPaise * quantity + setupFeePaise;

  // 7. Volume discount lookup from `pricing_rules`
  const sortedRules = [...pricingRules]
    .map((rule) => ({
      id: rule.id,
      quantityFloor: Number(rule.quantity_floor),
      discountPercent: Number(rule.discount_percent),
    }))
    .filter((rule) => Number.isFinite(rule.quantityFloor) && Number.isFinite(rule.discountPercent))
    .sort((a, b) => a.quantityFloor - b.quantityFloor);

  let appliedRule = null;
  for (const rule of sortedRules) {
    if (quantity >= rule.quantityFloor) {
      appliedRule = rule;
    }
  }

  const nextTier = sortedRules.find((rule) => rule.quantityFloor > quantity) || null;
  const discountPercent = appliedRule ? appliedRule.discountPercent : 0;
  const discountBps = Math.round(discountPercent * 100);
  const volumeDiscountPaise = Math.round((grossSubtotalPaise * discountBps) / 10000);

  // 8. Net subtotal (ex-GST) and 18% GST
  const subtotalPaise = grossSubtotalPaise - volumeDiscountPaise;
  const taxRate = Number(COMMERCE_CONFIG.taxRate) || 0.18;
  const taxRateBps = Math.round(taxRate * 10000);
  const gstPaise = Math.round((subtotalPaise * taxRateBps) / 10000);
  const finalTotalPaise = subtotalPaise + gstPaise;

  // 9. Effective per-unit price
  const effectiveUnitExGstPaise = Math.round(subtotalPaise / quantity);
  const effectiveUnitInclGstPaise = Math.round(finalTotalPaise / quantity);

  return {
    ok: true,
    status: 200,
    pricing: {
      currency: COMMERCE_CONFIG.currencyCode,
      taxLabel: COMMERCE_CONFIG.taxLabel,
      taxRate,
      taxRatePercent: Math.round(taxRate * 100),
      roundingPolicy: "Half-up to nearest ₹0.01 (paise integer arithmetic)",
      configuration: {
        productId: product.id,
        slug: product.slug,
        productName: product.name,
        widthMm,
        heightMm,
        areaCm2,
        material: matchedMaterial.name,
        materialMultiplier: matchedMaterial.multiplier,
        orientation,
        quantity,
        bleedMm: Number(product.default_bleed_mm || 3),
        dpi: Number(product.default_dpi || 300),
      },
      breakdown: {
        basePricePerUnit: fromPaise(basePricePerUnitPaise),
        baseCostTotal: fromPaise(baseCostTotalPaise),
        areaCostPerUnit: fromPaise(areaCostPerUnitPaise),
        areaCostTotal: fromPaise(areaCostTotalPaise),
        materialCostPerUnit: fromPaise(materialDeltaPerUnitPaise),
        materialCostTotal: fromPaise(materialCostTotalPaise),
        setupFee: fromPaise(setupFeePaise),
        grossSubtotal: fromPaise(grossSubtotalPaise),
        discountPercent,
        appliedTierFloor: appliedRule ? appliedRule.quantityFloor : null,
        volumeDiscount: fromPaise(volumeDiscountPaise),
        subtotal: fromPaise(subtotalPaise),
        gstAmount: fromPaise(gstPaise),
        finalTotal: fromPaise(finalTotalPaise),
        effectiveUnitExGst: fromPaise(effectiveUnitExGstPaise),
        effectiveUnitPrice: fromPaise(effectiveUnitInclGstPaise),
      },
      tiers: sortedRules,
      nextTier: nextTier
        ? {
            quantityFloor: nextTier.quantityFloor,
            discountPercent: nextTier.discountPercent,
            unitsNeeded: nextTier.quantityFloor - quantity,
          }
        : null,
    },
  };
}

/**
 * Fetches all active products and their volume discount rules from Supabase.
 */
export async function getActiveProductsWithPricing() {
  const supabase = await createClient();

  const { data: products, error: productsError } = await supabase
    .from("products")
    .select("*")
    .eq("is_active", true)
    .order("division_code", { ascending: true });

  if (productsError || !products) {
    return { products: [], error: productsError ? "Unable to load products." : null };
  }

  const productIds = products.map((p) => p.id);
  const { data: rules } = await supabase
    .from("pricing_rules")
    .select("id, product_id, quantity_floor, discount_percent")
    .in("product_id", productIds)
    .order("quantity_floor", { ascending: true });

  const rulesByProduct = new Map();
  for (const rule of rules || []) {
    const list = rulesByProduct.get(rule.product_id) || [];
    list.push(rule);
    rulesByProduct.set(rule.product_id, list);
  }

  const enriched = products.map((product) => {
    const productRules = rulesByProduct.get(product.id) || [];
    // Compute an indicative starting unit price at qty 100 (or qty 1 for stamps/trophies)
    const sampleQty = Number(product.setup_fee || 0) > 0 ? 100 : 1;
    const sampleCalc = calculatePriceFromProduct({
      product,
      pricingRules: productRules,
      input: { quantity: sampleQty },
    });

    return {
      ...product,
      pricingRules: productRules,
      sampleQuote: sampleCalc.ok ? sampleCalc.pricing : null,
    };
  });

  return { products: enriched, error: null };
}

/**
 * Fetches a single active product by `slug` along with its `pricing_rules`.
 */
export async function getActiveProductBySlug(slug) {
  if (!slug || typeof slug !== "string") {
    return { product: null, pricingRules: [] };
  }

  const supabase = await createClient();

  const { data: product, error } = await supabase
    .from("products")
    .select("*")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();

  if (error || !product) {
    return { product: null, pricingRules: [] };
  }

  const { data: rules } = await supabase
    .from("pricing_rules")
    .select("id, product_id, quantity_floor, discount_percent")
    .eq("product_id", product.id)
    .order("quantity_floor", { ascending: true });

  return { product, pricingRules: rules || [] };
}

/**
 * Authoritative server calculation entry point used by both `/api/pricing/calculate`
 * and Phase 6+ order creation endpoints.
 *
 * Accepts either `productId` (UUID) or `slug`, fetches the live product + rules
 * from Supabase, validates all inputs, and returns the decimal-safe pricing breakdown.
 */
export async function calculateAuthoritativePrice({
  productId,
  slug,
  widthMm,
  heightMm,
  material,
  orientation,
  quantity,
}) {
  const supabase = await createClient();

  let query = supabase.from("products").select("*").eq("is_active", true);

  if (productId) {
    if (typeof productId !== "string" || !UUID_REGEX.test(productId)) {
      return { ok: false, status: 400, error: "Invalid product ID format." };
    }
    query = query.eq("id", productId);
  } else if (slug && typeof slug === "string") {
    query = query.eq("slug", slug.trim());
  } else {
    return { ok: false, status: 400, error: "A valid productId or product slug is required." };
  }

  const { data: product, error: productError } = await query.maybeSingle();

  if (productError) {
    return { ok: false, status: 500, error: "Unable to verify product pricing right now." };
  }

  if (!product) {
    return { ok: false, status: 404, error: "Product not found or currently unavailable." };
  }

  const { data: rules, error: rulesError } = await supabase
    .from("pricing_rules")
    .select("id, product_id, quantity_floor, discount_percent")
    .eq("product_id", product.id)
    .order("quantity_floor", { ascending: true });

  if (rulesError) {
    return { ok: false, status: 500, error: "Unable to load volume discount rules." };
  }

  return calculatePriceFromProduct({
    product,
    pricingRules: rules || [],
    input: {
      widthMm,
      heightMm,
      material,
      orientation,
      quantity,
    },
  });
}

/**
 * Server-side multi-item order pricing calculator.
 * Reuses `calculateAuthoritativePrice()` for each line item and computes exact
 * integer-paise aggregate totals so `subtotal + gstAmount === finalTotal`.
 */
export async function calculateOrderPricingFromItems(items = []) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ORDER_ITEMS) {
    return {
      ok: false,
      status: 400,
      error: `Order must contain between 1 and ${MAX_ORDER_ITEMS} line items.`,
    };
  }

  const pricedItems = [];
  let orderGrossPaise = 0;
  let orderDiscountPaise = 0;
  let orderSubtotalPaise = 0;

  for (let i = 0; i < items.length; i += 1) {
    const rawItem = items[i];
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      return { ok: false, status: 400, error: `Invalid item at position ${i + 1}.` };
    }

    const calc = await calculateAuthoritativePrice({
      productId: rawItem.productId,
      slug: rawItem.slug,
      widthMm: rawItem.widthMm,
      heightMm: rawItem.heightMm,
      material: rawItem.material,
      orientation: rawItem.orientation,
      quantity: rawItem.quantity,
    });

    if (!calc.ok) {
      return {
        ok: false,
        status: calc.status || 400,
        error: `Item ${i + 1}: ${calc.error}`,
      };
    }

    const { pricing } = calc;
    orderGrossPaise += toPaise(pricing.breakdown.grossSubtotal);
    orderDiscountPaise += toPaise(pricing.breakdown.volumeDiscount);
    orderSubtotalPaise += toPaise(pricing.breakdown.subtotal);

    pricedItems.push({
      cartItemId: typeof rawItem.cartItemId === "string" ? rawItem.cartItemId : null,
      designId: typeof rawItem.designId === "string" && rawItem.designId.trim() ? rawItem.designId.trim() : null,
      pricing,
    });
  }

  const taxRate = Number(COMMERCE_CONFIG.taxRate) || 0.18;
  const taxRateBps = Math.round(taxRate * 10000);
  const orderGstPaise = Math.round((orderSubtotalPaise * taxRateBps) / 10000);
  const orderTotalPaise = orderSubtotalPaise + orderGstPaise;

  return {
    ok: true,
    status: 200,
    items: pricedItems,
    summary: {
      currency: COMMERCE_CONFIG.currencyCode,
      taxLabel: COMMERCE_CONFIG.taxLabel,
      taxRate,
      taxRatePercent: Math.round(taxRate * 100),
      itemCount: pricedItems.length,
      grossSubtotal: fromPaise(orderGrossPaise),
      discountTotal: fromPaise(orderDiscountPaise),
      subtotal: fromPaise(orderSubtotalPaise),
      gstAmount: fromPaise(orderGstPaise),
      finalTotal: fromPaise(orderTotalPaise),
    },
  };
}
