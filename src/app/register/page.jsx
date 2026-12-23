import { ShieldCheck } from "lucide-react";
import RegisterForm from "@/components/auth/RegisterForm";

export const metadata = {
  title: "Create Account",
  description:
    "Create a Digital Heroes customer account to save artwork designs, track print orders, and approve proofs.",
};

export default function RegisterPage() {
  return (
    <section className="bg-print-grid py-12 sm:py-16 lg:py-20">
      <div className="mx-auto max-w-md px-4 sm:px-6">
        <div className="overflow-hidden rounded-xl border border-cream-dark bg-paper shadow-sm">
          <div className="border-b border-cream-dark bg-navy px-6 py-6 text-cream">
            <div className="flex items-center gap-2 font-mono text-xs tracking-wider text-sage uppercase">
              <ShieldCheck className="h-3.5 w-3.5 text-accent" />
              Customer Registration
            </div>
            <h1 className="font-heading mt-2 text-2xl font-bold text-cream">
              Create your account
            </h1>
            <p className="mt-1 text-sm text-cream/70">
              Save product configurations, approve proofs online, and reorder past print jobs in one click.
            </p>
          </div>

          <div className="p-6">
            <RegisterForm />
          </div>
        </div>
      </div>
    </section>
  );
}
