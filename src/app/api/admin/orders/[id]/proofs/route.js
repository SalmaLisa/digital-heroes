import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { detectProofSignature, MAX_PROOF_UPLOAD_BYTES } from "@/lib/proofs";

const BUCKET = "proofs";
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /api/admin/orders/[id]/proofs
 *
 * Protected administrator endpoint to upload a new versioned proof file
 * into private storage `{owner_user_id}/{order_id}/v{n}-{uuid}.{ext}` and
 * record metadata via `admin_create_proof` RPC.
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

  const file = formData.get("file");
  const rawOrderItemId = (formData.get("orderItemId") || "").toString().trim();
  const rawNotes = (formData.get("notes") || "").toString();

  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json(
      { ok: false, error: "Please select a PNG, JPEG, or PDF proof file to upload." },
      { status: 400 }
    );
  }

  if (file.size <= 0) {
    return NextResponse.json({ ok: false, error: "Proof file is empty." }, { status: 400 });
  }

  if (file.size > MAX_PROOF_UPLOAD_BYTES) {
    return NextResponse.json(
      { ok: false, error: "Proof file exceeds the 25 MB maximum upload size." },
      { status: 413 }
    );
  }

  if (rawOrderItemId && !UUID_REGEX.test(rawOrderItemId)) {
    return NextResponse.json({ ok: false, error: "Invalid order item ID." }, { status: 400 });
  }

  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(rawNotes) || /[<>]/.test(rawNotes)) {
    return NextResponse.json(
      { ok: false, error: "Proof notes cannot contain control characters or < / >." },
      { status: 400 }
    );
  }

  const trimmedNotes = rawNotes.trim();
  if (trimmedNotes.length > 1000) {
    return NextResponse.json(
      { ok: false, error: "Proof notes must not exceed 1000 characters." },
      { status: 400 }
    );
  }

  // Validate magic bytes instead of trusting browser-reported MIME type
  const bytes = new Uint8Array(await file.arrayBuffer());
  const detected = detectProofSignature(bytes);
  if (!detected.ok) {
    return NextResponse.json({ ok: false, error: detected.error }, { status: 400 });
  }

  // Fetch order owner, item ownership, and current max proof version
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id, user_id, order_items(id), proofs(version)")
    .eq("id", orderId)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json(
      { ok: false, error: "Unable to verify order details for proof upload." },
      { status: 500 }
    );
  }

  if (!order) {
    return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
  }

  if (rawOrderItemId) {
    const ownsItem = (order.order_items || []).some((item) => item.id === rawOrderItemId);
    if (!ownsItem) {
      return NextResponse.json(
        { ok: false, error: "Selected order item does not belong to this order." },
        { status: 400 }
      );
    }
  }

  const maxVersion = (order.proofs || []).reduce(
    (max, pr) => Math.max(max, Number(pr.version) || 0),
    0
  );
  const nextVersion = maxVersion + 1;

  // Path matches private `proofs` storage policy: {order_owner_user_id}/{order_id}/filename
  const safeFileName = `v${nextVersion}-${crypto.randomUUID()}.${detected.extension}`;
  const storagePath = `${order.user_id}/${order.id}/${safeFileName}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(storagePath, bytes, {
      contentType: detected.mimeType,
      upsert: false,
    });

  if (uploadError) {
    return NextResponse.json(
      { ok: false, error: "Failed to upload proof file to private storage." },
      { status: 500 }
    );
  }

  const { data: createdProof, error: rpcError } = await supabase.rpc("admin_create_proof", {
    p_order_id: orderId,
    p_order_item_id: rawOrderItemId || null,
    p_file_path: storagePath,
    p_notes: trimmedNotes || null,
  });

  if (rpcError) {
    // Clean up uploaded object if DB transaction rejected the proof record
    await supabase.storage.from(BUCKET).remove([storagePath]).catch(() => {});
    const code = rpcError.code || "";
    const status = code === "42501" ? 403 : code === "P0002" ? 404 : code === "22023" ? 400 : 500;
    return NextResponse.json(
      {
        ok: false,
        error:
          status === 500
            ? "Unable to save proof metadata. Ensure Phase 7 SQL (05_phase7_proofs.sql) is applied."
            : rpcError.message,
      },
      { status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      proof: {
        ...createdProof,
        streamUrl: `/api/proofs/${createdProof.id}/file?mode=stream`,
      },
    },
    { status: 201 }
  );
}
