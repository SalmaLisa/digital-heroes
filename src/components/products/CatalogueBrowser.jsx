"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Clock, Layers, Maximize2 } from "lucide-react";
import DivisionArtwork from "@/components/ui/DivisionArtwork";
import { formatCurrency, getTaxInclusiveLabel } from "@/lib/config";

function getMaterialNames(rawMaterials) {
  if (!Array.isArray(rawMaterials)) return [];
  return rawMaterials
    .map((m) => (typeof m === "string" ? m : m?.name))
    .filter(Boolean);
}

export default function CatalogueBrowser({ products = [] }) {
  const [activeDivision, setActiveDivision] = useState("all");

  const filtered =
    activeDivision === "all"
      ? products
      : products.filter((item) => item.slug === activeDivision);

  if (products.length === 0) {
    return (
      <div className="rounded-xl border border-cream-dark bg-paper p-8 text-center">
        <h2 className="font-heading text-xl font-bold text-navy">
          No active print products available
        </h2>
        <p className="mt-2 text-sm text-muted">
          Ensure active products are seeded in the Supabase `products` table.
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Filter tabs */}
      <div className="mb-8 flex flex-wrap items-center gap-2 border-b border-cream-dark pb-5">
        <button
          type="button"
          onClick={() => setActiveDivision("all")}
          className={`rounded-md px-3.5 py-2 font-mono text-xs font-medium transition-colors ${
            activeDivision === "all"
              ? "bg-navy text-cream"
              : "border border-cream-dark bg-paper text-muted hover:border-navy/30 hover:text-navy"
          }`}
        >
          All Divisions ({products.length})
        </button>

        {products.map((division) => (
          <button
            key={division.id}
            type="button"
            onClick={() => setActiveDivision(division.slug)}
            className={`rounded-md px-3.5 py-2 font-mono text-xs font-medium transition-colors ${
              activeDivision === division.slug
                ? "bg-navy text-cream"
                : "border border-cream-dark bg-paper text-muted hover:border-navy/30 hover:text-navy"
            }`}
          >
            {division.name}
          </button>
        ))}
      </div>

      {/* Product cards */}
      <div className="grid gap-6 md:grid-cols-2">
        {filtered.map((division) => {
          const sampleUnitPrice = division.sampleQuote?.breakdown?.effectiveUnitPrice ?? 0;
          const sampleQty = division.sampleQuote?.configuration?.quantity ?? 1;
          const materialNames = getMaterialNames(division.materials);
          const highlights = Array.isArray(division.highlights) ? division.highlights : [];

          return (
            <article
              key={division.id}
              className="flex flex-col overflow-hidden rounded-xl border border-cream-dark bg-paper transition-shadow hover:shadow-md"
            >
              <div className="relative h-52 overflow-hidden border-b border-cream-dark">
                <DivisionArtwork variant={division.slug} />
                <span className="absolute top-3 left-3 rounded bg-navy/90 px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-cream">
                  {division.division_code || division.category}
                </span>
                {division.turnaround && (
                  <span className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded bg-paper/95 px-2.5 py-1 font-mono text-[11px] font-medium text-navy shadow-sm">
                    <Clock className="h-3 w-3 text-sage" />
                    {division.turnaround}
                  </span>
                )}
              </div>

              <div className="flex flex-1 flex-col p-6">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="font-heading text-2xl font-bold text-navy">
                      {division.name}
                    </h2>
                    <p className="mt-1 text-sm text-muted">{division.tagline}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-lg font-bold text-navy">
                      {formatCurrency(sampleUnitPrice, {
                        showDecimals: sampleUnitPrice < 50,
                      })}
                    </p>
                    <p className="font-mono text-[10px] text-muted">
                      per unit ({sampleQty} qty) · {getTaxInclusiveLabel()}
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-sm leading-relaxed text-ink/80">
                  {division.description}
                </p>

                {/* Technical Specs Grid */}
                <div className="mt-5 grid grid-cols-2 gap-3 rounded-lg border border-cream-dark bg-cream/60 p-3.5 font-mono text-xs">
                  <div className="flex items-start gap-2">
                    <Maximize2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sage" />
                    <div>
                      <p className="text-[10px] text-muted uppercase">Width × Height</p>
                      <p className="font-medium text-navy">
                        {division.min_width_mm}–{division.max_width_mm} ×{" "}
                        {division.min_height_mm}–{division.max_height_mm} mm
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sage" />
                    <div>
                      <p className="text-[10px] text-muted uppercase">Print Spec</p>
                      <p className="font-medium text-navy">
                        {division.default_bleed_mm}mm bleed · {division.default_dpi} DPI
                      </p>
                    </div>
                  </div>
                </div>

                {/* Materials */}
                {materialNames.length > 0 && (
                  <div className="mt-4">
                    <p className="mb-2 font-mono text-[10px] tracking-wider text-muted uppercase">
                      Available Materials
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {materialNames.map((mat) => (
                        <span
                          key={mat}
                          className="rounded border border-sage/30 bg-sage-soft/70 px-2.5 py-0.5 font-mono text-[11px] text-forest"
                        >
                          {mat}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Highlights */}
                {highlights.length > 0 && (
                  <ul className="mt-4 space-y-1.5">
                    {highlights.map((item) => (
                      <li key={item} className="flex items-center gap-2 text-xs text-muted">
                        <Check className="h-3.5 w-3.5 shrink-0 text-sage" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Actions */}
                <div className="mt-6 flex flex-col gap-2.5 border-t border-cream-dark pt-5 sm:flex-row">
                  <Link
                    href={`/products/${division.slug}`}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
                  >
                    Configure &amp; Price
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href={`/designer?product=${division.slug}`}
                    className="inline-flex items-center justify-center rounded-md border border-navy/20 bg-cream px-4 py-2.5 text-sm font-medium text-navy transition-colors hover:border-navy/40 hover:bg-cream-dark/60"
                  >
                    Open Designer
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
