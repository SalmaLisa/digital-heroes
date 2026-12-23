import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import AdminOrderDetailClient from "@/components/admin/AdminOrderDetailClient";

export const metadata = {
  title: "Admin Order Details",
  description: "Review customer artwork, manage print proofs, and update order status.",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function AdminOrderLoader({ params }) {
  const { id } = await params;
  if (!id || !UUID_REGEX.test(id)) {
    notFound();
  }

  // Independent server-side administrator verification
  const { supabase } = await requireAdmin(`/admin/orders/${id}`);

  const [orderRes, filesRes, csvRes] = await Promise.all([
    supabase
      .from("orders")
      .select(
        "id, user_id, order_number, currency, subtotal, discount_total, tax_label, tax_rate, tax_total, total_amount, status, payment_status, shipping_address, notes, created_at, updated_at, profiles!orders_user_id_fkey(id, full_name, email, company_name, phone), order_items(id, product_id, design_id, quantity, unit_price, discount_percent, line_total, configuration, product_snapshot, products(id, print_area_config), designs(id, name, source_type, uploaded_file_path, uploaded_file_type, canvas_data, updated_at)), proofs(id, order_item_id, version, file_url, status, customer_feedback, approved_at, approved_by, notes, created_at), production_jobs(id, production_status, files_unlocked, approved_proof_id, notes, updated_at)"
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("production_files")
      .select("id, order_item_id, proof_id, file_type, file_name, width_mm, height_mm, bleed_mm, dpi, created_at")
      .eq("order_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("csv_jobs")
      .select("id, order_item_id, uploaded_csv_path, row_count, processed_count, status, error_log, created_at")
      .eq("order_id", id)
      .order("created_at", { ascending: false }),
  ]);

  if (orderRes.error || !orderRes.data) {
    notFound();
  }

  return (
    <AdminOrderDetailClient
      order={orderRes.data}
      productionFiles={filesRes.data || []}
      csvJobs={csvRes.data || []}
    />
  );
}

export default function AdminOrderDetailPage({ params }) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-20 text-center font-mono text-sm text-muted">
          Verifying administrator access &amp; loading order...
        </div>
      }
    >
      <AdminOrderLoader params={params} />
    </Suspense>
  );
}
