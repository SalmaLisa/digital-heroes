import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { validateProfileUpdatePayload } from "@/lib/profile";

/**
 * GET /api/profile
 * Returns the authenticated customer's own profile record.
 */
export async function GET() {
  const { error: authError, user, profile, profileError } = await requireApiUser();
  if (authError) return authError;

  if (profileError) {
    return NextResponse.json(
      { ok: false, error: profileError },
      {
        status: 500,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      profile: profile || {
        id: user.id,
        email: user.email,
        full_name: "",
        role: "customer",
        company_name: null,
        phone: null,
        shipping_address: {},
      },
    },
    {
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}

/**
 * PATCH /api/profile
 * Updates ONLY allowlisted customer fields (`full_name`, `company_name`, `phone`,
 * `shipping_address`) for the verified `auth.uid()` session.
 *
 * Security:
 *  - Uses `supabase.auth.getUser()` via `requireApiUser()`.
 *  - Enforces strict field allowlist (`role`, `id`, `email` updates are rejected).
 *  - Relies on existing `profiles_update_own_or_admin` RLS + `prevent_role_escalation` trigger.
 */
export async function PATCH(request) {
  const { error: authError, user, supabase } = await requireApiUser();
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON request body." }, { status: 400 });
  }

  const validation = validateProfileUpdatePayload(body);
  if (!validation.ok) {
    return NextResponse.json(
      { ok: false, error: validation.error },
      { status: validation.status || 400 }
    );
  }

  const { data: updated, error: updateError } = await supabase
    .from("profiles")
    .update(validation.updateFields)
    .eq("id", user.id)
    .select("id, full_name, email, role, company_name, phone, shipping_address, updated_at")
    .single();

  if (updateError) {
    const isPerm =
      updateError.code === "42501" ||
      /permission denied|row-level security/i.test(updateError.message || "");
    console.error("[api/profile] update failed:", updateError.code, updateError.message);
    return NextResponse.json(
      {
        ok: false,
        error: isPerm
          ? "Database profile update privilege is restricted. Ask an administrator to verify authenticated UPDATE permission on profile columns."
          : "Unable to save profile changes right now.",
      },
      { status: isPerm ? 403 : 500 }
    );
  }

  return NextResponse.json({ ok: true, profile: updated });
}
