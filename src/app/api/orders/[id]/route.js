import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { isValidStatusTransition } from "@/lib/orders";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /api/orders/[id]
 * Fetches a single order and its line items for the authenticated owner (or admin).
 */
export async function GET(_request, { params }) {
  const { error: authError, user, profile, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  let query = supabase
    .from("orders")
    .select(
      "id, user_id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, shipping_address, notes, created_at, updated_at, order_items(id, product_id, design_id, quantity, unit_price, discount_percent, line_total, configuration, product_snapshot)"
    )
    .eq("id", id);

  if (profile?.role !== "admin") {
    query = query.eq("user_id", user.id);
  }

  const { data: order, error } = await query.maybeSingle();

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Unable to load order details." },
      { status: 500 }
    );
  }

  if (!order) {
    return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, order });
}

/**
 * PATCH /api/orders/[id]
 * Server-validated order status update via SECURITY DEFINER RPC `admin_update_order_status`.
 * Strictly blocks non-admin customers and enforces the Proof Approval Gate.
 */
export async function PATCH(request, { params }) {
  const { error: authError, profile, supabase } = await requireApiUser();
  if (authError) return authError;

  if (profile?.role !== "admin") {
    return NextResponse.json(
      { ok: false, error: "Customers cannot modify order status." },
      { status: 403 }
    );
  }

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const nextStatus = typeof body?.status === "string" ? body.status.trim() : "";
  if (!isValidStatusTransition(nextStatus, nextStatus)) {
    return NextResponse.json(
      { ok: false, error: "Please select a valid pipeline status." },
      { status: 400 }
    );
  }

  const { data: updated, error: rpcError } = await supabase.rpc("admin_update_order_status", {
    p_order_id: id,
    p_next_status: nextStatus,
  });

  if (rpcError) {
    const code = rpcError.code || "";
    const status = code === "42501" ? 403 : code === "P0002" ? 404 : code === "22023" ? 400 : 500;
    return NextResponse.json(
      {
        ok: false,
        error:
          status === 500
            ? "Unable to update order status. Please verify Phase 7 migration (05_phase7_proofs.sql) is applied."
            : rpcError.message,
      },
      { status }
    );
  }

  return NextResponse.json({ ok: true, order: updated });
}
