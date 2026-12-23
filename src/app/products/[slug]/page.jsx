import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check } from "lucide-react";
import ProductConfigurator from "@/components/products/ProductConfigurator";
import { calculatePriceFromProduct, getActiveProductBySlug } from "@/lib/pricing";

export async function generateMetadata({ params }) {
  const { slug } = await params;
  return {
    title: `Configure ${slug.replace(/-/g, " ")}`,
  };
}

async function ConfiguratorLoader({ params }) {
  const { slug } = await params;
  const { product, pricingRules } = await getActiveProductBySlug(slug);

  if (!product) {
    notFound();
  }

  // Compute the initial authoritative price on the server before rendering
  const defaultQty = Number(product.setup_fee || 0) > 0 ? 100 : 1;
  const initialCalc = calculatePriceFromProduct({
    product,
    pricingRules,
    input: { quantity: defaultQty },
  });

  if (!initialCalc.ok) {
    notFound();
  }

  const highlights = Array.isArray(product.highlights) ? product.highlights : [];

  return (
    <div className="min-h-screen">
      {/* Division Header */}
      <section className="border-b border-white/10 bg-navy bg-print-grid-dark text-cream">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
          <Link
            href="/products"
            className="inline-flex items-center gap-1.5 font-mono text-xs text-cream/70 transition-colors hover:text-accent"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Product Catalogue
          </Link>

          <div className="mt-4 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div>
              <span className="inline-block rounded bg-forest px-2.5 py-0.5 font-mono text-[11px] font-medium text-sage-soft">
                {product.division_code || product.category}
              </span>
              <h1 className="font-heading mt-2 text-3xl font-bold text-cream sm:text-4xl">
                {product.name}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-cream/75 sm:text-base">
                {product.description}
              </p>
            </div>

            {highlights.length > 0 && (
              <ul className="flex flex-wrap gap-2 lg:justify-end">
                {highlights.map((item) => (
                  <li
                    key={item}
                    className="inline-flex items-center gap-1.5 rounded-full border border-cream/15 bg-white/5 px-3 py-1 font-mono text-xs text-cream/85"
                  >
                    <Check className="h-3.5 w-3.5 text-sage" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Configurator Workspace */}
      <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
        <ProductConfigurator product={product} initialPricing={initialCalc.pricing} />
      </section>
    </div>
  );
}

export default function ProductConfigPage({ params }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-20 text-center font-mono text-sm text-muted">
          Loading product configurator &amp; pricing rules...
        </div>
      }
    >
      <ConfiguratorLoader params={params} />
    </Suspense>
  );
}
