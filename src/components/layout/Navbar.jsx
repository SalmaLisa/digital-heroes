"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Menu, Printer, ShieldCheck, ShoppingBag, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import SignOutButton from "@/components/auth/SignOutButton";
import { useCart } from "@/components/cart/CartProvider";

const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/products", label: "Products" },
  { href: "/designer", label: "Designer" },
  { href: "/#how-it-works", label: "How It Works" },
  { href: "/#featured-work", label: "Work" },
];

export default function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [authUser, setAuthUser] = useState(null);
  const { itemCount } = useCart();

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function syncUser() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!active) return;

        if (!user) {
          setAuthUser(null);
          return;
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("role, full_name")
          .eq("id", user.id)
          .maybeSingle();

        if (!active) return;

        setAuthUser({
          id: user.id,
          email: user.email,
          role: profile?.role || "customer",
          fullName: profile?.full_name || "",
        });
      } catch {
        if (active) {
          setAuthUser(null);
        }
      }
    }

    void syncUser();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void syncUser();
    });

    const handleAuthChanged = () => {
      void syncUser();
    };
    window.addEventListener("dh-auth-changed", handleAuthChanged);

    return () => {
      active = false;
      subscription.unsubscribe();
      window.removeEventListener("dh-auth-changed", handleAuthChanged);
    };
  }, [pathname]);

  const accountHref = authUser?.role === "admin" ? "/admin" : "/dashboard";
  const accountLabel = authUser?.role === "admin" ? "Admin Console" : "Dashboard";

  return (
    <header className="sticky top-0 z-40 border-b border-cream-dark bg-cream/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        {/* Brand Wordmark */}
        <Link
          href="/"
          className="flex items-center gap-2.5 text-navy transition-opacity hover:opacity-85"
          onClick={() => setMobileOpen(false)}
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy text-cream">
            <Printer className="h-4 w-4 text-accent" />
          </span>
          <div className="flex flex-col leading-none">
            <span className="font-heading text-lg font-bold tracking-tight">
              digital<span className="text-accent">.</span>
            </span>
            <span className="font-mono text-[10px] tracking-[0.18em] text-muted uppercase">
              heroes print
            </span>
          </div>
        </Link>

        {/* Desktop Navigation */}
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === "/"
                ? pathname === "/"
                : !link.href.startsWith("/#") && pathname.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className={`rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-navy/5 text-navy"
                    : "text-muted hover:bg-navy/5 hover:text-navy"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>

        {/* Desktop Actions */}
        <div className="hidden items-center gap-2.5 md:flex">
          <Link
            href="/checkout"
            prefetch={false}
            className="relative inline-flex items-center gap-1.5 rounded-md border border-cream-dark bg-paper px-3 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/35"
            aria-label={`Order cart with ${itemCount} items`}
          >
            <ShoppingBag className="h-4 w-4 text-accent" />
            <span>Order</span>
            {itemCount > 0 && (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] font-bold text-white">
                {itemCount}
              </span>
            )}
          </Link>
          {authUser ? (
            <>
              <Link
                href={accountHref}
                className="inline-flex items-center gap-1.5 rounded-md border border-navy/15 bg-paper px-3 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/35"
              >
                {authUser.role === "admin" ? (
                  <ShieldCheck className="h-4 w-4 text-accent" />
                ) : (
                  <LayoutDashboard className="h-4 w-4 text-sage" />
                )}
                <span>{accountLabel}</span>
              </Link>
              <SignOutButton
                onSignedOut={() => setAuthUser(null)}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-muted transition-colors hover:bg-navy/5 hover:text-navy"
              />
            </>
          ) : (
            <Link
              href="/login"
              className="rounded-md px-3.5 py-2 text-sm font-medium text-navy transition-colors hover:bg-navy/5"
            >
              Log in
            </Link>
          )}
          <Link
            href="/products"
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            Configure Print
          </Link>
        </div>

        {/* Mobile Menu Toggle */}
        <button
          type="button"
          className="inline-flex items-center justify-center rounded-md border border-cream-dark bg-paper p-2 text-navy md:hidden"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="border-t border-cream-dark bg-paper px-4 py-4 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2.5 text-sm font-medium text-ink hover:bg-cream"
              >
                {link.label}
              </Link>
            ))}
            <div className="mt-3 flex flex-col gap-2 border-t border-cream-dark pt-3">
              <Link
                href="/checkout"
                prefetch={false}
                onClick={() => setMobileOpen(false)}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-cream-dark bg-cream px-3 py-2.5 text-sm font-medium text-navy"
              >
                <ShoppingBag className="h-4 w-4 text-accent" />
                <span>Order Cart ({itemCount})</span>
              </Link>
              {authUser ? (
                <>
                  <Link
                    href={accountHref}
                    onClick={() => setMobileOpen(false)}
                    className="rounded-md border border-navy/20 px-3 py-2.5 text-center text-sm font-medium text-navy"
                  >
                    {accountLabel}
                  </Link>
                  <SignOutButton
                    onSignedOut={() => {
                      setAuthUser(null);
                      setMobileOpen(false);
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-cream-dark bg-cream px-3 py-2.5 text-sm font-medium text-navy"
                  />
                </>
              ) : (
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className="rounded-md border border-navy/20 px-3 py-2.5 text-center text-sm font-medium text-navy"
                >
                  Log in
                </Link>
              )}
              <Link
                href="/products"
                onClick={() => setMobileOpen(false)}
                className="rounded-md bg-accent px-3 py-2.5 text-center text-sm font-semibold text-white hover:bg-accent-hover"
              >
                Configure Print
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
