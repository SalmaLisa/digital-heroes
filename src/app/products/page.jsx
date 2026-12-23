import { Suspense } from "react";
import CatalogueBrowser from "@/components/products/CatalogueBrowser";
import { COMMERCE_CONFIG, getTaxInclusiveLabel } from "@/lib/config";
import { getActiveProductsWithPricing } from "@/lib/pricing";

export const metadata = {
  title: "Product Catalogue",
  description:
    "Explore all six Digital Heroes print divisions: labels & stickers, race & event numbers, MTB boards, stamps, trophies, and laser-cut work.",
};

async function CatalogueDataSection() {
  const { products, error } = await getActiveProductsWithPricing();

  if (error) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-800">
        {error}
      </div>
    );
  }

  return <CatalogueBrowser products={products} />;
}

export default function ProductsPage() {
  return (
    <div className="min-h-screen">
      {/* Page Header */}
      <section className="border-b border-white/10 bg-navy bg-print-grid-dark text-cream">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
          <p className="font-mono text-xs font-medium tracking-[0.16em] text-sage uppercase">
            Product Catalogue · Parameter-Driven
          </p>
          <h1 className="font-heading mt-2 text-3xl font-bold text-cream sm:text-4xl lg:text-5xl">
            Six divisions. Zero SKU bloat.
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-cream/75 sm:text-base">
            Every product supports custom dimensions, materials, orientations, and
            volume discounts loaded live from Supabase. Indicative unit rates below
            are displayed in {COMMERCE_CONFIG.currencyCode} ({COMMERCE_CONFIG.currencySymbol}){" "}
            {getTaxInclusiveLabel()}.
          </p>
        </div>
      </section>

      {/* Catalogue Grid */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-14">
        <Suspense
          fallback={
            <div className="py-12 text-center font-mono text-sm text-muted">
              Loading active print divisions from database...
            </div>
          }
        >
          <CatalogueDataSection />
        </Suspense>
      </section>
    </div>
  );
}
