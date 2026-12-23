"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import DivisionArtwork from "@/components/ui/DivisionArtwork";
import { FEATURED_WORK, PRODUCT_DIVISIONS } from "@/lib/products";

const FILTER_OPTIONS = ["All", ...PRODUCT_DIVISIONS.map((d) => d.division)];

export default function FeaturedWork() {
  const [selected, setSelected] = useState("All");

  const visibleItems =
    selected === "All"
      ? FEATURED_WORK
      : FEATURED_WORK.filter((item) => item.division === selected);

  return (
    <section
      id="featured-work"
      className="border-y border-cream-dark bg-paper bg-print-grid py-16 lg:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="font-mono text-xs font-medium tracking-[0.16em] text-accent uppercase">
              § 02 · Featured Production Work
            </p>
            <h2 className="font-heading mt-2 text-3xl font-bold text-navy sm:text-4xl">
              Built for races, brands & workshops.
            </h2>
            <p className="mt-2 max-w-xl text-sm text-muted sm:text-base">
              Sample jobs from across all six divisions showing exact print dimensions,
              materials, and batch output quantities.
            </p>
          </div>

          {/* Division filter pills */}
          <div className="flex flex-wrap gap-2">
            {FILTER_OPTIONS.map((option) => {
              const active = selected === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSelected(option)}
                  className={`rounded-full px-3 py-1.5 font-mono text-xs transition-colors ${
                    active
                      ? "bg-navy text-cream"
                      : "border border-cream-dark bg-cream text-muted hover:border-navy/30 hover:text-navy"
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {visibleItems.map((work) => (
            <article
              key={work.id}
              className="group overflow-hidden rounded-xl border border-cream-dark bg-cream transition-colors hover:border-navy/30"
            >
              <div className="h-44 overflow-hidden border-b border-cream-dark">
                <DivisionArtwork
                  variant={work.artworkVariant}
                  className="transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </div>
              <div className="p-5">
                <div className="flex items-center justify-between font-mono text-[11px] text-muted">
                  <span className="text-sage">{work.division}</span>
                  <span>{work.sampleCode}</span>
                </div>
                <h3 className="font-heading mt-1.5 text-lg font-bold text-navy">
                  {work.title}
                </h3>
                <p className="mt-1 font-mono text-xs text-muted">{work.specs}</p>
                <div className="mt-4 flex items-center justify-between border-t border-cream-dark pt-3">
                  <span className="rounded bg-paper px-2 py-0.5 font-mono text-[11px] font-medium text-forest">
                    Output: {work.metric}
                  </span>
                  <Link
                    href={`/products/${work.slug}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-navy hover:text-accent"
                  >
                    Order similar
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
