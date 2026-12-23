import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { calculateAuthoritativePrice } from "@/lib/pricing";
import {
  ALLOWED_ARTWORK_MIMES,
  computePrintGeometry,
  validateCanvasData,
} from "@/lib/artwork";

const MAX_CANVAS_JSON_BYTES = 2 * 1024 * 1024; // 2 MB JSON cap
const MAX_PREVIEW_DATA_URL_CHARS = 300000; // ~220 KB PNG thumbnail cap

function validatePreviewUrl(previewUrl) {
  if (previewUrl === null || previewUrl === undefined || previewUrl === "") {
    return null;
  }
  if (typeof previewUrl !== "string") {
    return null;
  }
  if (
    previewUrl.startsWith("data:image/png;base64,") &&
    previewUrl.length <= MAX_PREVIEW_DATA_URL_CHARS
  ) {
    return previewUrl;
  }
  return null;
}

/**
 * GET /api/designs
 * Lists saved designs belonging exclusively to the authenticated customer.
 */
export async function GET() {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { data, error } = await supabase
    .from("designs")
    .select(
      "id, product_id, name, source_type, configuration, uploaded_file_path, uploaded_file_type, preview_url, created_at, updated_at, products(id, slug, name, division_code)"
    )
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Unable to load saved designs." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, designs: data || [] });
}

/**
 * POST /api/designs
 * Creates a new saved design for the authenticated customer after validating:
 *  - Authoritative product dimensions & configuration via `calculateAuthoritativePrice()`
 *  - Canvas objects against print/bleed boundaries (for `sourceType === 'canvas'`)
 *  - Uploaded storage path ownership `${user.id}/...` (for `sourceType === 'upload'`)
 */
export async function POST(request) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length < 2 || name.length > 120) {
    return NextResponse.json(
      { ok: false, error: "Design name must be between 2 and 120 characters." },
      { status: 400 }
    );
  }

  const sourceType = body?.sourceType === "upload" ? "upload" : "canvas";
  const configInput = body?.configuration || {};

  // Re-validate product existence, active status, dimensions, material, orientation & qty
  const calc = await calculateAuthoritativePrice({
    productId: configInput.productId || body?.productId,
    slug: configInput.slug || body?.slug,
    widthMm: configInput.widthMm,
    heightMm: configInput.heightMm,
    material: configInput.material,
    orientation: configInput.orientation,
    quantity: configInput.quantity ?? 100,
  });

  if (!calc.ok) {
    return NextResponse.json(
      { ok: false, error: calc.error || "Invalid product configuration." },
      { status: calc.status || 400 }
    );
  }

  const authoritativeConfig = calc.pricing.configuration;
  const { data: productRow } = await supabase
    .from("products")
    .select("print_area_config")
    .eq("id", authoritativeConfig.productId)
    .maybeSingle();

  const geometry = computePrintGeometry({
    widthMm: authoritativeConfig.widthMm,
    heightMm: authoritativeConfig.heightMm,
    bleedMm: authoritativeConfig.bleedMm,
    safeMarginMm: productRow?.print_area_config?.safe_margin_mm ?? 4,
    dpi: authoritativeConfig.dpi,
  });

  let canvasData = {};
  let uploadedFilePath = null;
  let uploadedFileType = null;
  let warnings = [];

  if (sourceType === "canvas") {
    const rawCanvas = body?.canvasData;
    const serializedLength = JSON.stringify(rawCanvas || {}).length;
    if (serializedLength > MAX_CANVAS_JSON_BYTES) {
      return NextResponse.json(
        { ok: false, error: "Canvas design data exceeds maximum allowed size." },
        { status: 413 }
      );
    }

    const canvasCheck = validateCanvasData(rawCanvas, geometry, user.id);
    if (!canvasCheck.ok) {
      return NextResponse.json({ ok: false, error: canvasCheck.error }, { status: 400 });
    }

    warnings = canvasCheck.warnings;
    canvasData = rawCanvas;
  } else {
    const rawPath = typeof body?.uploadedFilePath === "string" ? body.uploadedFilePath.trim() : "";
    const rawType = typeof body?.uploadedFileType === "string" ? body.uploadedFileType.trim() : "";

    // Ownership check: uploaded file MUST live under the authenticated user's folder
    if (!rawPath || rawPath.includes("..") || !rawPath.startsWith(`${user.id}/`)) {
      return NextResponse.json(
        { ok: false, error: "Invalid or unauthorized uploaded artwork reference." },
        { status: 403 }
      );
    }

    if (!ALLOWED_ARTWORK_MIMES.includes(rawType)) {
      return NextResponse.json(
        { ok: false, error: "Unsupported uploaded artwork MIME type." },
        { status: 400 }
      );
    }

    uploadedFilePath = rawPath;
    uploadedFileType = rawType;
    canvasData = {};
  }

  const previewUrl = validatePreviewUrl(body?.previewUrl);

  const { data: created, error: insertError } = await supabase
    .from("designs")
    .insert({
      user_id: user.id, // Always derived from verified session
      product_id: authoritativeConfig.productId,
      name,
      source_type: sourceType,
      canvas_data: canvasData,
      configuration: authoritativeConfig,
      uploaded_file_path: uploadedFilePath,
      uploaded_file_type: uploadedFileType,
      preview_url: previewUrl,
    })
    .select(
      "id, product_id, name, source_type, canvas_data, configuration, uploaded_file_path, uploaded_file_type, preview_url, created_at, updated_at"
    )
    .single();

  if (insertError) {
    return NextResponse.json(
      { ok: false, error: "Unable to save design right now." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, design: created, warnings }, { status: 201 });
}
