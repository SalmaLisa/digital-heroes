/**
 * Safe Order Reorder Payload Builder.
 *
 * Security & Pricing Rules:
 *  - NEVER carries over historical prices, discounts, GST totals, or unit prices.
 *  - Re-verifies product availability (`products.is_active === true`) and
 *    customer design ownership (`designs.user_id === userId`).
 *  - Preserves original specifications verbatim (never silently altering invalid
 *    dimensions, materials, or orientations), while flagging incompatibilities
 *    against current catalog bounds so `/checkout` + `/api/cart/quote` decide cleanly.
 *  - Never creates an order automatically.
 */

function normalizeReorderMaterials(rawMaterials) {
  if (!Array.isArray(rawMaterials)) return [];
  return rawMaterials
    .map((item) => {
      if (typeof item === "string") {
        return { name: item, valid: true };
      }
      if (item && typeof item.name === "string") {
        const mult = Number(item.multiplier);
        const valid = Number.isFinite(mult) && mult > 0 && mult <= 100;
        return { name: item.name, valid };
      }
      return null;
    })
    .filter(Boolean);
}

function normalizeReorderOrientations(rawOrientations) {
  if (!Array.isArray(rawOrientations) || rawOrientations.length === 0) {
    return ["Landscape", "Portrait"];
  }
  return rawOrientations.filter((item) => typeof item === "string" && item.trim().length > 0);
}

function evaluateCompatibility(product, { widthMm, heightMm, material, orientation, quantity }) {
  const issues = [];

  const minW = Number(product.min_width_mm);
  const maxW = Number(product.max_width_mm);
  const minH = Number(product.min_height_mm);
  const maxH = Number(product.max_height_mm);

  if (!Number.isInteger(widthMm)) {
    issues.push(`width "${widthMm}" mm is not a valid whole number`);
  } else if (
    Number.isFinite(minW) &&
    Number.isFinite(maxW) &&
    (widthMm < minW || widthMm > maxW)
  ) {
    issues.push(`width ${widthMm} mm is outside current range (${minW}–${maxW} mm)`);
  }

  if (!Number.isInteger(heightMm)) {
    issues.push(`height "${heightMm}" mm is not a valid whole number`);
  } else if (
    Number.isFinite(minH) &&
    Number.isFinite(maxH) &&
    (heightMm < minH || heightMm > maxH)
  ) {
    issues.push(`height ${heightMm} mm is outside current range (${minH}–${maxH} mm)`);
  }

  const allowedOrientations = normalizeReorderOrientations(product.orientations);
  if (!allowedOrientations.includes(orientation)) {
    issues.push(
      `orientation "${orientation}" is no longer supported (allowed: ${allowedOrientations.join(", ")})`
    );
  } else if (orientation === "Square" && widthMm !== heightMm) {
    issues.push(`orientation "Square" requires equal width and height`);
  }

  const allowedMaterials = normalizeReorderMaterials(product.materials);
  if (allowedMaterials.length > 0) {
    const matched = allowedMaterials.find((m) => m.name === material);
    if (!matched) {
      issues.push(`material "${material}" is no longer offered`);
    } else if (!matched.valid) {
      issues.push(`material "${material}" has an invalid multiplier in catalog`);
    }
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
    issues.push(`quantity "${quantity}" is outside valid bounds (1–100,000)`);
  }

  return issues;
}

export function buildReorderItemsFromOrder({
  orderItems = [],
  activeProductsById = {},
  ownedDesignsById = {},
}) {
  const safeItems = [];
  const warnings = [];

  for (const item of orderItems) {
    const cfg = item?.configuration || {};
    const product = item?.product_id ? activeProductsById[item.product_id] : null;

    if (!product || !product.is_active) {
      const skippedName = cfg.productName || item?.product_snapshot?.name || "Print product";
      warnings.push(
        `"${skippedName}" is no longer available in the catalogue and was skipped.`
      );
      continue;
    }

    let validDesignId = null;
    let validDesignName = null;

    if (item.design_id) {
      const design = ownedDesignsById[item.design_id];
      if (design) {
        validDesignId = design.id;
        validDesignName = design.name || "Saved Design";
      } else {
        warnings.push(
          `Saved design for "${product.name}" was deleted or is unavailable — reordered with product specs only so you can attach new artwork.`
        );
      }
    }

    const hasWidth = cfg.widthMm !== undefined && cfg.widthMm !== null && cfg.widthMm !== "";
    const hasHeight = cfg.heightMm !== undefined && cfg.heightMm !== null && cfg.heightMm !== "";

    const widthMm = hasWidth
      ? Number(cfg.widthMm)
      : Number(product.default_width_mm) || 100;
    const heightMm = hasHeight
      ? Number(cfg.heightMm)
      : Number(product.default_height_mm) || 100;

    const allowedOrientations = normalizeReorderOrientations(product.orientations);
    const allowedMaterials = normalizeReorderMaterials(product.materials);

    const material =
      typeof cfg.material === "string" && cfg.material.trim()
        ? cfg.material.trim()
        : allowedMaterials[0]?.name || "Standard";

    const orientation =
      typeof cfg.orientation === "string" && cfg.orientation.trim()
        ? cfg.orientation.trim()
        : allowedOrientations[0] || "Landscape";

    const rawQty = Number(item.quantity);
    const quantity = Number.isFinite(rawQty) ? Math.round(rawQty) : 1;

    const incompatibleReasons = evaluateCompatibility(product, {
      widthMm,
      heightMm,
      material,
      orientation,
      quantity,
    });

    if (incompatibleReasons.length > 0) {
      warnings.push(
        `"${product.name}": historical specification may not match current catalogue options (${incompatibleReasons.join("; ")}). Review this item before submitting checkout.`
      );
    }

    safeItems.push({
      productId: product.id,
      slug: product.slug,
      productName: product.name,
      widthMm,
      heightMm,
      material,
      orientation,
      quantity: Math.max(1, Math.min(100000, quantity)),
      designId: validDesignId,
      designName: validDesignName,
      hasIncompatibleConfig: incompatibleReasons.length > 0,
      incompatibleReasons,
    });
  }

  return {
    items: safeItems,
    warnings,
  };
}
