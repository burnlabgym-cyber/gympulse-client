"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Copy,
  CreditCard,
  Edit3,
  FileText,
  MessageCircle,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  UserX,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { WhatsAppAction } from "@/components/whatsapp-action";
import {
  buildNotificationDedupeKey,
  buildPaymentConfirmationMessage,
  buildWaUrl,
  formatCurrency,
  formatDateDMY,
  formatDateTimePKT,
  getInvoiceBalance,
  parseOptionalAmount,
  PAYMENT_METHODS,
  toDateStr,
  type AuditLogRecord,
  type GymRecord,
  type InvoiceItemRecord,
  type InvoiceItemType,
  type InvoiceRecord,
  type NotificationRecord,
  type PaymentRecord,
} from "@/lib/gym-helpers";

interface LightMember {
  id: string;
  full_name: string | null;
  reg_no: number | null;
  phone: string | null;
  expiry_date: string | null;
  due_amount: number | null;
}

interface InvoicesWorkspaceProps {
  gym: GymRecord;
  isOwner: boolean;
  todayStr: string;
  initialInvoices: InvoiceRecord[];
  initialPayments: PaymentRecord[];
  members: LightMember[];
  initialNotifications: NotificationRecord[];
  initialAuditLogs: AuditLogRecord[];
}

interface OtherLineDraft {
  item_type?: InvoiceItemType;
  description: string;
  amount: string;
}

interface FeeFormState {
  registration_fee: string;
  gym_fee: string;
  gym_label: string;
  class_fee: string;
  pt_fee: string;
  pt_shift: "" | "morning" | "evening";
  other_items: OtherLineDraft[];
  discount_amount: string;
}

interface ToastState {
  tone: "success" | "error";
  text: string;
  wa?: {
    memberId: string;
    phone: string;
    dedupeKey: string;
    message: string;
    invoiceId: string;
    paymentId?: string | null;
  };
}

type CategoryFilter = "all" | "regular" | "morning" | "evening";

function hasMorningTraining(inv: InvoiceRecord): boolean {
  return (inv.invoice_items || []).some(
    (it) =>
      (it.item_type === "pt_morning" || it.item_type === "class_morning") &&
      Number(it.amount || 0) > 0
  );
}

function hasEveningPt(inv: InvoiceRecord): boolean {
  return (inv.invoice_items || []).some(
    (it) => it.item_type === "pt_evening" && Number(it.amount || 0) > 0
  );
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emptyFeeForm(): FeeFormState {
  return {
    registration_fee: "",
    gym_fee: "",
    gym_label: "Gym Membership Fee",
    class_fee: "",
    pt_fee: "",
    pt_shift: "",
    other_items: [],
    discount_amount: "0",
  };
}

function invoiceToFeeForm(inv: InvoiceRecord): FeeFormState {
  const sourceItems = inv.invoice_items || [];
  let regSum = 0;
  let gymSum = 0;
  let gymLabel = "Gym Membership Fee";
  let hasGymLabel = false;
  let classSum = 0;
  let ptMorningSum = 0;
  let ptEveningSum = 0;
  const otherItems: OtherLineDraft[] = [];

  for (const it of sourceItems) {
    const amt = Number(it.amount || 0);
    if (it.item_type === "registration") {
      regSum += amt;
    } else if (it.item_type === "gym") {
      gymSum += amt;
      if (!hasGymLabel && it.description?.trim()) {
        gymLabel = it.description.trim();
        hasGymLabel = true;
      }
    } else if (it.item_type === "class_morning") {
      classSum += amt;
    } else if (it.item_type === "pt_morning") {
      ptMorningSum += amt;
    } else if (it.item_type === "pt_evening") {
      ptEveningSum += amt;
    } else {
      otherItems.push({
        item_type: it.item_type,
        description: it.description || "Other Fee",
        amount: amt > 0 ? String(amt) : "",
      });
    }
  }

  if (sourceItems.length === 0 && Number(inv.subtotal || 0) > 0) {
    gymSum = Number(inv.subtotal || 0);
  }

  let ptFee = "";
  let ptShift: "" | "morning" | "evening" = "";
  if (ptMorningSum > 0 && ptEveningSum > 0) {
    ptFee = String(ptMorningSum);
    ptShift = "morning";
    otherItems.push({
      item_type: "pt_evening",
      description: "Personal Training Fee (Evening)",
      amount: String(ptEveningSum),
    });
  } else if (ptEveningSum > 0) {
    ptFee = String(ptEveningSum);
    ptShift = "evening";
  } else if (ptMorningSum > 0) {
    ptFee = String(ptMorningSum);
    ptShift = "morning";
  }

  return {
    registration_fee: regSum > 0 ? String(regSum) : "",
    gym_fee: gymSum > 0 ? String(gymSum) : "",
    gym_label: gymLabel,
    class_fee: classSum > 0 ? String(classSum) : "",
    pt_fee: ptFee,
    pt_shift: ptShift,
    other_items: otherItems,
    discount_amount: String(Number(inv.discount_amount || 0)),
  };
}

function previewFeeFormTotals(form: FeeFormState) {
  const reg = parseOptionalAmount(form.registration_fee);
  const gym = parseOptionalAmount(form.gym_fee);
  const cls = parseOptionalAmount(form.class_fee);
  const pt = parseOptionalAmount(form.pt_fee);
  const extras = form.other_items.reduce((s, it) => {
    const p = parseOptionalAmount(it.amount);
    return s + (p.invalid ? 0 : p.value);
  }, 0);
  const subtotal =
    (reg.invalid ? 0 : reg.value) +
    (gym.invalid ? 0 : gym.value) +
    (cls.invalid ? 0 : cls.value) +
    (pt.invalid ? 0 : pt.value) +
    extras;
  const discount = Math.max(0, Number(form.discount_amount || 0));
  return {
    subtotal,
    discount: Number.isFinite(discount) ? discount : 0,
    total: Math.max(0, subtotal - (Number.isFinite(discount) ? discount : 0)),
    ptValue: pt.invalid ? 0 : pt.value,
  };
}

function buildItemsFromFeeForm(form: FeeFormState): {
  items: Array<{
    item_type: InvoiceItemType;
    description: string;
    amount: number;
  }>;
  error: string | null;
  subtotal: number;
  discount: number;
  total: number;
} {
  const reg = parseOptionalAmount(form.registration_fee);
  const gym = parseOptionalAmount(form.gym_fee);
  const cls = parseOptionalAmount(form.class_fee);
  const pt = parseOptionalAmount(form.pt_fee);

  if (reg.invalid || gym.invalid || cls.invalid || pt.invalid) {
    return {
      items: [],
      error: "Fee fields must be valid positive numbers, blank, or Nil.",
      subtotal: 0,
      discount: 0,
      total: 0,
    };
  }

  if (
    pt.value > 0 &&
    form.pt_shift !== "morning" &&
    form.pt_shift !== "evening"
  ) {
    return {
      items: [],
      error: "Please choose Morning or Evening shift for Personal Training.",
      subtotal: 0,
      discount: 0,
      total: 0,
    };
  }

  const items: Array<{
    item_type: InvoiceItemType;
    description: string;
    amount: number;
  }> = [];

  if (reg.value > 0) {
    items.push({
      item_type: "registration",
      description: "Registration Fee",
      amount: reg.value,
    });
  }
  if (gym.value > 0) {
    items.push({
      item_type: "gym",
      description: form.gym_label.trim() || "Gym Membership Fee",
      amount: gym.value,
    });
  }
  if (cls.value > 0) {
    items.push({
      item_type: "class_morning",
      description: "Morning Class Fee",
      amount: cls.value,
    });
  }
  if (pt.value > 0) {
    items.push({
      item_type: form.pt_shift === "evening" ? "pt_evening" : "pt_morning",
      description:
        form.pt_shift === "evening"
          ? "Personal Training Fee (Evening)"
          : "Personal Training Fee (Morning)",
      amount: pt.value,
    });
  }

  for (const extra of form.other_items) {
    const parsed = parseOptionalAmount(extra.amount);
    if (parsed.invalid) {
      return {
        items: [],
        error: "Other fee amount must be a valid positive number, blank, or Nil.",
        subtotal: 0,
        discount: 0,
        total: 0,
      };
    }
    if (parsed.value > 0) {
      items.push({
        item_type: extra.item_type || "other",
        description: extra.description.trim() || "Other Fee",
        amount: parsed.value,
      });
    }
  }

  const subtotal = items.reduce((s, it) => s + it.amount, 0);
  const discount = Math.max(0, Number(form.discount_amount || 0));
  if (!Number.isFinite(discount)) {
    return {
      items,
      error: "Discount must be a valid number.",
      subtotal,
      discount: 0,
      total: subtotal,
    };
  }
  if (discount > subtotal) {
    return {
      items,
      error: "Discount cannot exceed subtotal.",
      subtotal,
      discount,
      total: 0,
    };
  }

  return {
    items,
    error: null,
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount),
  };
}

export function InvoicesWorkspace({
  gym,
  isOwner,
  todayStr,
  initialInvoices,
  initialPayments,
  members,
  initialNotifications,
  initialAuditLogs,
}: InvoicesWorkspaceProps) {
  const router = useRouter();
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(initialInvoices);
  const [payments, setPayments] = useState<PaymentRecord[]>(initialPayments);
  const [notifications, setNotifications] =
    useState<NotificationRecord[]>(initialNotifications);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>(initialAuditLogs);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "paid" | "partial" | "unpaid" | "written_off" | "void"
  >("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [monthFilter, setMonthFilter] = useState(todayStr.slice(0, 7));
  const [allTime, setAllTime] = useState(false);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<InvoiceRecord | null>(null);
  const [paying, setPaying] = useState<InvoiceRecord | null>(null);
  const [deleting, setDeleting] = useState<InvoiceRecord | null>(null);
  const [writingOff, setWritingOff] = useState<InvoiceRecord | null>(null);
  const [viewing, setViewing] = useState<InvoiceRecord | null>(null);
  const [copiedImg, setCopiedImg] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [formError, setFormError] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);

  // Create Combined Invoice Form
  const [createForm, setCreateForm] = useState({
    member_id: members[0]?.id || "",
    billing_date: todayStr,
    paid_amount: "",
    payment_method: "cash",
    notes: "",
    idempotency_key: "",
  });
  const [createFees, setCreateFees] = useState<FeeFormState>(emptyFeeForm());

  // Edit Invoice Form (matches Create layout)
  const [editFees, setEditFees] = useState<FeeFormState>(emptyFeeForm());
  const [editForm, setEditForm] = useState({
    new_paid_amount: "",
    notes: "",
    reason: "",
  });

  // Add Payment Form
  const [payForm, setPayForm] = useState({
    amount: "",
    paid_on: todayStr,
    payment_method: "cash",
    notes: "",
    idempotency_key: "",
  });

  const [deleteReason, setDeleteReason] = useState("");
  const [writeOffReason, setWriteOffReason] = useState("Member left gym");
  const [writeOffMarkInactive, setWriteOffMarkInactive] = useState(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreating(false);
        setEditing(null);
        setPaying(null);
        setDeleting(null);
        setWritingOff(null);
        setViewing(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(
      () => setToast(null),
      toast.wa ? 6000 : toast.tone === "error" ? 4000 : 2500
    );
    return () => clearTimeout(t);
  }, [toast]);

  const gymName = String(gym.name || "Burn Lab Gym");

  const notifByKey = useMemo(() => {
    const map = new Map<string, NotificationRecord>();
    for (const n of notifications) map.set(n.dedupe_key, n);
    return map;
  }, [notifications]);

  const membersById = useMemo(() => {
    const map = new Map<string, LightMember>();
    for (const m of members) map.set(m.id, m);
    return map;
  }, [members]);

  const paymentsByInvoice = useMemo(() => {
    const map = new Map<string, PaymentRecord[]>();
    for (const p of payments) {
      if (!p.invoice_id) continue;
      const list = map.get(p.invoice_id) || [];
      list.push(p);
      map.set(p.invoice_id, list);
    }
    return map;
  }, [payments]);

  const refreshData = async () => {
    setRefreshing(true);
    try {
      const supabase = createClient();
      const [invRes, itemsRes, payRes, auditRes] = await Promise.all([
        supabase
          .from("invoices")
          .select(
            "id, gym_id, member_id, membership_id, invoice_no, billing_date, subtotal, discount_amount, total_amount, paid_amount, written_off_amount, written_off_at, written_off_reason, status, notes, voided_at, void_reason, created_at, updated_at"
          )
          .eq("gym_id", gym.id)
          .order("billing_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(500),
        supabase
          .from("invoice_items")
          .select("id, invoice_id, item_type, description, amount")
          .eq("gym_id", gym.id)
          .limit(2000),
        supabase
          .from("payments")
          .select(
            "id, gym_id, member_id, invoice_id, amount, payment_method, paid_on, payment_type, trainer_shift, status, notes, voided_at, void_reason, created_at"
          )
          .eq("gym_id", gym.id)
          .order("paid_on", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(1000),
        isOwner
          ? supabase
              .from("audit_logs")
              .select(
                "id, entity_type, entity_id, action, old_data, new_data, reason, actor_email, created_at"
              )
              .eq("gym_id", gym.id)
              .eq("entity_type", "invoice")
              .order("created_at", { ascending: false })
              .limit(150)
          : Promise.resolve({ data: [] }),
      ]);

      if (invRes.data) {
        const itemsByInvoice = new Map<string, InvoiceItemRecord[]>();
        for (const row of itemsRes.data || []) {
          if (!row.invoice_id) continue;
          const list = itemsByInvoice.get(row.invoice_id) || [];
          list.push({
            id: row.id,
            invoice_id: row.invoice_id,
            item_type: row.item_type as InvoiceItemType,
            description: row.description,
            amount: Number(row.amount || 0),
          });
          itemsByInvoice.set(row.invoice_id, list);
        }

        const merged: InvoiceRecord[] = invRes.data.map((row) => {
          const mem = row.member_id ? membersById.get(row.member_id) : undefined;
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
        setInvoices(merged);
      }

      if (payRes.data) setPayments(payRes.data as PaymentRecord[]);
      if (isOwner && auditRes.data) {
        setAuditLogs(auditRes.data as AuditLogRecord[]);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rq = q.startsWith("#") ? q.slice(1) : q;
    return invoices.filter((inv) => {
      if (!isOwner && inv.status === "void") return false;
      const bal = getInvoiceBalance(inv);
      const woAmt = Number(inv.written_off_amount || 0);
      if (
        statusFilter === "written_off" &&
        !(woAmt > 0 && inv.status !== "void")
      ) {
        return false;
      }
      if (
        statusFilter !== "all" &&
        statusFilter !== "written_off" &&
        (inv.status !== statusFilter ||
          ((statusFilter === "unpaid" || statusFilter === "partial") &&
            bal <= 0))
      ) {
        return false;
      }
      if (!allTime && monthFilter) {
        const bDate = toDateStr(inv.billing_date, "");
        if (!bDate.startsWith(monthFilter)) return false;
      }
      if (!q) return true;
      const mem = inv.members;
      const regStr = mem?.reg_no ? String(mem.reg_no) : "";
      const itemText = (inv.invoice_items || [])
        .map((it) => it.description)
        .join(" ")
        .toLowerCase();
      return (
        inv.invoice_no.toLowerCase().includes(q) ||
        (mem?.full_name || "").toLowerCase().includes(q) ||
        (mem?.phone || "").toLowerCase().includes(q) ||
        (inv.notes || "").toLowerCase().includes(q) ||
        itemText.includes(q) ||
        (regStr && (regStr === rq || regStr.includes(rq)))
      );
    });
  }, [invoices, isOwner, statusFilter, allTime, monthFilter, searchQuery]);

  const categoryGroups = useMemo(() => {
    const regular: InvoiceRecord[] = [];
    const morning: InvoiceRecord[] = [];
    const evening: InvoiceRecord[] = [];

    let regularTotal = 0;
    let morningPtTotal = 0;
    let morningClassTotal = 0;
    let eveningPtTotal = 0;

    for (const inv of filteredInvoices) {
      const isMorning = hasMorningTraining(inv);
      const isEvening = hasEveningPt(inv);
      const isNotVoid = inv.status !== "void";

      if (isMorning) {
        morning.push(inv);
        if (isNotVoid) {
          for (const it of inv.invoice_items || []) {
            const amt = Number(it.amount || 0);
            if (it.item_type === "pt_morning") morningPtTotal += amt;
            if (it.item_type === "class_morning") morningClassTotal += amt;
          }
        }
      }

      if (isEvening) {
        evening.push(inv);
        if (isNotVoid) {
          for (const it of inv.invoice_items || []) {
            const amt = Number(it.amount || 0);
            if (it.item_type === "pt_evening") eveningPtTotal += amt;
          }
        }
      }

      if (!isMorning && !isEvening) {
        regular.push(inv);
        if (isNotVoid) {
          regularTotal += Number(inv.total_amount || 0);
        }
      }
    }

    return {
      regular,
      morning,
      evening,
      regularTotal,
      morningPtTotal,
      morningClassTotal,
      morningTotal: morningPtTotal + morningClassTotal,
      eveningPtTotal,
    };
  }, [filteredInvoices]);

  const summary = useMemo(() => {
    const completedRevenue = payments
      .filter((p) => {
        if ((p.status || "completed") !== "completed") return false;
        if (allTime || !monthFilter) return true;
        return toDateStr(p.paid_on, "").startsWith(monthFilter);
      })
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);

    let pendingBalance = 0;
    let voidedCount = 0;
    for (const inv of filteredInvoices) {
      if (inv.status === "void") {
        voidedCount++;
        continue;
      }
      pendingBalance += getInvoiceBalance(inv);
    }

    return {
      count: filteredInvoices.length,
      completedRevenue,
      pendingBalance,
      voidedCount,
    };
  }, [payments, filteredInvoices, allTime, monthFilter]);

  const createTotals = previewFeeFormTotals(createFees);
  const editTotals = previewFeeFormTotals(editFees);

  const openCreateModal = () => {
    setFormError("");
    setCreateFees(emptyFeeForm());
    setCreateForm({
      member_id: members[0]?.id || "",
      billing_date: todayStr,
      paid_amount: "",
      payment_method: "cash",
      notes: "",
      idempotency_key: crypto.randomUUID(),
    });
    setCreating(true);
  };

  const openEditModal = (inv: InvoiceRecord) => {
    setFormError("");
    setEditFees(invoiceToFeeForm(inv));
    setEditForm({
      new_paid_amount: "",
      notes: inv.notes || "",
      reason: "",
    });
    setEditing(inv);
  };

  const openPayModal = (inv: InvoiceRecord) => {
    setFormError("");
    const remaining = getInvoiceBalance(inv);
    setPayForm({
      amount: String(remaining),
      paid_on: todayStr,
      payment_method: "cash",
      notes: "",
      idempotency_key: crypto.randomUUID(),
    });
    setPaying(inv);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!createForm.member_id) {
      setFormError("Please select a member.");
      return;
    }

    const built = buildItemsFromFeeForm(createFees);
    if (built.error) {
      setFormError(built.error);
      return;
    }
    if (built.items.length === 0) {
      setFormError("Enter at least one fee amount greater than 0.");
      return;
    }

    const paidNum =
      createForm.paid_amount.trim() === ""
        ? built.total
        : Math.max(0, Number(createForm.paid_amount));
    if (!Number.isFinite(paidNum) || paidNum > built.total) {
      setFormError("Amount paid cannot exceed grand total.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invoice",
          member_id: createForm.member_id,
          billing_date: createForm.billing_date,
          items: built.items,
          discount_amount: built.discount,
          paid_amount: paidNum,
          payment_method: createForm.payment_method,
          notes: createForm.notes,
          idempotency_key: createForm.idempotency_key,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not create invoice.");
        return;
      }
      await refreshData();
      setCreating(false);
      router.refresh();

      const mem = membersById.get(createForm.member_id);
      const invNo = String(data.invoice?.invoice_no || "");
      setToast({
        tone: "success",
        text: `Saved — ${invNo}`,
        wa:
          paidNum > 0 && mem?.phone
            ? {
                memberId: mem.id,
                phone: mem.phone,
                dedupeKey: buildNotificationDedupeKey(
                  mem.id,
                  "payment_confirmation",
                  String(data.invoice?.payment_id || invNo)
                ),
                message: buildPaymentConfirmationMessage({
                  gymName,
                  memberName: mem.full_name || "Member",
                }),
                invoiceId: String(data.invoice?.invoice_id || ""),
                paymentId: data.invoice?.payment_id || null,
              }
            : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setFormError("");

    const built = buildItemsFromFeeForm(editFees);
    if (built.error) {
      setFormError(built.error);
      return;
    }
    if (built.items.length === 0) {
      setFormError("Enter at least one fee amount greater than 0.");
      return;
    }

    const effectivePaid =
      editForm.new_paid_amount.trim() === ""
        ? editing.paid_amount
        : Math.max(0, Number(editForm.new_paid_amount));
    if (!Number.isFinite(effectivePaid) || effectivePaid > built.total) {
      setFormError(
        `Paid amount (${formatCurrency(effectivePaid)}) is higher than the new total (${formatCurrency(built.total)}). Enter a corrected Paid Amount below.`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_invoice",
          invoice_id: editing.id,
          items: built.items,
          discount_amount: built.discount,
          notes: editForm.notes,
          new_paid_amount:
            editForm.new_paid_amount.trim() === "" ? null : effectivePaid,
          reason: editForm.reason.trim() || "Invoice correction",
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not update invoice.");
        return;
      }
      await refreshData();
      setEditing(null);
      router.refresh();
      setToast({
        tone: "success",
        text: `Saved — ${editing.invoice_no}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paying) return;
    setFormError("");
    const amt = Number(payForm.amount || 0);
    const remaining = getInvoiceBalance(paying);
    if (!Number.isFinite(amt) || amt <= 0 || amt > remaining) {
      setFormError(`Enter an amount between 1 and ${remaining}.`);
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_invoice_payment",
          invoice_id: paying.id,
          amount: amt,
          paid_on: payForm.paid_on,
          payment_method: payForm.payment_method,
          notes: payForm.notes,
          idempotency_key: payForm.idempotency_key,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not record payment.");
        return;
      }
      await refreshData();
      router.refresh();
      const newPaidTotal = Number(
        data.result?.paid_amount || paying.paid_amount + amt
      );
      setPaying(null);
      setToast({
        tone: "success",
        text: `Saved — ${formatCurrency(amt)}`,
        wa:
          paying.members?.phone && paying.member_id
            ? {
                memberId: paying.member_id,
                phone: paying.members.phone,
                dedupeKey: buildNotificationDedupeKey(
                  paying.member_id,
                  "payment_confirmation",
                  String(
                    data.result?.payment_id || `${paying.id}:${newPaidTotal}`
                  )
                ),
                message: buildPaymentConfirmationMessage({
                  gymName,
                  memberName: paying.members.full_name || "Member",
                }),
                invoiceId: paying.id,
                paymentId: data.result?.payment_id || null,
              }
            : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSubmit = async () => {
    if (!deleting) return;
    setFormError("");
    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete_invoice",
          invoice_id: deleting.id,
          reason: deleteReason.trim() || "Deleted by owner",
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not delete invoice.");
        return;
      }
      const deletedId = deleting.id;
      const deletedNo = deleting.invoice_no;
      setInvoices((prev) => prev.filter((inv) => inv.id !== deletedId));
      setPayments((prev) => prev.filter((p) => p.invoice_id !== deletedId));
      setDeleting(null);
      setDeleteReason("");
      await refreshData();
      router.refresh();
      setToast({
        tone: "success",
        text: `Deleted ${deletedNo}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleWriteOffSubmit = async () => {
    if (!writingOff) return;
    setFormError("");
    setSaving(true);
    try {
      const res = await fetch("/api/gym", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "write_off_due",
          invoice_id: writingOff.id,
          mark_inactive: writeOffMarkInactive,
          reason: writeOffReason.trim() || "Member left gym with unpaid dues",
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        setFormError(data.error || "Could not write off due.");
        return;
      }
      const amt = Number(data.written_off_amount || 0);
      setWritingOff(null);
      await refreshData();
      router.refresh();
      setToast({
        tone: "success",
        text: `Written off ${formatCurrency(amt)} (not counted in profit — kept in History)`,
      });
    } catch {
      setFormError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleOpenWhatsAppFromReceipt = async (inv: InvoiceRecord) => {
    const phone = inv.members?.phone;
    if (!phone) {
      setToast({
        tone: "error",
        text: "No phone number saved for this member.",
      });
      return;
    }

    const dueBal = getInvoiceBalance(inv);
    const invPayments = paymentsByInvoice.get(inv.id) || [];
    const latestCompletedPay = invPayments.find(
      (p) => (p.status || "completed") === "completed"
    );

    const message =
      inv.paid_amount > 0 && inv.status !== "void"
        ? buildPaymentConfirmationMessage({
            gymName,
            memberName: inv.members?.full_name || "Member",
          })
        : [
            `Assalam-o-Alaikum ${inv.members?.full_name || "Member"},`,
            `Here is your invoice summary from *${gymName}*:`,
            ``,
            `Receipt #: ${inv.invoice_no}`,
            `Date: ${formatDateDMY(inv.billing_date)}`,
            ...(inv.invoice_items || []).map(
              (it) =>
                `- ${it.description}: Rs. ${Number(it.amount).toLocaleString("en-US")}`
            ),
            `Grand Total: Rs. ${inv.total_amount.toLocaleString("en-US")}`,
            ...(dueBal > 0
              ? [`Pending Balance: Rs. ${dueBal.toLocaleString("en-US")}`]
              : []),
            ``,
            `Thank you!`,
            `*${gymName}*`,
          ].join("\n");

    const waUrl = buildWaUrl(phone, message);
    if (!waUrl) {
      setToast({
        tone: "error",
        text: "Member phone number looks invalid for WhatsApp.",
      });
      return;
    }

    window.open(waUrl, "_blank", "noopener,noreferrer");

    if (inv.member_id && inv.paid_amount > 0 && inv.status !== "void") {
      const dedupeKey = buildNotificationDedupeKey(
        inv.member_id,
        "payment_confirmation",
        String(latestCompletedPay?.id || inv.invoice_no)
      );
      if (!notifByKey.has(dedupeKey)) {
        try {
          const res = await fetch("/api/gym", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "log_notification",
              member_id: inv.member_id,
              notification_type: "payment_confirmation",
              dedupe_key: dedupeKey,
              recipient_phone: phone,
              message_body: message,
              related_invoice_id: inv.id,
              related_payment_id: latestCompletedPay?.id || null,
            }),
          });
          const data = await res.json();
          if (data.ok && data.notification) {
            setNotifications((prev) => [
              data.notification,
              ...prev.filter((x) => x.id !== data.notification.id),
            ]);
          }
        } catch {
          // WhatsApp tab is already open; skip background log failure
        }
      }
    }
  };

  const handlePrintReceipt = (inv: InvoiceRecord) => {
    const win = window.open("", "_blank", "width=420,height=740");
    if (!win) return;
    const logoUrl = `${window.location.origin}/logo.png`;
    const items = inv.invoice_items || [];
    const dueBal = getInvoiceBalance(inv);
    const writtenOffAmt = Number(inv.written_off_amount || 0);
    const statusLabel =
      inv.status !== "void" && writtenOffAmt > 0 && dueBal === 0
        ? "WRITTEN OFF"
        : inv.status.toUpperCase();

    const itemRowsHtml = items
      .map(
        (it) =>
          `<div class="row"><span>${escapeHtml(it.description)}</span><span>Rs. ${Number(
            it.amount
          ).toLocaleString("en-US")}</span></div>`
      )
      .join("");

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <title>Receipt ${escapeHtml(inv.invoice_no)}</title>
  <style>
    body { font-family: 'Courier New', Courier, monospace; padding: 20px; max-width: 320px; margin: 0 auto; color: #000; }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .logo { max-height: 58px; max-width: 140px; object-fit: contain; margin: 0 auto 8px; display: block; }
    .line { border-top: 1px dashed #000; margin: 10px 0; }
    .row { display: flex; justify-content: space-between; gap: 10px; margin: 5px 0; font-size: 12px; }
    .row span:last-child { text-align: right; white-space: nowrap; }
    .total { font-size: 15px; font-weight: bold; margin-top: 6px; }
    .policy { font-size: 10px; line-height: 1.4; }
    .policy ol { margin: 4px 0 0; padding-left: 16px; }
    .void-stamp { border: 2px solid #b91c1c; color: #b91c1c; padding: 4px; text-align: center; font-weight: bold; margin: 8px 0; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="center">
    <img src="${logoUrl}" class="logo" onerror="this.style.display='none'" />
    <div class="bold" style="font-size:17px;">${escapeHtml(gymName)}</div>
    ${gym.address ? `<div style="font-size:11px;">${escapeHtml(String(gym.address))}</div>` : ""}
    ${gym.phone ? `<div style="font-size:11px;">Tel: ${escapeHtml(String(gym.phone))}</div>` : ""}
  </div>
  ${inv.status === "void" ? `<div class="void-stamp">VOIDED RECEIPT</div>` : ""}
  <div class="line"></div>
  <div class="row"><span>Invoice #:</span><span class="bold">${escapeHtml(inv.invoice_no)}</span></div>
  <div class="row"><span>Date:</span><span>${escapeHtml(formatDateDMY(inv.billing_date))}</span></div>
  ${inv.members?.reg_no ? `<div class="row"><span>Reg #:</span><span class="bold">#${inv.members.reg_no}</span></div>` : ""}
  <div class="row"><span>Member:</span><span class="bold">${escapeHtml(inv.members?.full_name || "Member")}</span></div>
  <div class="row"><span>Status:</span><span class="bold">${escapeHtml(statusLabel)}</span></div>
  <div class="line"></div>
  ${itemRowsHtml}
  <div class="line"></div>
  ${inv.discount_amount > 0 ? `<div class="row"><span>Subtotal:</span><span>Rs. ${inv.subtotal.toLocaleString("en-US")}</span></div><div class="row"><span>Discount:</span><span>-Rs. ${inv.discount_amount.toLocaleString("en-US")}</span></div>` : ""}
  <div class="row total"><span>GRAND TOTAL:</span><span>Rs. ${inv.total_amount.toLocaleString("en-US")}</span></div>
  <div class="row"><span>Amount Paid:</span><span class="bold">Rs. ${inv.paid_amount.toLocaleString("en-US")}</span></div>
  ${writtenOffAmt > 0 ? `<div class="row"><span>Written Off:</span><span>Rs. ${writtenOffAmt.toLocaleString("en-US")}</span></div>` : ""}
  <div class="row"><span>Balance Due:</span><span>Rs. ${dueBal.toLocaleString("en-US")}</span></div>
  <div class="line"></div>
  <div class="policy">
    <div class="center bold">IMPORTANT MEMBERSHIP POLICY</div>
    <ol>
      <li>All Membership Fees Are Strictly Non-Refundable.</li>
      <li>Memberships Are Non-Transferable and Cannot Be Transferred to Any Other Person.</li>
      <li>No Membership Adjustments, Extensions, or Fee Adjustments Will Be Allowed.</li>
    </ol>
  </div>
  <div class="line"></div>
  <div class="center" style="font-size:10px;">Official Combined Receipt • ${escapeHtml(gymName)}</div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  };

  const handleCopyReceiptPng = async (inv: InvoiceRecord) => {
    try {
      const items = inv.invoice_items || [];
      const rowH = 22;
      const itemsH = Math.max(1, items.length) * rowH;
      const discountExtra = inv.discount_amount > 0 ? 22 : 0;
      const writtenOffAmt = Number(inv.written_off_amount || 0);
      const writtenOffExtra = writtenOffAmt > 0 ? 20 : 0;
      const width = 400;
      const height = 560 + itemsH + discountExtra + writtenOffExtra;
      const scale = 2;

      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = inv.status === "void" ? "#dc2626" : "#ff6200";
      ctx.fillRect(0, 0, width, 10);

      let y = 32;
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          const ratio = Math.min(130 / img.width, 50 / img.height);
          const w = img.width * ratio;
          const h = img.height * ratio;
          ctx.drawImage(img, (width - w) / 2, 18, w, h);
          y = 84;
          resolve();
        };
        img.onerror = () => resolve();
        img.src = "/logo.png";
      });

      ctx.textAlign = "center";
      ctx.fillStyle = "#09090b";
      ctx.font = "bold 19px sans-serif";
      ctx.fillText(gymName, width / 2, y);
      y += 18;
      ctx.fillStyle = "#52525b";
      ctx.font = "11px sans-serif";
      if (gym.address) {
        ctx.fillText(String(gym.address).slice(0, 52), width / 2, y);
        y += 15;
      }
      if (gym.phone) {
        ctx.fillText(`Tel: ${gym.phone}`, width / 2, y);
        y += 16;
      }

      const drawDash = (lineY: number) => {
        ctx.strokeStyle = "#d4d4d8";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(24, lineY);
        ctx.lineTo(width - 24, lineY);
        ctx.stroke();
        ctx.setLineDash([]);
      };

      const drawPair = (label: string, val: string, py: number, bold = false) => {
        ctx.textAlign = "left";
        ctx.fillStyle = "#52525b";
        ctx.font = bold ? "bold 12px sans-serif" : "12px sans-serif";
        ctx.fillText(label.slice(0, 34), 26, py);
        ctx.textAlign = "right";
        ctx.fillStyle = "#09090b";
        ctx.font = bold ? "bold 12px sans-serif" : "12px sans-serif";
        ctx.fillText(val, width - 26, py);
      };

      const dueBal = getInvoiceBalance(inv);
      const statusLabel =
        inv.status !== "void" && writtenOffAmt > 0 && dueBal === 0
          ? "WRITTEN OFF"
          : inv.status.toUpperCase();

      drawDash(y);
      y += 22;
      drawPair("Invoice #", inv.invoice_no, y, true);
      y += 20;
      drawPair("Date", formatDateDMY(inv.billing_date), y);
      y += 20;
      if (inv.members?.reg_no) {
        drawPair("Reg #", `#${inv.members.reg_no}`, y, true);
        y += 20;
      }
      drawPair("Member", inv.members?.full_name || "Member", y, true);
      y += 20;
      drawPair("Status", statusLabel, y, true);
      y += 14;
      drawDash(y);
      y += 22;

      items.forEach((it) => {
        drawPair(
          it.description,
          `Rs. ${Number(it.amount).toLocaleString("en-US")}`,
          y
        );
        y += rowH;
      });

      if (inv.discount_amount > 0) {
        drawPair(
          "Discount",
          `-Rs. ${inv.discount_amount.toLocaleString("en-US")}`,
          y
        );
        y += 22;
      }

      y += 6;
      ctx.fillStyle = inv.status === "void" ? "#fef2f2" : "#fff7ed";
      ctx.fillRect(24, y - 16, width - 48, 48);
      ctx.textAlign = "left";
      ctx.fillStyle = inv.status === "void" ? "#991b1b" : "#9a3412";
      ctx.font = "bold 13px sans-serif";
      ctx.fillText(
        inv.status === "void" ? "VOIDED TOTAL" : "GRAND TOTAL",
        36,
        y + 13
      );
      ctx.textAlign = "right";
      ctx.fillStyle = inv.status === "void" ? "#dc2626" : "#ea580c";
      ctx.font = "bold 18px sans-serif";
      ctx.fillText(
        `Rs. ${inv.total_amount.toLocaleString("en-US")}`,
        width - 36,
        y + 14
      );
      y += 52;

      drawPair(
        "Amount Paid",
        `Rs. ${inv.paid_amount.toLocaleString("en-US")}`,
        y,
        true
      );
      y += 20;
      if (writtenOffAmt > 0) {
        drawPair(
          "Written Off",
          `Rs. ${writtenOffAmt.toLocaleString("en-US")}`,
          y
        );
        y += 20;
      }
      drawPair(
        "Balance Due",
        dueBal > 0
          ? `Rs. ${dueBal.toLocaleString("en-US")}`
          : writtenOffAmt > 0
          ? "Rs. 0 (W/O)"
          : "Rs. 0 (Paid)",
        y,
        true
      );
      y += 24;

      ctx.fillStyle = "#f4f4f5";
      ctx.fillRect(24, y, width - 48, 128);
      ctx.strokeStyle = "#e4e4e7";
      ctx.strokeRect(24, y, width - 48, 128);
      ctx.textAlign = "center";
      ctx.fillStyle = "#18181b";
      ctx.font = "bold 10.5px sans-serif";
      ctx.fillText("IMPORTANT MEMBERSHIP POLICY", width / 2, y + 20);
      ctx.textAlign = "left";
      ctx.fillStyle = "#3f3f46";
      ctx.font = "10px sans-serif";
      ctx.fillText("1. All Membership Fees Are Strictly Non-Refundable.", 34, y + 44);
      ctx.fillText("2. Memberships Are Non-Transferable and Cannot Be", 34, y + 64);
      ctx.fillText("   Transferred to Any Other Person.", 34, y + 78);
      ctx.fillText("3. No Membership Adjustments, Extensions, or Fee", 34, y + 98);
      ctx.fillText("   Adjustments Will Be Allowed.", 34, y + 112);

      canvas.toBlob(async (blob) => {
        if (!blob) return;
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          setCopiedImg(true);
          setTimeout(() => setCopiedImg(false), 3000);
        } catch {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${inv.invoice_no}.png`;
          a.click();
          URL.revokeObjectURL(url);
        }
      }, "image/png");
    } catch {
      // Ignore canvas error gracefully
    }
  };

  const statusBadge = (status: InvoiceRecord["status"]) => {
    if (status === "paid")
      return "bg-green-500/15 text-green-700 dark:text-green-400 border-green-500/35";
    if (status === "partial")
      return "bg-amber-500/15 text-amber-400 border-amber-500/30";
    if (status === "void")
      return "bg-zinc-500/20 text-zinc-500 dark:text-zinc-400 border-zinc-500/30 line-through";
    return "bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/35";
  };

  const statusOptions: ReadonlyArray<
    "all" | "paid" | "partial" | "unpaid" | "written_off" | "void"
  > = isOwner
    ? ["all", "paid", "partial", "unpaid", "written_off", "void"]
    : ["all", "paid", "partial", "unpaid"];

  const renderInvoiceSection = ({
    sectionKey,
    title,
    subtitle,
    borderClass,
    headerClass,
    dotClass,
    rows,
    ownerSummary,
    emptyText,
  }: {
    sectionKey: "regular" | "morning" | "evening";
    title: string;
    subtitle: string;
    borderClass: string;
    headerClass: string;
    dotClass: string;
    rows: InvoiceRecord[];
    ownerSummary?: React.ReactNode;
    emptyText: string;
  }) => (
    <div
      key={sectionKey}
      className={`rounded-xl border bg-card/70 overflow-hidden ${borderClass}`}
    >
      <div
        className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2 ${headerClass}`}
      >
        <div>
          <h2 className="font-bold text-sm flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${dotClass}`} />
            {title}
            {isOwner && (
              <span className="text-xs font-medium text-muted-foreground">
                ({rows.length})
              </span>
            )}
          </h2>
          <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>
        </div>
        {isOwner && ownerSummary && (
          <div className="text-xs font-semibold">{ownerSummary}</div>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b bg-muted/30 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="p-3">Invoice</th>
              <th className="p-3">Member</th>
              <th className="p-3">Line Items</th>
              <th className="p-3">Total / Paid</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length > 0 ? (
              rows.map((inv) => {
                const balance = getInvoiceBalance(inv);
                const writtenOffAmt = Number(inv.written_off_amount || 0);
                const isWrittenOff =
                  inv.status !== "void" && writtenOffAmt > 0 && balance === 0;
                const mem = inv.members;
                const invPayments = paymentsByInvoice.get(inv.id) || [];
                const latestCompletedPay = invPayments.find(
                  (p) => (p.status || "completed") === "completed"
                );
                const confirmKey = inv.member_id
                  ? buildNotificationDedupeKey(
                      inv.member_id,
                      "payment_confirmation",
                      String(latestCompletedPay?.id || inv.invoice_no)
                    )
                  : "";
                const hasBothShifts =
                  hasMorningTraining(inv) && hasEveningPt(inv);

                return (
                  <tr
                    key={`${sectionKey}-${inv.id}`}
                    className={`border-b align-top transition-colors ${
                      inv.status === "void"
                        ? "bg-muted/20 opacity-75"
                        : "hover:bg-muted/20"
                    }`}
                  >
                    <td className="p-3">
                      <div className="font-mono text-xs font-bold text-emerald-500">
                        {inv.invoice_no}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {formatDateDMY(inv.billing_date, "—")}
                      </div>
                      {hasBothShifts && (
                        <div className="text-[10px] text-amber-400 font-medium mt-0.5">
                          Morning & Evening
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      {inv.member_id ? (
                        <Link
                          href={`/protected/members/${inv.member_id}`}
                          className="font-semibold hover:underline"
                        >
                          {mem?.reg_no ? `#${mem.reg_no} ` : ""}
                          {mem?.full_name || "Member"}
                        </Link>
                      ) : (
                        <span className="font-semibold">
                          {mem?.full_name || "Member"}
                        </span>
                      )}
                      <div className="text-[11px] text-muted-foreground">
                        {mem?.phone || "No phone"}
                      </div>
                      {isOwner && inv.void_reason && (
                        <div className="text-[10px] text-rose-400 mt-1">
                          Void: {inv.void_reason}
                        </div>
                      )}
                      {isOwner && writtenOffAmt > 0 && inv.written_off_reason && (
                        <div className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-1">
                          W/O: {inv.written_off_reason}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-xs space-y-1">
                      {(inv.invoice_items || []).map((it, idx) => {
                        const isMorningHighlight =
                          sectionKey === "morning" &&
                          (it.item_type === "pt_morning" ||
                            it.item_type === "class_morning");
                        const isEveningHighlight =
                          sectionKey === "evening" &&
                          it.item_type === "pt_evening";

                        return (
                          <div
                            key={it.id || idx}
                            className="flex justify-between gap-3 max-w-xs"
                          >
                            <span
                              className={`truncate ${
                                isMorningHighlight
                                  ? "text-cyan-700 dark:text-cyan-400 font-semibold"
                                  : isEveningHighlight
                                  ? "text-indigo-700 dark:text-indigo-400 font-semibold"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {it.description}
                            </span>
                            <span
                              className={`font-mono shrink-0 ${
                                isMorningHighlight
                                  ? "text-cyan-700 dark:text-cyan-400 font-semibold"
                                  : isEveningHighlight
                                  ? "text-indigo-700 dark:text-indigo-400 font-semibold"
                                  : ""
                              }`}
                            >
                              {formatCurrency(it.amount)}
                            </span>
                          </div>
                        );
                      })}
                      {inv.discount_amount > 0 && (
                        <div className="text-[11px] text-amber-400">
                          Discount: -{formatCurrency(inv.discount_amount)}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-xs">
                      <div className="font-bold">
                        {formatCurrency(inv.total_amount)}
                      </div>
                      <div className="text-green-700 dark:text-green-400">
                        Paid: {formatCurrency(inv.paid_amount)}
                      </div>
                      {writtenOffAmt > 0 && (
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Written off: {formatCurrency(writtenOffAmt)}
                        </div>
                      )}
                      {balance > 0 && (
                        <div className="text-amber-400 font-semibold">
                          Due: {formatCurrency(balance)}
                        </div>
                      )}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border uppercase ${
                          isWrittenOff
                            ? "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/35"
                            : statusBadge(inv.status)
                        }`}
                      >
                        {isWrittenOff ? "written off" : inv.status}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setViewing(inv)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border hover:bg-muted"
                        >
                          <Printer className="h-3 w-3" />
                          Receipt
                        </button>

                        {inv.status !== "void" && balance > 0 && (
                          <button
                            type="button"
                            onClick={() => openPayModal(inv)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 hover:bg-emerald-500/25"
                          >
                            <CreditCard className="h-3 w-3" />
                            Pay
                          </button>
                        )}

                        {inv.status !== "void" &&
                          inv.paid_amount > 0 &&
                          inv.member_id &&
                          mem?.phone && (
                            <WhatsAppAction
                              memberId={inv.member_id}
                              phone={mem.phone}
                              notificationType="payment_confirmation"
                              dedupeKey={confirmKey}
                              label="Confirm"
                              existingNotification={notifByKey.get(confirmKey)}
                              relatedInvoiceId={inv.id}
                              relatedPaymentId={latestCompletedPay?.id || null}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-green-500/35 bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20 disabled:opacity-60"
                              message={buildPaymentConfirmationMessage({
                                gymName,
                                memberName: mem.full_name || "Member",
                              })}
                              onLogged={(n) =>
                                setNotifications((prev) => [
                                  n,
                                  ...prev.filter((x) => x.id !== n.id),
                                ])
                              }
                            />
                          )}

                        {isOwner &&
                          inv.status !== "void" &&
                          writtenOffAmt === 0 && (
                            <button
                              type="button"
                              onClick={() => openEditModal(inv)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-blue-500/30 text-blue-400 hover:bg-blue-500/10"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                          )}

                        {isOwner && inv.status !== "void" && balance > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormError("");
                              setWriteOffReason("Member left gym");
                              setWriteOffMarkInactive(true);
                              setWritingOff(inv);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-500/40 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-500/20"
                            title="Remove unpaid due from Dues & Pending Balance — keep in History"
                          >
                            <UserX className="h-3 w-3" />
                            Write Off
                          </button>
                        )}

                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormError("");
                              setDeleteReason("");
                              setDeleting(inv);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-rose-500/30 text-rose-400 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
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
                  colSpan={6}
                  className="p-6 text-center text-xs text-muted-foreground"
                >
                  {emptyText}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <FileText className="h-6 w-6 text-emerald-500" />
            Invoices & Combined Billing
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            One combined invoice per billing event.{" "}
            {isOwner
              ? "As Owner, you can edit, write off unpaid dues, or delete invoices with full audit history."
              : "Staff can create invoices and collect payments."}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
        >
          <Plus className="h-4 w-4" />
          New Combined Invoice
        </button>
      </div>

      {/* Owner-Only KPI Strip */}
      {isOwner && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border bg-card/70 p-3.5">
            <div className="text-[11px] uppercase font-semibold text-muted-foreground">
              Invoices Shown
            </div>
            <div className="text-2xl font-bold mt-1">{summary.count}</div>
          </div>
          <div className="rounded-xl border border-green-500/35 bg-green-500/5 p-3.5">
            <div className="text-[11px] uppercase font-semibold text-green-700 dark:text-green-400">
              Received Payments
            </div>
            <div className="text-xl font-bold mt-1 text-green-700 dark:text-green-400">
              {formatCurrency(summary.completedRevenue)}
            </div>
            <div className="text-[10px] text-muted-foreground">
              Completed only, counted once
            </div>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5">
            <div className="text-[11px] uppercase font-semibold text-amber-400">
              Pending Balance
            </div>
            <div className="text-xl font-bold mt-1 text-amber-400">
              {formatCurrency(summary.pendingBalance)}
            </div>
          </div>
          <div className="rounded-xl border bg-card/70 p-3.5">
            <div className="text-[11px] uppercase font-semibold text-muted-foreground">
              Voided
            </div>
            <div className="text-2xl font-bold mt-1">{summary.voidedCount}</div>
          </div>
        </div>
      )}

      {/* Filters & Category Tabs */}
      <div className="rounded-xl border bg-card/70 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {statusOptions.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium capitalize transition-colors ${
                  statusFilter === st
                    ? "bg-emerald-500 text-zinc-950 border-emerald-500 font-semibold"
                    : "bg-background hover:bg-muted text-muted-foreground"
                }`}
              >
                {st.replace("_", " ")}
              </button>
            ))}

            <span className="mx-1 text-muted-foreground">|</span>
            <input
              type="month"
              value={monthFilter}
              disabled={allTime}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border rounded-lg bg-background disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setAllTime((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border font-medium ${
                allTime
                  ? "bg-blue-500 text-white border-blue-500"
                  : "bg-background hover:bg-muted text-muted-foreground"
              }`}
            >
              All Time
            </button>
            {refreshing && (
              <span className="text-muted-foreground ml-1">Syncing...</span>
            )}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="INV-, Reg #, name, item..."
              className="w-full pl-9 pr-8 py-1.5 text-xs border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-border/60 text-xs">
          {[
            {
              id: "all" as const,
              label: "All Categories",
              count: filteredInvoices.length,
              activeClass: "bg-emerald-500 text-zinc-950 border-emerald-500",
            },
            {
              id: "regular" as const,
              label: "Gym & Registration",
              count: categoryGroups.regular.length,
              activeClass:
                "bg-zinc-700 text-white border-zinc-700 dark:bg-zinc-200 dark:text-zinc-950 dark:border-zinc-200",
            },
            {
              id: "morning" as const,
              label: "Morning PT + Class",
              count: categoryGroups.morning.length,
              activeClass: "bg-cyan-600 text-white border-cyan-600",
            },
            {
              id: "evening" as const,
              label: "Evening PT",
              count: categoryGroups.evening.length,
              activeClass: "bg-indigo-600 text-white border-indigo-600",
            },
          ].map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryFilter(cat.id)}
              className={`px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                categoryFilter === cat.id
                  ? `${cat.activeClass} font-semibold`
                  : "bg-background hover:bg-muted text-muted-foreground"
              }`}
            >
              {cat.label}
              {isOwner ? ` (${cat.count})` : ""}
            </button>
          ))}
        </div>
      </div>

      {/* Categorized Invoice Sections */}
      <div className="space-y-5">
        {(categoryFilter === "all" || categoryFilter === "regular") &&
          renderInvoiceSection({
            sectionKey: "regular",
            title: "Gym & Registration Invoices",
            subtitle:
              "Standard gym membership, registration, and other non-training invoices.",
            borderClass: "",
            headerClass: "bg-muted/25",
            dotClass: "bg-emerald-500",
            rows: categoryGroups.regular,
            ownerSummary: (
              <span className="text-emerald-500">
                Total: {formatCurrency(categoryGroups.regularTotal)}
              </span>
            ),
            emptyText: "No Gym & Registration invoices match this filter.",
          })}

        {(categoryFilter === "all" || categoryFilter === "morning") &&
          renderInvoiceSection({
            sectionKey: "morning",
            title: "Morning Personal Training + Morning Class Invoices",
            subtitle:
              "Invoices containing Morning PT or Morning Group Class fees.",
            borderClass: "border-cyan-500/35",
            headerClass: "bg-cyan-500/10",
            dotClass: "bg-cyan-500",
            rows: categoryGroups.morning,
            ownerSummary: (
              <span className="text-cyan-700 dark:text-cyan-400">
                PT: {formatCurrency(categoryGroups.morningPtTotal)} • Class:{" "}
                {formatCurrency(categoryGroups.morningClassTotal)} • Total:{" "}
                {formatCurrency(categoryGroups.morningTotal)}
              </span>
            ),
            emptyText:
              "No Morning PT or Morning Class invoices match this filter.",
          })}

        {(categoryFilter === "all" || categoryFilter === "evening") &&
          renderInvoiceSection({
            sectionKey: "evening",
            title: "Evening Personal Training Invoices",
            subtitle: "Invoices containing Evening PT fees.",
            borderClass: "border-indigo-500/35",
            headerClass: "bg-indigo-500/10",
            dotClass: "bg-indigo-500",
            rows: categoryGroups.evening,
            ownerSummary: (
              <span className="text-indigo-700 dark:text-indigo-400">
                Evening PT Total: {formatCurrency(categoryGroups.eveningPtTotal)}
              </span>
            ),
            emptyText: "No Evening PT invoices match this filter.",
          })}
      </div>

      {/* Owner-Only Audit Trail */}
      {isOwner && (
        <div className="rounded-xl border bg-card/70 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="w-full p-4 flex items-center justify-between text-left hover:bg-muted/20"
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              Invoice Audit Trail ({auditLogs.length})
            </div>
            <span className="text-xs text-muted-foreground">
              {showAudit ? "Hide" : "Show"}
            </span>
          </button>
          {showAudit && (
            <div className="border-t max-h-72 overflow-y-auto divide-y">
              {auditLogs.length > 0 ? (
                auditLogs.map((log) => (
                  <div key={log.id} className="p-3.5 text-xs space-y-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-semibold uppercase text-blue-400">
                        {log.action.replace(/_/g, " ")}
                      </span>
                      <span className="text-muted-foreground">
                        {formatDateTimePKT(log.created_at)} •{" "}
                        {log.actor_email || "owner"}
                      </span>
                    </div>
                    {log.reason && (
                      <div className="text-muted-foreground">
                        Reason: {log.reason}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  No invoice edits, write-offs, or deletions recorded yet.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* CREATE COMBINED INVOICE MODAL */}
      {creating && (
        <Modal
          title="New Combined Invoice"
          subtitle="All fees for this billing event appear on ONE invoice."
          onClose={() => setCreating(false)}
        >
          <form onSubmit={handleCreateSubmit} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Field label="Member *">
                <select
                  required
                  value={createForm.member_id}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, member_id: e.target.value })
                  }
                  className={inputCls}
                >
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.reg_no ? `#${m.reg_no} — ` : ""}
                      {m.full_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Billing Date *">
                <input
                  type="date"
                  required
                  value={createForm.billing_date}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, billing_date: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>

            <InvoiceFeeFields form={createFees} onChange={setCreateFees} />

            <div className="grid grid-cols-2 gap-2.5">
              <Field label={`Paid Now (blank=${createTotals.total})`}>
                <input
                  type="number"
                  min={0}
                  max={createTotals.total}
                  value={createForm.paid_amount}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, paid_amount: e.target.value })
                  }
                  placeholder={`Full (${createTotals.total})`}
                  className={inputCls}
                />
              </Field>
              <Field label="Payment Method">
                <select
                  value={createForm.payment_method}
                  onChange={(e) =>
                    setCreateForm({
                      ...createForm,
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

            <Field label="Notes">
              <input
                value={createForm.notes}
                onChange={(e) =>
                  setCreateForm({ ...createForm, notes: e.target.value })
                }
                placeholder="e.g. Monthly fee + Morning Class"
                className={inputCls}
              />
            </Field>

            <div className="flex items-center justify-between pt-2 border-t text-xs">
              <span>
                Grand Total:{" "}
                <strong className="text-emerald-500 text-sm">
                  {formatCurrency(createTotals.total)}
                </strong>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="px-4 py-2 border rounded-lg hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Create Invoice"}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* EDIT INVOICE MODAL (OWNER ONLY — Matches Create Receipt Form) */}
      {editing && (
        <Modal
          title={`Edit Invoice — ${editing.invoice_no}`}
          subtitle={`Date: ${formatDateDMY(editing.billing_date)} • ${
            editing.members?.full_name || "Member"
          } (expiry date is unchanged)`}
          onClose={() => setEditing(null)}
        >
          <form onSubmit={handleEditSubmit} className="space-y-3">
            {formError && <ErrorBox text={formError} />}

            <InvoiceFeeFields form={editFees} onChange={setEditFees} />

            <Field
              label={`Adjust Paid Amount (current: ${formatCurrency(
                editing.paid_amount
              )})`}
            >
              <input
                type="number"
                min={0}
                value={editForm.new_paid_amount}
                onChange={(e) =>
                  setEditForm({ ...editForm, new_paid_amount: e.target.value })
                }
                placeholder="Leave blank to keep unchanged"
                className={inputCls}
              />
            </Field>

            <Field label="Notes">
              <input
                value={editForm.notes}
                onChange={(e) =>
                  setEditForm({ ...editForm, notes: e.target.value })
                }
                className={inputCls}
              />
            </Field>
            <Field label="Reason for Edit (saved in audit log) *">
              <input
                required
                value={editForm.reason}
                onChange={(e) =>
                  setEditForm({ ...editForm, reason: e.target.value })
                }
                placeholder="e.g. Switched PT from Morning to Evening"
                className={inputCls}
              />
            </Field>

            <div className="flex items-center justify-between pt-2 border-t text-xs">
              <span>
                New Total:{" "}
                <strong className="text-blue-400 text-sm">
                  {formatCurrency(editTotals.total)}
                </strong>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 border rounded-lg hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60"
                >
                  {saving ? "Saving..." : "Save Invoice Changes"}
                </button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {/* RECORD FOLLOW-UP PAYMENT MODAL */}
      {paying && (
        <Modal
          title={`Record Payment — ${paying.invoice_no}`}
          subtitle={`Remaining balance: ${formatCurrency(
            getInvoiceBalance(paying)
          )}`}
          onClose={() => setPaying(null)}
        >
          <form onSubmit={handlePaySubmit} className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Amount Received (Rs) *">
                <input
                  type="number"
                  required
                  min={1}
                  max={getInvoiceBalance(paying)}
                  value={payForm.amount}
                  onChange={(e) =>
                    setPayForm({ ...payForm, amount: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
              <Field label="Payment Date *">
                <input
                  type="date"
                  required
                  value={payForm.paid_on}
                  onChange={(e) =>
                    setPayForm({ ...payForm, paid_on: e.target.value })
                  }
                  className={inputCls}
                />
              </Field>
            </div>
            <Field label="Payment Method">
              <select
                value={payForm.payment_method}
                onChange={(e) =>
                  setPayForm({ ...payForm, payment_method: e.target.value })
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
            <Field label="Notes">
              <input
                value={payForm.notes}
                onChange={(e) =>
                  setPayForm({ ...payForm, notes: e.target.value })
                }
                placeholder="e.g. Cleared remaining dues via EasyPaisa"
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPaying(null)}
                className="px-4 py-2 text-xs border rounded-lg hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {saving ? "Recording..." : "Save Payment"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* DELETE INVOICE MODAL (OWNER ONLY) */}
      {deleting && (
        <Modal
          title={`Delete Invoice — ${deleting.invoice_no}?`}
          subtitle="Removes this invoice and its linked payment from the list permanently."
          onClose={() => setDeleting(null)}
        >
          <div className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <p className="text-xs text-muted-foreground">
              The member&apos;s <strong>expiration date will stay unchanged</strong>.
              Any linked payment ({formatCurrency(deleting.paid_amount)}) and balance
              due are automatically removed from Revenue & Profit reports.
            </p>
            <Field label="Reason (Optional — saved in Audit Trail)">
              <input
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="e.g. Duplicate entry / member did not pay"
                className={inputCls}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-1">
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
                onClick={handleDeleteSubmit}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {saving ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* WRITE OFF UNPAID DUE MODAL (OWNER ONLY) */}
      {writingOff && (
        <Modal
          title={`Write Off Due — ${writingOff.invoice_no}`}
          subtitle={`Unpaid balance: ${formatCurrency(getInvoiceBalance(writingOff))}`}
          onClose={() => setWritingOff(null)}
        >
          <div className="space-y-3">
            {formError && <ErrorBox text={formError} />}
            <p className="text-xs text-muted-foreground">
              This removes the unpaid balance from{" "}
              <strong>Pending Balance</strong> and <strong>Dues</strong> without
              recording a payment—so it will <strong>NOT</strong> affect Received
              Payments or Net Profit. It stays permanently in the member&apos;s{" "}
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
            <Field label="Reason (saved in Member History & Audit Trail)">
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

      {/* RECEIPT PREVIEW MODAL */}
      {viewing && (
        <Modal
          title={`Receipt Preview — ${viewing.invoice_no}`}
          onClose={() => setViewing(null)}
        >
          <div className="space-y-4">
            <div className="p-4 rounded-lg border bg-white text-black font-mono text-xs space-y-2 max-h-[55vh] overflow-y-auto">
              <div className="text-center border-b border-dashed border-gray-400 pb-2">
                <img
                  src="/logo.png"
                  alt={gymName}
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  className="h-12 w-auto mx-auto mb-1 object-contain"
                />
                <div className="font-bold text-base">{gymName}</div>
                {gym.address && <div className="text-[11px]">{gym.address}</div>}
                {gym.phone && <div className="text-[11px]">Tel: {gym.phone}</div>}
              </div>

              {viewing.status === "void" && (
                <div className="border-2 border-red-600 text-red-700 text-center font-bold py-1">
                  VOIDED RECEIPT
                </div>
              )}

              <div className="flex justify-between">
                <span>Invoice #:</span>
                <span className="font-bold">{viewing.invoice_no}</span>
              </div>
              <div className="flex justify-between">
                <span>Date:</span>
                <span>{formatDateDMY(viewing.billing_date)}</span>
              </div>
              {viewing.members?.reg_no && (
                <div className="flex justify-between">
                  <span>Reg #:</span>
                  <span className="font-bold">#{viewing.members.reg_no}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Member:</span>
                <span className="font-bold">
                  {viewing.members?.full_name || "Member"}
                </span>
              </div>

              <div className="border-t border-dashed border-gray-400 pt-2 space-y-1">
                {(viewing.invoice_items || []).map((it, i) => (
                  <div key={it.id || i} className="flex justify-between gap-2">
                    <span>{it.description}</span>
                    <span>Rs. {Number(it.amount).toLocaleString("en-US")}</span>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-gray-400 pt-2 space-y-1">
                {viewing.discount_amount > 0 && (
                  <div className="flex justify-between">
                    <span>Discount:</span>
                    <span>
                      -Rs. {viewing.discount_amount.toLocaleString("en-US")}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold">
                  <span>GRAND TOTAL:</span>
                  <span>
                    Rs. {viewing.total_amount.toLocaleString("en-US")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Paid:</span>
                  <span className="font-bold">
                    Rs. {viewing.paid_amount.toLocaleString("en-US")}
                  </span>
                </div>
                {Number(viewing.written_off_amount || 0) > 0 && (
                  <div className="flex justify-between text-gray-600">
                    <span>Written Off:</span>
                    <span>
                      Rs.{" "}
                      {Number(viewing.written_off_amount || 0).toLocaleString(
                        "en-US"
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Balance Due:</span>
                  <span>
                    Rs. {getInvoiceBalance(viewing).toLocaleString("en-US")}
                  </span>
                </div>
              </div>

              <div className="border-t border-dashed border-gray-400 pt-2 text-[10px] leading-snug text-gray-800">
                <div className="font-bold text-center">
                  IMPORTANT MEMBERSHIP POLICY
                </div>
                <ol className="list-decimal pl-4 space-y-0.5 mt-1">
                  <li>All Membership Fees Are Strictly Non-Refundable.</li>
                  <li>
                    Memberships Are Non-Transferable and Cannot Be Transferred
                    to Any Other Person.
                  </li>
                  <li>
                    No Membership Adjustments, Extensions, or Fee Adjustments
                    Will Be Allowed.
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 justify-end">
              <button
                type="button"
                onClick={() => handlePrintReceipt(viewing)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground"
              >
                <Printer className="h-3.5 w-3.5" />
                Print / PDF
              </button>
              <button
                type="button"
                onClick={() => handleCopyReceiptPng(viewing)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 text-white hover:bg-blue-500"
              >
                <Copy className="h-3.5 w-3.5" />
                {copiedImg ? "✓ Copied!" : "Copy Image"}
              </button>
              <button
                type="button"
                disabled={!viewing.members?.phone}
                onClick={() => handleOpenWhatsAppFromReceipt(viewing)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-green-600 text-white hover:bg-green-500 disabled:opacity-50"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                {viewing.members?.phone ? "WhatsApp" : "No Phone"}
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
          {toast.wa && (
            <div className="flex justify-end">
              <WhatsAppAction
                memberId={toast.wa.memberId}
                phone={toast.wa.phone}
                notificationType="payment_confirmation"
                dedupeKey={toast.wa.dedupeKey}
                message={toast.wa.message}
                label="Send Payment Confirmation"
                relatedInvoiceId={toast.wa.invoiceId}
                relatedPaymentId={toast.wa.paymentId}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-green-500/35 bg-green-500/10 text-green-700 dark:text-green-400 hover:bg-green-500/20 disabled:opacity-60"
                onLogged={(n) =>
                  setNotifications((prev) => [
                    n,
                    ...prev.filter((x) => x.id !== n.id),
                  ])
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Shared structured fee inputs used identically by BOTH Create Invoice and Edit Invoice modals.
 * Personal Training Shift starts blank ("Select shift...") so Morning vs Evening is never silently mixed up.
 */
function InvoiceFeeFields({
  form,
  onChange,
}: {
  form: FeeFormState;
  onChange: (next: FeeFormState) => void;
}) {
  const ptParsed = parseOptionalAmount(form.pt_fee);
  const needsShift = !ptParsed.invalid && ptParsed.value > 0 && !form.pt_shift;

  return (
    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-emerald-500">
          Combined Invoice Fees (type amount or Nil)
        </span>
        <button
          type="button"
          onClick={() =>
            onChange({
              ...form,
              other_items: [
                ...form.other_items,
                { item_type: "other", description: "", amount: "" },
              ],
            })
          }
          className="text-[11px] font-semibold text-emerald-500 hover:underline"
        >
          + Add Other Fee
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Field label="Registration Fee (Rs or Nil)">
          <input
            type="text"
            value={form.registration_fee}
            onChange={(e) =>
              onChange({ ...form, registration_fee: e.target.value })
            }
            placeholder="e.g. 1000 or Nil"
            className={inputCls}
          />
        </Field>
        <Field label="Gym Membership Fee (Rs or Nil)">
          <input
            type="text"
            value={form.gym_fee}
            onChange={(e) => onChange({ ...form, gym_fee: e.target.value })}
            placeholder="e.g. 3500 or Nil"
            className={inputCls}
          />
        </Field>
        <Field label="Morning Class Fee (Rs or Nil)">
          <input
            type="text"
            value={form.class_fee}
            onChange={(e) => onChange({ ...form, class_fee: e.target.value })}
            placeholder="e.g. 1500 or Nil"
            className={inputCls}
          />
        </Field>
        <Field label="Personal Training Fee (Rs or Nil)">
          <input
            type="text"
            value={form.pt_fee}
            onChange={(e) => onChange({ ...form, pt_fee: e.target.value })}
            placeholder="e.g. 1000 or Nil"
            className={inputCls}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Field label="Personal Training Shift (Morning / Evening)">
          <select
            value={form.pt_shift}
            onChange={(e) =>
              onChange({
                ...form,
                pt_shift: e.target.value as "" | "morning" | "evening",
              })
            }
            className={`${inputCls} ${
              needsShift ? "border-amber-500 ring-1 ring-amber-500/40" : ""
            }`}
          >
            <option value="">Select shift...</option>
            <option value="morning">Morning</option>
            <option value="evening">Evening</option>
          </select>
          {needsShift && (
            <span className="block text-[10px] text-amber-400 mt-0.5">
              Required when Personal Training fee is entered.
            </span>
          )}
        </Field>

        <Field label="Discount (Rs)">
          <input
            type="number"
            min={0}
            value={form.discount_amount}
            onChange={(e) =>
              onChange({ ...form, discount_amount: e.target.value })
            }
            className={inputCls}
          />
        </Field>
      </div>

      {form.other_items.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border/60">
          <div className="text-[11px] font-medium text-muted-foreground">
            Other / Extra Fee Items
          </div>
          {form.other_items.map((extra, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
              <input
                value={extra.description}
                onChange={(e) =>
                  onChange({
                    ...form,
                    other_items: form.other_items.map((row, i) =>
                      i === idx ? { ...row, description: e.target.value } : row
                    ),
                  })
                }
                placeholder="Fee description (e.g. Locker Fee)"
                className="col-span-7 p-1.5 text-xs border rounded-md bg-background"
              />
              <input
                type="text"
                value={extra.amount}
                onChange={(e) =>
                  onChange({
                    ...form,
                    other_items: form.other_items.map((row, i) =>
                      i === idx ? { ...row, amount: e.target.value } : row
                    ),
                  })
                }
                placeholder="Rs"
                className="col-span-4 p-1.5 text-xs border rounded-md bg-background"
              />
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...form,
                    other_items: form.other_items.filter((_, i) => i !== idx),
                  })
                }
                className="col-span-1 flex justify-center text-muted-foreground hover:text-rose-500"
                aria-label="Remove line"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const inputCls =
  "w-full p-2 text-xs border rounded-lg bg-background focus:outline-none focus:ring-2 focus:ring-emerald-500/40";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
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
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
