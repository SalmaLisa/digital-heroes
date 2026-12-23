import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { ORDER_PIPELINE_STAGES } from "@/lib/orders";

/**
 * GET /api/admin/orders
 * Protected administrator order list with optional `status` and search (`q`) filters.
 */
export async function GET(request) {
  const { error: authError, supabase } = await requireApiAdmin();
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const statusFilter = (searchParams.get("status") || "").trim().toLowerCase();
  const searchQuery = (searchParams.get("q") || "").trim().toLowerCase().slice(0, 80);

  let query = supabase
    .from("orders")
    .select(
      "id, user_id, order_number, currency, total_amount, status, payment_status, created_at, profiles!orders_user_id_fkey(id, full_name, email, company_name), order_items(id, quantity), proofs(id, version, status, created_at), production_jobs(id, production_status, files_unlocked)"
    )
    .order("created_at", { ascending: false })
    .limit(100);

  if (statusFilter && ORDER_PIPELINE_STAGES.includes(statusFilter)) {
    query = query.eq("status", statusFilter);
  }

  const { data: orders, error } = await query;

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Unable to load administrator orders right now." },
      { status: 500 }
    );
  }

  let filtered = orders || [];
  if (searchQuery) {
    filtered = filtered.filter((order) => {
      const orderNum = (order.order_number || "").toLowerCase();
      const customerName = (order.profiles?.full_name || "").toLowerCase();
      const customerEmail = (order.profiles?.email || "").toLowerCase();
      const company = (order.profiles?.company_name || "").toLowerCase();
      return (
        orderNum.includes(searchQuery) ||
        customerName.includes(searchQuery) ||
        customerEmail.includes(searchQuery) ||
        company.includes(searchQuery)
      );
    });
  }

  return NextResponse.json({ ok: true, orders: filtered });
}
