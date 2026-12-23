import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import DivisionArtwork from "@/components/ui/DivisionArtwork";
import { getActiveProductsWithPricing, normalizeMaterials } from "@/lib/pricing";
import { formatCurrency, getTaxInclusiveLabel } from "@/lib/config";

export default async function DivisionGrid() {
  const { products } = await getActiveProductsWithPricing();

  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
      <div className="flex flex-col justify-between gap-4 border-b border-cream-dark pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono text-xs font-medium tracking-[0.16em] text-sage uppercase">
            § 01 · Product Divisions
          </p>
          <h2 className="font-heading mt-2 text-3xl font-bold text-navy sm:text-4xl">
            One platform. Six print lines.
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
            Every division is parameter-driven — configure exact dimensions, materials,
            orientations, and quantities without hunting through dozens of duplicate SKUs.
          </p>
        </div>

        <Link
          href="/products"
          className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-navy transition-colors hover:text-accent"
        >
          View full catalogue
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {/* Equal-weight 6-division tile grid (live from Supabase) */}
      <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {products.map((division) => {
          const sampleUnitPrice = division.sampleQuote?.breakdown?.effectiveUnitPrice ?? 0;
          const materials = normalizeMaterials(division.materials);
          const isPopular = ["DIV-01", "DIV-02", "DIV-03", "DIV-06"].includes(
            division.division_code
          );

          return (
            <Link
              key={division.id}
              href={`/products/${division.slug}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-cream-dark bg-paper transition-all duration-200 hover:-translate-y-0.5 hover:border-navy/30 hover:shadow-md"
            >
              <div className="relative h-44 w-full overflow-hidden border-b border-cream-dark">
                <DivisionArtwork
                  variant={division.slug}
                  className="transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <span className="absolute top-3 left-3 rounded bg-navy/90 px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider text-cream">
                  {division.division_code || division.category}
                </span>
                {isPopular && (
                  <span className="absolute top-3 right-3 rounded bg-accent px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-white uppercase">
                    Popular
                  </span>
                )}
              </div>

              <div className="flex flex-1 flex-col p-5">
                <h3 className="font-heading text-xl font-bold text-navy group-hover:text-accent">
                  {division.name}
                </h3>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted">
                  {division.tagline}
                </p>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {materials.slice(0, 2).map((mat) => (
                    <span
                      key={mat.name}
                      className="rounded bg-sage-soft px-2 py-0.5 font-mono text-[11px] text-forest"
                    >
                      {mat.name}
                    </span>
                  ))}
                  <span className="rounded bg-cream px-2 py-0.5 font-mono text-[11px] text-muted">
                    {division.min_width_mm}–{division.max_width_mm} mm
                  </span>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-cream-dark pt-3.5">
                  <div>
                    <p className="font-mono text-sm font-bold text-navy">
                      From{" "}
                      {formatCurrency(sampleUnitPrice, {
                        showDecimals: sampleUnitPrice < 50,
                      })}
                    </p>
                    <p className="font-mono text-[10px] text-muted">{getTaxInclusiveLabel()}</p>
                  </div>
                  {division.turnaround && (
                    <div className="flex items-center gap-1 font-mono text-[11px] text-muted">
                      <Clock className="h-3.5 w-3.5 text-sage" />
                      <span>{division.turnaround}</span>
                    </div>
                  )}
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
