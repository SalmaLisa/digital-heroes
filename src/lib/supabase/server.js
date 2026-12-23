import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseConfig } from "@/lib/supabase/config";

/**
 * Creates a per-request Supabase client for Server Components, Server Actions,
 * and Route Handlers.
 *
 * Important interview notes:
 * 1. Never share one server client across requests — cookies belong to a single
 *    incoming HTTP request.
 * 2. Uses ONLY the public `NEXT_PUBLIC_SUPABASE_ANON_KEY`, so every database query
 *    still runs under Supabase Row Level Security (RLS) for the signed-in user.
 * 3. Next.js 16 makes `cookies()` asynchronous (`await cookies()`).
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { supabaseUrl, anonKey } = getSupabaseConfig();

  return createServerClient(supabaseUrl, anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // `setAll` throws when called inside a Server Component render because
            // HTTP headers are read-only there. That is expected — `src/proxy.js`
            // refreshes auth cookies before rendering begins.
          }
        },
      },
    }
  );
}
