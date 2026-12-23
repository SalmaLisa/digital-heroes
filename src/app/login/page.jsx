import { Suspense } from "react";
import { Printer } from "lucide-react";
import LoginForm from "@/components/auth/LoginForm";

export const metadata = {
  title: "Sign In",
  description: "Sign in to your Digital Heroes account to manage orders, proofs, and saved designs.",
};

export default function LoginPage() {
  return (
    <section className="bg-print-grid py-12 sm:py-16 lg:py-20">
      <div className="mx-auto max-w-md px-4 sm:px-6">
        <div className="overflow-hidden rounded-xl border border-cream-dark bg-paper shadow-sm">
          <div className="border-b border-cream-dark bg-navy px-6 py-6 text-cream">
            <div className="flex items-center gap-2 font-mono text-xs tracking-wider text-sage uppercase">
              <Printer className="h-3.5 w-3.5 text-accent" />
              Account Access
            </div>
            <h1 className="font-heading mt-2 text-2xl font-bold text-cream">
              Sign in to Digital Heroes
            </h1>
            <p className="mt-1 text-sm text-cream/70">
              Access your orders, versioned proofs, saved designs, or production console.
            </p>
          </div>

          <div className="p-6">
            <Suspense
              fallback={
                <div className="py-8 text-center font-mono text-xs text-muted">
                  Loading sign-in form...
                </div>
              }
            >
              <LoginForm />
            </Suspense>
          </div>
        </div>
      </div>
    </section>
  );
}
