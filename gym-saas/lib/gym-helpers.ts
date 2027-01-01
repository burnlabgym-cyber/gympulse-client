export const COUNTRY_CODES = [
  { code: "92", label: "PK (+92)" },
  { code: "971", label: "UAE (+971)" },
  { code: "966", label: "KSA (+966)" },
  { code: "44", label: "UK (+44)" },
  { code: "1", label: "US/CA (+1)" },
  { code: "91", label: "IN (+91)" },
  { code: "974", label: "QA (+974)" },
  { code: "965", label: "KW (+965)" },
  { code: "968", label: "OM (+968)" },
  { code: "61", label: "AU (+61)" },
];

export const PLAN_TYPES = [
  { value: "With Cardio", label: "Gym Fee (With Cardio)" },
  { value: "Without Cardio", label: "Gym Fee (Without Cardio)" },
];

export const EXPENSE_CATEGORIES = [
  "Utilities",
  "Rent",
  "Salary",
  "Maintenance",
  "Other",
];

export const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "meezan", label: "Meezan Bank" },
  { value: "easypaisa", label: "EasyPaisa" },
  { value: "nayapay", label: "NayaPay" },
  { value: "bank_transfer", label: "Other Bank Transfer" },
];

export type InvoiceItemType =
  | "registration"
  | "gym"
  | "pt_morning"
  | "pt_evening"
  | "class_morning"
  | "other";

export const ITEM_TYPE_LABELS: Record<InvoiceItemType, string> = {
  registration: "Registration Fee",
  gym: "Gym Membership Fee",
  pt_morning: "Personal Training (Morning)",
  pt_evening: "Personal Training (Evening)",
  class_morning: "Morning Class Fee",
  other: "Other Fee",
};

export interface GymRecord {
  id: string;
  owner_id: string | null;
  name: string | null;
  phone: string | null;
  address: string | null;
  biometric_enabled: boolean | null;
  subscription_status: string | null;
  subscription_ends_at: string | null;
  manager_email: string | null;
  manager_user_id?: string | null;
  payment_accounts: string | null;
}

export interface PlanRecord {
  id: string;
  gym_id?: string | null;
  name: string | null;
  plan_type: string | null;
  duration_days: number | null;
  price: number | null;
}

export interface MemberRecord {
  id: string;
  gym_id?: string | null;
  reg_no: number | null;
  plan_id: string | null;
  full_name: string | null;
  father_husband_name: string | null;
  cnic: string | null;
  gender: string | null;
  phone: string | null;
  emergency_contact: string | null;
  address: string | null;
  join_date: string | null;
  registered_at?: string | null;
  current_cycle_start?: string | null;
  expiry_date: string | null;
  status: string | null;
  trainer_shift: string | null;
  class_enrolled: boolean | null;
  due_amount: number | null;
  written_off_due?: number | null;
  registration_fee?: number | null;
  grace_started_at?: string | null;
  grace_ends_at?: string | null;
  owner_decision_status?: "pending" | "kept_active" | "marked_inactive" | null;
  owner_decision_at?: string | null;
  owner_decision_by?: string | null;
  left_at?: string | null;
  returned_at?: string | null;
  created_at?: string | null;
  plans?: PlanRecord | PlanRecord[] | null;
}

export interface InvoiceItemRecord {
  id?: string;
  invoice_id?: string;
  item_type: InvoiceItemType;
  description: string;
  amount: number;
}

export interface InvoiceRecord {
  id: string;
  gym_id: string;
  member_id: string | null;
  membership_id: string | null;
  invoice_no: string;
  billing_date: string;
  subtotal: number;
  discount_amount: number;
  total_amount: number;
  paid_amount: number;
  written_off_amount?: number | null;
  written_off_at?: string | null;
  written_off_reason?: string | null;
  status: "unpaid" | "partial" | "paid" | "void";
  notes: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at?: string;
  invoice_items?: InvoiceItemRecord[];
  members?: {
    id: string;
    full_name: string | null;
    reg_no: number | null;
    phone: string | null;
    due_amount: number | null;
  } | null;
}

export interface PaymentRecord {
  id: string;
  gym_id: string;
  member_id: string | null;
  invoice_id: string | null;
  amount: number;
  payment_method: string | null;
  paid_on: string;
  payment_type: string | null;
  trainer_shift: string | null;
  status: string | null;
  notes: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  created_at: string;
}

export interface ExpenseRecord {
  id: string;
  gym_id: string;
  title: string | null;
  category: string | null;
  amount: number | null;
  expense_date: string | null;
  is_paid?: boolean | null;
  paid_at?: string | null;
  created_at?: string | null;
}

export interface MemberHistoryRecord {
  id: string;
  gym_id: string;
  member_id: string;
  event_type: string;
  title: string;
  description: string | null;
  metadata?: Record<string, unknown> | null;
  actor_email: string | null;
  occurred_at: string;
}

export interface AuditLogRecord {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  reason: string | null;
  actor_email: string | null;
  created_at: string;
}

export interface NotificationRecord {
  id: string;
  member_id: string;
  notification_type:
    | "welcome"
    | "expiry_2d"
    | "grace_overdue"
    | "status_active"
    | "status_inactive"
    | "payment_confirmation";
  channel: "wa_link" | "whatsapp_api";
  recipient_phone: string | null;
  message_body: string;
  status: "pending" | "opened_manual" | "sent" | "failed";
  dedupe_key: string;
  related_invoice_id: string | null;
  related_payment_id: string | null;
  sent_at: string;
}

export type MemberLifecycleState =
  | "active"
  | "expiring_soon"
  | "grace_period"
  | "pending_decision"
  | "kept_active"
  | "inactive";

export interface MemberLifecycle {
  state: MemberLifecycleState;
  badgeLabel: string;
  badgeClass: string;
  daysLeft: number;
  daysOverdue: number;
  inGracePeriod: boolean;
  needsOwnerDecision: boolean;
  isExpired: boolean;
  isInactive: boolean;
}

export const WELCOME_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
export const GRACE_PERIOD_DAYS = 7;

export function getInvoiceBalance(
  inv: Pick<
    InvoiceRecord,
    "status" | "total_amount" | "paid_amount" | "written_off_amount"
  >
): number {
  if (inv.status === "void") return 0;
  return Math.max(
    0,
    Number(inv.total_amount || 0) -
      Number(inv.paid_amount || 0) -
      Number(inv.written_off_amount || 0)
  );
}

export function getTodayPKT(): string {
  const now = new Date();
  const pkt = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  return pkt.toISOString().split("T")[0];
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function toDateStr(val: unknown, fallback = ""): string {
  if (!val) return fallback;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

/**
 * Formats any YYYY-MM-DD date string, ISO timestamp, or Date into DD-MM-YYYY (e.g., 25-12-2026).
 * Internal DB storage and date inputs remain YYYY-MM-DD for accurate sorting and comparisons.
 */
export function formatDateDMY(val: unknown, fallback = ""): string {
  if (!val) return fallback;

  if (typeof val === "string") {
    const trimmed = val.trim();
    const pureDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (pureDate) {
      return `${pureDate[3]}-${pureDate[2]}-${pureDate[1]}`;
    }
  }

  const d = val instanceof Date ? val : new Date(String(val));
  if (Number.isNaN(d.getTime())) {
    const iso = toDateStr(val, "");
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return fallback || String(val);
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(d);
  const day = parts.find((p) => p.type === "day")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  const year = parts.find((p) => p.type === "year")?.value || "";
  if (day && month && year) return `${day}-${month}-${year}`;
  return fallback || String(val);
}

/**
 * Formats YYYY-MM as MM-YYYY (e.g., 2026-12 -> 12-2026).
 */
export function formatMonthMY(val: unknown, fallback = ""): string {
  if (!val) return fallback;
  const s = String(val).trim();
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) return `${m[2]}-${m[1]}`;
  return s;
}

export function daysUntil(dateStr: string, todayStr: string): number {
  if (!dateStr || !todayStr) return 999;
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const [ey, em, ed] = dateStr.slice(0, 10).split("-").map(Number);
  if (!ty || !ey) return 999;
  return Math.round(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) /
      (1000 * 60 * 60 * 24)
  );
}

export function daysSince(dateStr: string, todayStr: string): number {
  return Math.max(0, -daysUntil(dateStr, todayStr));
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().split("T")[0];
}

export function formatTimePKT(val: unknown): string {
  if (!val) return "";
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", {
    timeZone: "Asia/Karachi",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatDateTimePKT(val: unknown): string {
  if (!val) return "";
  const d = new Date(String(val));
  if (Number.isNaN(d.getTime())) return "";
  const datePart = formatDateDMY(d, "");
  const timePart = formatTimePKT(d);
  return datePart && timePart ? `${datePart}, ${timePart}` : datePart || timePart;
}

export function formatCurrency(amount: number | null | undefined): string {
  return `Rs. ${Number(amount || 0).toLocaleString("en-US", {
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Auto-formats Pakistani CNIC as XXXXX-XXXXXXX-X while typing or pasting.
 * Passes prev so Backspace smoothly crosses dashes without getting stuck.
 */
export function formatCNIC(raw: string, prev = ""): string {
  const digits = raw.replace(/\D/g, "").slice(0, 13);
  if (!digits) return "";

  const isDeleting = prev !== "" && raw.length < prev.length;

  if (digits.length < 5) {
    return digits;
  }
  if (digits.length === 5) {
    return isDeleting ? digits : `${digits}-`;
  }
  if (digits.length < 12) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  if (digits.length === 12) {
    return isDeleting
      ? `${digits.slice(0, 5)}-${digits.slice(5)}`
      : `${digits.slice(0, 5)}-${digits.slice(5, 12)}-`;
  }
  return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
}

export function getPlanObject(
  plans: MemberRecord["plans"]
): PlanRecord | null {
  if (!plans) return null;
  return Array.isArray(plans) ? plans[0] || null : plans;
}

export function formatPlanOption(p: PlanRecord): string {
  const typeTag = p.plan_type ? ` • ${p.plan_type}` : "";
  return `${p.name || "Plan"}${typeTag} (${Number(
    p.duration_days || 30
  )}d | Rs. ${Number(p.price || 0).toLocaleString("en-US")})`;
}

export function parseOptionalAmount(raw: string): {
  value: number;
  isNil: boolean;
  invalid: boolean;
} {
  const clean = raw.trim().toLowerCase();
  if (
    !clean ||
    clean === "nil" ||
    clean === "n/a" ||
    clean === "na" ||
    clean === "none" ||
    clean === "-"
  ) {
    return { value: 0, isNil: true, invalid: false };
  }
  const num = Number(clean.replace(/,/g, ""));
  if (!Number.isFinite(num) || num < 0) {
    return { value: 0, isNil: false, invalid: true };
  }
  return { value: num, isNil: num === 0, invalid: false };
}

export function parseOptionalPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function parseTrainingOption(raw: string | null | undefined): {
  shift: "morning" | "evening" | "";
  mode: "pt" | "class" | "";
  classEnrolled: boolean;
  optionKey: "" | "morning_pt" | "morning_class" | "evening_pt";
} {
  const clean = (raw || "").trim().toLowerCase();
  if (clean === "morning_pt") {
    return {
      shift: "morning",
      mode: "pt",
      classEnrolled: false,
      optionKey: "morning_pt",
    };
  }
  if (clean === "morning_class") {
    return {
      shift: "morning",
      mode: "class",
      classEnrolled: true,
      optionKey: "morning_class",
    };
  }
  if (clean === "evening_pt") {
    return {
      shift: "evening",
      mode: "pt",
      classEnrolled: false,
      optionKey: "evening_pt",
    };
  }
  return { shift: "", mode: "", classEnrolled: false, optionKey: "" };
}

export function getTrainingOptionFromMember(
  trainerShift: string | null | undefined,
  classEnrolled: boolean | null | undefined
): "" | "morning_pt" | "morning_class" | "evening_pt" {
  const cleanShift = (trainerShift || "").trim().toLowerCase();
  if (cleanShift === "morning") {
    return classEnrolled ? "morning_class" : "morning_pt";
  }
  if (cleanShift === "evening") {
    return "evening_pt";
  }
  return "";
}

/**
 * Enforces the strict 3-day (72-hour) Welcome button rule using actual registration timestamp.
 */
export function isEligibleForWelcome(
  member: Pick<
    MemberRecord,
    "status" | "registered_at" | "join_date" | "created_at"
  >,
  nowMs = Date.now()
): boolean {
  if ((member.status || "active").toLowerCase() === "inactive") return false;

  let ts = Number.NaN;
  if (member.registered_at) {
    ts = Date.parse(member.registered_at);
  } else if (member.join_date) {
    ts = Date.parse(`${toDateStr(member.join_date)}T00:00:00+05:00`);
  } else if (member.created_at) {
    ts = Date.parse(member.created_at);
  }

  if (!Number.isFinite(ts)) return false;
  const elapsed = nowMs - ts;
  return elapsed >= -60_000 && elapsed <= WELCOME_WINDOW_MS;
}

/**
 * Separates Active, Expiring Soon (<=2d), 7-Day Grace Period, Pending Owner Decision,
 * Kept Active (Overdue), and Inactive into distinct logical states.
 * Never auto-deactivates an expired member.
 */
export function getMemberLifecycle(
  member: Pick<
    MemberRecord,
    "status" | "expiry_date" | "owner_decision_status"
  >,
  todayStr: string
): MemberLifecycle {
  const status = (member.status || "active").toLowerCase();
  const expStr = toDateStr(member.expiry_date, "");

  if (status === "inactive") {
    const dLeft = expStr ? daysUntil(expStr, todayStr) : -9999;
    return {
      state: "inactive",
      badgeLabel: "Inactive",
      badgeClass:
        "bg-zinc-500/15 text-zinc-400 border border-zinc-500/30",
      daysLeft: dLeft,
      daysOverdue: expStr && dLeft < 0 ? Math.abs(dLeft) : 0,
      inGracePeriod: false,
      needsOwnerDecision: false,
      isExpired: Boolean(expStr && dLeft < 0),
      isInactive: true,
    };
  }

  if (!expStr) {
    return {
      state: "active",
      badgeLabel: "Active",
      badgeClass:
        "bg-green-500/15 text-green-700 dark:text-green-400 border border-green-500/35",
      daysLeft: 999,
      daysOverdue: 0,
      inGracePeriod: false,
      needsOwnerDecision: false,
      isExpired: false,
      isInactive: false,
    };
  }

  const dLeft = daysUntil(expStr, todayStr);

  if (dLeft < 0) {
    const overdue = Math.abs(dLeft);
    if (member.owner_decision_status === "kept_active") {
      return {
        state: "kept_active",
        badgeLabel: `Kept Active (${overdue}d overdue)`,
        badgeClass:
          "bg-blue-500/15 text-blue-400 border border-blue-500/30",
        daysLeft: dLeft,
        daysOverdue: overdue,
        inGracePeriod: overdue <= GRACE_PERIOD_DAYS,
        needsOwnerDecision: false,
        isExpired: true,
        isInactive: false,
      };
    }

    if (overdue <= GRACE_PERIOD_DAYS) {
      return {
        state: "grace_period",
        badgeLabel: `Grace ${overdue}/${GRACE_PERIOD_DAYS}d`,
        badgeClass:
          "bg-amber-500/20 text-amber-400 border border-amber-500/40",
        daysLeft: dLeft,
        daysOverdue: overdue,
        inGracePeriod: true,
        needsOwnerDecision: true,
        isExpired: true,
        isInactive: false,
      };
    }

    return {
      state: "pending_decision",
      badgeLabel: `Pending Decision (${overdue}d)`,
      badgeClass:
        "bg-rose-500/20 text-rose-400 border border-rose-500/40",
      daysLeft: dLeft,
      daysOverdue: overdue,
      inGracePeriod: false,
      needsOwnerDecision: true,
      isExpired: true,
      isInactive: false,
    };
  }

  if (dLeft <= 2) {
    return {
      state: "expiring_soon",
      badgeLabel: dLeft === 0 ? "Expires Today" : `Expiring in ${dLeft}d`,
      badgeClass:
        "bg-red-500/15 text-red-700 dark:text-red-400 border border-red-500/40",
      daysLeft: dLeft,
      daysOverdue: 0,
      inGracePeriod: false,
      needsOwnerDecision: false,
      isExpired: false,
      isInactive: false,
    };
  }

  return {
    state: "active",
    badgeLabel: "Active",
    badgeClass:
      "bg-green-500/15 text-green-700 dark:text-green-400 border border-green-500/35",
    daysLeft: dLeft,
    daysOverdue: 0,
    inGracePeriod: false,
    needsOwnerDecision: false,
    isExpired: false,
    isInactive: false,
  };
}

/**
 * Priority sorting:
 * 1. Pending Owner Decision (>7d overdue)
 * 2. 7-Day Grace Period (1-7d overdue)
 * 3. Kept Active (overdue)
 * 4. Expiring Soon (0-2d left)
 * 5. Active with unpaid dues
 * 6. Active & paid with more time remaining (soonest first)
 * 7. Inactive (grouped at the bottom, sorted by Reg # descending — highest/newest first, oldest last; blank Reg # at the end)
 */
export function sortMembersByPriority<
  T extends Pick<
    MemberRecord,
    "status" | "expiry_date" | "due_amount" | "owner_decision_status"
  > & { reg_no?: number | null; join_date?: string | null }
>(members: T[], todayStr: string): T[] {
  const rank = (life: MemberLifecycle, due: number) => {
    if (life.state === "pending_decision") return 0;
    if (life.state === "grace_period") return 1;
    if (life.state === "kept_active") return 2;
    if (life.state === "expiring_soon") return 3;
    if (life.state === "active" && due > 0) return 4;
    if (life.state === "active") return 5;
    return 6;
  };

  return [...members].sort((a, b) => {
    const la = getMemberLifecycle(a, todayStr);
    const lb = getMemberLifecycle(b, todayStr);
    const dueA = Number(a.due_amount || 0);
    const dueB = Number(b.due_amount || 0);

    const ra = rank(la, dueA);
    const rb = rank(lb, dueB);
    if (ra !== rb) return ra - rb;

    if (la.state !== "inactive") {
      if (la.daysLeft !== lb.daysLeft) return la.daysLeft - lb.daysLeft;
      if ((dueA > 0) !== (dueB > 0)) return dueA > 0 ? -1 : 1;
      return dueB - dueA;
    }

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

    const aHasExpiry = Boolean(toDateStr(a.expiry_date, ""));
    const bHasExpiry = Boolean(toDateStr(b.expiry_date, ""));
    if (aHasExpiry !== bHasExpiry) return aHasExpiry ? -1 : 1;
    if (la.daysLeft !== lb.daysLeft) return la.daysLeft - lb.daysLeft;
    if ((dueA > 0) !== (dueB > 0)) return dueA > 0 ? -1 : 1;
    return dueB - dueA;
  });
}

export function formatInternationalPhone(
  rawPhone: string,
  countryCode = "92"
): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  if (rawPhone.trim().startsWith("+")) return digits;
  if (digits.startsWith("00")) return digits.slice(2);
  if (countryCode === "92" && digits.startsWith("03") && digits.length === 11) {
    return "92" + digits.slice(1);
  }
  if (digits.startsWith(countryCode) && digits.length > 10) {
    return digits;
  }
  const trimmed = digits.startsWith("0") ? digits.slice(1) : digits;
  return `${countryCode}${trimmed}`;
}

export function buildWelcomeMessage(
  gymName: string,
  memberName: string,
  joinDate: string,
  expiryDate: string,
  regNo?: number | string | null
): string {
  const regLine = regNo ? [`Reg #: ${regNo}`] : [];
  const joinDisplay = formatDateDMY(joinDate, joinDate);
  const expDisplay = formatDateDMY(expiryDate, expiryDate);
  return [
    `Assalam-o-Alaikum *${memberName}*!`,
    `Welcome to *${gymName}*! Your membership has been successfully registered.`,
    ``,
    ...regLine,
    `Joining Date: ${joinDisplay}`,
    `Valid Until: ${expDisplay}`,
    ``,
    `*IMPORTANT NOTES / GYM RULES:*`,
    `1. Smoking and food is strictly not allowed in the premises.`,
    `2. Weights should return to rack after use.`,
    `3. Don't drop the weights on the floor.`,
    `4. Dress should be appropriate for gym.`,
    `5. Useless sittings not allowed.`,
    `6. Friends and kids not allowed.`,
    `7. Fee should be paid before and till your joining date.`,
    `8. Person is responsible for any damage and loss.`,
    `9. Membership rights are reserved.`,
    `10. Paid fee is not refundable and adjustable.`,
    `11. Kids and friends not allowed in game area.`,
    ``,
    `Thank you for joining *${gymName}*!`,
  ].join("\n");
}

export function buildFeeReminderMessage({
  gymName,
  memberName,
  expiryDate,
  dueAmount = 0,
  mode = "active",
  daysLeft,
  paymentAccounts = "",
}: {
  gymName: string;
  memberName: string;
  expiryDate: string;
  dueAmount?: number;
  mode?: "active" | "expiring" | "grace_overdue" | "expired" | "inactive";
  daysLeft?: number;
  daysOverdue?: number;
  paymentAccounts?: string;
}): string {
  const expDisplay = formatDateDMY(expiryDate, expiryDate);
  const dueLine =
    dueAmount > 0
      ? ` Pending balance due: Rs. ${dueAmount.toLocaleString("en-US")}.`
      : "";

  if (mode === "active" && dueAmount <= 0) {
    return [
      `Assalam-o-Alaikum ${memberName}, your membership at ${gymName} is active and valid until ${expDisplay}.`,
      ``,
      `Thank you for training with us!`,
      `*${gymName}*`,
    ].join("\n");
  }

  let statusLine = `Assalam-o-Alaikum ${memberName}, your membership at ${gymName} expires on ${expDisplay}.${dueLine}`;
  if (mode === "expiring") {
    const timing =
      daysLeft === 0
        ? `expires today (${expDisplay})`
        : daysLeft === 1
        ? `is going to expire tomorrow (on ${expDisplay})`
        : `is going to expire in ${daysLeft ?? 2} days (on ${expDisplay})`;
    statusLine = `Assalam-o-Alaikum ${memberName}, Reminder: Your membership at ${gymName} ${timing}.${dueLine}`;
  } else if (mode === "grace_overdue") {
    statusLine = `Assalam-o-Alaikum ${memberName}, your membership at ${gymName} expired on ${expDisplay}.${dueLine}`;
  } else if (mode === "expired") {
    statusLine = `Assalam-o-Alaikum ${memberName}, your membership at ${gymName} expired on ${expDisplay} and is pending renewal.${dueLine}`;
  } else if (mode === "inactive") {
    statusLine = `Assalam-o-Alaikum ${memberName}, your membership at ${gymName} is currently inactive${
      expDisplay ? ` (last valid: ${expDisplay})` : ""
    }.${dueLine}`;
  }

  const lines = [
    statusLine,
    ``,
    `Please submit your fee at the reception counter or pay online.`,
  ];

  const cleanAccounts = paymentAccounts.trim();
  if (cleanAccounts) {
    lines.push(``, `*Online Payment Accounts:*`, cleanAccounts);
  }

  lines.push(
    ``,
    `If you pay online, kindly share the payment screenshot here so we can confirm and update your membership.`,
    ``,
    `Thank you!`,
    `*${gymName}*`
  );

  return lines.join("\n");
}

/**
 * Simple payment confirmation message — invoice image/receipt is sent separately.
 * Extra arguments stay optional so existing callers keep working without changes.
 */
export function buildPaymentConfirmationMessage({
  gymName,
  memberName,
}: {
  gymName: string;
  memberName: string;
  invoiceNo?: string;
  paidAmount?: number;
  totalAmount?: number;
  dueAmount?: number;
  expiryDate?: string;
  items?: Array<{ description: string; amount: number }>;
}): string {
  return [
    `Assalam-o-Alaikum ${memberName},`,
    `Your fees has been submitted successfully.`,
    ``,
    `Thank you for choosing ${gymName}. We appreciate having you as a member!`,
  ].join("\n");
}

export function buildStatusDecisionMessage({
  gymName,
  memberName,
  decision,
  expiryDate,
}: {
  gymName: string;
  memberName: string;
  decision: "kept_active" | "marked_inactive";
  expiryDate?: string;
}): string {
  const expDisplay = formatDateDMY(expiryDate, "");
  if (decision === "kept_active") {
    return [
      `Assalam-o-Alaikum ${memberName},`,
      `Your membership at ${gymName} has been kept active by management${
        expDisplay ? ` (current expiry date: ${expDisplay})` : ""
      }.`,
      `Please renew your fee at your earliest convenience. Thank you!`,
    ].join("\n");
  }
  return [
    `Assalam-o-Alaikum ${memberName},`,
    `Your membership at ${gymName} has been marked inactive after the grace period${
      expDisplay ? ` (last valid: ${expDisplay})` : ""
    }.`,
    `Whenever you are ready to return, please contact reception to reactivate your membership. Thank you!`,
  ].join("\n");
}

export function buildNotificationDedupeKey(
  memberId: string,
  notificationType: NotificationRecord["notification_type"],
  scopeKey: string
): string {
  return `${notificationType}:${memberId}:${scopeKey}`;
}

export function buildWaUrl(
  rawPhone: string | null | undefined,
  message: string
): string {
  const digits = formatInternationalPhone(rawPhone || "");
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
