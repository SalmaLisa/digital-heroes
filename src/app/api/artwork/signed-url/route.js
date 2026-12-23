import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";

const BUCKET = "customer-artwork";

const EXTENSION_MIME_MAP = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  pdf: "application/pdf",
};

function resolveSafeContentType(blobType, storagePath) {
  if (
    blobType === "image/png" ||
    blobType === "image/jpeg" ||
    blobType === "image/svg+xml" ||
    blobType === "application/pdf"
  ) {
    return blobType;
  }
  const ext = (storagePath.split(".").pop() || "").toLowerCase();
  return EXTENSION_MIME_MAP[ext] || "application/octet-stream";
}

/**
 * GET /api/artwork/signed-url?path=...
 * Optional `&mode=stream` serves the file bytes through the authenticated
 * user's SSR Supabase client (enforcing RLS, zero service-role key).
 *
 * Security:
 *  - Requires authenticated user via `supabase.auth.getUser()`.
 *  - Blocks path traversal (`..`) and leading `/`.
 *  - Customers can access ONLY paths prefixed by `{user.id}/`; admins can access all.
 *  - SVGs served via `mode=stream` include `Content-Security-Policy: sandbox`
 *    so script execution is completely disabled even if opened in a tab.
 */
export async function GET(request) {
  const { error: authError, user, profile, supabase } = await requireApiUser();
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const rawPath = (searchParams.get("path") || "").trim();
  const mode = searchParams.get("mode");

  if (!rawPath || rawPath.includes("..") || rawPath.startsWith("/")) {
    return NextResponse.json({ ok: false, error: "Invalid storage path." }, { status: 400 });
  }

  const isAdmin = profile?.role === "admin";
  if (!isAdmin && !rawPath.startsWith(`${user.id}/`)) {
    return NextResponse.json(
      { ok: false, error: "Access denied for this artwork file." },
      { status: 403 }
    );
  }

  // Authenticated same-origin stream fallback (protected by RLS on the user's session)
  if (mode === "stream") {
    const { data: fileBlob, error: downloadError } = await supabase.storage
      .from(BUCKET)
      .download(rawPath);

    if (downloadError || !fileBlob) {
      const msg = downloadError?.message || "Missing storage object";
      console.error("[artwork/signed-url] storage.download failed:", msg);
      const isPermDenied =
        /row-level security|permission|unauthorized|forbidden/i.test(msg);
      return NextResponse.json(
        {
          ok: false,
          error: isPermDenied
            ? "Storage access denied for this artwork file."
            : "Artwork file could not be retrieved from private storage.",
        },
        { status: isPermDenied ? 403 : 404 }
      );
    }

    const contentType = resolveSafeContentType(fileBlob.type, rawPath);
    const arrayBuffer = await fileBlob.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      return NextResponse.json(
        { ok: false, error: "Stored artwork file is empty." },
        { status: 502 }
      );
    }

    const bodyBuffer = new Uint8Array(arrayBuffer);
    const headers = new Headers({
      "Content-Type": contentType,
      "Content-Length": String(bodyBuffer.byteLength),
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });

    // Prevent any script execution if an SVG is opened directly
    if (contentType === "image/svg+xml") {
      headers.set(
        "Content-Security-Policy",
        "sandbox; default-src 'none'; style-src 'unsafe-inline';"
      );
    }

    return new NextResponse(bodyBuffer, { status: 200, headers });
  }

  // Default: return a 1-hour signed URL plus the authenticated stream URL
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(rawPath, 3600);
  const streamUrl = `/api/artwork/signed-url?path=${encodeURIComponent(rawPath)}&mode=stream`;

  if (error || !data?.signedUrl) {
    console.warn("[artwork/signed-url] createSignedUrl warning:", error?.message);
    return NextResponse.json(
      {
        ok: false,
        error: "Signed preview URL could not be generated.",
        streamUrl,
      },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    signedUrl: data.signedUrl,
    streamUrl,
    expiresIn: 3600,
  });
}
