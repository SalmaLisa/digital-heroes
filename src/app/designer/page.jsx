import { Suspense } from "react";
import Link from "next/link";
import DesignerWorkspace from "@/components/designer/DesignerWorkspace";
import { getCurrentUser } from "@/lib/auth";
import { computePrintGeometry, hydrateCanvasSignedUrls } from "@/lib/artwork";
import {
  calculateAuthoritativePrice,
  getActiveProductBySlug,
  getActiveProductsWithPricing,
} from "@/lib/pricing";

export const metadata = {
  title: "Artwork Designer",
  description:
    "Design print-ready artwork inside constrained bleed and safe zones or upload finished PDF, SVG, and PNG files.",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function DesignerContent({ searchParams }) {
  const query = await searchParams;
  const designId = typeof query.designId === "string" ? query.designId.trim() : "";

  const { user, supabase } = await getCurrentUser();

  let initialDesign = null;
  let initialSignedArtworkUrl = null;

  // If reopening a saved design (?designId=...), verify ownership server-side via user_id
  if (designId && UUID_REGEX.test(designId) && user) {
    const { data: designRow } = await supabase
      .from("designs")
      .select(
        "id, user_id, product_id, name, source_type, canvas_data, configuration, uploaded_file_path, uploaded_file_type, preview_url, products(id, slug, name)"
      )
      .eq("id", designId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (designRow) {
      initialDesign = designRow;

      if (
        designRow.source_type === "upload" &&
        designRow.uploaded_file_path &&
        designRow.uploaded_file_path.startsWith(`${user.id}/`)
      ) {
        const { data: signed } = await supabase.storage
          .from("customer-artwork")
          .createSignedUrl(designRow.uploaded_file_path, 3600);
        initialSignedArtworkUrl = signed?.signedUrl || null;
      } else if (designRow.source_type === "canvas") {
        initialDesign = {
          ...designRow,
          canvas_data: await hydrateCanvasSignedUrls(designRow.canvas_data, supabase, user.id),
        };
      }
    }
  }

  const cfg = initialDesign?.configuration || {};
  const slug =
    (typeof query.product === "string" && query.product) ||
    cfg.slug ||
    initialDesign?.products?.slug ||
    "labels-stickers";

  const calc = await calculateAuthoritativePrice({
    slug,
    widthMm: query.width ?? cfg.widthMm,
    heightMm: query.height ?? cfg.heightMm,
    material: query.material ?? cfg.material,
    orientation: query.orientation ?? cfg.orientation,
    quantity: query.qty ?? cfg.quantity ?? 100,
  });

  if (!calc.ok) {
    const { products } = await getActiveProductsWithPricing();
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <div className="rounded-xl border border-cream-dark bg-paper p-8">
          <h1 className="font-heading text-2xl font-bold text-navy">
            Select a product to configure before designing
          </h1>
          <p className="mt-2 text-sm text-muted">
            {calc.error || "Please choose a division and valid dimensions first."}
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {products.map((item) => (
              <Link
                key={item.id}
                href={`/products/${item.slug}`}
                className="flex items-center justify-between rounded-lg border border-cream-dark bg-cream/60 px-4 py-3 text-sm font-medium text-navy hover:border-navy/40"
              >
                <span>{item.name}</span>
                <span className="font-mono text-xs text-accent">Configure →</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const { product } = await getActiveProductBySlug(calc.pricing.configuration.slug);
  if (!product) {
    return null;
  }

  const geometry = computePrintGeometry({
    widthMm: calc.pricing.configuration.widthMm,
    heightMm: calc.pricing.configuration.heightMm,
    bleedMm: calc.pricing.configuration.bleedMm,
    safeMarginMm: product.print_area_config?.safe_margin_mm ?? 4,
    dpi: calc.pricing.configuration.dpi,
  });

  const currentSearch = new URLSearchParams();
  currentSearch.set("product", calc.pricing.configuration.slug);
  currentSearch.set("width", String(calc.pricing.configuration.widthMm));
  currentSearch.set("height", String(calc.pricing.configuration.heightMm));
  currentSearch.set("material", calc.pricing.configuration.material);
  currentSearch.set("orientation", calc.pricing.configuration.orientation);
  currentSearch.set("qty", String(calc.pricing.configuration.quantity));
  if (designId) currentSearch.set("designId", designId);

  const loginUrl = `/login?next=${encodeURIComponent(`/designer?${currentSearch.toString()}`)}`;

  return (
    <DesignerWorkspace
      product={product}
      pricing={calc.pricing}
      geometry={geometry}
      isAuthenticated={Boolean(user)}
      initialDesign={initialDesign}
      initialSignedArtworkUrl={initialSignedArtworkUrl}
      loginUrl={loginUrl}
    />
  );
}

export default function DesignerPage({ searchParams }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-20 text-center font-mono text-sm text-muted">
          Loading artwork studio &amp; authoritative print specs...
        </div>
      }
    >
      <DesignerContent searchParams={searchParams} />
    </Suspense>
  );
}
