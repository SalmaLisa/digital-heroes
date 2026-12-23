/**
 * Shared Print-Area Geometry, Validation & Export Helpers for Digital Heroes.
 *
 * Used by BOTH the Fabric.js v7 client editor and the server-side design APIs
 * so printable zone, trim box, and bleed calculations stay 100% consistent.
 */

export const LOGICAL_PX_PER_MM = 4; // 1 mm = 4 logical canvas px (e.g. 80x50mm -> 320x200px)
export const MAX_BROWSER_EXPORT_PX = 4096; // Safe HTML5 canvas export ceiling across browsers
export const MAX_ARTWORK_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB (matches `customer-artwork` bucket)

export const ALLOWED_ARTWORK_MIMES = [
  "image/png",
  "image/jpeg",
  "image/svg+xml",
  "application/pdf",
];

/**
 * Computes deterministic canvas coordinates (in logical pixels) from
 * authoritative product print specs.
 *
 * Layout (outside -> inside):
 *   1. Bleed Box  = full canvas `(widthMm + 2*bleedMm) × (heightMm + 2*bleedMm)`
 *   2. Trim Box   = finished cut size `widthMm × heightMm`, inset by `bleedPx`
 *   3. Safe Zone  = recommended text/logo zone, inset further by `safeMarginPx`
 */
export function computePrintGeometry({
  widthMm,
  heightMm,
  bleedMm = 3,
  safeMarginMm = 4,
  dpi = 300,
}) {
  const wMm = Number(widthMm) || 80;
  const hMm = Number(heightMm) || 50;
  const bMm = Math.max(0, Number(bleedMm) || 0);
  const rawSafeMm = Math.max(1, Number(safeMarginMm) || 4);
  const sMm = Math.min(rawSafeMm, Math.max(1, Math.min(wMm, hMm) / 4));

  const bleedPx = Math.round(bMm * LOGICAL_PX_PER_MM);
  const safeInsetPx = Math.round(sMm * LOGICAL_PX_PER_MM);
  const trimWidthPx = Math.round(wMm * LOGICAL_PX_PER_MM);
  const trimHeightPx = Math.round(hMm * LOGICAL_PX_PER_MM);

  const canvasWidthPx = trimWidthPx + bleedPx * 2;
  const canvasHeightPx = trimHeightPx + bleedPx * 2;

  const trimBox = {
    left: bleedPx,
    top: bleedPx,
    width: trimWidthPx,
    height: trimHeightPx,
    right: bleedPx + trimWidthPx,
    bottom: bleedPx + trimHeightPx,
  };

  const safeBox = {
    left: bleedPx + safeInsetPx,
    top: bleedPx + safeInsetPx,
    width: Math.max(20, trimWidthPx - safeInsetPx * 2),
    height: Math.max(20, trimHeightPx - safeInsetPx * 2),
    right: bleedPx + trimWidthPx - safeInsetPx,
    bottom: bleedPx + trimHeightPx - safeInsetPx,
  };

  const totalWidthMm = wMm + bMm * 2;
  const totalHeightMm = hMm + bMm * 2;
  const targetWidthPx = Math.round((totalWidthMm / 25.4) * dpi);
  const targetHeightPx = Math.round((totalHeightMm / 25.4) * dpi);

  const rawMultiplier = targetWidthPx / canvasWidthPx;
  const maxAllowedMultiplier = Math.min(
    MAX_BROWSER_EXPORT_PX / canvasWidthPx,
    MAX_BROWSER_EXPORT_PX / canvasHeightPx
  );
  const exportMultiplier = Number(
    Math.max(1, Math.min(rawMultiplier, maxAllowedMultiplier)).toFixed(3)
  );
  const isResolutionCapped = rawMultiplier > maxAllowedMultiplier;

  return {
    widthMm: wMm,
    heightMm: hMm,
    bleedMm: bMm,
    safeMarginMm: sMm,
    dpi,
    pxPerMm: LOGICAL_PX_PER_MM,
    bleedPx,
    safeInsetPx,
    canvasWidthPx,
    canvasHeightPx,
    trimBox,
    safeBox,
    targetWidthPx,
    targetHeightPx,
    exportWidthPx: Math.round(canvasWidthPx * exportMultiplier),
    exportHeightPx: Math.round(canvasHeightPx * exportMultiplier),
    exportMultiplier,
    isResolutionCapped,
  };
}

/**
 * Computes the axis-aligned bounding box `{ left, top, right, bottom }` for a
 * serialized Fabric.js v7 object, accounting for `originX`, `originY` (which
 * default to `'center'` in Fabric v7!), scale, Circle radius, and rotation.
 */
function getSerializedObjectBounds(obj) {
  const rawLeft = Number(obj.left) || 0;
  const rawTop = Number(obj.top) || 0;
  const scaleX = Math.abs(Number(obj.scaleX) || 1);
  const scaleY = Math.abs(Number(obj.scaleY) || 1);
  const strokeWidth = Number(obj.strokeWidth) || 0;

  let baseWidth = Number(obj.width) || 0;
  let baseHeight = Number(obj.height) || 0;

  if (baseWidth === 0 && typeof obj.radius === "number") {
    baseWidth = obj.radius * 2;
    baseHeight = obj.radius * 2;
  }

  const w = (baseWidth + strokeWidth) * scaleX;
  const h = (baseHeight + strokeWidth) * scaleY;

  // Fabric v7 defaults originX / originY to 'center' when omitted in JSON
  const originX = obj.originX || "center";
  const originY = obj.originY || "center";

  let offsetX = 0;
  if (originX === "center") offsetX = -w / 2;
  else if (originX === "right") offsetX = -w;

  let offsetY = 0;
  if (originY === "center") offsetY = -h / 2;
  else if (originY === "bottom") offsetY = -h;

  const angleRad = ((Number(obj.angle) || 0) * Math.PI) / 180;

  if (Math.abs(angleRad) < 0.0001) {
    const left = rawLeft + offsetX;
    const top = rawTop + offsetY;
    return { left, top, right: left + w, bottom: top + h };
  }

  // Rotate all 4 corners around the origin point (rawLeft, rawTop)
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const corners = [
    [offsetX, offsetY],
    [offsetX + w, offsetY],
    [offsetX + w, offsetY + h],
    [offsetX, offsetY + h],
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const [cx, cy] of corners) {
    const rx = rawLeft + cx * cos - cy * sin;
    const ry = rawTop + cx * sin + cy * cos;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }

  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

/**
 * Validates serialized Fabric.js canvas JSON objects against the authoritative
 * print canvas bounds, plus ensures any referenced `dhStoragePath` belongs to `userId`.
 */
export function validateCanvasData(canvasData, geometry, userId = null) {
  if (!canvasData || typeof canvasData !== "object" || Array.isArray(canvasData)) {
    return { ok: false, error: "Canvas artwork data must be a valid JSON object.", warnings: [] };
  }

  const objects = Array.isArray(canvasData.objects) ? canvasData.objects : [];
  const warnings = [];
  const tolerance = 3; // 0.75 mm rounding tolerance

  for (let i = 0; i < objects.length; i += 1) {
    const obj = objects[i];
    if (!obj || typeof obj !== "object") continue;

    // Validate private image references inside canvas JSON if present
    if (obj.dhStoragePath !== undefined && obj.dhStoragePath !== null && obj.dhStoragePath !== "") {
      if (
        typeof obj.dhStoragePath !== "string" ||
        obj.dhStoragePath.includes("..") ||
        obj.dhStoragePath.startsWith("/") ||
        (userId && !obj.dhStoragePath.startsWith(`${userId}/`))
      ) {
        return {
          ok: false,
          error: "Canvas contains an unauthorized image storage reference.",
          warnings,
        };
      }
    }

    // Never allow unsafe script-based URLs inside serialized image sources
    if (typeof obj.src === "string" && /^javascript:/i.test(obj.src.trim())) {
      return {
        ok: false,
        error: "Canvas contains an unsafe image source URL.",
        warnings,
      };
    }

    const bounds = getSerializedObjectBounds(obj);

    if (
      bounds.left < -tolerance ||
      bounds.top < -tolerance ||
      bounds.right > geometry.canvasWidthPx + tolerance ||
      bounds.bottom > geometry.canvasHeightPx + tolerance
    ) {
      return {
        ok: false,
        error:
          "One or more artwork elements extend outside the permitted bleed/printable area. Move or resize them inside the canvas before saving.",
        warnings,
      };
    }

    if (
      bounds.left < geometry.safeBox.left - tolerance ||
      bounds.top < geometry.safeBox.top - tolerance ||
      bounds.right > geometry.safeBox.right + tolerance ||
      bounds.bottom > geometry.safeBox.bottom + tolerance
    ) {
      warnings.push(
        `Element #${i + 1} (${obj.type || "object"}) extends outside the safe print zone.`
      );
    }
  }

  return { ok: true, error: null, warnings };
}

/**
 * Refreshes short-lived signed URLs for any Fabric image objects inside `canvasData`
 * that store a private `dhStoragePath` (preventing broken images after 1h URL expiry).
 */
export async function hydrateCanvasSignedUrls(canvasData, supabase, userId) {
  if (!canvasData || !Array.isArray(canvasData.objects) || canvasData.objects.length === 0) {
    return canvasData;
  }

  const objects = await Promise.all(
    canvasData.objects.map(async (obj) => {
      if (
        obj &&
        typeof obj.dhStoragePath === "string" &&
        obj.dhStoragePath.startsWith(`${userId}/`) &&
        !obj.dhStoragePath.includes("..")
      ) {
        const { data } = await supabase.storage
          .from("customer-artwork")
          .createSignedUrl(obj.dhStoragePath, 3600);

        if (data?.signedUrl) {
          return { ...obj, src: data.signedUrl };
        }
      }
      return obj;
    })
  );

  return { ...canvasData, objects };
}
