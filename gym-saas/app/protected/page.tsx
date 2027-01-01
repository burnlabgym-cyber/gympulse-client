import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getGymContext } from "@/lib/gym-auth";
import { SubmitButton } from "@/components/submit-button";
import {
  COUNTRY_CODES,
  formatInternationalPhone,
  getMemberLifecycle,
  lastDayOfMonth,
  pad2,
  sortMembersByPriority,
  toDateStr,
  type InvoiceItemRecord,
  type MemberRecord,
  type NotificationRecord,
  type PlanRecord,
} from "@/lib/gym-helpers";
import {
  DashboardOverview,
  type DashboardMetrics,
} from "@/components/dashboard-overview";

const MEMBER_SELECT =
  "id, gym_id, reg_no, plan_id, full_name, father_husband_name, cnic, gender, phone, emergency_contact, address, join_date, registered_at, current_cycle_start, expiry_date, status, trainer_shift, class_enrolled, due_amount, written_off_due, registration_fee, grace_started_at, grace_ends_at, owner_decision_status, owner_decision_at, owner_decision_by, left_at, returned_at, created_at, plans(id, name, plan_type, duration_days, price)";

export default async function ProtectedDashboard({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; month?: string }>;
}) {
  const { error: errorMessage, month: monthParam } = await searchParams;
  const ctx = await getGymContext();

  if (!ctx.user) {
    redirect("/auth/login");
  }

  async function createGym(formData: FormData) {
    "use server";
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/auth/login");

    const { data: existingGym } = await supabase
      .from("gyms")
      .select("id")
      .eq("owner_id", user.id)
      .limit(1)
      .maybeSingle();

    if (!existingGym) {
      const countryCode = (formData.get("country_code") as string) || "92";
      const rawPhone = (formData.get("phone") as string) || "";
      const fullPhone = formatInternationalPhone(rawPhone, countryCode);

      const { error: insertError } = await supabase.from("gyms").insert({
        owner_id: user.id,
        name: String(formData.get("name") || "").trim(),
        phone: fullPhone ? `+${fullPhone}` : "",
        address: String(formData.get("address") || "").trim(),
      });

      if (insertError && !insertError.message.includes("duplicate")) {
        redirect(`/protected?error=${encodeURIComponent(insertError.message)}`);
      }
    }

    revalidatePath("/protected");
    redirect("/protected");
  }

  if (!ctx.gym) {
    return (
      <div className="max-w-md mx-auto mt-10 p-6 border border-emerald-500/25 bg-card rounded-xl shadow-xl space-y-4">
        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-xs font-medium">
          ● Quick Setup
        </div>
        <h1 className="text-2xl font-bold">Set Up Your Gym</h1>
        <p className="text-sm text-muted-foreground">
          Enter your gym details to unlock your management dashboard.
        </p>

        {errorMessage && (
          <div className="p-3 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg">
            <strong>Error:</strong> {errorMessage}
          </div>
        )}

        <form action={createGym} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Gym Name *</label>
            <input
              name="name"
              required
              placeholder="Burn Lab Gym"
              className="w-full p-2.5 border rounded-lg bg-background"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Country & WhatsApp Number
            </label>
            <div className="flex gap-2">
              <select
                name="country_code"
                defaultValue="92"
                className="p-2.5 border rounded-lg bg-background text-sm"
              >
                {COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                name="phone"
                placeholder="3001234567"
                className="w-full p-2.5 border rounded-lg bg-background"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">
              Address / City
            </label>
            <input
              name="address"
              placeholder="Main Boulevard, Lahore"
              className="w-full p-2.5 border rounded-lg bg-background"
            />
          </div>
          <SubmitButton
            pendingText="Creating Gym..."
            className="w-full py-2.5 px-4 bg-emerald-500 text-zinc-950 font-semibold rounded-lg hover:bg-emerald-400"
          >
            Save & Open Dashboard
          </SubmitButton>
        </form>
      </div>
    );
  }

  const supabase = await createClient();
  const currentMonthKey = ctx.todayStr.slice(0, 7);
  const selectedMonth =
    monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)
      ? monthParam
      : currentMonthKey;

  const [selY, selM] = selectedMonth.split("-").map(Number);
  const monthStart = `${selY}-${pad2(selM)}-01`;
  const monthEnd = `${selY}-${pad2(selM)}-${pad2(lastDayOfMonth(selY, selM))}`;
  const monthLabel = new Date(Date.UTC(selY, selM - 1, 1)).toLocaleString(
    "en-US",
    { month: "long", year: "numeric", timeZone: "UTC" }
  );

  const [memRes, ciRes, plansRes, notifRes, payRes, expRes] = await Promise.all([
    supabase
      .from("members")
      .select(MEMBER_SELECT)
      .eq("gym_id", ctx.gym.id),
    supabase
      .from("check_ins")
      .select("member_id")
      .eq("gym_id", ctx.gym.id)
      .eq("checked_in_date", ctx.todayStr),
    supabase
      .from("plans")
      .select("id, gym_id, name, plan_type, duration_days, price")
      .eq("gym_id", ctx.gym.id)
      .order("price", { ascending: true }),
    supabase
      .from("notifications")
      .select(
        "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
      )
      .eq("gym_id", ctx.gym.id)
      .order("sent_at", { ascending: false })
      .limit(500),
    ctx.isOwner
      ? supabase
          .from("payments")
          .select("id, invoice_id, amount, payment_type, trainer_shift, status")
          .eq("gym_id", ctx.gym.id)
          .gte("paid_on", monthStart)
          .lte("paid_on", monthEnd)
          .limit(5000)
      : Promise.resolve({ data: [] }),
    ctx.isOwner
      ? supabase
          .from("expenses")
          .select("amount")
          .eq("gym_id", ctx.gym.id)
          .gte("expense_date", monthStart)
          .lte("expense_date", monthEnd)
          .limit(2000)
      : Promise.resolve({ data: [] }),
  ]);

  let totalMembers = 0;
  let activeCount = 0;
  let inactiveCount = 0;
  let expiringSoonCount = 0;
  let expiringTodayCount = 0;
  let expiringTomorrowCount = 0;
  let expiringIn2DaysCount = 0;
  let graceCount = 0;
  let pendingDecisionCount = 0;
  let keptActiveCount = 0;
  let totalDues = 0;
  const followUpRaw: MemberRecord[] = [];

  for (const m of (memRes.data || []) as unknown as MemberRecord[]) {
    totalMembers += 1;
    const dueAmt = Number(m.due_amount || 0);
    totalDues += dueAmt;
    const life = getMemberLifecycle(m, ctx.todayStr);

    if (life.isInactive) {
      inactiveCount += 1;
    } else if (life.state === "grace_period") {
      graceCount += 1;
      followUpRaw.push(m);
    } else if (life.state === "pending_decision") {
      pendingDecisionCount += 1;
      followUpRaw.push(m);
    } else if (life.state === "kept_active") {
      keptActiveCount += 1;
      followUpRaw.push(m);
    } else {
      activeCount += 1;
      if (life.state === "expiring_soon") {
        expiringSoonCount += 1;
        if (life.daysLeft === 0) expiringTodayCount += 1;
        else if (life.daysLeft === 1) expiringTomorrowCount += 1;
        else if (life.daysLeft === 2) expiringIn2DaysCount += 1;
      }
      const hasExpiry = Boolean(toDateStr(m.expiry_date, ""));
      if (dueAmt > 0 || (hasExpiry && life.daysLeft <= 7)) {
        followUpRaw.push(m);
      }
    }
  }

  const followUpMembers = sortMembersByPriority(followUpRaw, ctx.todayStr);

  const uniqueTodayCheckIns = new Set(
    (ciRes.data || []).map((r) => r.member_id).filter(Boolean)
  ).size;

  let gymRevenue = 0;
  let morningPtRevenue = 0;
  let morningClassRevenue = 0;
  let eveningPtRevenue = 0;
  let totalCompletedRevenue = 0;
  let voidedCount = 0;

  if (ctx.isOwner && payRes.data && payRes.data.length > 0) {
    const invoiceIds = Array.from(
      new Set(payRes.data.map((p) => p.invoice_id).filter(Boolean) as string[])
    );
    const itemsByInvoice = new Map<string, InvoiceItemRecord[]>();

    for (let i = 0; i < invoiceIds.length; i += 200) {
      const chunk = invoiceIds.slice(i, i + 200);
      const { data: iiRows } = await supabase
        .from("invoice_items")
        .select("invoice_id, item_type, description, amount")
        .in("invoice_id", chunk);
      for (const row of iiRows || []) {
        if (!row.invoice_id) continue;
        const list = itemsByInvoice.get(row.invoice_id) || [];
        list.push({
          item_type: row.item_type as InvoiceItemRecord["item_type"],
          description: row.description,
          amount: Number(row.amount || 0),
        });
        itemsByInvoice.set(row.invoice_id, list);
      }
    }

    for (const p of payRes.data) {
      if ((p.status || "completed") !== "completed") {
        voidedCount += 1;
        continue;
      }
      const amt = Number(p.amount || 0);
      totalCompletedRevenue += amt;

      const items = p.invoice_id ? itemsByInvoice.get(p.invoice_id) || [] : [];
      const sumItems = items.reduce((s, it) => s + Number(it.amount || 0), 0);

      if (items.length > 0 && sumItems > 0) {
        for (const it of items) {
          const share = amt * (Number(it.amount || 0) / sumItems);
          if (it.item_type === "pt_morning") morningPtRevenue += share;
          else if (it.item_type === "pt_evening") eveningPtRevenue += share;
          else if (it.item_type === "class_morning") morningClassRevenue += share;
          else gymRevenue += share;
        }
      } else if (p.payment_type === "class") {
        morningClassRevenue += amt;
      } else if (p.payment_type === "pt" && p.trainer_shift === "evening") {
        eveningPtRevenue += amt;
      } else if (p.payment_type === "pt") {
        morningPtRevenue += amt;
      } else {
        gymRevenue += amt;
      }
    }
  }

  const monthExpenses = (expRes.data || []).reduce(
    (s, e) => s + Number(e.amount || 0),
    0
  );

  const metrics: DashboardMetrics = {
    totalMembers,
    activeCount,
    inactiveCount,
    expiringSoonCount,
    expiringTodayCount,
    expiringTomorrowCount,
    expiringIn2DaysCount,
    graceCount,
    pendingDecisionCount,
    keptActiveCount,
    todayAttendance: uniqueTodayCheckIns,
    totalDues,
    selectedMonth,
    monthLabel,
    gymRevenue,
    morningPtRevenue,
    morningClassRevenue,
    eveningPtRevenue,
    totalCompletedRevenue,
    monthExpenses,
    gymNetProfit: gymRevenue - monthExpenses,
    combinedNet: totalCompletedRevenue - monthExpenses,
    voidedCount,
  };

  return (
    <DashboardOverview
      gym={ctx.gym}
      isOwner={ctx.isOwner}
      todayStr={ctx.todayStr}
      metrics={metrics}
      initialPlans={(plansRes.data || []) as PlanRecord[]}
      followUpMembers={followUpMembers}
      initialNotifications={(notifRes.data || []) as NotificationRecord[]}
    />
  );
}
