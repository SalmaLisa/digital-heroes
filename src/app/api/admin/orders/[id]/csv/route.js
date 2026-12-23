import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { verifyApprovedProductionSource } from "@/lib/approval-gate";
import {
  getDefaultPlaceholders,
  MAX_CSV_UPLOAD_BYTES,
  neutralizeFormulaInjection,
  parseAndValidateCsvBuffer,
  validatePlaceholderMappings,
} from "@/lib/csv-merge";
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
 * POST /api/admin/orders/[id]/csv
 *
 * Server-side CSV variable-data merge engine for race numbers, MTB plates,
 * and personalized bulk runs. Enforces admin auth + proof approval gate,
 * validates UTF-8 CSV structure & row limits, applies shrink-to-fit + horizontal
 * tracking per placeholder, generates per-row PDF/PNG under `{order_id}/csv/...`,
 * and records batch metrics & row errors in `csv_jobs`.
 */
export async function POST(request, { params }) {
  const { error: authError, supabase } = await requireApiAdmin();
  if (authError) return authError;

  const { id: orderId } = await params;
  if (!orderId || !UUID_REGEX.test(orderId)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid multipart form data." },
      { status: 400 }
    );
  }

  const csvFile = formData.get("file");
  const rawOrderItemId = (formData.get("orderItemId") || "").toString().trim();
  const rawPlaceholdersJson = (formData.get("placeholders") || "").toString().trim();

  if (!csvFile || typeof csvFile.arrayBuffer !== "function") {
    return NextResponse.json(
      { ok: false, error: "Please attach a UTF-8 .csv batch file." },
      { status: 400 }
    );
  }

  if (csvFile.size > MAX_CSV_UPLOAD_BYTES) {
    return NextResponse.json(
      { ok: false, error: "CSV file exceeds the 2 MB upload limit." },
      { status: 413 }
    );
  }

  if (rawOrderItemId && !UUID_REGEX.test(rawOrderItemId)) {
    return NextResponse.json({ ok: false, error: "Invalid order item ID." }, { status: 400 });
  }

  // Enforce Proof Approval Gate & download latest approved proof
  const gate = await verifyApprovedProductionSource(supabase, orderId, rawOrderItemId || null);
  if (!gate.ok) {
    return NextResponse.json({ ok: false, error: gate.error }, { status: gate.status });
  }

  const { order, latestProof, selectedItems, proofBytes } = gate;
  const targetItem = selectedItems[0];
  const cfg = targetItem.configuration || {};
  const productMeta = targetItem.products || {};

  const specCheck = computeProductionPrintSpecs({
    widthMm: Number(cfg.widthMm),
    heightMm: Number(cfg.heightMm),
    bleedMm: Number(cfg.bleedMm ?? productMeta.default_bleed_mm ?? 3),
    dpi: Number(cfg.dpi ?? productMeta.default_dpi ?? 300),
    safeMarginMm: Number(productMeta.print_area_config?.safe_margin_mm ?? 8),
  });

  if (!specCheck.ok) {
    return NextResponse.json({ ok: false, error: specCheck.error }, { status: 400 });
  }

  // Parse and validate CSV bytes safely
  const csvBytes = new Uint8Array(await csvFile.arrayBuffer());
  const csvParsed = parseAndValidateCsvBuffer(csvBytes, csvFile.name || "batch.csv");
  if (!csvParsed.ok) {
    return NextResponse.json({ ok: false, error: csvParsed.error }, { status: 400 });
  }

  let requestedPlaceholders;
  if (rawPlaceholdersJson) {
    try {
      requestedPlaceholders = JSON.parse(rawPlaceholdersJson);
    } catch {
      return NextResponse.json(
        { ok: false, error: "Placeholder mapping payload must be valid JSON." },
        { status: 400 }
      );
    }
  } else {
    requestedPlaceholders = getDefaultPlaceholders(cfg, productMeta.print_area_config || {});
  }

  const mappingCheck = validatePlaceholderMappings({
    rawPlaceholders: requestedPlaceholders,
    csvHeaders: csvParsed.headers,
    printSpecs: specCheck.specs,
    productPrintAreaConfig: productMeta.print_area_config || {},
  });

  if (!mappingCheck.ok) {
    return NextResponse.json({ ok: false, error: mappingCheck.error }, { status: 400 });
  }

  const placeholders = mappingCheck.placeholders;
  const dateToken = formatOrderDateToken(order.created_at);
  const productName =
    cfg.productName || targetItem.product_snapshot?.name || productMeta.name || "Print";

  // Store raw CSV safely in private production-files bucket
  const safeCsvFilename = `${
    (order.order_number || order.id.slice(0, 8)).replace(/[^A-Za-z0-9-]/g, "")
  }_Batch_${Date.now()}.csv`;
  const csvStoragePath = buildProductionStoragePath(order.id, safeCsvFilename);

  const { error: csvUploadErr } = await supabase.storage
    .from(PRODUCTION_BUCKET)
    .upload(csvStoragePath, csvBytes, {
      contentType: "text/csv",
      upsert: false,
    });

  if (csvUploadErr) {
    return NextResponse.json(
      { ok: false, error: "Unable to store CSV batch file in private storage." },
      { status: 500 }
    );
  }

  const { data: csvJob, error: createJobErr } = await supabase.rpc("admin_create_csv_job", {
    p_order_id: order.id,
    p_order_item_id: targetItem.id,
    p_uploaded_csv_path: csvStoragePath,
    p_row_count: csvParsed.totalRows,
    p_field_mapping: placeholders,
  });

  if (createJobErr || !csvJob?.id) {
    await supabase.storage.from(PRODUCTION_BUCKET).remove([csvStoragePath]).catch(() => {});
    const code = createJobErr?.code || "";
    return NextResponse.json(
      {
        ok: false,
        error:
          code === "42501" || code === "22023"
            ? createJobErr.message
            : "Unable to initialize CSV batch job. Ensure Phase 8 SQL (06_phase8_production.sql) is applied.",
      },
      { status: code === "42501" ? 403 : code === "22023" ? 400 : 500 }
    );
  }

  const rowErrors = [...csvParsed.structuralErrors];
  const generatedFiles = [];
  const batchWarnings = new Set();
  let successRows = 0;

  for (const row of csvParsed.rows) {
    // Check non-empty values for every mapped placeholder column
    const emptyCol = placeholders.find((p) => !String(row.data[p.csvColumn] || "").trim());
    if (emptyCol) {
      rowErrors.push({
        rowNumber: row.rowNumber,
        column: emptyCol.csvColumn,
        error: `Empty value for mapped column "${emptyCol.csvColumn}".`,
      });
      continue;
    }

    const overlays = placeholders.map((placeholder) => ({
      placeholder,
      text: row.data[placeholder.csvColumn],
    }));

    const rendered = await generateProductionOutputs({
      proofBytes,
      specs: specCheck.specs,
      overlays,
    });

    if (!rendered.ok) {
      rowErrors.push({
        rowNumber: row.rowNumber,
        column: rendered.failedPlaceholder?.csvColumn || "",
        error: rendered.error,
      });
      continue;
    }

    (rendered.warnings || []).forEach((w) => batchWarnings.add(w));

    const firstValToken = String(row.data[placeholders[0].csvColumn] || "")
      .replace(/[^A-Za-z0-9-]+/g, "")
      .slice(0, 16);
    const rowLabel = `Row${String(row.rowNumber).padStart(4, "0")}${
      firstValToken ? `-${firstValToken}` : ""
    }`;

    const pdfName = buildProductionFileName({
      orderNumber: order.order_number,
      orderId: order.id,
      productName,
      dateToken,
      outputLabel: rowLabel,
      extension: "pdf",
    });
    const pdfPath = buildProductionStoragePath(order.id, pdfName, `csv-${csvJob.id.slice(0, 8)}`);

    const { error: rowPdfUpErr } = await supabase.storage
      .from(PRODUCTION_BUCKET)
      .upload(pdfPath, rendered.pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (rowPdfUpErr) {
      rowErrors.push({
        rowNumber: row.rowNumber,
        column: "",
        error: "Failed to upload merged PDF output to private storage.",
      });
      continue;
    }

    const { data: pdfMetaRow, error: pdfMetaErr } = await supabase.rpc(
      "admin_record_production_file",
      {
        p_order_id: order.id,
        p_order_item_id: targetItem.id,
        p_proof_id: latestProof.id,
        p_file_type: "csv_row_pdf",
        p_file_name: pdfName,
        p_storage_path: pdfPath,
        p_width_mm: specCheck.specs.widthMm,
        p_height_mm: specCheck.specs.heightMm,
        p_bleed_mm: specCheck.specs.bleedMm,
        p_dpi: specCheck.specs.effectiveDpi,
      }
    );

    if (pdfMetaErr) {
      await supabase.storage.from(PRODUCTION_BUCKET).remove([pdfPath]).catch(() => {});
      rowErrors.push({
        rowNumber: row.rowNumber,
        column: "",
        error: pdfMetaErr.message || "Failed to record merged PDF metadata.",
      });
      continue;
    }

    generatedFiles.push({
      ...pdfMetaRow,
      rowNumber: row.rowNumber,
      fittedOverlays: rendered.fittedOverlays,
      downloadUrl: `/api/admin/production-files/${pdfMetaRow.id}?mode=stream`,
    });

    // Also store PNG output when approved proof is raster PNG/JPEG
    if (rendered.pngBuffer) {
      const pngName = buildProductionFileName({
        orderNumber: order.order_number,
        orderId: order.id,
        productName,
        dateToken,
        outputLabel: rowLabel,
        extension: "png",
      });
      const pngPath = buildProductionStoragePath(order.id, pngName, `csv-${csvJob.id.slice(0, 8)}`);

      const { error: rowPngUpErr } = await supabase.storage
        .from(PRODUCTION_BUCKET)
        .upload(pngPath, rendered.pngBuffer, {
          contentType: "image/png",
          upsert: true,
        });

      if (!rowPngUpErr) {
        const { data: pngMetaRow } = await supabase.rpc("admin_record_production_file", {
          p_order_id: order.id,
          p_order_item_id: targetItem.id,
          p_proof_id: latestProof.id,
          p_file_type: "csv_row_png",
          p_file_name: pngName,
          p_storage_path: pngPath,
          p_width_mm: specCheck.specs.widthMm,
          p_height_mm: specCheck.specs.heightMm,
          p_bleed_mm: specCheck.specs.bleedMm,
          p_dpi: specCheck.specs.effectiveDpi,
        });

        if (pngMetaRow) {
          generatedFiles.push({
            ...pngMetaRow,
            rowNumber: row.rowNumber,
            downloadUrl: `/api/admin/production-files/${pngMetaRow.id}?mode=stream`,
          });
        }
      }
    }

    successRows += 1;
  }

  const sanitizedErrors = rowErrors.map((err) => ({
    rowNumber: err.rowNumber,
    column: neutralizeFormulaInjection(err.column || ""),
    error: String(err.error || ""),
  }));

  const finalStatus = successRows > 0 ? "completed" : "failed";
  await supabase.rpc("admin_finalize_csv_job", {
    p_csv_job_id: csvJob.id,
    p_processed_count: successRows,
    p_status: finalStatus,
    p_error_log: sanitizedErrors,
  });

  return NextResponse.json(
    {
      ok: successRows > 0,
      jobId: csvJob.id,
      status: finalStatus,
      totalRows: csvParsed.totalRows,
      successfulRows: successRows,
      rejectedRows: csvParsed.totalRows - successRows,
      files: generatedFiles,
      rowErrors: sanitizedErrors,
      warnings: [...batchWarnings],
      error:
        successRows === 0
          ? sanitizedErrors[0]?.error || "All CSV rows were rejected by validation or fitting rules."
          : null,
    },
    { status: successRows > 0 ? 201 : 422 }
  );
}
