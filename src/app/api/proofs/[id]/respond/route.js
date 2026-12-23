import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { FORBIDDEN_ORDER_FIELDS } from "@/lib/orders";
import { FORBIDDEN_PRICE_KEYS } from "@/lib/pricing";
import { validateProofFeedbackInput } from "@/lib/proofs";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /api/proofs/[id]/respond
 *
 * Allows ONLY the owning customer to approve or request changes on the latest
 * pending proof version via `customer_respond_to_proof` SECURITY DEFINER RPC.
 */
export async function POST(request, { params }) {
  const { error: authError, supabase } = await requireApiUser();
  if (authError) return authError;

  const { id: proofId } = await params;
  if (!proofId || !UUID_REGEX.test(proofId)) {
    return NextResponse.json({ ok: false, error: "Invalid proof ID." }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "Request body must be a JSON object." },
      { status: 400 }
    );
  }

  // Reject any attempt to tamper with order pricing, payment status, or protected fields
  const forbiddenKeys = [...FORBIDDEN_PRICE_KEYS, ...FORBIDDEN_ORDER_FIELDS, "userId", "orderId"];
  const tamperedKey = forbiddenKeys.find((key) => key in body);
  if (tamperedKey) {
    return NextResponse.json(
      { ok: false, error: "Unexpected or restricted order fields are not permitted." },
      { status: 400 }
    );
  }

  const decision = typeof body.decision === "string" ? body.decision.trim() : "";
  const feedbackValidation = validateProofFeedbackInput(decision, body.feedback);
  if (!feedbackValidation.ok) {
    return NextResponse.json(
      { ok: false, error: feedbackValidation.error },
      { status: 400 }
    );
  }

  const { data: result, error: rpcError } = await supabase.rpc("customer_respond_to_proof", {
    p_proof_id: proofId,
    p_decision: decision,
    p_feedback: feedbackValidation.feedback || null,
  });

  if (rpcError) {
    const code = rpcError.code || "";
    const status = code === "42501" ? 403 : code === "P0002" ? 404 : code === "22023" ? 400 : 500;
    return NextResponse.json(
      {
        ok: false,
        error:
          status === 500
            ? "Unable to submit proof response. Ensure Phase 7 SQL (05_phase7_proofs.sql) is applied."
            : rpcError.message,
      },
      { status }
    );
  }

  return NextResponse.json({ ok: true, proof: result });
}
