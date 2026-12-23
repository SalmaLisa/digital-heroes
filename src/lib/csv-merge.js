import Papa from "papaparse";

/**
 * Server-Side CSV Variable-Data Parsing, Placeholder Validation & Safety Helpers.
 */

export const MAX_CSV_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CSV_ROWS = 250; // Bounded batch per job to avoid request/memory exhaustion
export const MAX_CSV_COLUMNS = 50;

/**
 * Builds default extensible placeholder definitions from item print configuration
 * (specifically tailored for Race/Event bibs, MTB plates, or personalized awards).
 */
export function getDefaultPlaceholders(itemConfig = {}, printAreaConfig = {}) {
  const widthMm = Number(itemConfig.widthMm) || 210;
  const heightMm = Number(itemConfig.heightMm) || 150;
  const safeMm = Math.max(4, Number(printAreaConfig?.safe_margin_mm) || 8);
  const minPt = Math.max(6, Number(printAreaConfig?.min_font_pt) || 10);
  const maxPt = Math.min(220, Number(printAreaConfig?.max_font_pt) || 180);
  const shrink = printAreaConfig?.shrink_to_fit !== false;
  const trackingMin = Number(printAreaConfig?.tracking_min ?? -0.05);

  const printableW = Math.max(20, Number((widthMm - safeMm * 2).toFixed(1)));
  const topBoxH = Math.max(14, Number(((heightMm - safeMm * 2) * 0.45).toFixed(1)));
  const subBoxH = Math.max(10, Number(((heightMm - safeMm * 2) * 0.25).toFixed(1)));

  return [
    {
      id: "bib_number",
      csvColumn: "bib_number",
      xMm: safeMm,
      yMm: Number((safeMm + 4).toFixed(1)),
      boxWidthMm: printableW,
      boxHeightMm: topBoxH,
      fontFamily: "helvetica",
      bold: true,
      initialFontSizePt: Math.min(maxPt, Math.max(minPt, Math.round(topBoxH * 1.1))),
      minFontSizePt: minPt,
      maxFontSizePt: maxPt,
      trackingMin,
      align: "center",
      colorHex: "#0D0E1B",
      shrinkToFit: shrink,
    },
    {
      id: "participant_name",
      csvColumn: "participant_name",
      xMm: safeMm,
      yMm: Number((safeMm + topBoxH + 8).toFixed(1)),
      boxWidthMm: printableW,
      boxHeightMm: subBoxH,
      fontFamily: "helvetica",
      bold: false,
      initialFontSizePt: Math.min(maxPt, Math.max(minPt, Math.round(subBoxH * 0.75))),
      minFontSizePt: minPt,
      maxFontSizePt: Math.min(maxPt, 72),
      trackingMin,
      align: "center",
      colorHex: "#203230",
      shrinkToFit: shrink,
    },
  ];
}

/**
 * Prevents spreadsheet formula injection when storing/exporting CSV values.
 */
export function neutralizeFormulaInjection(value) {
  const s = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

/**
 * Strictly validates a decoded UTF-8 CSV buffer and parses headers & rows via PapaParse.
 */
export function parseAndValidateCsvBuffer(bytes, filename = "") {
  const lower = String(filename || "").toLowerCase();
  if (lower && !lower.endsWith(".csv")) {
    return { ok: false, error: "Uploaded batch file must have a .csv extension." };
  }

  if (!bytes || bytes.length === 0) {
    return { ok: false, error: "Uploaded CSV file is empty." };
  }

  if (bytes.length > MAX_CSV_UPLOAD_BYTES) {
    return { ok: false, error: "CSV file exceeds the 2 MB upload limit." };
  }

  // Reject binary / non-UTF8 encodings
  let csvText;
  try {
    csvText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      error: "Invalid CSV encoding. Please save and upload the file as valid UTF-8.",
    };
  }

  // Strip UTF-8 BOM if present
  if (csvText.charCodeAt(0) === 0xfeff) {
    csvText = csvText.slice(1);
  }

  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(csvText)) {
    return {
      ok: false,
      error: "CSV contains binary bytes or invalid control characters.",
    };
  }

  if (!csvText.trim()) {
    return { ok: false, error: "Uploaded CSV file contains no rows." };
  }

  const parsed = Papa.parse(csvText, {
    header: false,
    skipEmptyLines: "greedy",
  });

  if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    const firstErr = parsed.errors[0];
    return {
      ok: false,
      error: `Malformed CSV near line ${(firstErr.row ?? 0) + 1}: ${firstErr.message}`,
    };
  }

  const rawRows = Array.isArray(parsed.data) ? parsed.data : [];
  if (rawRows.length < 2) {
    return {
      ok: false,
      error: "CSV must include a header row and at least one data row.",
    };
  }

  const headers = rawRows[0].map((h) => String(h ?? "").trim());
  if (headers.length === 0 || headers.length > MAX_CSV_COLUMNS) {
    return {
      ok: false,
      error: `CSV must contain between 1 and ${MAX_CSV_COLUMNS} columns.`,
    };
  }

  if (headers.some((h) => !h)) {
    return { ok: false, error: "CSV header row contains an empty column name." };
  }

  const uniqueHeaders = new Set(headers);
  if (uniqueHeaders.size !== headers.length) {
    return { ok: false, error: "CSV header row contains duplicate column names." };
  }

  const dataRows = rawRows.slice(1);
  if (dataRows.length > MAX_CSV_ROWS) {
    return {
      ok: false,
      error: `CSV exceeds the maximum supported limit of ${MAX_CSV_ROWS} rows per batch (${dataRows.length} rows found).`,
    };
  }

  const rows = [];
  const structuralErrors = [];

  dataRows.forEach((rawCells, idx) => {
    const rowNumber = idx + 2; // 1-indexed file line (header = row 1)
    if (!Array.isArray(rawCells) || rawCells.length !== headers.length) {
      structuralErrors.push({
        rowNumber,
        column: "",
        error: `Expected ${headers.length} columns but found ${
          Array.isArray(rawCells) ? rawCells.length : 0
        }.`,
      });
      return;
    }

    const record = {};
    headers.forEach((header, colIdx) => {
      record[header] = String(rawCells[colIdx] ?? "").trim();
    });
    rows.push({ rowNumber, data: record });
  });

  return {
    ok: true,
    headers,
    totalRows: dataRows.length,
    rows,
    structuralErrors,
  };
}

/**
 * Validates admin placeholder definitions against printable trim bounds and CSV headers.
 */
export function validatePlaceholderMappings({
  rawPlaceholders,
  csvHeaders,
  printSpecs,
  productPrintAreaConfig = {},
}) {
  if (!Array.isArray(rawPlaceholders) || rawPlaceholders.length < 1 || rawPlaceholders.length > 10) {
    return {
      ok: false,
      error: "Provide between 1 and 10 placeholder mappings for CSV merge.",
    };
  }

  const headerSet = new Set(csvHeaders);
  const safeMm = Math.max(0, Number(printSpecs.safeMarginMm) || 0);
  const prodMinPt = Number(productPrintAreaConfig?.min_font_pt) || 6;
  const prodMaxPt = Number(productPrintAreaConfig?.max_font_pt) || 200;
  const prodTrackingMin = Number(productPrintAreaConfig?.tracking_min ?? -0.05);

  const normalized = [];

  for (let i = 0; i < rawPlaceholders.length; i += 1) {
    const p = rawPlaceholders[i];
    if (!p || typeof p !== "object") {
      return { ok: false, error: `Invalid placeholder at index ${i}.` };
    }

    const id = String(p.id || `placeholder_${i + 1}`)
      .replace(/[^A-Za-z0-9_-]/g, "")
      .slice(0, 48);
    const csvColumn = typeof p.csvColumn === "string" ? p.csvColumn.trim() : "";

    if (!id) {
      return { ok: false, error: `Placeholder #${i + 1} requires a valid ID.` };
    }
    if (!csvColumn || !headerSet.has(csvColumn)) {
      return {
        ok: false,
        error: `Mapped CSV column "${csvColumn || "(empty)"}" for placeholder "${id}" was not found in CSV headers (${csvHeaders.join(", ")}).`,
      };
    }

    const xMm = Number(p.xMm);
    const yMm = Number(p.yMm);
    const boxWidthMm = Number(p.boxWidthMm);
    const boxHeightMm = Number(p.boxHeightMm);

    if (
      !Number.isFinite(xMm) ||
      !Number.isFinite(yMm) ||
      !Number.isFinite(boxWidthMm) ||
      !Number.isFinite(boxHeightMm) ||
      boxWidthMm < 5 ||
      boxHeightMm < 4
    ) {
      return {
        ok: false,
        error: `Placeholder "${id}" has invalid coordinates or dimensions.`,
      };
    }

    // Ensure variable text stays strictly within the printable safe trim bounds
    if (
      xMm < safeMm - 0.5 ||
      yMm < safeMm - 0.5 ||
      xMm + boxWidthMm > printSpecs.widthMm - safeMm + 0.5 ||
      yMm + boxHeightMm > printSpecs.heightMm - safeMm + 0.5
    ) {
      return {
        ok: false,
        error: `Placeholder "${id}" box extends outside the printable safe area (${printSpecs.widthMm}×${printSpecs.heightMm} mm with ${safeMm} mm safe margin).`,
      };
    }

    const minFontSizePt = Number(p.minFontSizePt ?? prodMinPt);
    const maxFontSizePt = Number(p.maxFontSizePt ?? prodMaxPt);
    const initialFontSizePt = Number(p.initialFontSizePt ?? 32);

    if (
      !Number.isFinite(minFontSizePt) ||
      !Number.isFinite(maxFontSizePt) ||
      !Number.isFinite(initialFontSizePt) ||
      minFontSizePt < 4 ||
      minFontSizePt > maxFontSizePt ||
      maxFontSizePt > 300 ||
      initialFontSizePt < minFontSizePt ||
      initialFontSizePt > maxFontSizePt
    ) {
      return {
        ok: false,
        error: `Placeholder "${id}" has invalid font size limits (min <= initial <= max).`,
      };
    }

    const align = p.align === "left" || p.align === "right" ? p.align : "center";
    const fontFamily =
      p.fontFamily === "times" || p.fontFamily === "courier" ? p.fontFamily : "helvetica";
    const colorHex = /^#[0-9A-Fa-f]{6}$/.test(String(p.colorHex || ""))
      ? String(p.colorHex).toUpperCase()
      : "#0D0E1B";

    normalized.push({
      id,
      csvColumn,
      xMm,
      yMm,
      boxWidthMm,
      boxHeightMm,
      fontFamily,
      bold: p.bold !== false,
      initialFontSizePt,
      minFontSizePt,
      maxFontSizePt,
      trackingMin: Math.max(-0.2, Math.min(0, Number(p.trackingMin ?? prodTrackingMin))),
      align,
      colorHex,
      shrinkToFit: p.shrinkToFit !== false,
    });
  }

  return { ok: true, placeholders: normalized };
}
