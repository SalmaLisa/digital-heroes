import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { MAX_ARTWORK_UPLOAD_BYTES } from "@/lib/artwork";

const BUCKET = "customer-artwork";

/**
 * Inspects file magic bytes (binary signature) so we NEVER trust the browser's
 * reported `file.type` or file extension alone.
 */
function detectFileSignature(bytes, filename = "") {
  const lowerName = filename.toLowerCase();

  // Explicitly detect Adobe Illustrator (.ai) files and give clear guidance
  if (lowerName.endsWith(".ai")) {
    return {
      ok: false,
      error:
        "Adobe Illustrator (.AI) files cannot be processed directly in the browser. Please export your artwork as a print-ready PDF, SVG, or 300 DPI PNG.",
    };
  }

  if (bytes.length < 4) {
    return { ok: false, error: "Uploaded file is empty or corrupted." };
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

  // SVG: UTF-8 text containing <svg (must NOT contain active script/event handlers)
  const headText = new TextDecoder("utf-8", { fatal: false })
    .decode(bytes.slice(0, 65536))
    .trimStart();

  if (
    (headText.startsWith("<svg") || headText.startsWith("<?xml")) &&
    /<svg[\s>]/i.test(headText)
  ) {
    const fullText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (
      /<script[\s>]/i.test(fullText) ||
      /\son[a-z]+\s*=/i.test(fullText) ||
      /javascript:/i.test(fullText)
    ) {
      return {
        ok: false,
        error:
          "SVG contains unsafe script tags or event handlers. Please export a clean SVG without embedded scripts.",
      };
    }

    return { ok: true, mimeType: "image/svg+xml", extension: "svg" };
  }

  return {
    ok: false,
    error: "Unsupported file format. Please upload a valid PNG, JPEG, SVG, or PDF file.",
  };
}

/**
 * POST /api/artwork/upload
 *
 * Securely uploads customer artwork into the private `customer-artwork` bucket
 * under `{authenticated_user_id}/{timestamp}-{uuid}.{ext}`.
 */
export async function POST(request) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid multipart form upload." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json(
      { ok: false, error: "Please select an artwork file to upload." },
      { status: 400 }
    );
  }

  if (file.size <= 0) {
    return NextResponse.json({ ok: false, error: "Uploaded file is empty." }, { status: 400 });
  }

  if (file.size > MAX_ARTWORK_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: "File exceeds the 25 MB maximum upload limit for customer artwork.",
      },
      { status: 413 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const detected = detectFileSignature(bytes, file.name || "");

  if (!detected.ok) {
    return NextResponse.json({ ok: false, error: detected.error }, { status: 400 });
  }

  // Server-generated path strictly scoped to authenticated user's folder (enforced by storage RLS)
  const safeFileName = `${Date.now()}-${crypto.randomUUID()}.${detected.extension}`;
  const storagePath = `${user.id}/${safeFileName}`;

  // Wrap in a typed Blob so @supabase/storage-js sends standard multipart/form-data
  const uploadBlob = new Blob([bytes], { type: detected.mimeType });

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, uploadBlob, {
      contentType: detected.mimeType,
      upsert: false,
    });

  if (uploadError) {
    console.error("[artwork/upload] storage.upload failed:", uploadError.message);
    return NextResponse.json(
      {
        ok: false,
        error:
          uploadError.message?.includes("row-level security") ||
          uploadError.message?.includes("permission")
            ? "Storage permission denied for customer artwork upload."
            : "Unable to upload artwork right now. Please try again.",
      },
      { status: 500 }
    );
  }

  // Generate a short-lived signed URL (1 hour) for private preview
  const { data: signedData, error: signedError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(storagePath, 3600);

  if (signedError) {
    console.warn("[artwork/upload] createSignedUrl warning:", signedError.message);
  }

  const streamUrl = `/api/artwork/signed-url?path=${encodeURIComponent(storagePath)}&mode=stream`;

  return NextResponse.json({
    ok: true,
    file: {
      storagePath,
      mimeType: detected.mimeType,
      extension: detected.extension,
      sizeBytes: file.size,
      signedUrl: signedData?.signedUrl || null,
      streamUrl,
      signedUrlError: signedError
        ? "Signed URL generation failed; using authenticated stream fallback."
        : null,
    },
  });
}
