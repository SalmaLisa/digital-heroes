import { PROOFS_BUCKET } from "@/lib/production";

/**
 * Shared server-side Production Approval Gate helper for Phase 8 APIs.
 *
 * Verifies:
 *  1. Order exists.
 *  2. Parent order has a LATEST proof version (ordered by `version DESC`).
 *  3. That exact latest proof has `status === 'approved'`, `approved_at`, and `approved_by`.
 *  4. Optional `orderItemId` belongs to this order.
 *  5. The approved proof source file exists and can be downloaded from private `proofs` storage.
 */
export async function verifyApprovedProductionSource(supabase, orderId, optionalItemId = null) {
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select(
      "id, user_id, order_number, status, created_at, order_items(id, product_id, design_id, quantity, configuration, product_snapshot, products(id, slug, name, default_bleed_mm, default_dpi, print_area_config)), proofs(id, order_item_id, version, file_url, status, approved_at, approved_by)"
    )
    .eq("id", orderId)
    .maybeSingle();

  if (orderError) {
    return { ok: false, status: 500, error: "Unable to verify order production eligibility." };
  }

  if (!order) {
    return { ok: false, status: 404, error: "Order not found." };
  }

  const proofs = [...(order.proofs || [])].sort(
    (a, b) => (Number(b.version) || 0) - (Number(a.version) || 0)
  );
  const latestProof = proofs[0] || null;

  if (!latestProof) {
    return {
      ok: false,
      status: 403,
      error: "Production files remain locked until a proof is uploaded and approved by the customer.",
    };
  }

  if (
    latestProof.status !== "approved" ||
    !latestProof.approved_at ||
    !latestProof.approved_by
  ) {
    return {
      ok: false,
      status: 403,
      error: `Production remains locked: latest proof v${latestProof.version} has status "${latestProof.status}".`,
    };
  }

  if (!latestProof.file_url || latestProof.file_url.includes("..") || latestProof.file_url.startsWith("/")) {
    return {
      ok: false,
      status: 400,
      error: "Approved proof storage reference is missing or invalid.",
    };
  }

  const items = Array.isArray(order.order_items) ? order.order_items : [];
  if (items.length === 0) {
    return { ok: false, status: 400, error: "Order contains no line items." };
  }

  let selectedItems = items;
  if (optionalItemId) {
    const matched = items.find((item) => item.id === optionalItemId);
    if (!matched) {
      return {
        ok: false,
        status: 400,
        error: "Selected order item does not belong to this order.",
      };
    }
    selectedItems = [matched];
  }

  const { data: proofBlob, error: downloadError } = await supabase.storage
    .from(PROOFS_BUCKET)
    .download(latestProof.file_url);

  if (downloadError || !proofBlob) {
    return {
      ok: false,
      status: 404,
      error: "Approved proof file could not be downloaded from private storage.",
    };
  }

  const proofBytes = new Uint8Array(await proofBlob.arrayBuffer());

  return {
    ok: true,
    order,
    latestProof,
    selectedItems,
    proofBytes,
  };
}
