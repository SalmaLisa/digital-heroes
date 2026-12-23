import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { buildInvoiceFilename, buildOrderInvoicePdf } from "@/lib/invoice";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /api/orders/[id]/invoice
 *
 * Generates and downloads a customer PDF invoice strictly from persisted
 * `orders` and `order_items` snapshots using `pdf-lib`.
 *
 * Security:
 *  - Verifies session via `supabase.auth.getUser()`.
 *  - Customers can ONLY download invoices for orders they own (404 otherwise).
 *  - Admins can download invoices for any order.
 *  - Never queries live product pricing or exposes internal production files.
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
      "id, user_id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, shipping_address, created_at, order_items(id, quantity, unit_price, discount_percent, line_total, configuration, product_snapshot)"
    )
    .eq("id", id);

  if (profile?.role !== "admin") {
    query = query.eq("user_id", user.id);
  }

  const { data: order, error } = await query.maybeSingle();

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Unable to load order for invoice generation." },
      { status: 500 }
    );
  }

  if (!order) {
    return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
  }

  try {
    const pdfBytes = await buildOrderInvoicePdf({
      order,
      customerProfile: order.user_id === user.id ? profile : null,
    });
    const filename = buildInvoiceFilename(order);

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(pdfBytes.byteLength),
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("[orders/invoice] PDF generation failed:", err?.message || err);
    return NextResponse.json(
      { ok: false, error: "Unable to generate invoice PDF right now." },
      { status: 500 }
    );
  }
}
