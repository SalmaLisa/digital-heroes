import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * POST-only logout Route Handler.
 *
 * Security notes:
 *  - Only POST is exported (GET requests automatically receive HTTP 405) so a
 *    stray `<img>` tag or prefetch link cannot log a user out via CSRF.
 *  - Calls `supabase.auth.signOut()` on the server, which invalidates the
 *    session and instructs the SSR cookie adapter to clear auth cookies.
 */
export async function POST(request) {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();

  if (error) {
    return NextResponse.json(
      { error: error.message || "Failed to sign out." },
      { status: 500 }
    );
  }

  const acceptHeader = request.headers.get("accept") || "";
  if (acceptHeader.includes("text/html")) {
    return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  }

  return NextResponse.json({ ok: true, redirectTo: "/login" });
}
