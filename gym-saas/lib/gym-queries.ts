import { createClient } from "@/lib/supabase/server";
import type {
  MemberRecord,
  NotificationRecord,
  PlanRecord,
} from "@/lib/gym-helpers";

export interface MembersWorkspaceData {
  members: MemberRecord[];
  plans: PlanRecord[];
  todayCheckedInMap: Record<string, string>;
  notifications: NotificationRecord[];
}

export async function loadMembersWorkspaceData(
  gymId: string,
  todayStr: string
): Promise<MembersWorkspaceData> {
  const supabase = await createClient();

  const [
    { data: members },
    { data: plans },
    { data: todayCheckIns },
    { data: notifications },
  ] = await Promise.all([
    supabase
      .from("members")
      .select(
        "id, gym_id, reg_no, plan_id, full_name, father_husband_name, cnic, gender, phone, emergency_contact, address, join_date, registered_at, current_cycle_start, expiry_date, status, trainer_shift, class_enrolled, due_amount, written_off_due, registration_fee, grace_started_at, grace_ends_at, owner_decision_status, owner_decision_at, owner_decision_by, left_at, returned_at, created_at, plans(id, name, plan_type, duration_days, price)"
      )
      .eq("gym_id", gymId)
      .order("expiry_date", { ascending: true }),
    supabase
      .from("plans")
      .select("id, gym_id, name, plan_type, duration_days, price")
      .eq("gym_id", gymId)
      .order("price", { ascending: true }),
    supabase
      .from("check_ins")
      .select("member_id, created_at")
      .eq("gym_id", gymId)
      .eq("checked_in_date", todayStr),
    supabase
      .from("notifications")
      .select(
        "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
      )
      .eq("gym_id", gymId)
      .order("sent_at", { ascending: false })
      .limit(500),
  ]);

  const todayCheckedInMap: Record<string, string> = {};
  for (const row of todayCheckIns || []) {
    if (row.member_id && !todayCheckedInMap[row.member_id]) {
      todayCheckedInMap[row.member_id] = row.created_at
        ? String(row.created_at)
        : "marked";
    }
  }

  return {
    members: (members || []) as MemberRecord[],
    plans: (plans || []) as PlanRecord[],
    todayCheckedInMap,
    notifications: (notifications || []) as NotificationRecord[],
  };
}
