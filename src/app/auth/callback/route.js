import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getDefaultRouteForRole, sanitizeNextPath } from "@/lib/redirects";

/**
 * Auth callback handler for Supabase email confirmation and PKCE code exchange.
 *
 * Supports:
 *  - `?code=...` (PKCE OAuth / Magic Link / Email Confirmation code exchange)
 *  - `?token_hash=...&type=...` (Supabase email OTP / signup confirmation template)
 */
export async function GET(request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const rawNext = searchParams.get("next");

  const supabase = await createClient();
  let authSuccess = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    authSuccess = !error;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    authSuccess = !error;
  }

  if (!authSuccess) {
    return NextResponse.redirect(new URL("/login?error=auth_callback_failed", origin));
  }

  // Always verify user identity with getUser() and check role for safe routing.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL("/login?confirmed=1", origin));
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  const role = profile?.role || "customer";
  const defaultRoute = getDefaultRouteForRole(role);
  let safeDestination = sanitizeNextPath(rawNext, defaultRoute);

  if (role !== "admin" && (safeDestination === "/admin" || safeDestination.startsWith("/admin/"))) {
    safeDestination = defaultRoute;
  }

  return NextResponse.redirect(new URL(safeDestination, origin));
}
