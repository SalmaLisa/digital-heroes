import { NextResponse } from "next/server";
import { calculateOrderPricingFromItems, FORBIDDEN_PRICE_KEYS } from "@/lib/pricing";

/**
 * POST /api/cart/quote
 *
 * Server-authoritative multi-item cart quote endpoint.
 * Validates all cart configurations against Supabase `products` & `pricing_rules`
 * and rejects any client-supplied price, discount, or GST overrides.
 */
export async function POST(request) {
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

  const tamperedRootKey = FORBIDDEN_PRICE_KEYS.find((key) => key in body);
  if (tamperedRootKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Client-supplied price, discount, or tax fields are not accepted. Pricing is computed exclusively on the server.",
      },
      { status: 400 }
    );
  }

  const items = body.items;
  if (!Array.isArray(items)) {
    return NextResponse.json(
      { ok: false, error: "Cart items must be provided as an array." },
      { status: 400 }
    );
  }

  for (const item of items) {
    if (item && typeof item === "object") {
      const tamperedItemKey = FORBIDDEN_PRICE_KEYS.find((key) => key in item);
      if (tamperedItemKey) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Client-supplied item pricing fields are not accepted. Pricing is computed exclusively on the server.",
          },
          { status: 400 }
        );
      }
    }
  }

  const result = await calculateOrderPricingFromItems(items);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status || 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    items: result.items,
    summary: result.summary,
  });
}
