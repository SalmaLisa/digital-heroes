import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { buildReorderItemsFromOrder } from "@/lib/reorder";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /api/orders/[id]/reorder
 *
 * Prepares validated cart configurations from a customer's past order without
 * reusing historical prices or automatically placing a new order.
 */
export async function POST(_request, { params }) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    return NextResponse.json({ ok: false, error: "Invalid order ID." }, { status: 400 });
  }

  // Strictly enforce ownership of the source order
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select(
      "id, user_id, order_number, order_items(id, product_id, design_id, quantity, configuration, product_snapshot)"
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json(
      { ok: false, error: "Unable to verify source order for reorder." },
      { status: 500 }
    );
  }

  if (!order) {
    return NextResponse.json({ ok: false, error: "Order not found." }, { status: 404 });
  }

  const orderItems = Array.isArray(order.order_items) ? order.order_items : [];
  if (orderItems.length === 0) {
    return NextResponse.json(
      { ok: false, error: "This order has no line items available to reorder." },
      { status: 400 }
    );
  }

  const productIds = [
    ...new Set(orderItems.map((i) => i.product_id).filter(Boolean)),
  ];
  const designIds = [
    ...new Set(orderItems.map((i) => i.design_id).filter(Boolean)),
  ];

  const [productsRes, designsRes] = await Promise.all([
    productIds.length > 0
      ? supabase
          .from("products")
          .select(
            "id, slug, name, is_active, default_width_mm, default_height_mm, min_width_mm, max_width_mm, min_height_mm, max_height_mm, materials, orientations"
          )
          .in("id", productIds)
          .eq("is_active", true)
      : Promise.resolve({ data: [], error: null }),
    designIds.length > 0
      ? supabase
          .from("designs")
          .select("id, user_id, name")
          .in("id", designIds)
          .eq("user_id", user.id)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (productsRes.error || designsRes.error) {
    return NextResponse.json(
      { ok: false, error: "Unable to verify current product availability or saved designs." },
      { status: 500 }
    );
  }

  const activeProductsById = Object.fromEntries(
    (productsRes.data || []).map((p) => [p.id, p])
  );
  const ownedDesignsById = Object.fromEntries(
    (designsRes.data || []).map((d) => [d.id, d])
  );

  const { items, warnings } = buildReorderItemsFromOrder({
    orderItems,
    activeProductsById,
    ownedDesignsById,
  });

  if (items.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          warnings[0] ||
          "None of the products from this order are currently active for reordering.",
        warnings,
      },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    sourceOrderId: order.id,
    sourceOrderNumber: order.order_number,
    items,
    warnings,
  });
}
