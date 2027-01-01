"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClockAlert,
  Eye,
  FileText,
  History,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  Trash2,
  UserCheck,
  Users,
  UserX,
  Wallet,
  X,
} from "lucide-react";
import { WhatsAppAction } from "@/components/whatsapp-action";
import {
  buildFeeReminderMessage,
  buildNotificationDedupeKey,
  buildPaymentConfirmationMessage,
  buildStatusDecisionMessage,
  formatCurrency,
  formatDateDMY,
  formatDateTimePKT,
  formatPlanOption,
  getMemberLifecycle,
  getPlanObject,
  pad2,
  parseOptionalAmount,
  PAYMENT_METHODS,
  PLAN_TYPES,
  toDateStr,
  type GymRecord,
  type MemberRecord,
  type NotificationRecord,
  type PlanRecord,
} from "@/lib/gym-helpers";

const MONTH_OPTIONS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

function shiftMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

export interface DashboardMetrics {
  totalMembers: number;
  activeCount: number;
  inactiveCount: number;
  expiringSoonCount: number;
  expiringTodayCount: number;
  expiringTomorrowCount: number;
  expiringIn2DaysCount: number;
  graceCount: number;
  pendingDecisionCount: number;
  keptActiveCount: number;
  todayAttendance: number;
  totalDues: number;
  selectedMonth: string;
  monthLabel: string;
  gymRevenue: number;
  morningPtRevenue: number;
  morningClassRevenue: number;
  eveningPtRevenue: number;
  totalCompletedRevenue: number;
  monthExpenses: number;
  gymNetProfit: number;
  combinedNet: number;
  voidedCount: number;
}

interface DashboardOverviewProps {
  gym: GymRecord;
  isOwner: boolean;
  todayStr: string;
  metrics: DashboardMetrics;
  initialPlans: PlanRecord[];
  followUpMembers: MemberRecord[];
  initialNotifications: NotificationRecord[];
}

interface ToastState {
  tone: "success" | "error";
  text: string;
  waAction?: {
    memberId: string;
    phone: string;
    type: NotificationRecord["notification_type"];
    dedupeKey: string;
    message: string;
    label: string;
    invoiceId?: string | null;
    paymentId?: string | null;
  };
}

export function DashboardOverview({
  gym,
  isOwner,
  todayStr,
  metrics,
  initialPlans,
  followUpMembers,
  initialNotifications,
}: DashboardOverviewProps) {
  const router = useRouter();
  const [isPendingMonth, startTransition] = useTransition();
  const [gymInfo, setGymInfo] = useState<GymRecord>(gym);
  const [plans, setPlans] = useState<PlanRecord[]>(initialPlans);
  const [followUps, setFollowUps] = useState<MemberRecord[]>(followUpMembers);
  const [notifications, setNotifications] =
    useState<NotificationRecord[]>(initialNotifications);
  const [followUpTab, setFollowUpTab] = useState<
    "all" | "overdue" | "due7" | "dues"
  >("all");
  const [viewingMember, setViewingMember] = useState<MemberRecord | null>(null);
  const [renewing, setRenewing] = useState<MemberRecord | null>(null);
  const [deciding, setDeciding] = useState<{
    member: MemberRecord;
    decision: "kept_active" | "marked_inactive";
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [writingOff, setWritingOff] = useState<MemberRecord | null>(null);
  const [writeOffReason, setWriteOffReason] = useState("Member left gym");
  const [writeOffMarkInactive, setWriteOffMarkInactive] = useState(true);

  const [editingGym, setEditingGym] = useState(false);
  const [gymForm, setGymForm] = useState({
    name: String(gym.name || ""),
    phone: String(gym.phone || ""),
    address: String(gym.address || ""),
    manager_email: String(gym.manager_email || ""),
    payment_accounts: String(gym.payment_accounts || ""),
  });

  const [showAddPlan, setShowAddPlan] = useState(false);
  const [planForm, setPlanForm] = useState({
    name: "",
    plan_type: "With Cardio",
    duration_days: "30",
    price: "",
  });

  const [renewForm, setRenewForm] = useState({
    plan_id: "",
    billing_date: todayStr,
    duration_days: "",
    expiry_date: "",
    registration_fee: "0",
    gym_fee: "",
    class_fee: "",
    pt_fee: "",
    pt_shift: "",
    discount_amount: "0",
    paid_amount: "",
    payment_method: "cash",
    notes: "",
    idempotency_key: "",
  });

  const [saving, setSaving] = useState(false);
  const [togglingBio, setTogglingBio] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    setFollowUps(followUpMembers);
  }, [followUpMembers]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => setToast(null),
      toast.waAction ? 6000 : toast.tone === "error" ? 4000 : 2500
    );
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!viewingMember && !writingOff) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setViewingMember(null);
        setWritingOff(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewingMember, writingOff]);

  const gymName = String(gymInfo.name || "Burn Lab Gym");
  const paymentAccounts = String(gymInfo.payment_accounts || "");

  const notifByKey = useMemo(() => {
    const map = new Map<string, NotificationRecord>();
    for (const n of notifications) {
      map.set(n.dedupe_key, n);
    }
    return map;
  }, [notifications]);

  const handleNotificationLogged = (notif: NotificationRecord) => {
    setNotifications((prev) => {
      const rest = prev.filter((x) => x.id !== notif.id);
      return [notif, ...rest];
    });
  };

  const followUpCounts = useMemo(() => {
    let overdue = 0;
    let due7 = 0;
    let dues = 0;
    for (const m of followUps) {
      const life = getMemberLifecycle(m, todayStr);
      const hasExpiry = Boolean(toDateStr(m.expiry_date, ""));
      if (life.isExpired) overdue += 1;
      if (!life.isExpired && hasExpiry && life.daysLeft <= 7) due7 += 1;
      if (Number(m.due_amount || 0) > 0) dues += 1;
    }
    return { all: followUps.length, overdue, due7, dues };
  }, [followUps, todayStr]);

  const visibleFollowUps = useMemo(() => {
    return followUps.filter((m) => {
      const life = getMemberLifecycle(m, todayStr);
      const hasExpiry = Boolean(toDateStr(m.expiry_date, ""));
      if (followUpTab === "overdue") return life.isExpired;
      if (followUpTab === "due7")
        return !life.isExpired && hasExpiry && life.daysLeft <= 7;
      if (followUpTab === "dues") return Number(m.due_amount || 0) > 0;
      return true;
    });
  }, [followUps, followUpTab, todayStr]);

  const renewPreview = useMemo(() => {
    const r = parseOptionalAmount(renewForm.registration_fee);
    const g = parseOptionalAmount(renewForm.gym_fee);
    const c = parseOptionalAmount(renewForm.class_fee);
    const p = parseOptionalAmount(renewForm.pt_fee);
    const subtotal = r.value + g.value + c.value + p.value;
    const discount = Math.max(0, Number(renewForm.discount_amount || 0));
    return {
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
    };
  }, [
    renewForm.registration_fee,
    renewForm.gym_fee,
    renewForm.class_fee,
    renewForm.pt_fee,
    renewForm.discount_amount,
  ]);

  const renewPtNeedsShift =
    !parseOptionalAmount(renewForm.pt_fee).invalid &&
    parseOptionalAmount(renewForm.pt_fee).value > 0 &&
    renewForm.pt_shift !== "morning" &&
    renewForm.pt_shift !== "evening";

  const openRenewModal = (m: MemberRecord) => {
    setFormError("");
    const plan = getPlanObject(m.plans);
    setRenewForm({
      plan_id: m.plan_id || plans[0]?.id || "",
      billing_date: todayStr,
      duration_days: "",
      expiry_date: "",
      registration_fee: "0",
      gym_fee: plan?.price ? String(plan.price) : "",
      class_fee: "",
      pt_fee: "",
      pt_shift: "",
      discount_amount: "0",
      paid_amount: "",
      payment_method: "cash",
      notes: "",
      idempotency_key: crypto.randomUUID(),
    });
    setViewingMember(null);
    setRenewing(m);
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewing) return;
    setFormError("");

    const regFeeCheck = parseOptionalAmount(renewForm.registration_fee);
    const gymFeeCheck = parseOptionalAmount(renewForm.gym_fee);
    const classFeeCheck = parseOptionalAmount(renewForm.class_fee);
    const ptFeeCheck = parseOptionalAmount(renewForm.pt_fee);

    if (
      regFeeCheck.invalid ||
      gymFeeCheck.invalid ||
      classFeeCheck.invalid ||
      ptFeeCheck.invalid
    ) {
      const msg = "Fee fields must be valid positive numbers, blank, or Nil.";
      setFormError(msg);
      setToast({ tone: "error", text: msg });
      return;
    }

    if (renewPreview.subtotal <= 0) {
      const msg =
        "Enter at least one fee greater than Rs. 0 to generate an invoice.";
      setFormError(msg);
      setToast({ tone: "error", text: msg });
      return;
    }

    if (renewPtNeedsShift) {
      const msg =
        "Please choose Morning or Evening shift for Personal Training.";
      setFormError(msg);
      setToast({ tone: "error", text: msg });
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "renew_member",
          member_id: renewing.id,
          ...renewForm,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        const msg = data.error || "Could not renew member.";
        setFormError(msg);
        setToast({ tone: "error", text: msg });
        return;
      }
      const updated = data.member as MemberRecord;
      const updatedLife = getMemberLifecycle(updated, todayStr);
      const updatedExp = toDateStr(updated.expiry_date, "");
      const updatedDue = Number(updated.due_amount || 0);
      const stillNeedsFollowUp =
        !updatedLife.isInactive &&
        (updatedLife.isExpired ||
          updatedDue > 0 ||
          (Boolean(updatedExp) && updatedLife.daysLeft <= 7));

      setFollowUps((prev) =>
        stillNeedsFollowUp
          ? prev.map((x) => (x.id === updated.id ? updated : x))
          : prev.filter((x) => x.id !== updated.id)
      );
      setRenewing(null);

      const invNo = String(data.invoice?.invoice_no || "");
      const paidAmt = Number(data.invoice?.paid_amount || 0);
      setToast({
        tone: "success",
        text: `Renewed ${updated.full_name} until ${formatDateDMY(
          updated.expiry_date,
          ""
        )}${
          invNo
            ? ` • Invoice ${invNo} (${formatDateDMY(renewForm.billing_date)})`
            : ""
        }.`,
        waAction:
          paidAmt > 0 && updated.phone
            ? {
                memberId: updated.id,
                phone: updated.phone,
                type: "payment_confirmation",
                dedupeKey: buildNotificationDedupeKey(
                  updated.id,
                  "payment_confirmation",
                  String(data.invoice?.payment_id || invNo)
                ),
                message: buildPaymentConfirmationMessage({
                  gymName,
                  memberName: updated.full_name || "Member",
                }),
                label: "Send Payment Confirmation",
                invoiceId: data.invoice?.invoice_id || null,
                paymentId: data.invoice?.payment_id || null,
              }
            : undefined,
      });
      router.refresh();
    } catch {
      const msg = "Network error. Please try again.";
      setFormError(msg);
      setToast({ tone: "error", text: msg });
    } finally {
      setSaving(false);
    }
  };

  const handleDecisionSubmit = async () => {
    if (!deciding) return;
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "owner_decision",
          member_id: deciding.member.id,
          decision: deciding.decision,
          notes: decisionNote,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not record decision.");
        return;
      }
      const updated = data.member as MemberRecord;
      const decisionType = deciding.decision;

      setFollowUps((prev) =>
        decisionType === "marked_inactive"
          ? prev.filter((x) => x.id !== updated.id)
          : prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setDeciding(null);
      setDecisionNote("");
      setToast({
        tone: "success",
        text: `${updated.full_name} ${
          decisionType === "marked_inactive" ? "marked Inactive" : "kept Active"
        }`,
        waAction: updated.phone
          ? {
              memberId: updated.id,
              phone: updated.phone,
              type:
                decisionType === "marked_inactive"
                  ? "status_inactive"
                  : "status_active",
              dedupeKey: buildNotificationDedupeKey(
                updated.id,
                decisionType === "marked_inactive"
                  ? "status_inactive"
                  : "status_active",
                todayStr
              ),
              message: buildStatusDecisionMessage({
                gymName,
                memberName: updated.full_name || "Member",
                decision: decisionType,
                expiryDate: toDateStr(updated.expiry_date, ""),
              }),
              label: "Notify on WhatsApp",
            }
          : undefined,
      });
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleWriteOffSubmit = async () => {
    if (!writingOff) return;
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "write_off_due",
          member_id: writingOff.id,
          mark_inactive: writeOffMarkInactive,
          reason: writeOffReason.trim() || "Member left gym with unpaid dues",
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not write off due.");
        return;
      }
      const updated = data.member as MemberRecord;
      const amt = Number(data.written_off_amount || 0);
      const updatedLife = getMemberLifecycle(updated, todayStr);
      const updatedExp = toDateStr(updated.expiry_date, "");
      const updatedDue = Number(updated.due_amount || 0);
      const stillNeedsFollowUp =
        !updatedLife.isInactive &&
        (updatedLife.isExpired ||
          updatedDue > 0 ||
          (Boolean(updatedExp) && updatedLife.daysLeft <= 7));

      setFollowUps((prev) =>
        stillNeedsFollowUp
          ? prev.map((x) => (x.id === updated.id ? updated : x))
          : prev.filter((x) => x.id !== updated.id)
      );
      setWritingOff(null);
      setToast({
        tone: "success",
        text: `Written off ${formatCurrency(amt)} for ${updated.full_name} (saved in History, not in profit).`,
      });
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const currentMonthKey = todayStr.slice(0, 7);
  const currentYear = Number(currentMonthKey.slice(0, 4));
  const [selYearStr, selMonthStr] = metrics.selectedMonth.split("-");
  const selYearNum = Number(selYearStr);
  const yearOptions = Array.from(
    new Set([currentYear - 2, currentYear - 1, currentYear, currentYear + 1, selYearNum])
  ).sort((a, b) => a - b);

  const goToMonth = (nextKey: string) => {
    startTransition(() => {
      if (nextKey === currentMonthKey) {
        router.push("/protected", { scroll: false });
      } else {
        router.push(`/protected?month=${nextKey}`, { scroll: false });
      }
    });
  };

  const handleSaveGym = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_gym", ...gymForm }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not update gym info.");
        return;
      }
      setGymInfo((prev) => ({
        ...prev,
        name: gymForm.name.trim(),
        phone: gymForm.phone.trim() || null,
        address: gymForm.address.trim() || null,
        manager_email: gymForm.manager_email.trim().toLowerCase() || null,
        payment_accounts: gymForm.payment_accounts.trim() || null,
      }));
      setEditingGym(false);
      setToast({ tone: "success", text: "Saved" });
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBiometric = async () => {
    setTogglingBio(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_biometric" }),
      });
      const data = await res.json();
      if (!data.ok) {
        setToast({
          tone: "error",
          text: data.error || "Could not toggle biometric gate.",
        });
        return;
      }
      setGymInfo((prev) => ({
        ...prev,
        biometric_enabled: Boolean(data.biometric_enabled),
      }));
      setToast({
        tone: "success",
        text: `Biometric ${data.biometric_enabled ? "ON" : "OFF"}`,
      });
    } finally {
      setTogglingBio(false);
    }
  };

  const handleAddPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_plan",
          name: planForm.name,
          plan_type: planForm.plan_type,
          duration_days: Number(planForm.duration_days || 30),
          price: Number(planForm.price || 0),
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not add plan.");
        return;
      }
      if (data.plan) {
        setPlans((prev) => [...prev, data.plan as PlanRecord]);
      }
      setPlanForm({
        name: "",
        plan_type: "With Cardio",
        duration_days: "30",
        price: "",
      });
      setShowAddPlan(false);
      setToast({ tone: "success", text: "Plan added" });
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async (plan: PlanRecord) => {
    const ok = window.confirm(
      `Delete plan "${plan.name || "Plan"}"? Existing members on it will keep their records (plan changes to Custom).`
    );
    if (!ok) return;
    setBusyPlanId(plan.id);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_plan", plan_id: plan.id }),
      });
      const data = await res.json();
      if (!data.ok) {
        setToast({
          tone: "error",
          text: data.error || "Could not delete plan.",
        });
        return;
      }
      setPlans((prev) => prev.filter((p) => p.id !== plan.id));
      setToast({ tone: "success", text: "Plan deleted" });
    } finally {
      setBusyPlanId(null);
    }
  };

  const morningTotal = metrics.morningPtRevenue + metrics.morningClassRevenue;
  const totalPtAndClass = morningTotal + metrics.eveningPtRevenue;
  const totalBilled = metrics.gymRevenue + metrics.totalDues;
  const collectionRate =
    totalBilled > 0 ? Math.round((metrics.gymRevenue / totalBilled) * 100) : 100;
  const hasAlerts =
    metrics.pendingDecisionCount > 0 ||
    metrics.graceCount > 0 ||
    metrics.expiringSoonCount > 0;

  const bannerExpiryParts: string[] = [];
  if (metrics.expiringTodayCount > 0) {
    bannerExpiryParts.push(
      metrics.expiringTodayCount === 1
        ? "1 member expires today"
        : `${metrics.expiringTodayCount} members expire today`
    );
  }
  if (metrics.expiringTomorrowCount > 0) {
    bannerExpiryParts.push(
      metrics.expiringTomorrowCount === 1
        ? "1 member expires tomorrow"
        : `${metrics.expiringTomorrowCount} members expire tomorrow`
    );
  }
  if (metrics.expiringIn2DaysCount > 0) {
    bannerExpiryParts.push(
      metrics.expiringIn2DaysCount === 1
        ? "1 member expires in 2 days"
        : `${metrics.expiringIn2DaysCount} members expire in 2 days`
    );
  }

  const cardExpiryParts: string[] = [];
  if (metrics.expiringTodayCount > 0) {
    cardExpiryParts.push(
      metrics.expiringTodayCount === 1
        ? "1 expires today"
        : `${metrics.expiringTodayCount} expire today`
    );
  }
  if (metrics.expiringTomorrowCount > 0) {
    cardExpiryParts.push(
      metrics.expiringTomorrowCount === 1
        ? "1 expires tomorrow"
        : `${metrics.expiringTomorrowCount} expire tomorrow`
    );
  }
  if (metrics.expiringIn2DaysCount > 0) {
    cardExpiryParts.push(
      metrics.expiringIn2DaysCount === 1
        ? "1 expires in 2 days"
        : `${metrics.expiringIn2DaysCount} expire in 2 days`
    );
  }
  const activeCardSubtext =
    cardExpiryParts.length > 0
      ? cardExpiryParts.join(" • ")
      : "None expiring soon";

  const remindButtonLabel =
    metrics.expiringSoonCount === metrics.expiringTodayCount &&
    metrics.expiringTodayCount > 0
      ? metrics.expiringTodayCount === 1
        ? "Remind Member Due Today"
        : `Remind ${metrics.expiringTodayCount} Due Today`
      : "Remind Expiring Members";

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-xl border border-emerald-500/25 bg-card/75 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-emerald-500">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {isOwner ? "Owner Dashboard" : "Manager Dashboard"} • {formatDateDMY(todayStr)}
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            {gymName}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {gymInfo.address || "Gym Operations"}
            {gymInfo.phone ? ` • ${gymInfo.phone}` : ""}
            {isOwner && gymInfo.manager_email
              ? ` • Manager: ${gymInfo.manager_email}`
              : ""}
            {isOwner && (
              <span className="ml-2">
                {gymInfo.payment_accounts?.trim() ? (
                  <span className="text-cyan-400">• Payment accounts saved</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setFormError("");
                      setEditingGym(true);
                    }}
                    className="text-amber-400 underline"
                  >
                    • Add online payment accounts
                  </button>
                )}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/protected/attendance"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-500/35 bg-blue-500/15 text-blue-400 hover:bg-blue-500/25"
          >
            <CalendarCheck2 className="h-3.5 w-3.5" />
            Today: {metrics.todayAttendance}/
            {metrics.activeCount +
              metrics.graceCount +
              metrics.pendingDecisionCount +
              metrics.keptActiveCount}
          </Link>

          {isOwner && (
            <>
              <button
                type="button"
                disabled={togglingBio}
                onClick={handleToggleBiometric}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  gymInfo.biometric_enabled
                    ? "bg-blue-500/15 border-blue-500/40 text-blue-400"
                    : "bg-background hover:bg-muted text-muted-foreground"
                }`}
              >
                Biometric: {gymInfo.biometric_enabled ? "ON" : "OFF"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormError("");
                  setGymForm({
                    name: String(gymInfo.name || ""),
                    phone: String(gymInfo.phone || ""),
                    address: String(gymInfo.address || ""),
                    manager_email: String(gymInfo.manager_email || ""),
                    payment_accounts: String(gymInfo.payment_accounts || ""),
                  });
                  setEditingGym(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border bg-background hover:bg-muted"
              >
                <Settings className="h-3.5 w-3.5" />
                Gym Settings
              </button>
            </>
          )}
        </div>
      </div>

      {/* Follow-Up Alerts Strip */}
      {hasAlerts && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-0.5">
              <div className="font-semibold text-red-700 dark:text-red-400">
                Action Needed on Member Follow-Ups
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground">
                {metrics.pendingDecisionCount > 0 && (
                  <strong className="text-red-600 dark:text-red-400">
                    {metrics.pendingDecisionCount === 1
                      ? "1 pending owner decision"
                      : `${metrics.pendingDecisionCount} pending owner decisions`}
                  </strong>
                )}
                {metrics.graceCount > 0 && (
                  <strong className="text-amber-400">
                    {metrics.graceCount} in 7-day grace period
                  </strong>
                )}
                {bannerExpiryParts.map((part) => (
                  <strong
                    key={part}
                    className="text-red-600 dark:text-red-400"
                  >
                    {part}
                  </strong>
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(metrics.pendingDecisionCount > 0 || metrics.graceCount > 0) && (
              <Link
                href="/protected/members/expired"
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/35 hover:bg-rose-500/30"
              >
                Review Expired & Grace
              </Link>
            )}
            {metrics.expiringSoonCount > 0 && (
              <Link
                href="/protected/members/active"
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-500"
              >
                {remindButtonLabel}
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Member Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link
          href="/protected/members"
          className="rounded-xl border bg-card/70 p-4 hover:border-emerald-500/50 transition-colors space-y-1"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>All Members</span>
            <Users className="h-4 w-4" />
          </div>
          <div className="text-2xl font-extrabold">{metrics.totalMembers}</div>
          <div className="text-[11px] text-emerald-500 inline-flex items-center gap-1">
            Open list <ArrowRight className="h-3 w-3" />
          </div>
        </Link>

        <Link
          href="/protected/members/active"
          className="rounded-xl border border-green-500/35 bg-green-500/10 p-4 hover:border-green-500/60 transition-colors space-y-1"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-green-700 dark:text-green-400">
            <span>Active Members</span>
            <UserCheck className="h-4 w-4" />
          </div>
          <div className="text-2xl font-extrabold text-green-700 dark:text-green-400">
            {metrics.activeCount}
          </div>
          <div
            className={`text-[11px] ${
              metrics.expiringSoonCount > 0
                ? "text-red-600 dark:text-red-400 font-semibold"
                : "text-muted-foreground"
            }`}
          >
            {activeCardSubtext}
          </div>
        </Link>

        <Link
          href="/protected/members/expired"
          className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 hover:border-amber-500/60 transition-colors space-y-1"
        >
          <div className="flex items-center justify-between text-xs text-amber-400">
            <span>Expired & Grace</span>
            <ClockAlert className="h-4 w-4" />
          </div>
          <div className="text-2xl font-extrabold text-amber-400">
            {metrics.graceCount +
              metrics.pendingDecisionCount +
              metrics.keptActiveCount}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {metrics.graceCount} grace • {metrics.pendingDecisionCount} pending
          </div>
        </Link>

        <Link
          href="/protected/members/inactive"
          className="rounded-xl border bg-card/70 p-4 hover:border-zinc-500/50 transition-colors space-y-1"
        >
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Inactive Members</span>
            <UserX className="h-4 w-4" />
          </div>
          <div className="text-2xl font-extrabold">{metrics.inactiveCount}</div>
          <div className="text-[11px] text-muted-foreground">
            Manually deactivated
          </div>
        </Link>
      </div>

      {/* Owner Financial Snapshot with Direct Month Picker */}
      {isOwner && (
        <div className="rounded-xl border bg-card/70 p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-base flex items-center gap-2">
                <Wallet className="h-4 w-4 text-emerald-500" />
                Financial Summary — {metrics.monthLabel}
              </h2>
              <p className="text-xs text-muted-foreground">
                Pick any month to check its totals (shows Rs. 0 if empty).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={isPendingMonth}
                onClick={() => goToMonth(shiftMonthKey(metrics.selectedMonth, -1))}
                className="p-1.5 rounded-lg border bg-background hover:bg-muted disabled:opacity-50"
                title="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <select
                value={selMonthStr}
                disabled={isPendingMonth}
                onChange={(e) => goToMonth(`${selYearStr}-${e.target.value}`)}
                aria-label="Select month"
                className="px-2.5 py-1.5 rounded-lg border bg-background font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>

              <select
                value={selYearStr}
                disabled={isPendingMonth}
                onChange={(e) => goToMonth(`${e.target.value}-${selMonthStr}`)}
                aria-label="Select year"
                className="px-2.5 py-1.5 rounded-lg border bg-background font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={isPendingMonth}
                onClick={() => goToMonth(shiftMonthKey(metrics.selectedMonth, 1))}
                className="p-1.5 rounded-lg border bg-background hover:bg-muted disabled:opacity-50"
                title="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              {metrics.selectedMonth !== currentMonthKey && (
                <button
                  type="button"
                  disabled={isPendingMonth}
                  onClick={() => goToMonth(currentMonthKey)}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-500/35 text-emerald-500 font-semibold hover:bg-emerald-500/10"
                >
                  This Month
                </button>
              )}

              {isPendingMonth && (
                <span className="text-muted-foreground ml-1">Loading...</span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5">
              <div className="text-[11px] uppercase font-semibold text-muted-foreground">
                Gym Fees Only
              </div>
              <div className="text-xl font-extrabold text-emerald-500 mt-1">
                {formatCurrency(metrics.gymRevenue)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {collectionRate}% of billed gym fees
              </div>
            </div>

            <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3.5">
              <div className="text-[11px] uppercase font-semibold text-muted-foreground">
                Pending Dues
              </div>
              <div className="text-xl font-extrabold text-amber-400 mt-1">
                {formatCurrency(metrics.totalDues)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                Across all members
              </div>
            </div>

            <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-3.5">
              <div className="text-[11px] uppercase font-semibold text-muted-foreground">
                Expenses
              </div>
              <div className="text-xl font-extrabold text-rose-400 mt-1">
                {formatCurrency(metrics.monthExpenses)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                Gym overhead
              </div>
            </div>

            <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 p-3.5">
              <div className="text-[11px] uppercase font-semibold text-muted-foreground">
                Gym Net Profit
              </div>
              <div
                className={`text-xl font-extrabold mt-1 ${
                  metrics.gymNetProfit >= 0
                    ? "text-green-600 dark:text-green-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {formatCurrency(metrics.gymNetProfit)}
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                Gym fees minus expenses
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="rounded-lg border border-cyan-500/25 bg-cyan-500/5 p-3 text-xs">
              <div className="font-semibold text-cyan-400">
                Morning Training
              </div>
              <div className="text-lg font-bold mt-0.5">
                {formatCurrency(morningTotal)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                PT: {formatCurrency(metrics.morningPtRevenue)} • Class:{" "}
                {formatCurrency(metrics.morningClassRevenue)}
              </div>
            </div>

            <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-3 text-xs">
              <div className="font-semibold text-indigo-400">
                Evening Training
              </div>
              <div className="text-lg font-bold mt-0.5">
                {formatCurrency(metrics.eveningPtRevenue)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Evening PT only (no group class)
              </div>
            </div>

            <div className="rounded-lg border border-zinc-500/30 bg-muted/20 p-3 text-xs">
              <div className="font-semibold text-foreground">
                Personal Training & Class Total
              </div>
              <div className="text-lg font-bold mt-0.5">
                {formatCurrency(totalPtAndClass)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                PT & Class only (gym fees not included)
                {metrics.voidedCount > 0 ? ` • Voided: ${metrics.voidedCount}` : ""}
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <Link
              href="/protected/reports"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-500 hover:underline"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Full Reports & Profit →
            </Link>
          </div>
        </div>
      )}

      {/* Quick Shortcuts + Membership Plans */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border bg-card/70 p-5 space-y-3">
          <h2 className="font-bold text-base">Quick Shortcuts</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <Link
              href="/protected/members"
              className="flex items-center gap-2.5 p-3 rounded-lg border bg-background/70 hover:bg-muted text-sm font-medium"
            >
              <Users className="h-4 w-4 text-emerald-500" />
              Manage & Register Members
            </Link>
            <Link
              href="/protected/attendance"
              className="flex items-center gap-2.5 p-3 rounded-lg border bg-background/70 hover:bg-muted text-sm font-medium"
            >
              <CalendarCheck2 className="h-4 w-4 text-blue-500" />
              Attendance Register
            </Link>
            <Link
              href="/protected/invoices"
              className="flex items-center gap-2.5 p-3 rounded-lg border bg-background/70 hover:bg-muted text-sm font-medium"
            >
              <FileText className="h-4 w-4 text-teal-500" />
              Combined Invoices & Receipts
            </Link>
            {isOwner && (
              <Link
                href="/protected/expenses"
                className="flex items-center gap-2.5 p-3 rounded-lg border bg-background/70 hover:bg-muted text-sm font-medium"
              >
                <Receipt className="h-4 w-4 text-rose-400" />
                Log & Track Expenses
              </Link>
            )}
          </div>
        </div>

        <div className="rounded-xl border bg-card/70 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-base">
                Membership Plans ({plans.length})
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Base gym plans (PT & Morning Class are added on the combined
                invoice).
              </p>
            </div>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setFormError("");
                  setShowAddPlan(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Plan
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {plans.length > 0 ? (
              plans.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg border bg-background/60 text-xs"
                >
                  <div>
                    <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                      <span>{p.name}</span>
                      {p.plan_type && p.plan_type !== p.name && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                          {p.plan_type}
                        </span>
                      )}
                    </div>
                    <div className="text-muted-foreground mt-0.5">
                      {Number(p.duration_days || 30)} days •{" "}
                      {formatCurrency(p.price)}
                    </div>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      disabled={busyPlanId === p.id}
                      onClick={() => handleDeletePlan(p)}
                      className="p-1.5 rounded-md border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                      title="Delete plan"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground py-6 text-center">
                No plans added yet.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Follow-Ups & Upcoming Renewals (Due / Grace / Pending / Next 7 Days) */}
      <div className="rounded-xl border bg-card/70 overflow-hidden">
        <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base flex items-center gap-2">
              <ClockAlert className="h-4 w-4 text-amber-400" />
              Follow-Ups & Upcoming Renewals ({followUpCounts.all})
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Grace period, pending owner decisions, unpaid dues, and members due within 7 days.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { id: "all" as const, label: `All (${followUpCounts.all})` },
              {
                id: "overdue" as const,
                label: `Pending & Grace (${followUpCounts.overdue})`,
              },
              {
                id: "due7" as const,
                label: `Next 7 Days (${followUpCounts.due7})`,
              },
              {
                id: "dues" as const,
                label: `Has Dues (${followUpCounts.dues})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFollowUpTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
                  followUpTab === tab.id
                    ? "bg-emerald-500 text-zinc-950 border-emerald-500 font-semibold"
                    : "bg-background hover:bg-muted text-muted-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b bg-muted/30 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Reg #</th>
                <th className="p-3">Member</th>
                <th className="p-3">Expiry / Days</th>
                <th className="p-3">Status</th>
                <th className="p-3">Dues</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleFollowUps.length > 0 ? (
                visibleFollowUps.map((m) => {
                  const life = getMemberLifecycle(m, todayStr);
                  const expStr = toDateStr(m.expiry_date, "");
                  const dueAmt = Number(m.due_amount || 0);
                  const woDueAmt = Number(m.written_off_due || 0);
                  const isDueSoon7 =
                    !life.isExpired &&
                    Boolean(expStr) &&
                    life.daysLeft >= 3 &&
                    life.daysLeft <= 7;
                  const reminderType: NotificationRecord["notification_type"] =
                    life.state === "grace_period" ||
                    life.state === "pending_decision"
                      ? "grace_overdue"
                      : "expiry_2d";
                  const reminderKey = buildNotificationDedupeKey(
                    m.id,
                    reminderType,
                    `${expStr}:${todayStr}`
                  );
                  const reminderMode =
                    life.state === "grace_period"
                      ? "grace_overdue"
                      : life.isExpired
                      ? "expired"
                      : life.state === "expiring_soon" || isDueSoon7
                      ? "expiring"
                      : "active";

                  return (
                    <tr
                      key={m.id}
                      className={`border-b transition-colors align-top ${
                        life.state === "expiring_soon" ||
                        life.state === "pending_decision"
                          ? "bg-red-500/10 hover:bg-red-500/15 border-l-4 border-l-red-500"
                          : life.state === "grace_period"
                          ? "bg-amber-500/5 hover:bg-amber-500/10 border-l-4 border-l-amber-500"
                          : "hover:bg-muted/20"
                      }`}
                    >
                      <td className="p-3 font-mono text-xs font-bold text-emerald-500">
                        {m.reg_no ? `#${m.reg_no}` : "—"}
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => setViewingMember(m)}
                          className="font-semibold text-left hover:underline text-foreground"
                        >
                          {m.full_name}
                        </button>
                        <div className="text-xs text-muted-foreground">
                          {m.phone || "No phone"}
                        </div>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="font-mono font-medium">
                          {expStr ? formatDateDMY(expStr) : "—"}
                        </div>
                        <div
                          className={`mt-0.5 ${
                            life.isExpired || life.state === "expiring_soon"
                              ? "text-red-600 dark:text-red-400 font-bold"
                              : isDueSoon7
                              ? "text-amber-400 font-semibold"
                              : "text-muted-foreground"
                          }`}
                        >
                          {expStr
                            ? life.daysLeft < 0
                              ? `${life.daysOverdue}d overdue`
                              : life.daysLeft === 0
                              ? "Expires today"
                              : `${life.daysLeft}d left`
                            : "No expiry"}
                        </div>
                      </td>
                      <td className="p-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            isDueSoon7
                              ? "bg-amber-500/15 text-amber-400 border border-amber-500/35"
                              : life.badgeClass
                          }`}
                        >
                          {isDueSoon7 ? `Due in ${life.daysLeft}d` : life.badgeLabel}
                        </span>
                        {notifByKey.has(reminderKey) && (
                          <div className="text-[10px] text-emerald-500 mt-1">
                            Reminder{" "}
                            {notifByKey.get(reminderKey)?.status === "sent"
                              ? "sent"
                              : "opened"}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        {dueAmt > 0 ? (
                          <div>
                            <span className="font-semibold text-amber-400">
                              {formatCurrency(dueAmt)}
                            </span>
                            {woDueAmt > 0 && (
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                W/O: {formatCurrency(woDueAmt)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div>
                            <span className="text-green-700 dark:text-green-400 font-medium">
                              Paid
                            </span>
                            {woDueAmt > 0 && (
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400">
                                W/O: {formatCurrency(woDueAmt)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openRenewModal(m)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 hover:bg-emerald-500/25"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Renew
                          </button>

                          <WhatsAppAction
                            memberId={m.id}
                            phone={m.phone}
                            notificationType={reminderType}
                            dedupeKey={reminderKey}
                            message={buildFeeReminderMessage({
                              gymName,
                              memberName: m.full_name || "Member",
                              expiryDate: expStr,
                              dueAmount: dueAmt,
                              mode: reminderMode,
                              daysLeft: life.daysLeft,
                              daysOverdue: life.daysOverdue,
                              paymentAccounts,
                            })}
                            label={
                              life.state === "expiring_soon"
                                ? `Remind (${
                                    life.daysLeft === 0 ? "Today" : `${life.daysLeft}d`
                                  })`
                                : isDueSoon7
                                ? `Remind (${life.daysLeft}d)`
                                : "Remind"
                            }
                            existingNotification={notifByKey.get(reminderKey)}
                            onLogged={handleNotificationLogged}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border ${
                              life.state === "expiring_soon" ||
                              life.state === "pending_decision"
                                ? "border-red-500/50 bg-red-500/20 text-red-700 dark:text-red-400 hover:bg-red-500/30"
                                : "border-amber-500/40 bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                            }`}
                          />

                          {isOwner && life.needsOwnerDecision && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormError("");
                                setDecisionNote("");
                                setDeciding({
                                  member: m,
                                  decision: "kept_active",
                                });
                              }}
                              className="px-2 py-1 text-[11px] font-semibold rounded-md border border-blue-500/35 bg-blue-500/15 text-blue-400 hover:bg-blue-500/25"
                            >
                              Keep Active
                            </button>
                          )}

                          {isOwner &&
                            (life.needsOwnerDecision ||
                              life.state === "kept_active") && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFormError("");
                                  setDecisionNote("");
                                  setDeciding({
                                    member: m,
                                    decision: "marked_inactive",
                                  });
                                }}
                                className="px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-500/35 bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
                              >
                                Make Inactive
                              </button>
                            )}

                          {isOwner && dueAmt > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormError("");
                                setWriteOffReason("Member left gym");
                                setWriteOffMarkInactive(true);
                                setWritingOff(m);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-zinc-500/40 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-500/20"
                              title="Remove unpaid due from Dues & Profit — keep in History"
                            >
                              <UserX className="h-3 w-3" />
                              Write Off Due
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setViewingMember(m)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border hover:bg-muted"
                          >
                            <Eye className="h-3 w-3" />
                            View
                          </button>

                          <Link
                            href={`/protected/members/${m.id}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-blue-500/30 text-blue-400 hover:bg-blue-500/10"
                          >
                            <History className="h-3 w-3" />
                            History
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    className="p-8 text-center text-xs text-muted-foreground"
                  >
                    No members need follow-up in this filter right now.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* READ-ONLY MEMBER DETAILS POPUP */}
      {viewingMember && (() => {
        const life = getMemberLifecycle(viewingMember, todayStr);
        const plan = getPlanObject(viewingMember.plans);
        const joinStr = toDateStr(viewingMember.join_date, "");
        const expStr = toDateStr(viewingMember.expiry_date, "");
        const trainingLabel =
          viewingMember.trainer_shift === "morning" && viewingMember.class_enrolled
            ? "Morning Class"
            : viewingMember.trainer_shift === "morning"
            ? "Morning PT"
            : viewingMember.trainer_shift === "evening"
            ? "Evening PT"
            : "None";

        return (
          <Modal
            title={`Member Details — ${viewingMember.full_name || "Member"}`}
            onClose={() => setViewingMember(null)}
          >
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {viewingMember.reg_no && (
                  <span className="font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                    #{viewingMember.reg_no}
                  </span>
                )}
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${life.badgeClass}`}
                >
                  {life.badgeLabel}
                </span>
                {expStr && (
                  <span className="text-muted-foreground">
                    {life.daysLeft < 0
                      ? `${life.daysOverdue}d overdue`
                      : life.daysLeft === 0
                      ? "Expires today"
                      : `${life.daysLeft}d left`}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-background/60 p-3.5">
                <DetailItem label="Full Name" value={viewingMember.full_name || "—"} />
                <DetailItem
                  label="Father / Husband Name"
                  value={viewingMember.father_husband_name || "—"}
                />
                <DetailItem label="Phone / WhatsApp" value={viewingMember.phone || "—"} />
                <DetailItem label="CNIC" value={viewingMember.cnic || "—"} mono />
                <DetailItem label="Gender" value={viewingMember.gender || "—"} />
                <DetailItem
                  label="Emergency Contact"
                  value={viewingMember.emergency_contact || "—"}
                />
                <div className="sm:col-span-2">
                  <DetailItem label="Address" value={viewingMember.address || "—"} />
                </div>
                <DetailItem
                  label="Joining Date"
                  value={joinStr ? formatDateDMY(joinStr) : "—"}
                  mono
                />
                <DetailItem
                  label="Expiry Date"
                  value={expStr ? formatDateDMY(expStr) : "—"}
                  mono
                />
                <DetailItem
                  label="Membership Plan"
                  value={
                    plan
                      ? `${plan.name || "Plan"}${
                          plan.plan_type && plan.plan_type !== plan.name
                            ? ` (${plan.plan_type})`
                            : ""
                        }`
                      : "Custom Plan"
                  }
                />
                <DetailItem label="Training / Shift" value={trainingLabel} />
                <DetailItem
                  label="Registration Fee"
                  value={
                    Number(viewingMember.registration_fee || 0) > 0
                      ? formatCurrency(viewingMember.registration_fee)
                      : "Nil"
                  }
                />
                <DetailItem
                  label="Pending Due"
                  value={
                    Number(viewingMember.due_amount || 0) > 0
                      ? formatCurrency(viewingMember.due_amount)
                      : "Paid (Rs. 0)"
                  }
                />
                {Number(viewingMember.written_off_due || 0) > 0 && (
                  <DetailItem
                    label="Written-Off Due (History)"
                    value={formatCurrency(viewingMember.written_off_due)}
                  />
                )}
              </div>

              {(viewingMember.left_at || viewingMember.returned_at) && (
                <div className="space-y-0.5 text-[11px] text-muted-foreground">
                  {viewingMember.left_at && (
                    <div>Marked inactive: {formatDateTimePKT(viewingMember.left_at)}</div>
                  )}
                  {viewingMember.returned_at && (
                    <div>Last returned: {formatDateTimePKT(viewingMember.returned_at)}</div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap justify-between items-center gap-2 pt-2 border-t">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openRenewModal(viewingMember)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 border border-emerald-500/35 font-semibold hover:bg-emerald-500/25"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Renew
                  </button>
                  <Link
                    href={`/protected/members/${viewingMember.id}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/35 text-blue-400 font-semibold hover:bg-blue-500/10"
                  >
                    <History className="h-3.5 w-3.5" />
                    Open Full History
                  </Link>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingMember(null)}
                  className="px-4 py-1.5 border rounded-lg hover:bg-muted font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* SIMPLE RENEW MODAL */}
      {renewing && (
        <Modal
          title={`Renew — ${renewing.full_name}`}
          subtitle="Creates ONE combined invoice for this billing period."
          onClose={() => setRenewing(null)}
        >
          <form onSubmit={handleRenewSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Membership Plan">
                <select
                  value={renewForm.plan_id}
                  onChange={(e) => {
                    const p = plans.find((x) => x.id === e.target.value);
                    setRenewForm({
                      ...renewForm,
                      plan_id: e.target.value,
                      gym_fee: p?.price ? String(p.price) : renewForm.gym_fee,
                    });
                  }}
                  className={inputCls}
                >
                  <option value="">Custom Plan</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatPlanOption(p)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Billing Date">
                <input
                  type="date"
                  value={renewForm.billing_date}
                  onChange={(e) =>
                    setRenewForm({ ...renewForm, billing_date: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Duration Override (days)">
                <input
                  type="number"
                  min={1}
                  value={renewForm.duration_days}
                  onChange={(e) =>
                    setRenewForm({ ...renewForm, duration_days: e.target.value })
                  }
                  placeholder="Auto (plan days)"
                  className={inputCls}
                />
              </Field>
              <Field label="Custom New Expiry">
                <input
                  type="date"
                  value={renewForm.expiry_date}
                  onChange={(e) =>
                    setRenewForm({ ...renewForm, expiry_date: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>

            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Registration Fee (Rs or Nil)">
                  <input
                    type="text"
                    value={renewForm.registration_fee}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, registration_fee: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Gym Membership Fee (Rs or Nil)">
                  <input
                    type="text"
                    value={renewForm.gym_fee}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, gym_fee: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Morning Class Fee (Rs or Nil)">
                  <input
                    type="text"
                    value={renewForm.class_fee}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, class_fee: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Personal Training Fee (Rs or Nil)">
                  <input
                    type="text"
                    value={renewForm.pt_fee}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, pt_fee: e.target.value })
                    }
                    className={inputCls}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <Field
                  label={`PT Shift${
                    renewing.trainer_shift
                      ? ` (Prev: ${
                          renewing.trainer_shift === "evening"
                            ? "Evening"
                            : "Morning"
                        })`
                      : ""
                  }`}
                >
                  <select
                    value={renewForm.pt_shift}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, pt_shift: e.target.value })
                    }
                    className={`${inputCls} ${
                      renewPtNeedsShift
                        ? "border-amber-500 ring-1 ring-amber-500/40"
                        : ""
                    }`}
                  >
                    <option value="">Select shift...</option>
                    <option value="morning">Morning</option>
                    <option value="evening">Evening</option>
                  </select>
                  {renewPtNeedsShift && (
                    <span className="block text-[10px] text-amber-400 mt-0.5">
                      Required for PT fee
                    </span>
                  )}
                </Field>
                <Field label="Discount (Rs)">
                  <input
                    type="number"
                    min={0}
                    value={renewForm.discount_amount}
                    onChange={(e) =>
                      setRenewForm({
                        ...renewForm,
                        discount_amount: e.target.value,
                      })
                    }
                    className={inputCls}
                  />
                </Field>
                <Field label="Payment Method">
                  <select
                    value={renewForm.payment_method}
                    onChange={(e) =>
                      setRenewForm({
                        ...renewForm,
                        payment_method: e.target.value,
                      })
                    }
                    className={inputCls}
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm.value} value={pm.value}>
                        {pm.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs">
                <span>
                  Grand Total:{" "}
                  <strong className="text-emerald-500">
                    {formatCurrency(renewPreview.total)}
                  </strong>
                  {renewPreview.subtotal <= 0 && (
                    <span className="ml-1.5 text-[10px] text-amber-400 font-medium">
                      (enter at least one fee)
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">Paid Now:</span>
                  <input
                    type="number"
                    min={0}
                    max={renewPreview.total}
                    value={renewForm.paid_amount}
                    onChange={(e) =>
                      setRenewForm({ ...renewForm, paid_amount: e.target.value })
                    }
                    placeholder={`Full (${renewPreview.total})`}
                    className="w-28 p-1.5 text-xs border rounded-md bg-background"
                  />
                </div>
              </div>
            </div>

            {formError && <ErrorBox text={formError} />}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenewing(null)}
                className="px-4 py-2 text-xs font-medium border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {saving ? "Processing..." : "Confirm & Generate Invoice"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* OWNER EXPIRY DECISION MODAL */}
      {deciding && (
        <Modal
          title={
            deciding.decision === "marked_inactive"
              ? `Mark Inactive — ${deciding.member.full_name}`
              : `Keep Active — ${deciding.member.full_name}`
          }
          subtitle="Owner decision is saved to audit logs and member history."
          onClose={() => setDeciding(null)}
        >
          <div className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <Field label="Optional Note">
              <textarea
                rows={3}
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="e.g. Member promised to pay on Friday"
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeciding(null)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDecisionSubmit}
                className={`px-4 py-2 text-xs font-semibold rounded-lg text-white ${
                  deciding.decision === "marked_inactive"
                    ? "bg-rose-600 hover:bg-rose-500"
                    : "bg-blue-600 hover:bg-blue-500"
                }`}
              >
                {saving
                  ? "Saving..."
                  : deciding.decision === "marked_inactive"
                  ? "Confirm Mark Inactive"
                  : "Confirm Keep Active"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* WRITE OFF DUE MODAL (OWNER ONLY) */}
      {writingOff && (
        <Modal
          title={`Write Off Due — ${writingOff.full_name}`}
          subtitle={`Pending due: ${formatCurrency(writingOff.due_amount)}`}
          onClose={() => setWritingOff(null)}
        >
          <div className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <p className="text-xs text-muted-foreground">
              Removes this unpaid due from <strong>Dues</strong> without
              recording a payment—so it will <strong>NOT</strong> affect Revenue
              or Net Profit. It stays permanently in this member&apos;s{" "}
              <strong>History</strong>.
            </p>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={writeOffMarkInactive}
                onChange={(e) => setWriteOffMarkInactive(e.target.checked)}
              />
              Also mark member Inactive (left gym)
            </label>
            <Field label="Reason (saved in Member History & Audit Log)">
              <input
                value={writeOffReason}
                onChange={(e) => setWriteOffReason(e.target.value)}
                placeholder="e.g. Member left gym without paying"
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWritingOff(null)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleWriteOffSubmit}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-700 text-white hover:bg-zinc-600 disabled:opacity-60"
              >
                {saving ? "Processing..." : "Confirm Write Off"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* EDIT GYM SETTINGS MODAL */}
      {editingGym && (
        <Modal
          title="Gym Profile, Manager & Payment Accounts"
          onClose={() => setEditingGym(false)}
        >
          <form onSubmit={handleSaveGym} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Gym Name *">
                <input
                  required
                  value={gymForm.name}
                  onChange={(e) =>
                    setGymForm({ ...gymForm, name: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Gym Phone / WhatsApp">
                <input
                  value={gymForm.phone}
                  onChange={(e) =>
                    setGymForm({ ...gymForm, phone: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Address / City">
                <input
                  value={gymForm.address}
                  onChange={(e) =>
                    setGymForm({ ...gymForm, address: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Manager Login Email (Optional)">
                <input
                  type="email"
                  value={gymForm.manager_email}
                  onChange={(e) =>
                    setGymForm({ ...gymForm, manager_email: e.target.value })
                  }
                  placeholder="manager@gym.com"
                  className={inputCls}
                />
              </Field>
            </div>
            <Field label="Online Payment Accounts (Shown automatically in WhatsApp reminders)">
              <textarea
                rows={5}
                value={gymForm.payment_accounts}
                onChange={(e) =>
                  setGymForm({ ...gymForm, payment_accounts: e.target.value })
                }
                placeholder={`1. Meezan Bank — Title / Account # / IBAN\n2. EasyPaisa — Number\n3. NayaPay — Number`}
                className={`${inputCls} font-mono`}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingGym(false)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save Settings"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ADD PLAN MODAL */}
      {showAddPlan && (
        <Modal
          title="Add Membership Plan"
          onClose={() => setShowAddPlan(false)}
        >
          <form onSubmit={handleAddPlan} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <Field label="Package Name *">
              <input
                required
                value={planForm.name}
                onChange={(e) =>
                  setPlanForm({ ...planForm, name: e.target.value })
                }
                placeholder="e.g. Standard Monthly"
                className={inputCls}
              />
            </Field>
            <Field label="Gym Fee Option">
              <select
                value={planForm.plan_type}
                onChange={(e) =>
                  setPlanForm({ ...planForm, plan_type: e.target.value })
                }
                className={inputCls}
              >
                {PLAN_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Duration (Days) *">
                <input
                  type="number"
                  min={1}
                  required
                  value={planForm.duration_days}
                  onChange={(e) =>
                    setPlanForm({ ...planForm, duration_days: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Gym Fee (Rs.) *">
                <input
                  type="number"
                  min={0}
                  required
                  value={planForm.price}
                  onChange={(e) =>
                    setPlanForm({ ...planForm, price: e.target.value })
                  }
                  placeholder="3500"
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddPlan(false)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {saving ? "Adding..." : "Save Plan"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Compact Auto-Dismissing Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-xs rounded-lg border px-3 py-2 shadow-lg space-y-1.5 ${
            toast.tone === "error"
              ? "bg-red-950/95 border-red-500/50 text-red-100"
              : "bg-card border-green-500/40 text-foreground"
          }`}
        >
          <div className="flex items-start justify-between gap-2 text-xs font-medium">
            <div className="flex items-start gap-1.5">
              <CheckCircle2
                className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                  toast.tone === "error" ? "text-red-400" : "text-green-500"
                }`}
              />
              <span>{toast.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="opacity-60 hover:opacity-100 mt-0.5"
              aria-label="Close"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {toast.waAction && (
            <div className="flex justify-end">
              <WhatsAppAction
                memberId={toast.waAction.memberId}
                phone={toast.waAction.phone}
                notificationType={toast.waAction.type}
                dedupeKey={toast.waAction.dedupeKey}
                message={toast.waAction.message}
                label={toast.waAction.label}
                relatedInvoiceId={toast.waAction.invoiceId}
                relatedPaymentId={toast.waAction.paymentId}
                onLogged={handleNotificationLogged}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const inputCls =
  "w-full p-2 text-xs border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-emerald-500/40";

function DetailItem({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="space-y-0.5">
      <div className="text-[10px] uppercase font-semibold tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className={`text-xs font-medium text-foreground ${mono ? "font-mono" : ""}`}>
        {value}
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </label>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div className="p-2.5 text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg">
      {text}
    </div>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border bg-card p-5 shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-2 border-b pb-3">
          <div>
            <h2 className="font-bold text-base">{title}</h2>
            {subtitle && (
              <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md border hover:bg-muted text-muted-foreground"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
