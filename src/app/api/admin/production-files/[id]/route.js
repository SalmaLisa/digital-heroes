import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { PRODUCTION_BUCKET } from "@/lib/production";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /api/admin/production-files/[id]
 *
 * Strictly administrator-only endpoint for downloading private production files.
 * Customers and unauthenticated requests are rejected cleanly with 401/403.
 */
export async function GET(request, { params }) {
  const { error: authError, supabase } = await requireApiAdmin();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid production file ID." }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode");

  const { data: prodFile, error: fileErr } = await supabase
    .from("production_files")
    .select("id, order_id, file_type, file_name, storage_path")
    .eq("id", id)
    .maybeSingle();

  if (fileErr) {
    return NextResponse.json(
      { ok: false, error: "Unable to verify production file." },
      { status: 500 }
    );
  }

  if (!prodFile || !prodFile.storage_path) {
    return NextResponse.json(
      { ok: false, error: "Production file not found." },
      { status: 404 }
    );
  }

  if (prodFile.storage_path.includes("..") || prodFile.storage_path.startsWith("/")) {
    return NextResponse.json({ ok: false, error: "Invalid storage path." }, { status: 400 });
  }

  if (mode === "stream") {
    const { data: fileBlob, error: dlErr } = await supabase.storage
      .from(PRODUCTION_BUCKET)
      .download(prodFile.storage_path);

    if (dlErr || !fileBlob) {
      return NextResponse.json(
        { ok: false, error: "Production file could not be downloaded from private storage." },
        { status: 404 }
      );
    }

    const isPdf = prodFile.storage_path.toLowerCase().endsWith(".pdf");
    const safeFilename = (prodFile.file_name || "production-output").replace(/[^A-Za-z0-9._-]/g, "_");
    const arrayBuffer = await fileBlob.arrayBuffer();

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": isPdf ? "application/pdf" : "image/png",
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  const { data: signedData, error: signedErr } = await supabase.storage
    .from(PRODUCTION_BUCKET)
    .createSignedUrl(prodFile.storage_path, 300);

  const streamUrl = `/api/admin/production-files/${prodFile.id}?mode=stream`;

  if (signedErr || !signedData?.signedUrl) {
    return NextResponse.json(
      { ok: false, error: "Unable to create signed URL.", streamUrl },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    signedUrl: signedData.signedUrl,
    streamUrl,
    expiresIn: 300,
  });
}
