import { Suspense } from "react";
import { connection } from "next/server";
import { requireUser } from "@/lib/auth";
import CheckoutWorkspace from "@/components/checkout/CheckoutWorkspace";

export const metadata = {
  title: "Checkout",
  description: "Review your configured print items and submit your verified Digital Heroes order.",
};

async function CheckoutLoader() {
  // Always evaluate checkout auth & customer profile at request time.
  await connection();
  const { user, profile, profileError } = await requireUser("/checkout");

  return (
    <CheckoutWorkspace
      customerProfile={profile}
      customerEmail={user.email || ""}
      profileLoadError={profileError || ""}
    />
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-20 text-center font-mono text-sm text-muted">
          Verifying session &amp; loading checkout...
        </div>
      }
    >
      <CheckoutLoader />
    </Suspense>
  );
}
