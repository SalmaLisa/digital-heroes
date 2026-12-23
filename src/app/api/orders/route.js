import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { calculateOrderPricingFromItems, FORBIDDEN_PRICE_KEYS } from "@/lib/pricing";
import {
  checkOrderRateLimit,
  FORBIDDEN_ORDER_FIELDS,
  validateAndSanitizeCheckoutPayload,
} from "@/lib/orders";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function findForbiddenKey(obj, forbiddenList) {
  if (!obj || typeof obj !== "object") return null;
  return forbiddenList.find((key) => key in obj) || null;
}

/**
 * GET /api/orders
 * Lists orders belonging exclusively to the authenticated customer.
 */
export async function GET() {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const { data: orders, error } = await supabase
    .from("orders")
    .select(
      "id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, created_at, order_items(id, quantity, unit_price, line_total, configuration, product_snapshot)"
    )
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { ok: false, error: "Unable to load your orders right now." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, orders: orders || [] });
}

/**
 * POST /api/orders
 * Creates a new order atomically for the authenticated customer.
 *
 * Security controls:
 *  - Requires authenticated session via `supabase.auth.getUser()`.
 *  - Rejects any client-supplied userId, totals, discounts, GST, or status overrides.
 *  - Verifies every referenced `designId` belongs to `user.id`.
 *  - Recalculates all prices server-side with `calculateOrderPricingFromItems()`.
 *  - Calls atomic PostgreSQL RPC `create_customer_order(...)` (SECURITY DEFINER)
 *    which re-verifies `auth.uid()`, prices, design ownership, and idempotency key.
 */
export async function POST(request) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  const rateCheck = checkOrderRateLimit(user.id);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Too many order attempts. Please wait ${rateCheck.retryAfterSeconds} seconds and try again.`,
      },
      { status: 429 }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON request body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  // Reject manipulated price/status/user fields at top level
  const forbiddenRoot = findForbiddenKey(body, [
    ...FORBIDDEN_PRICE_KEYS,
    ...FORBIDDEN_ORDER_FIELDS,
  ]);
  if (forbiddenRoot) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Client-supplied price, status, or user identity fields are not permitted.",
      },
      { status: 400 }
    );
  }

  if (!Array.isArray(body.items) || body.items.length < 1) {
    return NextResponse.json(
      { ok: false, error: "Your order must contain at least one configured item." },
      { status: 400 }
    );
  }

  for (const item of body.items) {
    const forbiddenItem = findForbiddenKey(item, FORBIDDEN_PRICE_KEYS);
    if (forbiddenItem) {
      return NextResponse.json(
        {
          ok: false,
          error: "Client-supplied item pricing fields are not permitted.",
        },
        { status: 400 }
      );
    }
  }

  const checkoutValidation = validateAndSanitizeCheckoutPayload(body);
  if (!checkoutValidation.ok) {
    return NextResponse.json(
      { ok: false, error: checkoutValidation.error },
      { status: 400 }
    );
  }

  // Verify any referenced saved designs belong to this authenticated customer
  const designIds = [
    ...new Set(
      body.items
        .map((item) => (typeof item?.designId === "string" ? item.designId.trim() : ""))
        .filter(Boolean)
    ),
  ];

  for (const designId of designIds) {
    if (!UUID_REGEX.test(designId)) {
      return NextResponse.json(
        { ok: false, error: "Invalid saved design reference." },
        { status: 400 }
      );
    }
  }

  if (designIds.length > 0) {
    const { data: ownedDesigns, error: designCheckError } = await supabase
      .from("designs")
      .select("id, user_id")
      .in("id", designIds)
      .eq("user_id", user.id);

    if (designCheckError) {
      return NextResponse.json(
        { ok: false, error: "Unable to verify attached artwork designs." },
        { status: 500 }
      );
    }

    if (!ownedDesigns || ownedDesigns.length !== designIds.length) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "One or more referenced designs were not found or do not belong to your account.",
        },
        { status: 403 }
      );
    }
  }

  // Server-side authoritative pricing & input validation
  const pricingResult = await calculateOrderPricingFromItems(body.items);
  if (!pricingResult.ok) {
    return NextResponse.json(
      { ok: false, error: pricingResult.error },
      { status: pricingResult.status || 400 }
    );
  }

  const rpcItems = pricingResult.items.map((item) => ({
    productId: item.pricing.configuration.productId,
    slug: item.pricing.configuration.slug,
    widthMm: item.pricing.configuration.widthMm,
    heightMm: item.pricing.configuration.heightMm,
    material: item.pricing.configuration.material,
    orientation: item.pricing.configuration.orientation,
    quantity: item.pricing.configuration.quantity,
    designId: item.designId,
  }));

  const { data: rpcResult, error: rpcError } = await supabase.rpc("create_customer_order", {
    p_items: rpcItems,
    p_shipping_address: checkoutValidation.shippingAddress,
    p_notes: checkoutValidation.notes || null,
    p_idempotency_key: checkoutValidation.idempotencyKey,
  });

  if (rpcError) {
    const code = rpcError.code || "";
    if (code === "23505") {
      return NextResponse.json(
        {
          ok: false,
          error:
            rpcError.message ||
            "Idempotency key has already been used for a different order request.",
        },
        { status: 409 }
      );
    }

    if (code === "42501" || code === "22023" || code === "P0002") {
      return NextResponse.json(
        { ok: false, error: rpcError.message || "Order validation failed." },
        { status: code === "42501" ? 403 : code === "P0002" ? 404 : 400 }
      );
    }

    return NextResponse.json(
      {
        ok: false,
        error:
          "Unable to create order right now. Please ensure Phase 6 database migration (04_phase6_orders.sql) has been applied.",
      },
      { status: 500 }
    );
  }

  const orderId = rpcResult?.order_id;
  if (!orderId) {
    return NextResponse.json(
      { ok: false, error: "Order could not be confirmed." },
      { status: 500 }
    );
  }

  // Read back created order using the customer's RLS-enforced session
  const { data: createdOrder } = await supabase
    .from("orders")
    .select(
      "id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, shipping_address, notes, created_at, order_items(id, product_id, design_id, quantity, unit_price, discount_percent, line_total, configuration, product_snapshot)"
    )
    .eq("id", orderId)
    .eq("user_id", user.id)
    .maybeSingle();

  return NextResponse.json(
    {
      ok: true,
      alreadyExisted: Boolean(rpcResult?.already_existed),
      order: createdOrder || {
        id: orderId,
        order_number: rpcResult.order_number,
        total_amount: rpcResult.total_amount,
        status: rpcResult.status,
        payment_status: rpcResult.payment_status,
      },
    },
    { status: rpcResult?.already_existed ? 200 : 201 }
  );
}
