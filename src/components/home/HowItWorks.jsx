import { FileCheck2, Palette, Printer, SlidersHorizontal } from "lucide-react";

const STEPS = [
  {
    number: "01",
    title: "Configure & Price",
    description:
      "Pick a division, enter width, height, material, orientation, and quantity. Volume discounts and GST totals update instantly.",
    icon: SlidersHorizontal,
    tag: "Instant Calculator",
  },
  {
    number: "02",
    title: "Design Inside Safe Zones",
    description:
      "Create artwork in our browser editor constrained to printable areas, or upload finished PDF, SVG, or PNG files.",
    icon: Palette,
    tag: "Print-Area Locked",
  },
  {
    number: "03",
    title: "Approve Versioned Proof",
    description:
      "Review v1, v2, and beyond right from your dashboard. Request edits or approve — production files stay locked until signed off.",
    icon: FileCheck2,
    tag: "Approval Gate",
  },
  {
    number: "04",
    title: "Print & Variable Merge",
    description:
      "Our server generates bleed-aware 300 DPI PDF/PNG outputs and per-row CSV artwork automatically under order-based naming.",
    icon: Printer,
    tag: "Production Engine",
  },
];

export default function HowItWorks() {
  return (
    <section
      id="how-it-works"
      className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20"
    >
      <div className="max-w-2xl">
        <p className="font-mono text-xs font-medium tracking-[0.16em] text-sage uppercase">
          § 03 · Production Workflow
        </p>
        <h2 className="font-heading mt-2 text-3xl font-bold text-navy sm:text-4xl">
          From configured quote to press-ready files.
        </h2>
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((step) => {
          const Icon = step.icon;
          return (
            <div
              key={step.number}
              className="flex flex-col rounded-xl border border-cream-dark bg-paper p-6"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-2xl font-bold text-navy/20">
                  {step.number}
                </span>
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-forest text-cream">
                  <Icon className="h-4 w-4 text-accent" />
                </span>
              </div>

              <h3 className="font-heading mt-5 text-lg font-bold text-navy">
                {step.title}
              </h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">
                {step.description}
              </p>

              <span className="mt-4 inline-flex w-fit rounded bg-sage-soft px-2.5 py-1 font-mono text-[11px] font-medium text-forest">
                {step.tag}
              </span>
            </div>
          );
        })}
      </div>

      {/* Pipeline strip */}
      <div className="mt-10 rounded-xl border border-cream-dark bg-cream-dark/40 p-5">
        <p className="mb-3 font-mono text-[11px] tracking-[0.15em] text-muted uppercase">
          Internal Job Pipeline
        </p>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {["QUOTE", "ORDER", "ARTWORK", "PROOF", "PRODUCTION", "COMPLETED"].map(
            (stage, index, arr) => (
              <div key={stage} className="flex items-center gap-2">
                <span
                  className={`rounded-md px-3 py-1.5 font-semibold ${
                    stage === "COMPLETED"
                      ? "bg-accent-soft text-accent"
                      : "bg-sage-soft text-forest"
                  }`}
                >
                  {stage}
                </span>
                {index < arr.length - 1 && (
                  <span className="text-muted/60" aria-hidden="true">
                    →
                  </span>
                )}
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}
