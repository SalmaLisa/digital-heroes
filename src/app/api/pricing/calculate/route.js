import { NextResponse } from "next/server";
import { calculateAuthoritativePrice } from "@/lib/pricing";

/**
 * POST /api/pricing/calculate
 *
 * Server-authoritative pricing calculator endpoint.
 * - Accepts configuration inputs (`productId` or `slug`, `widthMm`, `heightMm`,
 *   `material`, `orientation`, `quantity`).
 * - Intentionally ignores any price, discount, tax, or total fields sent by
 *   the client — everything is computed from Supabase `products` & `pricing_rules`.
 */
export async function POST(request) {
  let body;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  // Reject any attempt to pass client-controlled pricing/discount/tax overrides
  const FORBIDDEN_PRICE_KEYS = [
    "price",
    "basePrice",
    "base_price",
    "unitPrice",
    "unit_price",
    "total",
    "totalAmount",
    "total_amount",
    "finalTotal",
    "subtotal",
    "discount",
    "discountPercent",
    "discount_percent",
    "gst",
    "gstAmount",
    "taxRate",
    "tax_rate",
  ];

  const tamperedKey = FORBIDDEN_PRICE_KEYS.find((key) => key in body);
  if (tamperedKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Client-supplied price, discount, or tax fields are not accepted. Pricing is computed exclusively on the server.",
      },
      { status: 400 }
    );
  }

  // Only destructure allowed configuration inputs — never trust client prices/totals.
  const { productId, slug, widthMm, heightMm, material, orientation, quantity } = body;

  const result = await calculateAuthoritativePrice({
    productId,
    slug,
    widthMm,
    heightMm,
    material,
    orientation,
    quantity,
  });

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: result.status || 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    pricing: result.pricing,
  });
}
