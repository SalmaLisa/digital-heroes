import Link from "next/link";
import { ArrowRight } from "lucide-react";

export default function CtaSection() {
  return (
    <section className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8 lg:pb-20">
      <div className="overflow-hidden rounded-2xl bg-forest px-6 py-12 text-cream sm:px-10 lg:flex lg:items-center lg:justify-between lg:px-14 lg:py-14">
        <div className="max-w-xl">
          <p className="font-mono text-xs tracking-[0.16em] text-sage-soft/80 uppercase">
            Ready to print?
          </p>
          <h2 className="font-heading mt-2 text-3xl font-bold text-cream sm:text-4xl">
            Price your job in seconds — no quote forms, no waiting.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-cream/75 sm:text-base">
            Select a product division, customize your dimensions and material, and save
            your artwork for one-click repeat orders.
          </p>
        </div>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row lg:mt-0 lg:shrink-0">
          <Link
            href="/products"
            className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-hover"
          >
            Start Configuring
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/register"
            className="inline-flex items-center justify-center rounded-md border border-cream/25 px-6 py-3 text-sm font-medium text-cream transition-colors hover:bg-white/10"
          >
            Create Account
          </Link>
        </div>
      </div>
    </section>
  );
}
