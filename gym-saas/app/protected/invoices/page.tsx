import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getGymContext } from "@/lib/gym-auth";
import type {
  AuditLogRecord,
  InvoiceItemRecord,
  InvoiceRecord,
  NotificationRecord,
  PaymentRecord,
} from "@/lib/gym-helpers";
import { InvoicesWorkspace } from "@/components/invoices-workspace";

export default async function InvoicesPage() {
  const ctx = await getGymContext();
  if (!ctx.user) redirect("/auth/login");
  if (!ctx.gym) redirect("/protected");

  const supabase = await createClient();

  const [invRes, itemsRes, payRes, memRes, notifRes, auditRes] =
    await Promise.all([
      supabase
        .from("invoices")
        .select(
          "id, gym_id, member_id, membership_id, invoice_no, billing_date, subtotal, discount_amount, total_amount, paid_amount, written_off_amount, written_off_at, written_off_reason, status, notes, voided_at, void_reason, created_at, updated_at"
        )
        .eq("gym_id", ctx.gym.id)
        .order("billing_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("invoice_items")
        .select("id, invoice_id, item_type, description, amount")
        .eq("gym_id", ctx.gym.id)
        .limit(2000),
      supabase
        .from("payments")
        .select(
          "id, gym_id, member_id, invoice_id, amount, payment_method, paid_on, payment_type, trainer_shift, status, notes, voided_at, void_reason, created_at"
        )
        .eq("gym_id", ctx.gym.id)
        .order("paid_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1000),
      supabase
        .from("members")
        .select("id, full_name, reg_no, phone, expiry_date, due_amount")
        .eq("gym_id", ctx.gym.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("notifications")
        .select(
          "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
        )
        .eq("gym_id", ctx.gym.id)
        .eq("notification_type", "payment_confirmation")
        .order("sent_at", { ascending: false })
        .limit(500),
      ctx.isOwner
        ? supabase
            .from("audit_logs")
            .select(
              "id, entity_type, entity_id, action, old_data, new_data, reason, actor_email, created_at"
            )
            .eq("gym_id", ctx.gym.id)
            .eq("entity_type", "invoice")
            .order("created_at", { ascending: false })
            .limit(150)
        : Promise.resolve({ data: [], error: null }),
    ]);

  const queryError = invRes.error?.message || itemsRes.error?.message || null;

  const membersList = memRes.data || [];
  const membersMap = new Map(membersList.map((m) => [m.id, m]));

  const itemsByInvoice = new Map<string, InvoiceItemRecord[]>();
  for (const row of itemsRes.data || []) {
    if (!row.invoice_id) continue;
    const list = itemsByInvoice.get(row.invoice_id) || [];
    list.push({
      id: row.id,
      invoice_id: row.invoice_id,
      item_type: row.item_type as InvoiceItemRecord["item_type"],
      description: row.description,
      amount: Number(row.amount || 0),
    });
    itemsByInvoice.set(row.invoice_id, list);
  }

  const initialInvoices: InvoiceRecord[] = (invRes.data || []).map((row) => {
    const mem = row.member_id ? membersMap.get(row.member_id) : undefined;
    return {
      id: row.id,
      gym_id: row.gym_id,
      member_id: row.member_id,
      membership_id: row.membership_id,
      invoice_no: row.invoice_no,
      billing_date: row.billing_date,
      subtotal: Number(row.subtotal || 0),
      discount_amount: Number(row.discount_amount || 0),
      total_amount: Number(row.total_amount || 0),
      paid_amount: Number(row.paid_amount || 0),
      written_off_amount: Number(row.written_off_amount || 0),
      written_off_at: row.written_off_at,
      written_off_reason: row.written_off_reason,
      status: row.status as InvoiceRecord["status"],
      notes: row.notes,
      voided_at: row.voided_at,
      void_reason: row.void_reason,
      created_at: row.created_at,
      updated_at: row.updated_at,
      invoice_items: itemsByInvoice.get(row.id) || [],
      members: mem
        ? {
            id: mem.id,
            full_name: mem.full_name,
            reg_no: mem.reg_no,
            phone: mem.phone,
            due_amount: mem.due_amount,
          }
        : null,
    };
  });

  return (
    <div className="space-y-4">
      {queryError && (
        <div className="p-3.5 text-sm text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl flex items-center justify-between gap-3">
          <span>
            <strong>Invoice loading error:</strong> {queryError}
          </span>
          <Link href="/protected" className="text-xs underline shrink-0">
            Dashboard
          </Link>
        </div>
      )}
      <InvoicesWorkspace
        gym={ctx.gym}
        isOwner={ctx.isOwner}
        todayStr={ctx.todayStr}
        initialInvoices={initialInvoices}
        initialPayments={(payRes.data || []) as PaymentRecord[]}
        members={membersList}
        initialNotifications={(notifRes.data || []) as NotificationRecord[]}
        initialAuditLogs={(auditRes.data || []) as AuditLogRecord[]}
      />
    </div>
  );
}
