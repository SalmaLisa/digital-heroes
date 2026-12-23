import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { verifyApprovedProductionSource } from "@/lib/approval-gate";
import {
  buildProductionFileName,
  buildProductionStoragePath,
  computeProductionPrintSpecs,
  formatOrderDateToken,
  generateProductionOutputs,
  PRODUCTION_BUCKET,
} from "@/lib/production";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/orders/[id]/production
 *
 * Generates server-side production-ready PDF (with TrimBox & BleedBox) and
 * high-resolution PNG outputs from the latest customer-approved proof file,
 * storing outputs privately under `{order_id}/{OrderID}_{ProductType}_{Date}_{Output}`.
 */
export async function POST(request, { params }) {
  const { error: authError, supabase } = await requireApiAdmin();
  if (authError) return authError;

  const { id: orderId } = await params;
  if (!orderId || !UUID_REGEX.test(orderId)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  let body = {};
  try {
    const raw = await request.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON request body." }, { status: 400 });
  }

  const orderItemId =
    typeof body?.orderItemId === "string" && body.orderItemId.trim()
      ? body.orderItemId.trim()
      : null;

  if (orderItemId && !UUID_REGEX.test(orderItemId)) {
    return NextResponse.json({ ok: false, error: "Invalid order item ID." }, { status: 400 });
  }

  const gate = await verifyApprovedProductionSource(supabase, orderId, orderItemId);
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  }

  const { order, latestProof, selectedItems, proofBytes } = gate;
  const dateToken = formatOrderDateToken(order.created_at);

  const generatedFiles = [];
  const allWarnings = new Set();

  for (let i = 0; i < selectedItems.length; i += 1) {
    const item = selectedItems[i];
    const cfg = item.configuration || {};
    const productMeta = item.products || {};

    const widthMm = Number(cfg.widthMm);
    const heightMm = Number(cfg.heightMm);
    const bleedMm = Number(cfg.bleedMm ?? productMeta.default_bleed_mm ?? 3);
    const dpi = Number(cfg.dpi ?? productMeta.default_dpi ?? 300);
    const safeMarginMm = Number(productMeta.print_area_config?.safe_margin_mm ?? 4);

    const specCheck = computeProductionPrintSpecs({
      widthMm,
      heightMm,
      bleedMm,
      dpi,
      safeMarginMm,
    });

    if (!specCheck.ok) {
      return NextResponse.json({ ok: false, error: specCheck.error }, { status: 400 });
    }

    const rendered = await generateProductionOutputs({
      proofBytes,
      specs: specCheck.specs,
      overlays: [],
    });

    if (!rendered.ok) {
      return NextResponse.json(
        { ok: false, error: rendered.error || "Unable to render production output." },
        { status: 422 }
      );
    }

    (rendered.warnings || []).forEach((w) => allWarnings.add(w));

    const itemSuffix =
      selectedItems.length > 1
        ? `Item${i + 1}v${latestProof.version}`
        : `PrintMasterv${latestProof.version}`;
    const productName =
      cfg.productName || item.product_snapshot?.name || productMeta.name || "Print";

    // Upload & record PDF output
    const pdfName = buildProductionFileName({
      orderNumber: order.order_number,
      orderId: order.id,
      productName,
      dateToken,
      outputLabel: itemSuffix,
      extension: "pdf",
    });
    const pdfPath = buildProductionStoragePath(order.id, pdfName);

    const { error: pdfUploadErr } = await supabase.storage
      .from(PRODUCTION_BUCKET)
      .upload(pdfPath, rendered.pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (pdfUploadErr) {
      return NextResponse.json(
        { ok: false, error: "Failed to upload generated PDF to private production storage." },
        { status: 500 }
      );
    }

    const { data: pdfRow, error: pdfRpcErr } = await supabase.rpc(
      "admin_record_production_file",
      {
        p_order_id: order.id,
        p_order_item_id: item.id,
        p_proof_id: latestProof.id,
        p_file_type: "pdf",
        p_file_name: pdfName,
        p_storage_path: pdfPath,
        p_width_mm: specCheck.specs.widthMm,
        p_height_mm: specCheck.specs.heightMm,
        p_bleed_mm: specCheck.specs.bleedMm,
        p_dpi: specCheck.specs.effectiveDpi,
      }
    );

    if (pdfRpcErr) {
      await supabase.storage.from(PRODUCTION_BUCKET).remove([pdfPath]).catch(() => {});
      const code = pdfRpcErr.code || "";
      return NextResponse.json(
        {
          ok: false,
          error:
            code === "42501" || code === "22023" || code === "P0002"
              ? pdfRpcErr.message
              : "Unable to record generated PDF metadata. Ensure Phase 8 SQL (06_phase8_production.sql) is applied.",
        },
        { status: code === "42501" ? 403 : code === "22023" ? 400 : 500 }
      );
    }

    generatedFiles.push({
      ...pdfRow,
      downloadUrl: `/api/admin/production-files/${pdfRow.id}?mode=stream`,
    });

    // Upload & record high-res PNG output when supported
    if (rendered.pngBuffer) {
      const pngName = buildProductionFileName({
        orderNumber: order.order_number,
        orderId: order.id,
        productName,
        dateToken,
        outputLabel: itemSuffix,
        extension: "png",
      });
      const pngPath = buildProductionStoragePath(order.id, pngName);

      const { error: pngUploadErr } = await supabase.storage
        .from(PRODUCTION_BUCKET)
        .upload(pngPath, rendered.pngBuffer, {
          contentType: "image/png",
          upsert: true,
        });

      if (pngUploadErr) {
        return NextResponse.json(
          { ok: false, error: "Failed to upload generated PNG to private production storage." },
          { status: 500 }
        );
      }

      const { data: pngRow, error: pngRpcErr } = await supabase.rpc(
        "admin_record_production_file",
        {
          p_order_id: order.id,
          p_order_item_id: item.id,
          p_proof_id: latestProof.id,
          p_file_type: "png",
          p_file_name: pngName,
          p_storage_path: pngPath,
          p_width_mm: specCheck.specs.widthMm,
          p_height_mm: specCheck.specs.heightMm,
          p_bleed_mm: specCheck.specs.bleedMm,
          p_dpi: specCheck.specs.effectiveDpi,
        }
      );

      if (pngRpcErr) {
        await supabase.storage.from(PRODUCTION_BUCKET).remove([pngPath]).catch(() => {});
        return NextResponse.json(
          { ok: false, error: pngRpcErr.message || "Unable to record generated PNG metadata." },
          { status: 500 }
        );
      }

      generatedFiles.push({
        ...pngRow,
        downloadUrl: `/api/admin/production-files/${pngRow.id}?mode=stream`,
      });
    }
  }

  return NextResponse.json(
    {
      ok: true,
      files: generatedFiles,
      warnings: [...allWarnings],
    },
    { status: 201 }
  );
}
