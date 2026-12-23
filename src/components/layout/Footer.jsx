import Link from "next/link";
import { Printer } from "lucide-react";
import { COMMERCE_CONFIG, SITE_CONFIG, getTaxInclusiveLabel } from "@/lib/config";
import { PRODUCT_DIVISIONS } from "@/lib/products";

export default function Footer() {
  return (
    <footer className="border-t border-white/10 bg-navy text-cream">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
          {/* Brand Column */}
          <div className="space-y-4">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-forest text-cream">
                <Printer className="h-4 w-4 text-accent" />
              </span>
              <span className="font-heading text-xl font-bold tracking-tight text-cream">
                digital<span className="text-accent">.</span> heroes
              </span>
            </Link>
            <p className="max-w-xs text-sm leading-relaxed text-cream/70">
              Six specialized print divisions under one roof. Parameter-driven
              pricing, constrained artwork editing, versioned proofs, and automated
              production files.
            </p>
            <p className="font-mono text-xs text-sage">
              {COMMERCE_CONFIG.currencyCode} ({COMMERCE_CONFIG.currencySymbol}) · Prices shown{" "}
              {getTaxInclusiveLabel()}
            </p>
          </div>

          {/* Divisions */}
          <div>
            <h3 className="mb-4 font-mono text-xs font-medium tracking-[0.16em] text-cream/50 uppercase">
              Print Divisions
            </h3>
            <ul className="space-y-2.5 text-sm">
              {PRODUCT_DIVISIONS.map((division) => (
                <li key={division.id}>
                  <Link
                    href={`/products/${division.slug}`}
                    className="text-cream/75 transition-colors hover:text-accent"
                  >
                    {division.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Platform */}
          <div>
            <h3 className="mb-4 font-mono text-xs font-medium tracking-[0.16em] text-cream/50 uppercase">
              Platform
            </h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <Link href="/products" className="text-cream/75 transition-colors hover:text-accent">
                  Product Catalogue
                </Link>
              </li>
              <li>
                <Link href="/designer" className="text-cream/75 transition-colors hover:text-accent">
                  Artwork Designer
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="text-cream/75 transition-colors hover:text-accent">
                  Customer Dashboard
                </Link>
              </li>
              <li>
                <Link href="/admin" className="text-cream/75 transition-colors hover:text-accent">
                  Production Console
                </Link>
              </li>
            </ul>
          </div>

          {/* Account & Contact */}
          <div>
            <h3 className="mb-4 font-mono text-xs font-medium tracking-[0.16em] text-cream/50 uppercase">
              Orders & Support
            </h3>
            <ul className="space-y-2.5 text-sm text-cream/75">
              <li>{SITE_CONFIG.supportEmail}</li>
              <li>Location: {SITE_CONFIG.location}</li>
              <li className="pt-2">
                <Link
                  href="/register"
                  className="inline-flex rounded-md border border-cream/20 px-3.5 py-2 text-xs font-medium text-cream transition-colors hover:border-accent hover:text-accent"
                >
                  Create Customer Account
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-white/10 pt-6 text-xs text-cream/50 sm:flex-row sm:items-center">
          <p>
            © {SITE_CONFIG.copyrightYear} {SITE_CONFIG.name}. All rights reserved.
          </p>
          <p className="font-mono">
            Tax note: {Math.round(COMMERCE_CONFIG.taxRate * 100)}% {COMMERCE_CONFIG.taxLabel}{" "}
            applied by default (configurable in src/lib/config.js).
          </p>
        </div>
      </div>
    </footer>
  );
}
