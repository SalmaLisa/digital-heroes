/**
 * Reads and normalizes the public Supabase environment configuration.
 *
 * Note: Next.js inlines `process.env.NEXT_PUBLIC_*` only when accessed statically
 * by exact property name (never via dynamic `process.env[key]`).
 *
 * Defensive URL normalization:
 * If someone copies the Data API URL (e.g. `https://xyz.supabase.co/rest/v1/`)
 * instead of the project base URL (`https://xyz.supabase.co`), stripping the
 * extra path prevents Auth requests from hitting `/rest/v1/auth/v1/...`.
 */
export function getSupabaseConfig() {
  const rawUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();

  if (!rawUrl || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY environment variables."
    );
  }

  let supabaseUrl = rawUrl.replace(/\/+$/, "");

  try {
    const parsed = new URL(supabaseUrl);
    if (
      parsed.pathname.startsWith("/rest/") ||
      parsed.pathname.startsWith("/auth/") ||
      parsed.pathname.startsWith("/storage/")
    ) {
      supabaseUrl = parsed.origin;
    }
  } catch {
    // Keep trimmed value if URL constructor fails
  }

  return { supabaseUrl, anonKey };
}
