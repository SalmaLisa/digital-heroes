"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, FileCheck2, Lock, Search, Unlock } from "lucide-react";
import { formatCurrency } from "@/lib/config";
import {
  ORDER_PIPELINE_STAGES,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from "@/lib/orders";
import { PROOF_STATUS_META } from "@/lib/proofs";

function formatShortDate(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

function getLatestProof(proofs) {
  if (!Array.isArray(proofs) || proofs.length === 0) return null;
  return [...proofs].sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0))[0];
}

function getProductionJob(raw) {
  if (!raw) return null;
  return Array.isArray(raw) ? raw[0] || null : raw;
}

export default function AdminOrdersWorkspace({ initialOrders = [], loadError = "" }) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialOrders.filter((order) => {
      if (statusFilter !== "all" && order.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const orderNum = (order.order_number || "").toLowerCase();
      const name = (order.profiles?.full_name || "").toLowerCase();
      const email = (order.profiles?.email || "").toLowerCase();
      const company = (order.profiles?.company_name || "").toLowerCase();
      return (
        orderNum.includes(q) ||
        name.includes(q) ||
        email.includes(q) ||
        company.includes(q)
      );
    });
  }, [initialOrders, statusFilter, searchQuery]);

  return (
    <section className="mt-8 rounded-xl border border-cream-dark bg-paper p-6">
      <div className="flex flex-col justify-between gap-4 border-b border-cream-dark pb-5 lg:flex-row lg:items-center">
        <div>
          <h2 className="font-heading text-lg font-bold text-navy">
            Admin Order &amp; Proof Queue
          </h2>
          <p className="text-xs text-muted">
            Inspect customer artwork, upload versioned proofs, track approvals, and advance production.
          </p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search order #, customer, email..."
              className="w-full rounded-md border border-cream-dark bg-cream/60 py-2 pr-3 pl-8 text-xs text-navy focus:border-navy focus:bg-paper focus:outline-none sm:w-64"
            />
          </div>
        </div>
      </div>

      {/* Pipeline Status Filter Pills */}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className={`rounded-md px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
            statusFilter === "all"
              ? "bg-navy text-cream"
              : "border border-cream-dark bg-cream/60 text-muted hover:text-navy"
          }`}
        >
          All ({initialOrders.length})
        </button>
        {ORDER_PIPELINE_STAGES.map((stage) => {
          const meta = ORDER_STATUS_META[stage];
          const count = initialOrders.filter((o) => o.status === stage).length;
          return (
            <button
              key={stage}
              type="button"
              onClick={() => setStatusFilter(stage)}
              className={`rounded-md px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                statusFilter === stage
                  ? "bg-navy text-cream"
                  : "border border-cream-dark bg-cream/60 text-muted hover:text-navy"
              }`}
            >
              {meta.label} ({count})
            </button>
          );
        })}
      </div>

      {loadError ? (
        <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800">
          {loadError}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="py-12 text-center">
          <FileCheck2 className="mx-auto h-9 w-9 text-muted/50" />
          <p className="font-heading mt-3 text-base font-bold text-navy">No matching orders found</p>
          <p className="mt-1 text-xs text-muted">
            {initialOrders.length === 0
              ? "Orders submitted by customers will appear here."
              : "Try clearing the search query or switching status filters."}
          </p>
        </div>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-cream-dark font-mono text-[10px] tracking-wider text-muted uppercase">
                <th className="py-3 pr-4">Order</th>
                <th className="px-3 py-3">Customer</th>
                <th className="px-3 py-3">Date</th>
                <th className="px-3 py-3">Total (incl. GST)</th>
                <th className="px-3 py-3">Payment</th>
                <th className="px-3 py-3">Pipeline / Gate</th>
                <th className="px-3 py-3">Latest Proof</th>
                <th className="py-3 pl-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-cream-dark">
              {filteredOrders.map((order) => {
                const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.order;
                const paymentMeta =
                  PAYMENT_STATUS_META[order.payment_status] || PAYMENT_STATUS_META.unpaid;
                const latestProof = getLatestProof(order.proofs);
                const proofMeta = latestProof ? PROOF_STATUS_META[latestProof.status] : null;
                const prodJob = getProductionJob(order.production_jobs);
                const isUnlocked = Boolean(prodJob?.files_unlocked);

                return (
                  <tr key={order.id} className="hover:bg-cream/40">
                    <td className="py-3.5 pr-4 font-mono font-bold text-navy">
                      <Link href={`/admin/orders/${order.id}`} className="hover:text-accent">
                        {order.order_number || order.id.slice(0, 8)}
                      </Link>
                      <span className="mt-0.5 block font-normal text-[10px] text-muted">
                        {(order.order_items || []).length} line item
                        {(order.order_items || []).length === 1 ? "" : "s"}
                      </span>
                    </td>
                    <td className="px-3 py-3.5">
                      <p className="font-semibold text-navy">
                        {order.profiles?.full_name || "Customer"}
                      </p>
                      <p className="font-mono text-[11px] text-muted">
                        {order.profiles?.email || "—"}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 font-mono text-muted">
                      {formatShortDate(order.created_at)}
                    </td>
                    <td className="px-3 py-3.5 font-mono font-semibold text-navy">
                      {formatCurrency(order.total_amount, { showDecimals: true })}
                    </td>
                    <td className="px-3 py-3.5">
                      <span
                        className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-medium ${paymentMeta.badgeClass}`}
                      >
                        {paymentMeta.shortLabel}
                      </span>
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span
                          title={
                            isUnlocked
                              ? "Customer proof approved — production unlocked"
                              : "Production locked until customer approves proof"
                          }
                          className="inline-flex items-center gap-1 font-mono text-[10px] text-muted"
                        >
                          {isUnlocked ? (
                            <Unlock className="h-3 w-3 text-forest" />
                          ) : (
                            <Lock className="h-3 w-3 text-muted" />
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      {latestProof ? (
                        <span
                          className={`inline-block rounded px-2 py-0.5 font-mono text-[10px] font-medium ${proofMeta?.badgeClass}`}
                        >
                          v{latestProof.version} · {proofMeta?.shortLabel}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-muted">No proof yet</span>
                      )}
                    </td>
                    <td className="py-3.5 pl-3 text-right">
                      <Link
                        href={`/admin/orders/${order.id}`}
                        className="inline-flex items-center gap-1 rounded border border-navy/20 bg-cream px-3 py-1.5 font-mono text-[11px] font-semibold text-navy hover:border-navy/40 hover:bg-cream-dark/50"
                      >
                        Manage
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
