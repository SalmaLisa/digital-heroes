"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, RotateCcw } from "lucide-react";
import { useCart } from "@/components/cart/CartProvider";

/**
 * One-click reorder control that verifies active catalog products and owned
 * designs on the server, adds items cleanly without historical prices, and
 * routes to `/checkout` for fresh quote calculation.
 */
export default function ReorderOrderButton({ orderId, className = "" }) {
  const router = useRouter();
  const { addReorderItems } = useCart();
  const [isReordering, setIsReordering] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inFlightRef = useRef(false);

  async function handleReorder() {
    if (inFlightRef.current || isReordering) return;
    inFlightRef.current = true;
    setIsReordering(true);
    setErrorMessage("");

    try {
      const res = await fetch(`/api/orders/${orderId}/reorder`, {
        method: "POST",
      });
      const data = await res.json();

      if (!res.ok || !data.ok || !Array.isArray(data.items) || data.items.length === 0) {
        setErrorMessage(
          data?.error || "Unable to prepare this order for reorder right now."
        );
        return;
      }

      addReorderItems(
        data.items,
        orderId,
        Array.isArray(data.warnings) && data.warnings.length > 0
          ? {
              orderNumber: data.sourceOrderNumber || "",
              warnings: data.warnings,
            }
          : null
      );

      router.push("/checkout");
    } catch {
      setErrorMessage("Network error while preparing reorder. Please try again.");
    } finally {
      inFlightRef.current = false;
      setIsReordering(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={handleReorder}
        disabled={isReordering}
        className={
          className ||
          "inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
        }
      >
        {isReordering ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Preparing Reorder...
          </>
        ) : (
          <>
            <RotateCcw className="h-3.5 w-3.5" />
            Reorder Job
          </>
        )}
      </button>

      {errorMessage && (
        <p
          role="alert"
          className="inline-flex items-center gap-1.5 rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] text-red-800"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{errorMessage}</span>
        </p>
      )}
    </div>
  );
}
