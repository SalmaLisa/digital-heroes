"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Lock, Mail } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getDefaultRouteForRole, sanitizeNextPath } from "@/lib/redirects";

export default function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawNext = searchParams.get("next");
  const callbackError = searchParams.get("error");
  const confirmed = searchParams.get("confirmed") === "1";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState(
    callbackError === "auth_callback_failed"
      ? "Email confirmation link is invalid or has expired. Please try signing in or registering again."
      : ""
  );
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage("");
    setIsLoading(true);

    try {
      const supabase = createClient();

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMessage(error.message || "Invalid email or password.");
        setIsLoading(false);
        return;
      }

      // Fetch the user's role from `profiles` so we route admins and customers accurately.
      let role = "customer";
      if (data?.user?.id) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", data.user.id)
          .maybeSingle();

        role = profile?.role || "customer";
      }

      const defaultRoute = getDefaultRouteForRole(role);
      let destination = sanitizeNextPath(rawNext, defaultRoute);

      // Prevent non-admin users from being bounced to /admin even via ?next=/admin
      if (role !== "admin" && (destination === "/admin" || destination.startsWith("/admin/"))) {
        destination = defaultRoute;
      }

      window.dispatchEvent(new Event("dh-auth-changed"));
      router.replace(destination);
      router.refresh();
    } catch {
      setErrorMessage("Unable to sign in right now. Please try again.");
      setIsLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {confirmed && (
        <div className="flex items-start gap-2.5 rounded-lg border border-sage/40 bg-sage-soft/70 p-3.5 text-sm text-forest">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sage" />
          <span>Your email is confirmed. You can now sign in to your account.</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3.5 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div>
        <label htmlFor="email" className="block font-mono text-xs font-medium text-navy uppercase">
          Email Address
        </label>
        <div className="relative mt-1.5">
          <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="w-full rounded-md border border-cream-dark bg-cream/60 py-2.5 pr-3.5 pl-10 text-sm text-ink placeholder:text-muted/60 focus:border-navy focus:bg-paper focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="password" className="block font-mono text-xs font-medium text-navy uppercase">
          Password
        </label>
        <div className="relative mt-1.5">
          <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full rounded-md border border-cream-dark bg-cream/60 py-2.5 pr-3.5 pl-10 text-sm text-ink placeholder:text-muted/60 focus:border-navy focus:bg-paper focus:outline-none"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={isLoading}
        className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Signing in...
          </>
        ) : (
          "Sign In"
        )}
      </button>

      <p className="text-center text-sm text-muted">
        New to Digital Heroes?{" "}
        <Link href="/register" className="font-semibold text-navy hover:text-accent">
          Create a customer account
        </Link>
      </p>
    </form>
  );
}
