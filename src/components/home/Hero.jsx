import Link from "next/link";
import { ArrowRight, CheckCircle2, Layers, Ruler, ShieldCheck } from "lucide-react";
import DivisionArtwork from "@/components/ui/DivisionArtwork";
import { COMMERCE_CONFIG, formatCurrency, getTaxInclusiveLabel } from "@/lib/config";

export default function Hero() {
  const samplePriceInclTax = 18 * (1 + COMMERCE_CONFIG.taxRate);

  return (
    <section className="relative overflow-hidden border-b border-white/10 bg-navy bg-print-grid-dark text-cream">
      {/* Subtle geometric shapes echoing the PRD cover */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full bg-forest/70"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-12 -left-16 h-52 w-52 rounded-full bg-forest/45"
      />

      <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 sm:px-6 md:py-20 lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-24">
        {/* Left: Copy & CTAs */}
        <div className="lg:col-span-7">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-sage/40 bg-forest/60 px-3.5 py-1.5 font-mono text-xs tracking-wide text-sage-soft">
            <span className="h-2 w-2 rounded-full bg-accent" />
            Six print divisions · One owned platform
          </div>

          <h1 className="font-heading text-4xl font-bold leading-[1.06] text-cream sm:text-5xl lg:text-6xl">
            Custom print built for{" "}
            <span className="text-sage">real production.</span>
          </h1>

          <p className="mt-5 max-w-xl text-base leading-relaxed text-cream/75 sm:text-lg">
            Configure custom sizes, get instant {COMMERCE_CONFIG.taxLabel}-inclusive{" "}
            {COMMERCE_CONFIG.currencyCode} pricing, design inside safe print zones, and
            approve versioned proofs before we send a single file to the press.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/products"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
            >
              Browse Six Divisions
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/designer"
              className="inline-flex items-center justify-center gap-2 rounded-md border border-cream/25 bg-white/5 px-6 py-3 text-sm font-medium text-cream transition-colors hover:border-cream/50 hover:bg-white/10"
            >
              Open Artwork Designer
            </Link>
          </div>

          {/* Key Guarantees */}
          <div className="mt-9 grid max-w-xl grid-cols-1 gap-3 border-t border-white/10 pt-6 text-sm text-cream/75 sm:grid-cols-3">
            <div className="flex items-center gap-2">
              <Ruler className="h-4 w-4 shrink-0 text-accent" />
              <span>Dynamic mm sizing</span>
            </div>
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 shrink-0 text-sage" />
              <span>CSV variable data</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-sage" />
              <span>Proof approval gate</span>
            </div>
          </div>
        </div>

        {/* Right: Technical Live Spec Card */}
        <div className="lg:col-span-5">
          <div className="rounded-xl border border-cream/15 bg-navy-soft p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between text-xs font-mono text-cream/60">
              <span>JOB PREVIEW · DIV-02</span>
              <span className="inline-flex items-center gap-1 rounded bg-forest px-2 py-0.5 text-sage-soft">
                <CheckCircle2 className="h-3 w-3" />
                PRINT-READY
              </span>
            </div>

            <div className="overflow-hidden rounded-lg border border-cream/10">
              <DivisionArtwork variant="race-bib" />
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-white/10 bg-navy/70 p-3 font-mono text-xs">
              <div>
                <p className="text-cream/45">SIZE</p>
                <p className="mt-0.5 font-semibold text-cream">210×150 mm</p>
              </div>
              <div>
                <p className="text-cream/45">BLEED / DPI</p>
                <p className="mt-0.5 font-semibold text-cream">3 mm · 300</p>
              </div>
              <div>
                <p className="text-cream/45">FROM</p>
                <p className="mt-0.5 font-semibold text-accent">
                  {formatCurrency(samplePriceInclTax, { showDecimals: true })}
                </p>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-cream/55">
              <span>{getTaxInclusiveLabel()} · Auto volume discounts</span>
              <Link href="/products/race-event-numbers" className="text-accent hover:underline">
                Configure →
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="relative border-t border-white/10 bg-navy-soft/80">
        <div className="mx-auto grid max-w-7xl grid-cols-2 divide-x divide-white/10 px-4 sm:grid-cols-4 sm:px-6 lg:px-8">
          <div className="py-5 pr-4">
            <p className="font-heading text-2xl font-bold text-cream">6</p>
            <p className="font-mono text-[11px] tracking-wider text-cream/55 uppercase">
              Print divisions
            </p>
          </div>
          <div className="px-4 py-5">
            <p className="font-heading text-2xl font-bold text-sage">300 DPI</p>
            <p className="font-mono text-[11px] tracking-wider text-cream/55 uppercase">
              Production output
            </p>
          </div>
          <div className="px-4 py-5">
            <p className="font-heading text-2xl font-bold text-cream">CSV</p>
            <p className="font-mono text-[11px] tracking-wider text-cream/55 uppercase">
              Bulk data merge
            </p>
          </div>
          <div className="py-5 pl-4">
            <p className="font-heading text-2xl font-bold text-accent">v1 → v2</p>
            <p className="font-mono text-[11px] tracking-wider text-cream/55 uppercase">
              Versioned proofs
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
