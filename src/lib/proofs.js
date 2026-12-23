/**
 * Shared proof file validation and status helpers for Phase 7.
 * Matches the private `proofs` Supabase Storage bucket:
 *   - Max size: 25 MB (26,214,400 bytes)
 *   - Allowed MIME types: image/png, image/jpeg, application/pdf
 *   - Storage path convention: {order_owner_user_id}/{order_id}/v{version}-{uuid}.{ext}
 */

export const MAX_PROOF_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export const PROOF_STATUS_META = {
  pending: {
    label: "Pending Customer Review",
    shortLabel: "Pending Review",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
  },
  approved: {
    label: "Approved for Production",
    shortLabel: "Approved",
    badgeClass: "bg-sage-soft text-forest border border-sage/40",
  },
  changes_requested: {
    label: "Changes Requested",
    shortLabel: "Changes Requested",
    badgeClass: "bg-red-50 text-red-700 border border-red-200",
  },
};

const PROOF_EXTENSION_MIME_MAP = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
};

/**
 * Verifies uploaded proof binary magic bytes (PNG, JPEG, PDF only).
 * Never trusts client-provided MIME type or extension alone.
 */
export function detectProofSignature(bytes) {
  if (!bytes || bytes.length < 5) {
    return { ok: false, error: "Uploaded proof file is empty or corrupted." };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ok: true, mimeType: "image/png", extension: "png" };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: true, mimeType: "image/jpeg", extension: "jpg" };
  }

  // PDF: %PDF-
  if (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { ok: true, mimeType: "application/pdf", extension: "pdf" };
  }

  return {
    ok: false,
    error: "Unsupported proof format. Proof files must be a valid PNG, JPEG, or PDF.",
  };
}

export function resolveProofContentType(blobType, storagePath = "") {
  if (blobType === "image/png" || blobType === "image/jpeg" || blobType === "application/pdf") {
    return blobType;
  }
  const ext = (storagePath.split(".").pop() || "").toLowerCase();
  return PROOF_EXTENSION_MIME_MAP[ext] || "application/octet-stream";
}

export function validateProofFeedbackInput(decision, rawFeedback) {
  if (decision !== "approved" && decision !== "changes_requested") {
    return { ok: false, error: 'Decision must be "approved" or "changes_requested".' };
  }

  if (rawFeedback === undefined || rawFeedback === null) {
    if (decision === "changes_requested") {
      return { ok: false, error: "Please provide written feedback describing the requested changes." };
    }
    return { ok: true, feedback: "" };
  }

  if (typeof rawFeedback !== "string") {
    return { ok: false, error: "Feedback must be plain text." };
  }

  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(rawFeedback)) {
    return { ok: false, error: "Feedback contains invalid control characters." };
  }

  if (/[<>]/.test(rawFeedback)) {
    return { ok: false, error: "Feedback cannot contain < or > characters." };
  }

  const trimmed = rawFeedback.trim();
  if (decision === "changes_requested" && trimmed.length < 5) {
    return { ok: false, error: "Please write at least 5 characters explaining the requested changes." };
  }

  if (trimmed.length > 1000) {
    return { ok: false, error: "Feedback must not exceed 1000 characters." };
  }

  return { ok: true, feedback: trimmed };
}
