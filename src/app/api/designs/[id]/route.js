import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { calculateAuthoritativePrice } from "@/lib/pricing";
import {
  ALLOWED_ARTWORK_MIMES,
  computePrintGeometry,
  hydrateCanvasSignedUrls,
  validateCanvasData,
} from "@/lib/artwork";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CANVAS_JSON_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_DATA_URL_CHARS = 300000;

function validatePreviewUrl(previewUrl) {
  if (!previewUrl || typeof previewUrl !== "string") return null;
  if (
    previewUrl.startsWith("data:image/png;base64,") &&
    previewUrl.length <= MAX_PREVIEW_DATA_URL_CHARS
  ) {
    return previewUrl;
  }
  return null;
}

/**
 * GET /api/designs/[id]
 * Loads a single saved design owned by the authenticated user.
 */
export async function GET(_request, { params }) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid design ID." }, { status: 400 });
  }

  const { data: design, error } = await supabase
    .from("designs")
    .select(
      "id, user_id, product_id, name, source_type, canvas_data, configuration, uploaded_file_path, uploaded_file_type, preview_url, created_at, updated_at, products(id, slug, name, division_code)"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, error: "Unable to load design." }, { status: 500 });
  }

  if (!design) {
    return NextResponse.json({ ok: false, error: "Design not found." }, { status: 404 });
  }

  // Generate fresh signed URL when the design references an uploaded file
  let signedArtworkUrl = null;
  if (design.uploaded_file_path && design.uploaded_file_path.startsWith(`${user.id}/`)) {
    const { data: signedData } = await supabase.storage
      .from("customer-artwork")
      .createSignedUrl(design.uploaded_file_path, 3600);
    signedArtworkUrl = signedData?.signedUrl || null;
  }

  // Also refresh signed URLs for any private images placed inside the Fabric canvas
  const hydratedCanvasData =
    design.source_type === "canvas"
      ? await hydrateCanvasSignedUrls(design.canvas_data, supabase, user.id)
      : design.canvas_data;

  return NextResponse.json({
    ok: true,
    design: { ...design, canvas_data: hydratedCanvasData },
    signedArtworkUrl,
  });
}

/**
 * PATCH /api/designs/[id]
 * Updates an existing saved design owned by the authenticated user.
 */
export async function PATCH(request, { params }) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid design ID." }, { status: 400 });
  }

  const { data: existing, error: fetchError } = await supabase
    .from("designs")
    .select("id, user_id, product_id")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (fetchError) {
    return NextResponse.json({ ok: false, error: "Unable to verify design." }, { status: 500 });
  }

  if (!existing) {
    return NextResponse.json({ ok: false, error: "Design not found." }, { status: 404 });
  }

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

  const calc = await calculateAuthoritativePrice({
    productId: configInput.productId || existing.product_id,
    slug: configInput.slug,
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
    if (JSON.stringify(rawCanvas || {}).length > MAX_CANVAS_JSON_BYTES) {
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

  const { data: updated, error: updateError } = await supabase
    .from("designs")
    .update({
      product_id: authoritativeConfig.productId,
      name,
      source_type: sourceType,
      canvas_data: canvasData,
      configuration: authoritativeConfig,
      uploaded_file_path: uploadedFilePath,
      uploaded_file_type: uploadedFileType,
      preview_url: validatePreviewUrl(body?.previewUrl),
    })
    .eq("id", id)
    .eq("user_id", user.id)
    .select(
      "id, product_id, name, source_type, canvas_data, configuration, uploaded_file_path, uploaded_file_type, preview_url, created_at, updated_at"
    )
    .single();

  if (updateError) {
    return NextResponse.json(
      { ok: false, error: "Unable to update design right now." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, design: updated, warnings });
}

/**
 * DELETE /api/designs/[id]
 * Deletes a saved design owned by the authenticated user.
 */
export async function DELETE(_request, { params }) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid design ID." }, { status: 400 });
  }

  const { data: deleted, error } = await supabase
    .from("designs")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, error: "Unable to delete design." }, { status: 500 });
  }

  if (!deleted) {
    return NextResponse.json({ ok: false, error: "Design not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, deletedId: deleted.id });
}
