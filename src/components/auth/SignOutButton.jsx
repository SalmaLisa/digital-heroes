"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut } from "lucide-react";

/**
 * Reusable client button that signs out via our POST-only `/api/auth/logout`
 * route, notifies the Navbar to clear its cached user state, and redirects to `/login`.
 */
export default function SignOutButton({ className = "", onSignedOut }) {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);

  async function handleLogout() {
    setIsLoading(true);

    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
    } finally {
      window.dispatchEvent(new Event("dh-auth-changed"));
      if (onSignedOut) {
        onSignedOut();
      }
      router.replace("/login");
      router.refresh();
      setIsLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={isLoading}
      className={
        className ||
        "inline-flex items-center justify-center gap-1.5 rounded-md border border-navy/20 bg-paper px-3.5 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/40 hover:bg-cream disabled:opacity-60"
      }
    >
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <LogOut className="h-4 w-4" />
      )}
      <span>{isLoading ? "Signing out..." : "Sign out"}</span>
    </button>
  );
}
