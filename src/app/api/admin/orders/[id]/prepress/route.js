import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import {
  CUSTOMER_ARTWORK_BUCKET,
  MAX_PREPRESS_SOURCE_BYTES,
  preparePrepressProofBuffer,
  validateArtworkStoragePath,
  validatePrepressOptions,
} from "@/lib/prepress";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/orders/[id]/prepress
 *
 * Protected administrator-only endpoint that prepares a clean full-bleed
 * proof image (PNG or JPEG) from an order item's private `customer-artwork`
 * upload, reusing `computeProductionPrintSpecs()`.
 *
 * Guarantees:
 *  - Never modifies or overwrites the original `customer-artwork` object.
 *  - Never uploads to `proofs`, inserts proof DB rows, or alters order/production status.
 *  - Derives storage path and print dimensions strictly from authoritative DB records.
 */
export async function POST(request, { params }) {
  const { error: authError, supabase } = await requireApiAdmin();
  if (authError) return authError;

  const { id: orderId } = await params;
  if (!orderId || !UUID_REGEX.test(orderId)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON request body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  const orderItemId =
    typeof body.orderItemId === "string" ? body.orderItemId.trim() : "";
  if (!orderItemId || !UUID_REGEX.test(orderItemId)) {
    return NextResponse.json(
      { ok: false, error: "A valid order item ID is required." },
      { status: 400 }
    );
  }

  const optionCheck = validatePrepressOptions({
    fitMode: body.fitMode,
    bleedHandling: body.bleedHandling,
    outputFormat: body.outputFormat,
  });
  if (!optionCheck.ok) {
    return NextResponse.json({ ok: false, error: optionCheck.error }, { status: 400 });
  }

  // Load authoritative order, item configuration, product specs, and linked design
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select(
      "id, user_id, order_number, order_items(id, product_id, design_id, configuration, products(id, default_bleed_mm, default_dpi, print_area_config), designs(id, user_id, name, source_type, uploaded_file_path, uploaded_file_type))"
    )
    .eq("id", orderId)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json(
      { ok: false, error: "Unable to load order specifications for pre-press preparation." },
      { status: 500 }
    );
  }

  if (!order) {
    return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
  }

  const items = Array.isArray(order.order_items) ? order.order_items : [];
  const itemIndex = items.findIndex((item) => item.id === orderItemId);
  if (itemIndex === -1) {
    return NextResponse.json(
      { ok: false, error: "Selected order item does not belong to this order." },
      { status: 400 }
    );
  }

  const item = items[itemIndex];
  const design = item.designs || null;
  if (!design || design.source_type !== "upload" || !design.uploaded_file_path) {
    return NextResponse.json(
      {
        ok: false,
        error: "Selected order item does not have a private uploaded artwork file.",
      },
      { status: 400 }
    );
  }

  const pathCheck = validateArtworkStoragePath(
    design.uploaded_file_path,
    design.user_id || order.user_id
  );
  if (!pathCheck.ok) {
    return NextResponse.json({ ok: false, error: pathCheck.error }, { status: 400 });
  }

  const { data: sourceBlob, error: downloadError } = await supabase.storage
    .from(CUSTOMER_ARTWORK_BUCKET)
    .download(pathCheck.path);

  if (downloadError || !sourceBlob) {
    return NextResponse.json(
      {
        ok: false,
        error: "Original customer artwork could not be loaded from private storage.",
      },
      { status: 404 }
    );
  }

  if (sourceBlob.size > MAX_PREPRESS_SOURCE_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: "Original customer artwork exceeds the 25 MB pre-press processing limit.",
      },
      { status: 413 }
    );
  }

  const sourceBytes = new Uint8Array(await sourceBlob.arrayBuffer());
  const cfg = item.configuration || {};
  const productMeta = item.products || {};

  const prepared = await preparePrepressProofBuffer({
    sourceBytes,
    widthMm: Number(cfg.widthMm),
    heightMm: Number(cfg.heightMm),
    bleedMm: Number(cfg.bleedMm ?? productMeta.default_bleed_mm ?? 3),
    dpi: Number(cfg.dpi ?? productMeta.default_dpi ?? 300),
    safeMarginMm: Number(productMeta.print_area_config?.safe_margin_mm ?? 4),
    fitMode: optionCheck.options.fitMode,
    bleedHandling: optionCheck.options.bleedHandling,
    outputFormat: optionCheck.options.outputFormat,
    orderNumber: order.order_number || order.id.slice(0, 8),
    itemIndex: itemIndex + 1,
  });

  if (!prepared.ok) {
    return NextResponse.json(
      { ok: false, error: prepared.error },
      { status: prepared.status || 422 }
    );
  }

  const previewDataUrl = `data:${prepared.mimeType};base64,${prepared.outputBuffer.toString(
    "base64"
  )}`;

  return NextResponse.json(
    {
      ok: true,
      orderItemId: item.id,
      designName: design.name || "Uploaded Artwork",
      filename: prepared.filename,
      mimeType: prepared.mimeType,
      previewDataUrl,
      report: prepared.report,
    },
    {
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}
