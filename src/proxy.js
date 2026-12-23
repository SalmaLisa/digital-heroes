import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import { getDefaultRouteForRole } from "@/lib/redirects";
import { getSupabaseConfig } from "@/lib/supabase/config";

/**
 * Copies refreshed Supabase auth cookies onto a redirect response so
 * token refreshes performed during this request are never lost.
 */
function redirectWithCookies(targetUrl, sourceResponse) {
  const redirectResponse = NextResponse.redirect(targetUrl);
  sourceResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  return redirectResponse;
}

/**
 * Next.js 16 Proxy (`src/proxy.js`, replacing legacy `middleware.js`).
 *
 * Responsibilities:
 *  1. Refresh Supabase SSR auth cookies before Server Components render.
 *  2. Provide fast perimeter redirects for `/dashboard`, `/admin`, `/login`, `/register`.
 *
 * Security reminder:
 *  Proxy is NEVER the sole authorization check. Every protected page and API route
 *  performs its own independent server-side `getUser()` + `profiles.role` check.
 */
export async function proxy(request) {
  let supabaseResponse = NextResponse.next({ request });
  const { supabaseUrl, anonKey } = getSupabaseConfig();

  const supabase = createServerClient(supabaseUrl, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          supabaseResponse = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Verify the JWT with Supabase Auth and refresh expired cookies if needed.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isDashboardRoute = pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const isCheckoutRoute = pathname === "/checkout" || pathname.startsWith("/checkout/");
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isAuthPage = pathname === "/login" || pathname === "/register";

  // 1. Block unauthenticated visitors from protected routes
  if (!user && (isDashboardRoute || isCheckoutRoute || isAdminRoute)) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return redirectWithCookies(loginUrl, supabaseResponse);
  }

  // 2. Role-aware perimeter check for /admin and auth pages
  if (user && (isAdminRoute || isAuthPage)) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    const role = profile?.role || "customer";

    if (isAdminRoute && role !== "admin") {
      return redirectWithCookies(new URL("/dashboard", request.url), supabaseResponse);
    }

    if (isAuthPage) {
      return redirectWithCookies(
        new URL(getDefaultRouteForRole(role), request.url),
        supabaseResponse
      );
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    // Run on app & API routes while skipping static build files and public image assets
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
