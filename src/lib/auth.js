import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/redirects";

/**
 * Reads the currently authenticated user AND their `profiles` record on the server.
 *
 * Security note (interview talking point):
 * Always call `supabase.auth.getUser()` rather than `getSession()` on the server.
 * `getSession()` only reads the cookie payload locally without re-verifying the JWT
 * against Supabase Auth, whereas `getUser()` validates the token with the Auth server.
 */
export async function getCurrentUser() {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { user: null, profile: null, profileError: null, supabase };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, email, role, company_name, phone, shipping_address, created_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error("[auth] Failed to query customer profile:", {
      code: profileError.code || null,
      message: profileError.message || "Unknown profile query error",
    });
    return {
      user,
      profile: null,
      profileError: "Unable to load saved profile details.",
      supabase,
    };
  }

  return { user, profile, profileError: null, supabase };
}

/**
 * Protects Server Components that require any signed-in user (customer or admin).
 * Redirects unauthenticated visitors to `/login` with a validated `next` path.
 */
export async function requireUser(nextPath = "/dashboard") {
  const { user, profile, profileError, supabase } = await getCurrentUser();

  if (!user) {
    const safeNext = sanitizeNextPath(nextPath, "/dashboard");
    redirect(`/login?next=${encodeURIComponent(safeNext)}`);
  }

  return { user, profile, profileError, supabase };
}

/**
 * Protects Server Components that require an administrator (`profiles.role === 'admin'`).
 * - Unauthenticated visitors -> `/login?next=/admin`
 * - Non-admin customers      -> `/dashboard`
 */
export async function requireAdmin(nextPath = "/admin") {
  const { user, profile, supabase } = await getCurrentUser();

  if (!user) {
    const safeNext = sanitizeNextPath(nextPath, "/admin");
    redirect(`/login?next=${encodeURIComponent(safeNext)}`);
  }

  if (profile?.role !== "admin") {
    redirect("/dashboard");
  }

  return { user, profile, supabase };
}

/**
 * Protects API Route Handlers that require a signed-in user.
 * Returns `{ error: NextResponse }` when unauthorized so callers can `if (error) return error;`.
 */
export async function requireApiUser() {
  const { user, profile, profileError, supabase } = await getCurrentUser();

  if (!user) {
    return {
      error: NextResponse.json({ error: "Authentication required." }, { status: 401 }),
      user: null,
      profile: null,
      profileError: null,
      supabase,
    };
  }

  return { error: null, user, profile, profileError, supabase };
}

/**
 * Protects API Route Handlers that require an administrator.
 * Returns 401 if not logged in, or 403 if signed in as a non-admin customer.
 */
export async function requireApiAdmin() {
  const { error, user, profile, supabase } = await requireApiUser();

  if (error) {
    return { error, user: null, profile: null, supabase };
  }

  if (profile?.role !== "admin") {
    return {
      error: NextResponse.json({ error: "Administrator access required." }, { status: 403 }),
      user: null,
      profile: null,
      supabase,
    };
  }

  return { error: null, user, profile, supabase };
}
