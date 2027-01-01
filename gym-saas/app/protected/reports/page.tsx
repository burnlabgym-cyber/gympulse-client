import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getGymContext } from "@/lib/gym-auth";
import type {
  ExpenseRecord,
  InvoiceItemRecord,
  InvoiceRecord,
  PaymentRecord,
} from "@/lib/gym-helpers";
import { ReportsWorkspace } from "@/components/reports-workspace";

export default async function ReportsPage() {
  const ctx = await getGymContext();
  if (!ctx.user) redirect("/auth/login");
  if (!ctx.gym) redirect("/protected");

  if (!ctx.isOwner) {
    return (
      <div className="max-w-md mx-auto mt-16 p-6 rounded-xl border border-amber-500/30 bg-amber-500/5 text-center space-y-3">
        <ShieldAlert className="h-8 w-8 text-amber-400 mx-auto" />
        <h1 className="text-lg font-bold">Owner Access Only</h1>
        <p className="text-sm text-muted-foreground">
          Only the gym owner can view revenue, profit, and financial reports.
        </p>
        <Link
          href="/protected"
          className="inline-block px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950"
        >
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const supabase = await createClient();
  const pageSize = 1000;

  async function loadAllPayments() {
    const all: PaymentRecord[] = [];
    for (let page = 0; page < 10; page++) {
      const start = page * pageSize;
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, gym_id, member_id, invoice_id, amount, payment_method, paid_on, payment_type, trainer_shift, status, notes, voided_at, void_reason, created_at"
        )
        .eq("gym_id", ctx.gym!.id)
        .order("paid_on", { ascending: false })
        .range(start, start + pageSize - 1);
      if (error || !data || data.length === 0) break;
      all.push(...(data as PaymentRecord[]));
      if (data.length < pageSize) break;
    }
    return all;
  }

  async function loadAllInvoices() {
    const all: InvoiceRecord[] = [];
    for (let page = 0; page < 10; page++) {
      const start = page * pageSize;
      const { data, error } = await supabase
        .from("invoices")
        .select(
          "id, gym_id, member_id, membership_id, invoice_no, billing_date, subtotal, discount_amount, total_amount, paid_amount, written_off_amount, written_off_at, written_off_reason, status, notes, voided_at, void_reason, created_at, invoice_items(id, invoice_id, item_type, description, amount)"
        )
        .eq("gym_id", ctx.gym!.id)
        .order("billing_date", { ascending: false })
        .range(start, start + pageSize - 1);
      if (error || !data || data.length === 0) break;
      for (const row of data) {
        all.push({
          ...(row as unknown as InvoiceRecord),
          subtotal: Number(row.subtotal || 0),
          discount_amount: Number(row.discount_amount || 0),
          total_amount: Number(row.total_amount || 0),
          paid_amount: Number(row.paid_amount || 0),
          written_off_amount: Number(row.written_off_amount || 0),
          written_off_at: row.written_off_at || null,
          written_off_reason: row.written_off_reason || null,
          invoice_items: ((row.invoice_items as InvoiceItemRecord[]) || []).map(
            (it) => ({ ...it, amount: Number(it.amount || 0) })
          ),
        });
      }
      if (data.length < pageSize) break;
    }
    return all;
  }

  async function loadAllExpenses() {
    const all: ExpenseRecord[] = [];
    for (let page = 0; page < 5; page++) {
      const start = page * pageSize;
      const { data, error } = await supabase
        .from("expenses")
        .select("id, gym_id, title, category, amount, expense_date, created_at")
        .eq("gym_id", ctx.gym!.id)
        .order("expense_date", { ascending: false })
        .range(start, start + pageSize - 1);
      if (error || !data || data.length === 0) break;
      all.push(...(data as ExpenseRecord[]));
      if (data.length < pageSize) break;
    }
    return all;
  }

  const [payments, invoices, expenses, memDuesRes] = await Promise.all([
    loadAllPayments(),
    loadAllInvoices(),
    loadAllExpenses(),
    supabase.from("members").select("due_amount").eq("gym_id", ctx.gym.id),
  ]);

  const totalMemberDues = (memDuesRes.data || []).reduce(
    (sum, m) => sum + Number(m.due_amount || 0),
    0
  );

  return (
    <ReportsWorkspace
      gymName={String(ctx.gym.name || "Burn Lab Gym")}
      todayStr={ctx.todayStr}
      payments={payments}
      invoices={invoices}
      expenses={expenses}
      totalMemberDues={totalMemberDues}
    />
  );
}
