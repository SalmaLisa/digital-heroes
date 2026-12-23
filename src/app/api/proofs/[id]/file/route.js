import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { resolveProofContentType } from "@/lib/proofs";

const BUCKET = "proofs";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /api/proofs/[id]/file
 *
 * Serves private proof files strictly to the owning customer or an admin.
 * Uses `?mode=stream` to stream file bytes inline via SSR Supabase session, or
 * defaults to returning a short-lived signed URL (never a permanent public URL).
 */
export async function GET(request, { params }) {
  const { error: authError, user, profile, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid proof ID." }, { status: 400 });
  }

  const isAdmin = profile?.role === "admin";
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode");

  // Look up proof + parent order owner through RLS-enforced client
  const { data: proof, error: proofError } = await supabase
    .from("proofs")
    .select("id, order_id, version, file_url, orders!inner(id, user_id)")
    .eq("id", id)
    .maybeSingle();

  if (proofError) {
    return NextResponse.json(
      { ok: false, error: "Unable to verify proof file access." },
      { status: 500 }
    );
  }

  if (!proof || !proof.file_url) {
    return NextResponse.json({ ok: false, error: "Proof not found." }, { status: 404 });
  }

  // Explicit server-side ownership defense in depth alongside RLS
  if (!isAdmin && proof.orders?.user_id !== user.id) {
    return NextResponse.json(
      { ok: false, error: "Access denied for this proof file." },
      { status: 403 }
    );
  }

  if (proof.file_url.includes("..") || proof.file_url.startsWith("/")) {
    return NextResponse.json({ ok: false, error: "Invalid proof file path." }, { status: 400 });
  }

  if (mode === "stream") {
    const { data: fileBlob, error: downloadError } = await supabase.storage
      .from(BUCKET)
      .download(proof.file_url);

    if (downloadError || !fileBlob) {
      return NextResponse.json(
        { ok: false, error: "Proof file could not be retrieved from private storage." },
        { status: 404 }
      );
    }

    const contentType = resolveProofContentType(fileBlob.type, proof.file_url);
    const arrayBuffer = await fileBlob.arrayBuffer();

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  const { data: signedData, error: signedError } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(proof.file_url, 3600);

  const streamUrl = `/api/proofs/${proof.id}/file?mode=stream`;

  if (signedError || !signedData?.signedUrl) {
    return NextResponse.json(
      { ok: false, error: "Unable to generate signed proof URL.", streamUrl },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    signedUrl: signedData.signedUrl,
    streamUrl,
    expiresIn: 3600,
  });
}
