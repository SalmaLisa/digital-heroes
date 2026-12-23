"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Info,
  Layers,
  Loader2,
  Maximize2,
  ShoppingBag,
  Sparkles,
  Tag,
} from "lucide-react";
import { formatCurrency, getTaxInclusiveLabel } from "@/lib/config";
import { useCart } from "@/components/cart/CartProvider";

const QUANTITY_PRESETS = [1, 25, 50, 100, 250, 500];

function normalizeMaterials(rawMaterials) {
  if (!Array.isArray(rawMaterials)) return [];
  return rawMaterials
    .map((item) => {
      if (typeof item === "string") return { name: item, multiplier: 1 };
      if (item && typeof item.name === "string") {
        return { name: item.name, multiplier: Number(item.multiplier) || 1 };
      }
      return null;
    })
    .filter(Boolean);
}

function normalizeOrientations(rawOrientations) {
  if (!Array.isArray(rawOrientations) || rawOrientations.length === 0) {
    return ["Landscape", "Portrait"];
  }
  return rawOrientations.filter((item) => typeof item === "string");
}

export default function ProductConfigurator({ product, initialPricing }) {
  const materials = useMemo(() => normalizeMaterials(product.materials), [product.materials]);
  const orientations = useMemo(
    () => normalizeOrientations(product.orientations),
    [product.orientations]
  );

  const [widthInput, setWidthInput] = useState(
    String(initialPricing.configuration.widthMm ?? product.default_width_mm)
  );
  const [heightInput, setHeightInput] = useState(
    String(initialPricing.configuration.heightMm ?? product.default_height_mm)
  );
  const [material, setMaterial] = useState(
    initialPricing.configuration.material || materials[0]?.name || "Standard"
  );
  const [orientation, setOrientation] = useState(
    initialPricing.configuration.orientation || orientations[0]
  );
  const [quantityInput, setQuantityInput] = useState(
    String(initialPricing.configuration.quantity ?? 100)
  );

  const [pricing, setPricing] = useState(initialPricing);
  const [isCalculating, setIsCalculating] = useState(false);
  const [serverError, setServerError] = useState("");
  const [addedToCart, setAddedToCart] = useState(false);
  const isFirstRender = useRef(true);
  const { addItem, itemCount } = useCart();

  const parsedWidth = Number(widthInput);
  const parsedHeight = Number(heightInput);
  const parsedQty = Number(quantityInput);

  // Client-side validation for immediate feedback (server still enforces all rules)
  const validationError = useMemo(() => {
    if (!Number.isInteger(parsedWidth) || widthInput.trim() === "") {
      return `Width must be a whole number (${product.min_width_mm}–${product.max_width_mm} mm).`;
    }
    if (parsedWidth < product.min_width_mm || parsedWidth > product.max_width_mm) {
      return `Width must be between ${product.min_width_mm} mm and ${product.max_width_mm} mm.`;
    }
    if (!Number.isInteger(parsedHeight) || heightInput.trim() === "") {
      return `Height must be a whole number (${product.min_height_mm}–${product.max_height_mm} mm).`;
    }
    if (parsedHeight < product.min_height_mm || parsedHeight > product.max_height_mm) {
      return `Height must be between ${product.min_height_mm} mm and ${product.max_height_mm} mm.`;
    }
    if (orientation === "Square" && parsedWidth !== parsedHeight) {
      return "Square orientation requires equal width and height.";
    }
    if (!Number.isInteger(parsedQty) || quantityInput.trim() === "" || parsedQty < 1) {
      return "Quantity must be a whole number of at least 1.";
    }
    if (parsedQty > 100000) {
      return "Maximum online quantity is 100,000 units per job.";
    }
    return "";
  }, [
    widthInput,
    heightInput,
    quantityInput,
    parsedWidth,
    parsedHeight,
    parsedQty,
    orientation,
    product.min_width_mm,
    product.max_width_mm,
    product.min_height_mm,
    product.max_height_mm,
  ]);

  // Call the server-authoritative pricing API whenever valid inputs change
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (validationError) {
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsCalculating(true);
      setServerError("");

      try {
        const response = await fetch("/api/pricing/calculate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            productId: product.id,
            widthMm: parsedWidth,
            heightMm: parsedHeight,
            material,
            orientation,
            quantity: parsedQty,
          }),
        });

        const data = await response.json();

        if (!response.ok || !data.ok) {
          setServerError(data.error || "Unable to calculate pricing.");
          setIsCalculating(false);
          return;
        }

        setPricing(data.pricing);
      } catch (err) {
        if (err.name !== "AbortError") {
          setServerError("Connection error while recalculating price.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsCalculating(false);
        }
      }
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    product.id,
    parsedWidth,
    parsedHeight,
    material,
    orientation,
    parsedQty,
    validationError,
  ]);

  function handleOrientationChange(nextOrientation) {
    setOrientation(nextOrientation);

    if (nextOrientation === "Square" && Number.isInteger(parsedWidth)) {
      const clamped = Math.min(
        Math.max(parsedWidth, product.min_height_mm),
        product.max_height_mm
      );
      setWidthInput(String(clamped));
      setHeightInput(String(clamped));
    } else if (
      nextOrientation === "Portrait" &&
      Number.isInteger(parsedWidth) &&
      Number.isInteger(parsedHeight) &&
      parsedWidth > parsedHeight
    ) {
      // Swap if both dimensions fit the swapped bounds
      if (
        parsedHeight >= product.min_width_mm &&
        parsedHeight <= product.max_width_mm &&
        parsedWidth >= product.min_height_mm &&
        parsedWidth <= product.max_height_mm
      ) {
        setWidthInput(String(parsedHeight));
        setHeightInput(String(parsedWidth));
      }
    } else if (
      nextOrientation === "Landscape" &&
      Number.isInteger(parsedWidth) &&
      Number.isInteger(parsedHeight) &&
      parsedHeight > parsedWidth
    ) {
      if (
        parsedHeight >= product.min_width_mm &&
        parsedHeight <= product.max_width_mm &&
        parsedWidth >= product.min_height_mm &&
        parsedWidth <= product.max_height_mm
      ) {
        setWidthInput(String(parsedHeight));
        setHeightInput(String(parsedWidth));
      }
    }
  }

  function handleWidthChange(value) {
    setWidthInput(value);
    if (orientation === "Square") {
      setHeightInput(value);
    }
  }

  function handleHeightChange(value) {
    setHeightInput(value);
    if (orientation === "Square") {
      setWidthInput(value);
    }
  }

  // Scaled preview box proportions (clamped so extreme sizes stay visible)
  const safeW = Number.isFinite(parsedWidth) && parsedWidth > 0 ? parsedWidth : product.default_width_mm;
  const safeH = Number.isFinite(parsedHeight) && parsedHeight > 0 ? parsedHeight : product.default_height_mm;
  const maxBox = 180;
  const scale = Math.min(maxBox / safeW, maxBox / safeH);
  const previewW = Math.max(48, Math.round(safeW * scale));
  const previewH = Math.max(48, Math.round(safeH * scale));

  const activeError = validationError || serverError;
  const { breakdown, nextTier, tiers } = pricing;

  function handleAddToCart() {
    if (activeError || isCalculating) return;
    addItem({
      productId: product.id,
      slug: product.slug,
      productName: product.name,
      widthMm: pricing.configuration.widthMm,
      heightMm: pricing.configuration.heightMm,
      material: pricing.configuration.material,
      orientation: pricing.configuration.orientation,
      quantity: pricing.configuration.quantity,
    });
    setAddedToCart(true);
  }

  const designerQuery = new URLSearchParams({
    product: product.slug,
    width: String(pricing.configuration.widthMm),
    height: String(pricing.configuration.heightMm),
    material: pricing.configuration.material,
    orientation: pricing.configuration.orientation,
    qty: String(pricing.configuration.quantity),
  }).toString();

  return (
    <div className="grid gap-8 lg:grid-cols-12">
      {/* Left Column: Configuration Form */}
      <div className="space-y-6 lg:col-span-7">
        {/* Live Dimension Preview Card */}
        <div className="rounded-xl border border-cream-dark bg-paper p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
            <div className="flex items-center gap-2">
              <Maximize2 className="h-4 w-4 text-sage" />
              <h2 className="font-heading text-lg font-bold text-navy">
                1. Dimensions &amp; Orientation
              </h2>
            </div>
            <span className="font-mono text-xs text-muted">
              {product.default_bleed_mm}mm bleed · {product.default_dpi} DPI
            </span>
          </div>

          <div className="mt-5 grid gap-6 sm:grid-cols-12 sm:items-center">
            {/* Proportional Visual Box */}
            <div className="flex flex-col items-center justify-center rounded-lg border border-cream-dark bg-cream/70 p-6 sm:col-span-5">
              <div
                style={{ width: `${previewW}px`, height: `${previewH}px` }}
                className="relative flex items-center justify-center rounded border-2 border-navy bg-paper shadow-sm transition-all duration-150"
              >
                {/* Bleed guide */}
                <div className="pointer-events-none absolute -inset-1.5 rounded border border-dashed border-sage/70" />
                <div className="px-2 text-center font-mono text-[11px] font-semibold text-navy">
                  {safeW} × {safeH} mm
                </div>
              </div>
              <p className="mt-4 font-mono text-[10px] text-muted">
                Dashed line: +{product.default_bleed_mm}mm bleed margin
              </p>
            </div>

            {/* Dimension Inputs */}
            <div className="space-y-4 sm:col-span-7">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="width-mm"
                    className="block font-mono text-[11px] font-medium text-navy uppercase"
                  >
                    Width (mm)
                  </label>
                  <input
                    id="width-mm"
                    type="number"
                    min={product.min_width_mm}
                    max={product.max_width_mm}
                    step={1}
                    value={widthInput}
                    onChange={(e) => handleWidthChange(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 font-mono text-sm text-navy focus:border-navy focus:bg-paper focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-[10px] text-muted">
                    Range: {product.min_width_mm}–{product.max_width_mm} mm
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="height-mm"
                    className="block font-mono text-[11px] font-medium text-navy uppercase"
                  >
                    Height (mm)
                  </label>
                  <input
                    id="height-mm"
                    type="number"
                    min={product.min_height_mm}
                    max={product.max_height_mm}
                    step={1}
                    value={heightInput}
                    onChange={(e) => handleHeightChange(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 font-mono text-sm text-navy focus:border-navy focus:bg-paper focus:outline-none"
                  />
                  <p className="mt-1 font-mono text-[10px] text-muted">
                    Range: {product.min_height_mm}–{product.max_height_mm} mm
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-2 font-mono text-[11px] font-medium text-navy uppercase">
                  Orientation
                </p>
                <div className="flex flex-wrap gap-2">
                  {orientations.map((item) => {
                    const selected = orientation === item;
                    return (
                      <button
                        key={item}
                        type="button"
                        onClick={() => handleOrientationChange(item)}
                        className={`rounded-md px-3.5 py-2 font-mono text-xs font-medium transition-colors ${
                          selected
                            ? "bg-navy text-cream"
                            : "border border-cream-dark bg-cream/70 text-muted hover:border-navy/30 hover:text-navy"
                        }`}
                      >
                        {item}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Material Selection */}
        <div className="rounded-xl border border-cream-dark bg-paper p-6">
          <div className="flex items-center gap-2 border-b border-cream-dark pb-4">
            <Layers className="h-4 w-4 text-sage" />
            <h2 className="font-heading text-lg font-bold text-navy">2. Material &amp; Stock</h2>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {materials.map((item) => {
              const selected = material === item.name;
              const diffPercent = Math.round((item.multiplier - 1) * 100);
              const badgeText =
                diffPercent === 0
                  ? "Base stock"
                  : diffPercent > 0
                  ? `+${diffPercent}% stock`
                  : `${diffPercent}% economy`;

              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => setMaterial(item.name)}
                  className={`flex items-center justify-between rounded-lg border p-3.5 text-left transition-colors ${
                    selected
                      ? "border-navy bg-navy text-cream"
                      : "border-cream-dark bg-cream/50 text-ink hover:border-navy/35"
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">{item.name}</p>
                    <p
                      className={`mt-0.5 font-mono text-[11px] ${
                        selected ? "text-cream/70" : "text-muted"
                      }`}
                    >
                      {badgeText}
                    </p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                      selected
                        ? "bg-white/15 text-cream"
                        : "bg-sage-soft text-forest"
                    }`}
                  >
                    {item.multiplier.toFixed(2)}×
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quantity & Volume Discount Tiers */}
        <div className="rounded-xl border border-cream-dark bg-paper p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cream-dark pb-4">
            <div className="flex items-center gap-2">
              <Tag className="h-4 w-4 text-accent" />
              <h2 className="font-heading text-lg font-bold text-navy">
                3. Quantity &amp; Volume Discounts
              </h2>
            </div>
            <span className="font-mono text-xs text-sage">Automatic tier savings</span>
          </div>

          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-end gap-4">
              <div className="w-40">
                <label
                  htmlFor="quantity"
                  className="block font-mono text-[11px] font-medium text-navy uppercase"
                >
                  Quantity (units)
                </label>
                <input
                  id="quantity"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  value={quantityInput}
                  onChange={(e) => setQuantityInput(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-cream-dark bg-cream/60 px-3 py-2 font-mono text-sm font-semibold text-navy focus:border-navy focus:bg-paper focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUANTITY_PRESETS.map((preset) => {
                  const active = parsedQty === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQuantityInput(String(preset))}
                      className={`rounded-md px-3 py-2 font-mono text-xs font-medium transition-colors ${
                        active
                          ? "bg-accent text-white"
                          : "border border-cream-dark bg-cream text-navy hover:border-navy/30"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Volume Tier Matrix */}
            {tiers.length > 0 && (
              <div className="rounded-lg border border-cream-dark bg-cream/60 p-3.5">
                <p className="mb-2.5 font-mono text-[10px] tracking-wider text-muted uppercase">
                  Volume Discount Schedule (from Supabase `pricing_rules`)
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {tiers.map((tier) => {
                    const isApplied = breakdown.appliedTierFloor === tier.quantityFloor;
                    return (
                      <div
                        key={tier.quantityFloor}
                        className={`rounded-md border px-2.5 py-2 text-center font-mono text-xs ${
                          isApplied
                            ? "border-sage bg-forest text-cream"
                            : "border-cream-dark bg-paper text-muted"
                        }`}
                      >
                        <p className="font-bold">{tier.quantityFloor}+</p>
                        <p className={isApplied ? "text-accent" : "text-sage"}>
                          {tier.discountPercent}% off
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {nextTier && !activeError && (
              <div className="flex items-center gap-2 rounded-lg border border-sage/35 bg-sage-soft/60 px-3.5 py-2.5 text-xs text-forest">
                <Sparkles className="h-4 w-4 shrink-0 text-sage" />
                <span>
                  Add{" "}
                  <strong className="font-mono">
                    {nextTier.unitsNeeded.toLocaleString("en-IN")}
                  </strong>{" "}
                  more units to reach <strong className="font-mono">{nextTier.quantityFloor}+</strong>{" "}
                  and unlock a <strong className="font-mono">{nextTier.discountPercent}%</strong>{" "}
                  volume discount.
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right Column: Server-Calculated Pricing Summary */}
      <div className="lg:col-span-5">
        <div className="sticky top-24 rounded-xl border border-cream-dark bg-paper shadow-sm">
          <div className="flex items-center justify-between rounded-t-xl bg-navy px-6 py-4 text-cream">
            <div>
              <p className="font-mono text-[10px] tracking-wider text-sage uppercase">
                Live Server Quote
              </p>
              <h2 className="font-heading text-lg font-bold text-cream">{product.name}</h2>
            </div>
            {isCalculating ? (
              <span className="inline-flex items-center gap-1.5 rounded bg-white/10 px-2.5 py-1 font-mono text-[11px] text-cream">
                <Loader2 className="h-3 w-3 animate-spin" />
                Updating
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded bg-forest px-2.5 py-1 font-mono text-[11px] text-sage-soft">
                <CheckCircle2 className="h-3 w-3" />
                Verified
              </span>
            )}
          </div>

          <div className="p-6">
            {activeError && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3.5 text-xs text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{activeError}</span>
              </div>
            )}

            {/* Headline Price */}
            <div className="rounded-lg border border-cream-dark bg-cream/70 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <p className="font-mono text-[11px] text-muted uppercase">
                    Final Total ({getTaxInclusiveLabel()})
                  </p>
                  <p className="font-heading mt-1 text-3xl font-bold text-navy">
                    {formatCurrency(breakdown.finalTotal, { showDecimals: true })}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-[11px] text-muted uppercase">Per Unit</p>
                  <p className="font-mono mt-1 text-lg font-bold text-accent">
                    {formatCurrency(breakdown.effectiveUnitPrice, { showDecimals: true })}
                  </p>
                  <p className="font-mono text-[10px] text-muted">
                    {formatCurrency(breakdown.effectiveUnitExGst, { showDecimals: true })} ex-
                    {pricing.taxLabel}
                  </p>
                </div>
              </div>
            </div>

            {/* Itemized Breakdown */}
            <dl className="mt-5 space-y-2.5 text-sm">
              <div className="flex justify-between gap-4 text-muted">
                <dt>
                  Base production ({pricing.configuration.quantity.toLocaleString("en-IN")} ×{" "}
                  {formatCurrency(breakdown.basePricePerUnit, { showDecimals: true })})
                </dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(breakdown.baseCostTotal, { showDecimals: true })}
                </dd>
              </div>

              <div className="flex justify-between gap-4 text-muted">
                <dt>
                  Area cost ({pricing.configuration.areaCm2} cm² ×{" "}
                  {pricing.configuration.quantity.toLocaleString("en-IN")})
                </dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(breakdown.areaCostTotal, { showDecimals: true })}
                </dd>
              </div>

              {breakdown.materialCostTotal !== 0 && (
                <div className="flex justify-between gap-4 text-muted">
                  <dt>
                    Material ({pricing.configuration.material} ·{" "}
                    {pricing.configuration.materialMultiplier.toFixed(2)}×)
                  </dt>
                  <dd className="font-mono font-medium text-navy">
                    {breakdown.materialCostTotal > 0 ? "+" : ""}
                    {formatCurrency(breakdown.materialCostTotal, { showDecimals: true })}
                  </dd>
                </div>
              )}

              {breakdown.setupFee > 0 && (
                <div className="flex justify-between gap-4 text-muted">
                  <dt>Pre-press &amp; setup fee (per job)</dt>
                  <dd className="font-mono font-medium text-navy">
                    {formatCurrency(breakdown.setupFee, { showDecimals: true })}
                  </dd>
                </div>
              )}

              {breakdown.volumeDiscount > 0 && (
                <div className="flex justify-between gap-4 text-forest">
                  <dt>Volume discount ({breakdown.discountPercent}% off)</dt>
                  <dd className="font-mono font-semibold">
                    -{formatCurrency(breakdown.volumeDiscount, { showDecimals: true })}
                  </dd>
                </div>
              )}

              <div className="flex justify-between gap-4 border-t border-cream-dark pt-2.5 font-medium text-navy">
                <dt>Subtotal (ex-{pricing.taxLabel})</dt>
                <dd className="font-mono">
                  {formatCurrency(breakdown.subtotal, { showDecimals: true })}
                </dd>
              </div>

              <div className="flex justify-between gap-4 text-muted">
                <dt>
                  {pricing.taxLabel} ({pricing.taxRatePercent}%)
                </dt>
                <dd className="font-mono font-medium text-navy">
                  {formatCurrency(breakdown.gstAmount, { showDecimals: true })}
                </dd>
              </div>

              <div className="flex justify-between gap-4 border-t border-navy/20 pt-3 text-base font-bold text-navy">
                <dt>Total Payable</dt>
                <dd className="font-mono text-navy">
                  {formatCurrency(breakdown.finalTotal, { showDecimals: true })}
                </dd>
              </div>
            </dl>

            {/* Configured Specs Pill Row */}
            <div className="mt-5 flex flex-wrap gap-1.5 border-t border-cream-dark pt-4 font-mono text-[11px] text-muted">
              <span className="rounded bg-cream px-2 py-0.5">
                {pricing.configuration.widthMm}×{pricing.configuration.heightMm} mm
              </span>
              <span className="rounded bg-cream px-2 py-0.5">
                {pricing.configuration.orientation}
              </span>
              <span className="rounded bg-cream px-2 py-0.5">
                {pricing.configuration.material}
              </span>
              {product.turnaround && (
                <span className="inline-flex items-center gap-1 rounded bg-sage-soft px-2 py-0.5 text-forest">
                  <Clock className="h-3 w-3" />
                  {product.turnaround}
                </span>
              )}
            </div>

            {/* Next Workflow Action */}
            <div className="mt-6 space-y-3">
              {activeError ? (
                <span className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-md bg-muted/30 px-5 py-3 text-sm font-semibold text-muted">
                  Fix validation error to continue
                </span>
              ) : (
                <>
                  <Link
                    href={`/designer?${designerQuery}`}
                    className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
                  >
                    Continue to Artwork Designer
                    <ArrowRight className="h-4 w-4" />
                  </Link>

                  <button
                    type="button"
                    disabled={isCalculating}
                    onClick={handleAddToCart}
                    className="flex w-full items-center justify-center gap-2 rounded-md border border-navy/20 bg-cream px-5 py-2.5 text-sm font-semibold text-navy transition-colors hover:border-navy/40 hover:bg-cream-dark/60 disabled:opacity-60"
                  >
                    <ShoppingBag className="h-4 w-4 text-accent" />
                    Add to Order Cart
                  </button>

                  {(addedToCart || itemCount > 0) && (
                    <div className="flex items-center justify-between rounded-lg border border-sage/40 bg-sage-soft/60 px-3.5 py-2.5 text-xs text-forest">
                      <span>
                        {addedToCart
                          ? "Added to your order cart."
                          : `${itemCount} item${itemCount === 1 ? "" : "s"} in your order cart.`}
                      </span>
                      <Link
                        href="/checkout"
                        className="font-semibold text-navy underline underline-offset-4 hover:text-accent"
                      >
                        Go to Checkout →
                      </Link>
                    </div>
                  )}
                </>
              )}

              <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sage" />
                <span>
                  Design or upload artwork first, or add directly to your order cart. Final
                  totals are always recalculated on the server when you submit your order.
                </span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
