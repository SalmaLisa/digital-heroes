"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Lock, Mail, User } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function RegisterForm() {
  const router = useRouter();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [confirmationEmail, setConfirmationEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage("");

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length < 2) {
      setErrorMessage("Please enter your full name (at least 2 characters).");
      return;
    }

    if (password.length < 8) {
      setErrorMessage("Password must be at least 8 characters long.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    setIsLoading(true);

    try {
      const supabase = createClient();

      // Security: Never pass a `role` field from the frontend.
      // Our database trigger (`handle_new_user`) always enforces `role = 'customer'`.
      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: {
            full_name: trimmedName,
          },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/dashboard`,
        },
      });

      if (error) {
        setErrorMessage(error.message || "Could not create your account.");
        setIsLoading(false);
        return;
      }

      // Case 1: Supabase requires email verification -> `session` is null
      if (!data.session) {
        setConfirmationEmail(trimmedEmail);
        setIsLoading(false);
        return;
      }

      // Case 2: Email verification is disabled -> user is signed in immediately
      window.dispatchEvent(new Event("dh-auth-changed"));
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setErrorMessage("Unable to complete registration right now. Please try again.");
      setIsLoading(false);
    }
  }

  if (confirmationEmail) {
    return (
      <div className="space-y-4 rounded-lg border border-sage/40 bg-sage-soft/70 p-5 text-sm text-forest">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-sage" />
          <div className="space-y-2">
            <h2 className="font-heading text-base font-bold text-navy">
              Check your inbox to confirm your email
            </h2>
            <p className="leading-relaxed">
              We sent a verification link to{" "}
              <span className="font-mono font-semibold text-navy">{confirmationEmail}</span>.
              Click the link in that email to activate your customer account and sign in.
            </p>
          </div>
        </div>
        <div className="pt-2">
          <Link
            href="/login"
            className="inline-flex items-center justify-center rounded-md bg-navy px-4 py-2 text-xs font-semibold text-cream hover:bg-navy-soft"
          >
            Go to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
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
        <label htmlFor="fullName" className="block font-mono text-xs font-medium text-navy uppercase">
          Full Name
        </label>
        <div className="relative mt-1.5">
          <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            id="fullName"
            name="fullName"
            type="text"
            autoComplete="name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Aarav Sharma"
            className="w-full rounded-md border border-cream-dark bg-cream/60 py-2.5 pr-3.5 pl-10 text-sm text-ink placeholder:text-muted/60 focus:border-navy focus:bg-paper focus:outline-none"
          />
        </div>
      </div>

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
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            className="w-full rounded-md border border-cream-dark bg-cream/60 py-2.5 pr-3.5 pl-10 text-sm text-ink placeholder:text-muted/60 focus:border-navy focus:bg-paper focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="confirmPassword"
          className="block font-mono text-xs font-medium text-navy uppercase"
        >
          Confirm Password
        </label>
        <div className="relative mt-1.5">
          <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter password"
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
            Creating account...
          </>
        ) : (
          "Create Customer Account"
        )}
      </button>

      <p className="text-center text-sm text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-navy hover:text-accent">
          Sign in
        </Link>
      </p>
    </form>
  );
}
