/**
 * Safe redirect helpers to prevent Open Redirect vulnerabilities.
 *
 * Why this matters:
 * Login and auth callback routes accept a `?next=...` query parameter so users
 * can return to the page they originally tried to visit (e.g. `/dashboard`).
 * Without validation, an attacker could craft `/login?next=https://evil.com`
 * or `/login?next=//evil.com` and trick a user after sign-in.
 */

/**
 * Validates that a redirect target is a safe, relative internal path.
 * Rejects protocol-relative URLs (`//...`), external URLs (`https://...`),
 * backslashes (`/\...`), and control characters.
 */
export function sanitizeNextPath(rawPath, fallback = "/dashboard") {
  if (typeof rawPath !== "string") {
    return fallback;
  }

  const trimmed = rawPath.trim();

  // Must start with a single forward slash and never contain backslashes
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }

  // Reject ASCII control characters or newlines
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return fallback;
  }

  try {
    // Parse against a dummy same-origin base; if host changes, reject it.
    const parsed = new URL(trimmed, "http://localhost");
    if (parsed.origin !== "http://localhost") {
      return fallback;
    }

    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;

    // Avoid redirect loops back onto auth pages
    if (normalized === "/login" || normalized.startsWith("/login?") || normalized === "/register") {
      return fallback;
    }

    return normalized;
  } catch {
    return fallback;
  }
}

/**
 * Returns the default landing route for a given user role.
 */
export function getDefaultRouteForRole(role) {
  return role === "admin" ? "/admin" : "/dashboard";
}
