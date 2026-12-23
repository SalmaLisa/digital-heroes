import { Suspense } from "react";
import Hero from "@/components/home/Hero";
import DivisionGrid from "@/components/home/DivisionGrid";
import FeaturedWork from "@/components/home/FeaturedWork";
import HowItWorks from "@/components/home/HowItWorks";
import CtaSection from "@/components/home/CtaSection";

export default function Home() {
  return (
    <>
      <Hero />
      <Suspense
        fallback={
          <section className="mx-auto max-w-7xl px-4 py-16 text-center font-mono text-sm text-muted sm:px-6 lg:px-8">
            Loading active print divisions...
          </section>
        }
      >
        <DivisionGrid />
      </Suspense>
      <FeaturedWork />
      <HowItWorks />
      <CtaSection />
    </>
  );
}
