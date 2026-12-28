"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Edit3,
  Eye,
  History,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { WhatsAppAction } from "@/components/whatsapp-action";
import {
  addDays,
  buildFeeReminderMessage,
  buildNotificationDedupeKey,
  buildPaymentConfirmationMessage,
  buildStatusDecisionMessage,
  buildWelcomeMessage,
  COUNTRY_CODES,
  formatCNIC,
  formatCurrency,
  formatDateDMY,
  formatDateTimePKT,
  formatPlanOption,
  formatTimePKT,
  getMemberLifecycle,
  getPlanObject,
  isEligibleForWelcome,
  parseOptionalAmount,
  PAYMENT_METHODS,
  sortMembersByPriority,
  toDateStr,
  type GymRecord,
  type MemberRecord,
  type NotificationRecord,
  type PlanRecord,
} from "@/lib/gym-helpers";

interface MembersWorkspaceProps {
  mode: "all" | "active" | "inactive" | "expired";
  title: string;
  description: string;
  gym: GymRecord;
  isOwner: boolean;
  todayStr: string;
  initialMembers: MemberRecord[];
  plans: PlanRecord[];
  initialCheckedInMap: Record<string, string>;
  initialNotifications: NotificationRecord[];
}

interface ToastState {
  tone: "success" | "warning" | "error";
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

export function MembersWorkspace({
  mode,
  title,
  description,
  gym,
  isOwner,
  todayStr,
  initialMembers,
  plans,
  initialCheckedInMap,
  initialNotifications,
}: MembersWorkspaceProps) {
  const router = useRouter();
  const [members, setMembers] = useState<MemberRecord[]>(initialMembers);
  const [checkedInMap, setCheckedInMap] =
    useState<Record<string, string>>(initialCheckedInMap);
  const [notifications, setNotifications] =
    useState<NotificationRecord[]>(initialNotifications);
  const [searchQuery, setSearchQuery] = useState("");
  const [subFilter, setSubFilter] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [viewingMember, setViewingMember] = useState<MemberRecord | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<MemberRecord | null>(null);
  const [renewing, setRenewing] = useState<MemberRecord | null>(null);
  const [deciding, setDeciding] = useState<{
    member: MemberRecord;
    decision: "kept_active" | "marked_inactive";
  } | null>(null);
  const [deleting, setDeleting] = useState<MemberRecord | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const [addForm, setAddForm] = useState({
    reg_no: "",
    account_status: "active",
    full_name: "",
    father_husband_name: "",
    cnic: "",
    gender: "Male",
    country_code: "92",
    phone: "",
    emergency_contact: "",
    address: "",
    join_date: todayStr,
    expiry_date: "",
    plan_id: plans[0]?.id || "",
    registration_fee: "",
    gym_fee: plans[0]?.price ? String(plans[0].price) : "",
    class_fee: "",
    pt_fee: "",
    pt_shift: "",
    discount_amount: "0",
    paid_amount: "",
    payment_method: "cash",
    initial_due: "0",
    idempotency_key: "",
  });

  const [editForm, setEditForm] = useState({
    reg_no: "",
    full_name: "",
    father_husband_name: "",
    cnic: "",
    gender: "Male",
    phone: "",
    emergency_contact: "",
    address: "",
    registration_fee: "0",
    plan_id: "",
    trainer_shift: "",
    class_enrolled: false,
    join_date: "",
    expiry_date: "",
    status: "active",
    due_amount: "0",
    reason: "",
  });

  const [renewForm, setRenewForm] = useState({
    plan_id: "",
    renew_mode: "old_date" as "old_date" | "new_date",
    start_date: todayStr,
    billing_date: todayStr,
    duration_days: "",
    expiry_date: "",
    registration_fee: "0",
    gym_fee: "",
    class_fee: "",
    pt_fee: "",
    pt_shift: "",
    other_desc: "",
    other_fee: "",
    discount_amount: "0",
    paid_amount: "",
    payment_method: "cash",
    notes: "",
    update_registration_fee: false,
    idempotency_key: "",
  });

  useEffect(() => {
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => setToast(null),
      toast.waAction ? 6000 : toast.tone === "error" ? 4000 : 2500
    );
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setViewingMember(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const gymName = String(gym.name || "Burn Lab Gym");
  const paymentAccounts = String(gym.payment_accounts || "");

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

  const nextRegNo = useMemo(() => {
    let max = 0;
    for (const m of members) {
      const n = Number(m.reg_no || 0);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return max + 1;
  }, [members]);

  const categorizedMembers = useMemo(() => {
    const filtered = members.filter((m) => {
      const life = getMemberLifecycle(m, todayStr);
      if (mode === "active") return !life.isInactive && !life.isExpired;
      if (mode === "inactive") return life.isInactive;
      if (mode === "expired") return !life.isInactive && life.isExpired;
      return true;
    });

    const sub = filtered.filter((m) => {
      const life = getMemberLifecycle(m, todayStr);
      if (subFilter === "expiring") return life.state === "expiring_soon";
      if (subFilter === "dues") return Number(m.due_amount || 0) > 0;
      if (subFilter === "grace_period") return life.state === "grace_period";
      if (subFilter === "pending_decision") return life.state === "pending_decision";
      if (subFilter === "kept_active") return life.state === "kept_active";
      if (subFilter === "morning") return m.trainer_shift === "morning";
      if (subFilter === "evening") return m.trainer_shift === "evening";
      return true;
    });

    const q = searchQuery.trim().toLowerCase();
    const searched = q
      ? sub.filter((m) => {
          const rq = q.startsWith("#") ? q.slice(1) : q;
          const regStr = m.reg_no ? String(m.reg_no) : "";
          return (
            (m.full_name || "").toLowerCase().includes(q) ||
            (m.phone || "").toLowerCase().includes(q) ||
            (m.cnic || "").toLowerCase().includes(q) ||
            (regStr && (regStr === rq || regStr.includes(rq)))
          );
        })
      : sub;

    // All Members: sort strictly by Reg # descending (newest at top, oldest at bottom; blank Reg # last)
    if (mode === "all") {
      return [...searched].sort((a, b) => {
        const regA = Number(a.reg_no || 0);
        const regB = Number(b.reg_no || 0);
        const hasA = Number.isFinite(regA) && regA > 0;
        const hasB = Number.isFinite(regB) && regB > 0;
        if (hasA && hasB && regA !== regB) return regB - regA;
        if (hasA !== hasB) return hasA ? -1 : 1;

        const joinA = toDateStr(a.join_date, "");
        const joinB = toDateStr(b.join_date, "");
        if (joinA !== joinB) {
          if (!joinA) return 1;
          if (!joinB) return -1;
          return joinB.localeCompare(joinA);
        }
        return (a.full_name || "").localeCompare(b.full_name || "");
      });
    }

    return sortMembersByPriority(searched, todayStr);
  }, [members, mode, subFilter, searchQuery, todayStr]);

  const expiredStats = useMemo(() => {
    let grace = 0;
    let pending = 0;
    let kept = 0;
    for (const m of members) {
      const life = getMemberLifecycle(m, todayStr);
      if (life.state === "grace_period") grace++;
      if (life.state === "pending_decision") pending++;
      if (life.state === "kept_active") kept++;
    }
    return { grace, pending, kept };
  }, [members, todayStr]);

  const computeTotal = (vals: {
    reg: string;
    gym: string;
    cls: string;
    pt: string;
    other?: string;
    discount: string;
  }) => {
    const r = parseOptionalAmount(vals.reg);
    const g = parseOptionalAmount(vals.gym);
    const c = parseOptionalAmount(vals.cls);
    const p = parseOptionalAmount(vals.pt);
    const o = parseOptionalAmount(vals.other || "");
    const subtotal = r.value + g.value + c.value + p.value + o.value;
    const discount = Math.max(0, Number(vals.discount || 0));
    return {
      subtotal,
      discount,
      total: Math.max(0, subtotal - discount),
    };
  };

  const addPreview = computeTotal({
    reg: addForm.registration_fee,
    gym: addForm.gym_fee,
    cls: addForm.class_fee,
    pt: addForm.pt_fee,
    discount: addForm.discount_amount,
  });

  const renewPreview = computeTotal({
    reg: renewForm.registration_fee,
    gym: renewForm.gym_fee,
    cls: renewForm.class_fee,
    pt: renewForm.pt_fee,
    other: renewForm.other_fee,
    discount: renewForm.discount_amount,
  });

  const addPtNeedsShift =
    addForm.account_status === "active" &&
    !parseOptionalAmount(addForm.pt_fee).invalid &&
    parseOptionalAmount(addForm.pt_fee).value > 0 &&
    addForm.pt_shift !== "morning" &&
    addForm.pt_shift !== "evening";

  const renewPtNeedsShift =
    !parseOptionalAmount(renewForm.pt_fee).invalid &&
    parseOptionalAmount(renewForm.pt_fee).value > 0 &&
    renewForm.pt_shift !== "morning" &&
    renewForm.pt_shift !== "evening";

  const openAddModal = () => {
    setFormError("");
    const firstPlan = plans[0];
    setAddForm({
      reg_no: "",
      account_status: mode === "inactive" ? "inactive" : "active",
      full_name: "",
      father_husband_name: "",
      cnic: "",
      gender: "Male",
      country_code: "92",
      phone: "",
      emergency_contact: "",
      address: "",
      join_date: todayStr,
      expiry_date: "",
      plan_id: firstPlan?.id || "",
      registration_fee: "",
      gym_fee: firstPlan?.price ? String(firstPlan.price) : "",
      class_fee: "",
      pt_fee: "",
      pt_shift: "",
      discount_amount: "0",
      paid_amount: "",
      payment_method: "cash",
      initial_due: "0",
      idempotency_key: crypto.randomUUID(),
    });
    setShowAdd(true);
  };

  const openEditModal = (m: MemberRecord) => {
    setFormError("");
    setEditForm({
      reg_no: m.reg_no ? String(m.reg_no) : "",
      full_name: m.full_name || "",
      father_husband_name: m.father_husband_name || "",
      cnic: m.cnic ? formatCNIC(m.cnic, `${m.cnic} `) : "",
      gender: m.gender || "Male",
      phone: m.phone || "",
      emergency_contact: m.emergency_contact || "",
      address: m.address || "",
      registration_fee: String(Number(m.registration_fee || 0)),
      plan_id: m.plan_id || "",
      trainer_shift: m.trainer_shift || "",
      class_enrolled: Boolean(m.class_enrolled),
      join_date: toDateStr(m.join_date, ""),
      expiry_date: toDateStr(m.expiry_date, ""),
      status: m.status === "inactive" ? "inactive" : "active",
      due_amount: String(Number(m.due_amount || 0)),
      reason: "",
    });
    setEditing(m);
  };

  const openRenewModal = (m: MemberRecord) => {
    setFormError("");
    const plan = getPlanObject(m.plans);
    const oldExp = toDateStr(m.expiry_date, "");
    const isInactive = (m.status || "active").toLowerCase() === "inactive";
    const defaultRenewMode: "old_date" | "new_date" =
      !isInactive && oldExp ? "old_date" : "new_date";

    setRenewForm({
      plan_id: m.plan_id || plans[0]?.id || "",
      renew_mode: defaultRenewMode,
      start_date: todayStr,
      billing_date: todayStr,
      duration_days: "",
      expiry_date: "",
      registration_fee: "0",
      gym_fee: plan?.price ? String(plan.price) : "",
      class_fee: "",
      pt_fee: "",
      pt_shift: "",
      other_desc: "",
      other_fee: "",
      discount_amount: "0",
      paid_amount: "",
      payment_method: "cash",
      notes: "",
      update_registration_fee: false,
      idempotency_key: crypto.randomUUID(),
    });
    setRenewing(m);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (addPtNeedsShift) {
      setFormError("Please choose Morning or Evening shift for Personal Training.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_member", ...addForm }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not save member.");
        return;
      }
      const created = data.member as MemberRecord;
      setMembers((prev) => [created, ...prev]);
      setShowAdd(false);

      const invNo = String(data.invoice?.invoice_no || "");
      const paidAmt = Number(data.invoice?.paid_amount || 0);
      setToast({
        tone: "success",
        text: `${created.full_name} saved${invNo ? ` • One combined invoice: ${invNo}` : ""}.`,
        waAction:
          paidAmt > 0 && created.phone
            ? {
                memberId: created.id,
                phone: created.phone,
                type: "payment_confirmation",
                dedupeKey: buildNotificationDedupeKey(
                  created.id,
                  "payment_confirmation",
                  String(data.invoice?.payment_id || invNo)
                ),
                message: buildPaymentConfirmationMessage({
                  gymName,
                  memberName: created.full_name || "Member",
                }),
                label: "Send Payment Confirmation",
                invoiceId: data.invoice?.invoice_id || null,
                paymentId: data.invoice?.payment_id || null,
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

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit_member",
          member_id: editing.id,
          ...editForm,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not update member.");
        return;
      }
      const updated = data.member as MemberRecord;
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m))
      );
      setEditing(null);
      setToast({
        tone: "success",
        text: `Saved — ${updated.full_name}`,
      });
      router.refresh();
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewing) return;
    setFormError("");

    const oldExp = toDateStr(renewing.expiry_date, "");
    if (renewForm.renew_mode === "old_date" && !oldExp) {
      setFormError(
        "This member has no previous expiry date. Please choose Start from New Date."
      );
      return;
    }
    if (
      renewForm.renew_mode === "new_date" &&
      !/^\d{4}-\d{2}-\d{2}$/.test(renewForm.start_date)
    ) {
      setFormError("Please pick a valid renewal start date from the calendar.");
      return;
    }
    if (renewPtNeedsShift) {
      setFormError("Please choose Morning or Evening shift for Personal Training.");
      return;
    }

    const submittedStartDate =
      renewForm.renew_mode === "old_date" ? oldExp : renewForm.start_date;

    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "renew_member",
          member_id: renewing.id,
          ...renewForm,
          start_date: submittedStartDate,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not renew member.");
        return;
      }
      const updated = data.member as MemberRecord;
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m))
      );
      setRenewing(null);

      const invNo = String(data.invoice?.invoice_no || "");
      const paidAmt = Number(data.invoice?.paid_amount || 0);
      setToast({
        tone: "success",
        text: `Renewed ${updated.full_name} (${formatDateDMY(
          submittedStartDate
        )} → ${formatDateDMY(updated.expiry_date, "")})${
          invNo ? ` • Invoice ${invNo}` : ""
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
      setFormError("Network error. Please try again.");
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
      setMembers((prev) =>
        prev.map((m) => (m.id === updated.id ? updated : m))
      );
      const decisionType = deciding.decision;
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
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleting) return;
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_member", member_id: deleting.id }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not delete member.");
        return;
      }
      setMembers((prev) => prev.filter((m) => m.id !== deleting.id));
      setDeleting(null);
      setToast({ tone: "success", text: `${deleting.full_name} deleted.` });
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleCheckIn = async (m: MemberRecord) => {
    setBusyId(m.id);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "check_in",
          member_id: m.id,
          check_in_date: todayStr,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setToast({ tone: "error", text: data.error || "Check-in failed." });
        return;
      }
      setCheckedInMap((prev) => ({
        ...prev,
        [m.id]: String(data.created_at || "marked"),
      }));
      setToast({
        tone: data.warning ? "warning" : "success",
        text: data.message || `${m.full_name} checked in.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  const filterChips =
    mode === "expired"
      ? [
          { id: "all", label: `All (${expiredStats.grace + expiredStats.pending + expiredStats.kept})` },
          { id: "pending_decision", label: `Pending Decision (${expiredStats.pending})` },
          { id: "grace_period", label: `7-Day Grace (${expiredStats.grace})` },
          { id: "kept_active", label: `Kept Active (${expiredStats.kept})` },
        ]
      : [
          { id: "all", label: "All" },
          { id: "expiring", label: "Expiring Soon (2d)" },
          { id: "dues", label: "Has Dues" },
          { id: "morning", label: "Morning Shift" },
          { id: "evening", label: "Evening Shift" },
        ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{description}</p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 transition-colors"
        >
          <UserPlus className="h-4 w-4" />
          Register Member
        </button>
      </div>

      {/* Controls */}
      <div className="rounded-xl border bg-card/70 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setSubFilter(chip.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                subFilter === chip.id
                  ? "bg-emerald-500 text-zinc-950 border-emerald-500 font-semibold"
                  : "bg-background hover:bg-muted text-muted-foreground"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Reg #, name, phone, CNIC..."
            className="w-full pl-9 pr-8 py-1.5 text-sm border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Members Table */}
      <div className="rounded-xl border bg-card/70 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b bg-muted/30 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Reg #</th>
                <th className="p-3">Member</th>
                <th className="p-3">Plan & Fees</th>
                <th className="p-3">Expiry / Days</th>
                <th className="p-3">Status</th>
                <th className="p-3">Dues</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {categorizedMembers.length > 0 ? (
                categorizedMembers.map((m) => {
                  const life = getMemberLifecycle(m, todayStr);
                  const plan = getPlanObject(m.plans);
                  const expStr = toDateStr(m.expiry_date, "");
                  const joinStr = toDateStr(m.join_date, "");
                  const dueAmt = Number(m.due_amount || 0);
                  const checkedInAt = checkedInMap[m.id];
                  const showWelcome = isEligibleForWelcome(m, nowMs);
                  const welcomeKey = buildNotificationDedupeKey(
                    m.id,
                    "welcome",
                    joinStr || "reg"
                  );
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
                  const reminderMode = life.isInactive
                    ? "inactive"
                    : life.state === "grace_period"
                    ? "grace_overdue"
                    : life.isExpired
                    ? "expired"
                    : life.state === "expiring_soon"
                    ? "expiring"
                    : "active";

                  return (
                    <tr
                      key={m.id}
                      className={`border-b transition-colors align-top ${
                        life.state === "expiring_soon"
                          ? "bg-red-500/10 hover:bg-red-500/15 border-l-4 border-l-red-500"
                          : "hover:bg-muted/20"
                      }`}
                    >
                      <td className="p-3 font-mono text-xs font-bold text-emerald-500">
                        {m.reg_no ? `#${m.reg_no}` : "—"}
                      </td>
                      <td className="p-3">
                        <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setViewingMember(m)}
                            className="text-left hover:underline text-foreground"
                            title="Click to view member details"
                          >
                            {m.full_name}
                          </button>
                          {m.trainer_shift === "morning" && m.class_enrolled && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-amber-500/15 text-amber-400">
                              Morning Class
                            </span>
                          )}
                          {m.trainer_shift === "morning" && !m.class_enrolled && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-cyan-500/15 text-cyan-400">
                              Morning PT
                            </span>
                          )}
                          {m.trainer_shift === "evening" && (
                            <span className="px-1.5 py-0.5 text-[10px] rounded bg-indigo-500/15 text-indigo-400">
                              Evening PT
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {m.phone || "No phone"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Joined: {joinStr ? formatDateDMY(joinStr) : "—"}
                        </div>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="font-medium">
                          {plan?.name || "Custom Plan"}
                        </div>
                        {plan?.plan_type && plan.plan_type !== plan.name && (
                          <div className="text-muted-foreground">
                            {plan.plan_type}
                          </div>
                        )}
                        <div className="text-muted-foreground mt-0.5">
                          Reg Fee:{" "}
                          {Number(m.registration_fee || 0) > 0
                            ? formatCurrency(m.registration_fee)
                            : "Nil"}
                        </div>
                      </td>
                      <td className="p-3 text-xs">
                        <div className="font-mono font-medium">
                          {expStr ? formatDateDMY(expStr) : "—"}
                        </div>
                        <div
                          className={`mt-0.5 ${
                            life.isExpired
                              ? "text-rose-400 font-semibold"
                              : life.state === "expiring_soon"
                              ? "text-red-600 dark:text-red-400 font-bold"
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
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${life.badgeClass}`}
                        >
                          {life.badgeLabel}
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
                          <span className="font-semibold text-amber-500">
                            {formatCurrency(dueAmt)}
                          </span>
                        ) : (
                          <span className="text-emerald-500 font-medium">
                            Paid
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!life.isInactive &&
                            (checkedInAt ? (
                              <span className="px-2 py-1 text-[11px] font-semibold rounded-md bg-blue-500/15 text-blue-400 border border-blue-500/30">
                                ✓ Inside{" "}
                                {checkedInAt !== "marked"
                                  ? formatTimePKT(checkedInAt)
                                  : ""}
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={() => handleCheckIn(m)}
                                className="px-2 py-1 text-[11px] font-medium rounded-md border hover:bg-muted disabled:opacity-50"
                              >
                                Check In
                              </button>
                            ))}

                          <button
                            type="button"
                            onClick={() => openRenewModal(m)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 hover:bg-emerald-500/25"
                          >
                            <RefreshCw className="h-3 w-3" />
                            {life.isInactive ? "Activate" : "Renew"}
                          </button>

                          {showWelcome && (
                            <WhatsAppAction
                              memberId={m.id}
                              phone={m.phone}
                              notificationType="welcome"
                              dedupeKey={welcomeKey}
                              message={buildWelcomeMessage(
                                gymName,
                                m.full_name || "Member",
                                joinStr,
                                expStr,
                                m.reg_no
                              )}
                              label="Welcome"
                              existingNotification={notifByKey.get(welcomeKey)}
                              onLogged={handleNotificationLogged}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-teal-500/30 bg-teal-500/10 text-teal-400 hover:bg-teal-500/20"
                            />
                          )}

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
                                ? `Remind (${life.daysLeft === 0 ? "Today" : `${life.daysLeft}d`})`
                                : life.isExpired
                                ? "Remind"
                                : "WhatsApp"
                            }
                            existingNotification={notifByKey.get(reminderKey)}
                            onLogged={handleNotificationLogged}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border ${
                              life.state === "expiring_soon"
                                ? "border-red-500/50 bg-red-500/20 text-red-700 dark:text-red-400 hover:bg-red-500/30"
                                : life.isExpired
                                ? "border-amber-500/40 bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
                                : "border-green-500/35 bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20"
                            }`}
                          />

                          {isOwner && life.needsOwnerDecision && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setFormError("");
                                  setDecisionNote("");
                                  setDeciding({ member: m, decision: "kept_active" });
                                }}
                                className="px-2 py-1 text-[11px] font-semibold rounded-md border border-blue-500/35 bg-blue-500/15 text-blue-400 hover:bg-blue-500/25"
                              >
                                Keep Active
                              </button>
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
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => setViewingMember(m)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border hover:bg-muted"
                          >
                            <Eye className="h-3 w-3" />
                            View
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(m)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border hover:bg-muted"
                          >
                            <Edit3 className="h-3 w-3" />
                            Edit
                          </button>

                          <Link
                            href={`/protected/members/${m.id}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-blue-500/30 text-blue-400 hover:bg-blue-500/10"
                          >
                            <History className="h-3 w-3" />
                            History
                          </Link>

                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormError("");
                                setDeleting(m);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-rose-500/30 text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={7}
                    className="p-10 text-center text-sm text-muted-foreground"
                  >
                    No members match this view right now.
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
            subtitle="Read-only profile view. Use Edit to make changes."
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
                <Link
                  href={`/protected/members/${viewingMember.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/35 text-blue-400 font-semibold hover:bg-blue-500/10"
                >
                  <History className="h-3.5 w-3.5" />
                  Open Full History
                </Link>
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

      {/* ADD MEMBER MODAL */}
      {showAdd && (
        <Modal
          title="Register New Member"
          subtitle={`Next auto Reg #: #${nextRegNo} • Generates ONE combined invoice`}
          onClose={() => setShowAdd(false)}
        >
          <form onSubmit={handleAddSubmit} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Reg # (blank = auto)">
                <input
                  type="number"
                  min={1}
                  value={addForm.reg_no}
                  onChange={(e) => setAddForm({ ...addForm, reg_no: e.target.value })}
                  placeholder={`Auto (${nextRegNo})`}
                  className={inputCls}
                />
              </Field>
              <Field label="Account Status">
                <select
                  value={addForm.account_status}
                  onChange={(e) =>
                    setAddForm({ ...addForm, account_status: e.target.value })
                  }
                  className={inputCls}
                >
                  <option value="active">Active (Create Invoice)</option>
                  <option value="inactive">Inactive (Old Member — No Invoice)</option>
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Full Name *">
                <input
                  required
                  value={addForm.full_name}
                  onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Father / Husband Name">
                <input
                  value={addForm.father_husband_name}
                  onChange={(e) =>
                    setAddForm({ ...addForm, father_husband_name: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Phone / WhatsApp *">
                <div className="flex gap-1.5">
                  <select
                    value={addForm.country_code}
                    onChange={(e) =>
                      setAddForm({ ...addForm, country_code: e.target.value })
                    }
                    className="p-2 text-xs border rounded-lg bg-background w-24 shrink-0"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    value={addForm.phone}
                    onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                    placeholder="300 1234567"
                    className={inputCls}
                  />
                </div>
              </Field>
              <Field label="CNIC (auto dashes)">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={15}
                  value={addForm.cnic}
                  onChange={(e) =>
                    setAddForm({
                      ...addForm,
                      cnic: formatCNIC(e.target.value, addForm.cnic),
                    })
                  }
                  placeholder="35202-1234567-1"
                  className={`${inputCls} font-mono`}
                />
              </Field>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <Field label="Gender">
                <select
                  value={addForm.gender}
                  onChange={(e) => setAddForm({ ...addForm, gender: e.target.value })}
                  className={inputCls}
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </Field>
              <Field label="Join Date *">
                <input
                  type="date"
                  required
                  value={addForm.join_date}
                  onChange={(e) => setAddForm({ ...addForm, join_date: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Expiry (auto if blank)">
                <input
                  type="date"
                  value={addForm.expiry_date}
                  onChange={(e) => setAddForm({ ...addForm, expiry_date: e.target.value })}
                  className={inputCls}
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Emergency Contact">
                <input
                  value={addForm.emergency_contact}
                  onChange={(e) =>
                    setAddForm({ ...addForm, emergency_contact: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Address">
                <input
                  value={addForm.address}
                  onChange={(e) => setAddForm({ ...addForm, address: e.target.value })}
                  className={inputCls}
                />
              </Field>
            </div>

            <Field label="Membership Plan">
              <select
                value={addForm.plan_id}
                onChange={(e) => {
                  const chosen = plans.find((p) => p.id === e.target.value);
                  setAddForm({
                    ...addForm,
                    plan_id: e.target.value,
                    gym_fee: chosen?.price ? String(chosen.price) : addForm.gym_fee,
                  });
                }}
                className={inputCls}
              >
                <option value="">Custom Gym Plan</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPlanOption(p)}
                  </option>
                ))}
              </select>
            </Field>

            {addForm.account_status === "active" ? (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2.5">
                <div className="text-xs font-semibold text-emerald-500">
                  Combined Invoice Line Items (type amount or Nil)
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="Registration Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={addForm.registration_fee}
                      onChange={(e) =>
                        setAddForm({ ...addForm, registration_fee: e.target.value })
                      }
                      placeholder="e.g. 1000 or Nil"
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Gym Membership Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={addForm.gym_fee}
                      onChange={(e) => setAddForm({ ...addForm, gym_fee: e.target.value })}
                      placeholder="e.g. 3500"
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Morning Class Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={addForm.class_fee}
                      onChange={(e) => setAddForm({ ...addForm, class_fee: e.target.value })}
                      placeholder="e.g. 1500 or Nil"
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Personal Training Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={addForm.pt_fee}
                      onChange={(e) => setAddForm({ ...addForm, pt_fee: e.target.value })}
                      placeholder="e.g. 1000 or Nil"
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <Field label="PT Trainer Shift">
                    <select
                      value={addForm.pt_shift}
                      onChange={(e) => setAddForm({ ...addForm, pt_shift: e.target.value })}
                      className={`${inputCls} ${
                        addPtNeedsShift
                          ? "border-amber-500 ring-1 ring-amber-500/40"
                          : ""
                      }`}
                    >
                      <option value="">Select shift...</option>
                      <option value="morning">Morning</option>
                      <option value="evening">Evening</option>
                    </select>
                    {addPtNeedsShift && (
                      <span className="block text-[10px] text-amber-400 mt-0.5">
                        Required for PT fee
                      </span>
                    )}
                  </Field>
                  <Field label="Discount (Rs)">
                    <input
                      type="number"
                      min={0}
                      value={addForm.discount_amount}
                      onChange={(e) =>
                        setAddForm({ ...addForm, discount_amount: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Payment Method">
                    <select
                      value={addForm.payment_method}
                      onChange={(e) =>
                        setAddForm({ ...addForm, payment_method: e.target.value })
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
                      {formatCurrency(addPreview.total)}
                    </strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Paid Now:</span>
                    <input
                      type="number"
                      min={0}
                      max={addPreview.total}
                      value={addForm.paid_amount}
                      onChange={(e) =>
                        setAddForm({ ...addForm, paid_amount: e.target.value })
                      }
                      placeholder={`Full (${addPreview.total})`}
                      className="w-28 p-1.5 text-xs border rounded-md bg-background"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <Field label="Past Registration Fee (record only)">
                  <input
                    type="text"
                    value={addForm.registration_fee}
                    onChange={(e) =>
                      setAddForm({ ...addForm, registration_fee: e.target.value })
                    }
                    placeholder="0 or Nil"
                    className={inputCls}
                  />
                </Field>
                <Field label="Old Balance Due (Rs)">
                  <input
                    type="number"
                    min={0}
                    value={addForm.initial_due}
                    onChange={(e) => setAddForm({ ...addForm, initial_due: e.target.value })}
                    className={inputCls}
                  />
                </Field>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 text-xs font-medium border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Member & Invoice"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* EDIT MEMBER MODAL */}
      {editing && (
        <Modal
          title={`Edit Member — ${editing.full_name}`}
          subtitle="Updates stay on this page without resetting search or scroll."
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleEditSubmit} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Full Name *">
                <input
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Phone *">
                <input
                  required
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Father / Husband Name">
                <input
                  value={editForm.father_husband_name}
                  onChange={(e) =>
                    setEditForm({ ...editForm, father_husband_name: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="CNIC (auto dashes)">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={15}
                  value={editForm.cnic}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      cnic: formatCNIC(e.target.value, editForm.cnic),
                    })
                  }
                  placeholder="35202-1234567-1"
                  className={`${inputCls} font-mono`}
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Emergency Contact">
                <input
                  value={editForm.emergency_contact}
                  onChange={(e) =>
                    setEditForm({ ...editForm, emergency_contact: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Gender">
                <select
                  value={editForm.gender}
                  onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}
                  className={inputCls}
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </Field>
            </div>
            <Field label="Address">
              <input
                value={editForm.address}
                onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                className={inputCls}
              />
            </Field>

            {isOwner && (
              <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-blue-400">
                  Owner Controls — editing Joining Date, Registration Fee, or Expiry Date does not alter past revenue.
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <Field label="Reg #">
                    <input
                      type="number"
                      min={1}
                      value={editForm.reg_no}
                      onChange={(e) => setEditForm({ ...editForm, reg_no: e.target.value })}
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Registration Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={editForm.registration_fee}
                      onChange={(e) =>
                        setEditForm({ ...editForm, registration_fee: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Status">
                    <select
                      value={editForm.status}
                      onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                      className={inputCls}
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </Field>
                  <Field label="Joining Date">
                    <input
                      type="date"
                      value={editForm.join_date}
                      onChange={(e) =>
                        setEditForm({ ...editForm, join_date: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Expiry Date">
                    <input
                      type="date"
                      value={editForm.expiry_date}
                      onChange={(e) =>
                        setEditForm({ ...editForm, expiry_date: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Pending Due (Rs)">
                    <input
                      type="number"
                      min={0}
                      value={editForm.due_amount}
                      onChange={(e) => setEditForm({ ...editForm, due_amount: e.target.value })}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Field label="Membership Plan">
                    <select
                      value={editForm.plan_id}
                      onChange={(e) => setEditForm({ ...editForm, plan_id: e.target.value })}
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
                  <Field label="Trainer Shift">
                    <select
                      value={editForm.trainer_shift}
                      onChange={(e) =>
                        setEditForm({ ...editForm, trainer_shift: e.target.value })
                      }
                      className={inputCls}
                    >
                      <option value="">None</option>
                      <option value="morning">Morning</option>
                      <option value="evening">Evening</option>
                    </select>
                  </Field>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={editForm.class_enrolled}
                    onChange={(e) =>
                      setEditForm({ ...editForm, class_enrolled: e.target.checked })
                    }
                  />
                  Enrolled in Morning Group Class
                </label>
                <Field label="Edit Reason (saved in audit history)">
                  <input
                    value={editForm.reason}
                    onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })}
                    placeholder="e.g. Corrected joining date typo"
                    className={inputCls}
                  />
                </Field>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* RENEW / ACTIVATE MODAL */}
      {renewing && (() => {
        const renewOldExpiry = toDateStr(renewing.expiry_date, "");
        const renewOldJoin = toDateStr(renewing.join_date, "");
        const selectedRenewPlan =
          plans.find((x) => x.id === renewForm.plan_id) ||
          getPlanObject(renewing.plans);
        const overrideNum = Number(renewForm.duration_days);
        const effectiveDays =
          renewForm.duration_days.trim() !== "" &&
          Number.isInteger(overrideNum) &&
          overrideNum > 0
            ? overrideNum
            : Math.max(1, Number(selectedRenewPlan?.duration_days || 30));
        const previewStartDate =
          renewForm.renew_mode === "old_date" && renewOldExpiry
            ? renewOldExpiry
            : /^\d{4}-\d{2}-\d{2}$/.test(renewForm.start_date)
            ? renewForm.start_date
            : todayStr;
        const hasCustomExpiry = /^\d{4}-\d{2}-\d{2}$/.test(renewForm.expiry_date);
        const previewNewExpiry = hasCustomExpiry
          ? renewForm.expiry_date
          : addDays(previewStartDate, effectiveDays);

        return (
          <Modal
            title={`${renewing.status === "inactive" ? "Activate" : "Renew"} — ${renewing.full_name}`}
            subtitle="Choose whether to continue from the previous date or start from a new date."
            onClose={() => setRenewing(null)}
          >
            <form onSubmit={handleRenewSubmit} className="space-y-3">
              {formError && <ErrorBox text={formError} />}

              {/* RENEWAL START DATE CHOICE */}
              <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-blue-400">
                    Renewal Start Date — Choose Option
                  </span>
                  <span className="text-muted-foreground font-mono">
                    {renewOldExpiry
                      ? `Old Expiry: ${formatDateDMY(renewOldExpiry)}`
                      : "No previous expiry"}
                    {renewOldJoin ? ` • Joined: ${formatDateDMY(renewOldJoin)}` : ""}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!renewOldExpiry}
                    onClick={() =>
                      setRenewForm({ ...renewForm, renew_mode: "old_date" })
                    }
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      !renewOldExpiry
                        ? "opacity-50 cursor-not-allowed bg-muted/30"
                        : renewForm.renew_mode === "old_date"
                        ? "border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/40"
                        : "bg-background hover:bg-muted"
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <span
                        className={`h-2.5 w-2.5 rounded-full border ${
                          renewForm.renew_mode === "old_date" && renewOldExpiry
                            ? "bg-emerald-500 border-emerald-500"
                            : "border-muted-foreground"
                        }`}
                      />
                      Continue from Old Date
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground mt-1 pl-4">
                      {renewOldExpiry
                        ? formatDateDMY(renewOldExpiry)
                        : "No previous date saved"}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setRenewForm({ ...renewForm, renew_mode: "new_date" })
                    }
                    className={`p-2.5 rounded-lg border text-left transition-colors ${
                      renewForm.renew_mode === "new_date"
                        ? "border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/40"
                        : "bg-background hover:bg-muted"
                    }`}
                  >
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <span
                        className={`h-2.5 w-2.5 rounded-full border ${
                          renewForm.renew_mode === "new_date"
                            ? "bg-emerald-500 border-emerald-500"
                            : "border-muted-foreground"
                        }`}
                      />
                      Start from New Date
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-1 pl-4">
                      Pick from calendar below
                    </div>
                  </button>
                </div>

                {renewForm.renew_mode === "new_date" && (
                  <Field label="Select New Start Date (Calendar)">
                    <input
                      type="date"
                      required
                      value={renewForm.start_date}
                      onChange={(e) =>
                        setRenewForm({ ...renewForm, start_date: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                )}

                <div className="rounded-md bg-background/80 border px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">New Membership Cycle:</span>
                  <span className="font-mono font-semibold text-emerald-500">
                    {formatDateDMY(previewStartDate)} → {formatDateDMY(previewNewExpiry)}
                    {hasCustomExpiry ? " (Custom)" : ` (+${effectiveDays}d)`}
                  </span>
                </div>
              </div>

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
                <Field label="Payment / Invoice Date (Receipt date)">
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
                    placeholder={`Auto (${Number(selectedRenewPlan?.duration_days || 30)}d)`}
                    className={inputCls}
                  />
                </Field>
                <Field label="Custom New Expiry (Optional)">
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
                      onChange={(e) => setRenewForm({ ...renewForm, gym_fee: e.target.value })}
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Morning Class Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={renewForm.class_fee}
                      onChange={(e) => setRenewForm({ ...renewForm, class_fee: e.target.value })}
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Personal Training Fee (Rs or Nil)">
                    <input
                      type="text"
                      value={renewForm.pt_fee}
                      onChange={(e) => setRenewForm({ ...renewForm, pt_fee: e.target.value })}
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
                      onChange={(e) => setRenewForm({ ...renewForm, pt_shift: e.target.value })}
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
                        setRenewForm({ ...renewForm, discount_amount: e.target.value })
                      }
                      className={inputCls}
                    />
                  </Field>
                  <Field label="Payment Method">
                    <select
                      value={renewForm.payment_method}
                      onChange={(e) =>
                        setRenewForm({ ...renewForm, payment_method: e.target.value })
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
        );
      })()}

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

      {/* DELETE CONFIRM MODAL */}
      {deleting && (
        <Modal
          title={`Delete Member — ${deleting.full_name}?`}
          subtitle="This permanently removes the member record."
          onClose={() => setDeleting(null)}
        >
          <div className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <p className="text-xs text-muted-foreground">
              If this member simply stopped coming, prefer{" "}
              <strong>Make Inactive</strong> so their history stays preserved.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleting(null)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteConfirm}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-500"
              >
                {saving ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Compact Auto-Dismissing Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-xs rounded-lg border px-3 py-2 shadow-lg space-y-1.5 ${
            toast.tone === "error"
              ? "bg-red-950/95 border-red-500/50 text-red-100"
              : toast.tone === "warning"
              ? "bg-amber-950/95 border-amber-500/50 text-amber-200"
              : "bg-card border-green-500/40 text-foreground"
          }`}
        >
          <div className="flex items-start justify-between gap-2 text-xs font-medium">
            <div className="flex items-start gap-1.5">
              <CheckCircle2
                className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                  toast.tone === "error"
                    ? "text-red-400"
                    : toast.tone === "warning"
                    ? "text-amber-400"
                    : "text-green-500"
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
