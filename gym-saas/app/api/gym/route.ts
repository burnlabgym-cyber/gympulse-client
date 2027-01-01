import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireGymAccess } from "@/lib/gym-auth";
import {
  addDays,
  formatDateDMY,
  formatInternationalPhone,
  getMemberLifecycle,
  getPlanObject,
  type InvoiceItemRecord,
  type MemberRecord,
  parseOptionalAmount,
  parseOptionalPositiveInt,
  toDateStr,
} from "@/lib/gym-helpers";

const OWNER_ONLY_ACTIONS = new Set([
  "update_gym",
  "toggle_biometric",
  "add_plan",
  "delete_plan",
  "delete_member",
  "owner_decision",
  "update_invoice",
  "void_invoice",
  "delete_invoice",
  "write_off_due",
  "add_expense",
  "toggle_expense_paid",
  "delete_expense",
]);

const MEMBER_SELECT =
  "id, gym_id, reg_no, plan_id, full_name, father_husband_name, cnic, gender, phone, emergency_contact, address, join_date, registered_at, current_cycle_start, expiry_date, status, trainer_shift, class_enrolled, due_amount, written_off_due, registration_fee, grace_started_at, grace_ends_at, owner_decision_status, owner_decision_at, owner_decision_by, left_at, returned_at, created_at, plans(id, name, plan_type, duration_days, price)";

function str(val: unknown): string {
  return typeof val === "string" ? val : val == null ? "" : String(val);
}

function buildCombinedItems({
  regFee,
  gymFee,
  gymLabel,
  classFee,
  ptFee,
  ptShift,
  otherFee,
  otherDesc,
}: {
  regFee: number;
  gymFee: number;
  gymLabel: string;
  classFee: number;
  ptFee: number;
  ptShift: "morning" | "evening" | "";
  otherFee: number;
  otherDesc: string;
}): InvoiceItemRecord[] {
  const items: InvoiceItemRecord[] = [];
  if (regFee > 0) {
    items.push({
      item_type: "registration",
      description: "Registration Fee",
      amount: regFee,
    });
  }
  if (gymFee > 0) {
    items.push({
      item_type: "gym",
      description: gymLabel || "Gym Membership Fee",
      amount: gymFee,
    });
  }
  if (classFee > 0) {
    items.push({
      item_type: "class_morning",
      description: "Morning Class Fee",
      amount: classFee,
    });
  }
  if (ptFee > 0 && (ptShift === "morning" || ptShift === "evening")) {
    items.push({
      item_type: ptShift === "evening" ? "pt_evening" : "pt_morning",
      description:
        ptShift === "evening"
          ? "Personal Training Fee (Evening)"
          : "Personal Training Fee (Morning)",
      amount: ptFee,
    });
  }
  if (otherFee > 0) {
    items.push({
      item_type: "other",
      description: otherDesc.trim() || "Other Fee",
      amount: otherFee,
    });
  }
  return items;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = str(body.action).trim();

    if (!action) {
      return NextResponse.json(
        { ok: false, error: "Missing action." },
        { status: 400 }
      );
    }

    const ownerOnly = OWNER_ONLY_ACTIONS.has(action);
    const { user, gym, isOwner, todayStr } = await requireGymAccess({
      ownerOnly,
    });
    const supabase = await createClient();

    // ---------------------------------------------------------
    // 1. GYM SETTINGS & PLANS (Owner Only)
    // ---------------------------------------------------------
    if (action === "update_gym") {
      const name = str(body.name).trim();
      if (!name) {
        return NextResponse.json(
          { ok: false, error: "Gym name is required." },
          { status: 400 }
        );
      }
      const { error } = await supabase
        .from("gyms")
        .update({
          name,
          phone: str(body.phone).trim() || null,
          address: str(body.address).trim() || null,
          manager_email: str(body.manager_email).trim().toLowerCase() || null,
          payment_accounts: str(body.payment_accounts).trim() || null,
        })
        .eq("id", gym.id);

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === "toggle_biometric") {
      const nextVal = !Boolean(gym.biometric_enabled);
      const { error } = await supabase
        .from("gyms")
        .update({ biometric_enabled: nextVal })
        .eq("id", gym.id);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, biometric_enabled: nextVal });
    }

    if (action === "add_plan") {
      const name = str(body.name).trim();
      const rawType = str(body.plan_type).trim();
      const planType = rawType === "With Cardio" ? "With Cardio" : "Without Cardio";
      const durationDays = Math.max(1, Number(body.duration_days || 30));
      const price = Math.max(0, Number(body.price || 0));

      if (!name) {
        return NextResponse.json(
          { ok: false, error: "Plan name is required." },
          { status: 400 }
        );
      }

      const { data: plan, error } = await supabase
        .from("plans")
        .insert({
          gym_id: gym.id,
          name,
          plan_type: planType,
          duration_days: durationDays,
          price,
        })
        .select("id, gym_id, name, plan_type, duration_days, price")
        .single();

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, plan });
    }

    if (action === "delete_plan") {
      const planId = str(body.plan_id).trim();
      if (!planId) {
        return NextResponse.json({ ok: false, error: "Missing plan_id." }, { status: 400 });
      }
      await supabase
        .from("members")
        .update({ plan_id: null })
        .eq("gym_id", gym.id)
        .eq("plan_id", planId);
      const { error } = await supabase
        .from("plans")
        .delete()
        .eq("gym_id", gym.id)
        .eq("id", planId);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }

    // ---------------------------------------------------------
    // 2. ADD MEMBER + ONE COMBINED INVOICE
    // ---------------------------------------------------------
    if (action === "add_member") {
      const fullName = str(body.full_name).trim();
      const rawPhone = str(body.phone).trim();
      const countryCode = str(body.country_code).trim() || "92";
      if (!fullName || !rawPhone) {
        return NextResponse.json(
          { ok: false, error: "Full name and phone number are required." },
          { status: 400 }
        );
      }

      const formatted = formatInternationalPhone(rawPhone, countryCode);
      const phone = formatted ? `+${formatted}` : rawPhone;
      const accountStatus =
        str(body.account_status) === "inactive" ? "inactive" : "active";
      const planId = str(body.plan_id).trim() || null;

      const regParsed = parseOptionalAmount(str(body.registration_fee));
      const gymParsed = parseOptionalAmount(str(body.gym_fee));
      const classParsed = parseOptionalAmount(str(body.class_fee));
      const ptParsed = parseOptionalAmount(str(body.pt_fee));
      const otherParsed = parseOptionalAmount(str(body.other_fee));

      if (
        regParsed.invalid ||
        gymParsed.invalid ||
        classParsed.invalid ||
        ptParsed.invalid ||
        otherParsed.invalid
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: "Fee fields must be valid positive numbers, blank, or Nil.",
          },
          { status: 400 }
        );
      }

      const rawPtShift = str(body.pt_shift).trim().toLowerCase();
      if (
        accountStatus === "active" &&
        ptParsed.value > 0 &&
        rawPtShift !== "morning" &&
        rawPtShift !== "evening"
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: "Please choose Morning or Evening shift for Personal Training.",
          },
          { status: 400 }
        );
      }
      const ptShift: "morning" | "evening" | "" =
        rawPtShift === "evening"
          ? "evening"
          : rawPtShift === "morning"
          ? "morning"
          : "";

      const discountAmount = Math.max(0, Number(body.discount_amount || 0));

      let regNo: number;
      const rawRegNo = str(body.reg_no).trim();
      if (rawRegNo) {
        const parsedReg = parseOptionalPositiveInt(rawRegNo);
        if (!parsedReg) {
          return NextResponse.json(
            { ok: false, error: "Reg # must be a positive whole number." },
            { status: 400 }
          );
        }
        regNo = parsedReg;
      } else {
        const { data: maxRow } = await supabase
          .from("members")
          .select("reg_no")
          .eq("gym_id", gym.id)
          .not("reg_no", "is", null)
          .order("reg_no", { ascending: false })
          .limit(1)
          .maybeSingle();
        regNo = Number(maxRow?.reg_no || 0) + 1;
      }

      let planDays = 30;
      let planLabel = "Gym Membership Fee";
      let planName: string | null = null;
      let planType: string | null = null;
      let defaultPlanPrice = 0;

      if (planId) {
        const { data: pRow } = await supabase
          .from("plans")
          .select("name, plan_type, duration_days, price")
          .eq("gym_id", gym.id)
          .eq("id", planId)
          .maybeSingle();
        if (pRow) {
          planDays = Number(pRow.duration_days || 30);
          defaultPlanPrice = Number(pRow.price || 0);
          planName = pRow.name || null;
          planType = pRow.plan_type || null;
          planLabel = `Gym Membership Fee (${pRow.name}${
            pRow.plan_type && pRow.plan_type !== pRow.name
              ? ` • ${pRow.plan_type}`
              : ""
          })`;
        }
      }

      const rawGymFeeText = str(body.gym_fee).trim();
      const effectiveGymFee =
        rawGymFeeText !== ""
          ? gymParsed.value
          : accountStatus === "active"
          ? defaultPlanPrice
          : 0;

      const items =
        accountStatus === "active"
          ? buildCombinedItems({
              regFee: regParsed.value,
              gymFee: effectiveGymFee,
              gymLabel: planLabel,
              classFee: classParsed.value,
              ptFee: ptParsed.value,
              ptShift,
              otherFee: otherParsed.value,
              otherDesc: str(body.other_desc),
            })
          : [];

      const subtotal = items.reduce((s, it) => s + it.amount, 0);
      if (accountStatus === "active" && discountAmount > subtotal) {
        return NextResponse.json(
          { ok: false, error: "Discount cannot exceed invoice subtotal." },
          { status: 400 }
        );
      }

      const total = Math.max(0, subtotal - discountAmount);
      const rawPaid = str(body.paid_amount).trim();
      const paidAmount = rawPaid === "" ? total : Math.max(0, Number(rawPaid));
      if (
        accountStatus === "active" &&
        (!Number.isFinite(paidAmount) || paidAmount > total)
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: "Amount paid cannot exceed the invoice grand total.",
          },
          { status: 400 }
        );
      }

      const joinDateStr = /^\d{4}-\d{2}-\d{2}$/.test(str(body.join_date))
        ? str(body.join_date)
        : todayStr;
      const expiryDateStr = /^\d{4}-\d{2}-\d{2}$/.test(str(body.expiry_date))
        ? str(body.expiry_date)
        : addDays(joinDateStr, planDays);

      const finalShift =
        ptParsed.value > 0 && ptShift
          ? ptShift
          : classParsed.value > 0
          ? "morning"
          : null;
      const finalClass = classParsed.value > 0;
      const registeredAt = new Date().toISOString();

      const { data: inserted, error: memberError } = await supabase
        .from("members")
        .insert({
          gym_id: gym.id,
          reg_no: regNo,
          plan_id: planId,
          trainer_shift: finalShift,
          class_enrolled: finalClass,
          full_name: fullName,
          father_husband_name: str(body.father_husband_name).trim() || null,
          cnic: str(body.cnic).trim() || null,
          gender: str(body.gender).trim() || "Male",
          phone,
          emergency_contact: str(body.emergency_contact).trim() || null,
          address: str(body.address).trim() || null,
          join_date: joinDateStr,
          registered_at: registeredAt,
          current_cycle_start: joinDateStr,
          expiry_date: expiryDateStr,
          registration_fee: regParsed.value,
          due_amount:
            accountStatus === "inactive"
              ? Math.max(0, Number(body.initial_due || 0))
              : 0,
          status: accountStatus,
        })
        .select("id")
        .single();

      if (memberError || !inserted) {
        const msg =
          memberError?.code === "23505"
            ? `Reg #${regNo} is already used in this branch.`
            : memberError?.message || "Could not create member.";
        return NextResponse.json({ ok: false, error: msg }, { status: 400 });
      }

      const { data: membership } = await supabase
        .from("memberships")
        .insert({
          gym_id: gym.id,
          member_id: inserted.id,
          plan_id: planId,
          plan_name: planName,
          plan_type: planType,
          trainer_shift: finalShift,
          class_enrolled: finalClass,
          start_date: joinDateStr,
          expiry_date: expiryDateStr,
          status: accountStatus,
          is_current: true,
        })
        .select("id")
        .single();

      let invoiceResult: Record<string, unknown> | null = null;
      if (accountStatus === "active" && items.length > 0) {
        const { data: rpcRes, error: rpcError } = await supabase.rpc(
          "record_payment_with_invoice",
          {
            p_gym_id: gym.id,
            p_member_id: inserted.id,
            p_membership_id: membership?.id || null,
            p_billing_date: joinDateStr,
            p_items: items,
            p_discount_amount: discountAmount,
            p_paid_amount: paidAmount,
            p_payment_method: str(body.payment_method).trim() || "cash",
            p_notes: str(body.notes).trim() || "New Member Registration",
            p_idempotency_key: str(body.idempotency_key).trim() || null,
          }
        );

        if (rpcError) {
          await supabase.from("members").delete().eq("id", inserted.id);
          return NextResponse.json(
            { ok: false, error: rpcError.message },
            { status: 400 }
          );
        }
        invoiceResult = (rpcRes || null) as Record<string, unknown> | null;
      }

      await supabase.from("member_history").insert([
        {
          gym_id: gym.id,
          member_id: inserted.id,
          event_type: "registered",
          title: "Member Registered",
          description: `Reg #${regNo}${
            regParsed.value > 0
              ? ` • Registration Fee: Rs. ${regParsed.value.toLocaleString("en-US")}`
              : " • Registration Fee: Nil"
          }`,
          actor_id: user.id,
          actor_email: user.email,
          occurred_at: registeredAt,
        },
        ...(accountStatus === "active"
          ? [
              {
                gym_id: gym.id,
                member_id: inserted.id,
                event_type: "membership_activated",
                title: "Membership Activated",
                description: `${planName || "Custom Gym Plan"} (${formatDateDMY(
                  joinDateStr
                )} to ${formatDateDMY(expiryDateStr)})`,
                actor_id: user.id,
                actor_email: user.email,
                occurred_at: registeredAt,
              },
            ]
          : []),
      ]);

      const { data: fullMember } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("id", inserted.id)
        .single();

      return NextResponse.json({
        ok: true,
        member: fullMember as MemberRecord,
        invoice: invoiceResult,
        items,
      });
    }

    // ---------------------------------------------------------
    // 3. EDIT MEMBER
    // ---------------------------------------------------------
    if (action === "edit_member") {
      const memberId = str(body.member_id).trim();
      if (!memberId) {
        return NextResponse.json({ ok: false, error: "Missing member_id." }, { status: 400 });
      }

      const { data: existing } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("gym_id", gym.id)
        .eq("id", memberId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ ok: false, error: "Member not found." }, { status: 404 });
      }

      const fullName = str(body.full_name).trim();
      const rawPhone = str(body.phone).trim();
      if (!fullName || !rawPhone) {
        return NextResponse.json(
          { ok: false, error: "Name and phone number are required." },
          { status: 400 }
        );
      }

      const updatePayload: Record<string, unknown> = {
        full_name: fullName,
        father_husband_name: str(body.father_husband_name).trim() || null,
        cnic: str(body.cnic).trim() || null,
        gender: str(body.gender).trim() || existing.gender || "Male",
        phone: rawPhone,
        emergency_contact: str(body.emergency_contact).trim() || null,
        address: str(body.address).trim() || null,
        updated_at: new Date().toISOString(),
      };

      const historyRows: Array<Record<string, unknown>> = [];
      const changesForAudit: Record<string, unknown> = {};

      if (isOwner) {
        const rawRegNo = str(body.reg_no).trim();
        const nextRegNo = rawRegNo ? parseOptionalPositiveInt(rawRegNo) : null;
        if (rawRegNo && !nextRegNo) {
          return NextResponse.json(
            { ok: false, error: "Reg # must be a positive whole number." },
            { status: 400 }
          );
        }
        updatePayload.reg_no = nextRegNo;

        const regFeeParsed = parseOptionalAmount(str(body.registration_fee));
        if (regFeeParsed.invalid) {
          return NextResponse.json(
            { ok: false, error: "Registration Fee must be a valid number or Nil." },
            { status: 400 }
          );
        }
        const oldRegFee = Number(existing.registration_fee || 0);
        updatePayload.registration_fee = regFeeParsed.value;
        if (oldRegFee !== regFeeParsed.value) {
          changesForAudit.registration_fee = { from: oldRegFee, to: regFeeParsed.value };
          historyRows.push({
            gym_id: gym.id,
            member_id: memberId,
            event_type: "registration_fee_edited",
            title: "Registration Fee Updated",
            description: `Changed from Rs. ${oldRegFee.toLocaleString("en-US")} to Rs. ${regFeeParsed.value.toLocaleString("en-US")} (past payments unchanged)`,
            actor_id: user.id,
            actor_email: user.email,
            occurred_at: new Date().toISOString(),
          });
        }

        const nextPlanId = str(body.plan_id).trim() || null;
        if (nextPlanId !== existing.plan_id) {
          updatePayload.plan_id = nextPlanId;
          changesForAudit.plan_id = { from: existing.plan_id, to: nextPlanId };
          historyRows.push({
            gym_id: gym.id,
            member_id: memberId,
            event_type: "plan_changed",
            title: "Membership Plan Updated",
            description: nextPlanId ? "Assigned a different gym plan" : "Switched to custom plan",
            actor_id: user.id,
            actor_email: user.email,
            occurred_at: new Date().toISOString(),
          });
        }

        const nextShiftRaw = str(body.trainer_shift).trim().toLowerCase();
        const nextShift =
          nextShiftRaw === "morning" || nextShiftRaw === "evening"
            ? nextShiftRaw
            : null;
        const nextClass = Boolean(body.class_enrolled);
        updatePayload.trainer_shift = nextShift;
        updatePayload.class_enrolled = nextClass;

        const nextJoinDate = str(body.join_date).trim().slice(0, 10);
        const oldJoinDate = toDateStr(existing.join_date, "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(nextJoinDate) && nextJoinDate !== oldJoinDate) {
          updatePayload.join_date = nextJoinDate;
          changesForAudit.join_date = { from: oldJoinDate, to: nextJoinDate };
          const curCycleStart = toDateStr(existing.current_cycle_start, "");
          if (!curCycleStart || curCycleStart === oldJoinDate) {
            updatePayload.current_cycle_start = nextJoinDate;
          }
          historyRows.push({
            gym_id: gym.id,
            member_id: memberId,
            event_type: "join_date_changed",
            title: "Joining Date Edited",
            description: `Changed from ${
              oldJoinDate ? formatDateDMY(oldJoinDate) : "none"
            } to ${formatDateDMY(nextJoinDate)} (historical revenue unchanged)`,
            metadata: { previous_join_date: oldJoinDate, new_join_date: nextJoinDate },
            actor_id: user.id,
            actor_email: user.email,
            occurred_at: new Date().toISOString(),
          });
        }

        const nextExpiry = str(body.expiry_date).trim().slice(0, 10);
        const oldExpiry = toDateStr(existing.expiry_date, "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(nextExpiry) && nextExpiry !== oldExpiry) {
          updatePayload.expiry_date = nextExpiry;
          changesForAudit.expiry_date = { from: oldExpiry, to: nextExpiry };
          if (nextExpiry >= todayStr) {
            updatePayload.owner_decision_status = null;
            updatePayload.grace_started_at = null;
            updatePayload.grace_ends_at = null;
          }
          historyRows.push({
            gym_id: gym.id,
            member_id: memberId,
            event_type: "expiry_changed",
            title: "Expiration Date Edited",
            description: `Changed from ${
              oldExpiry ? formatDateDMY(oldExpiry) : "none"
            } to ${formatDateDMY(nextExpiry)} (historical revenue unchanged)`,
            metadata: { previous_expiry: oldExpiry, new_expiry: nextExpiry },
            actor_id: user.id,
            actor_email: user.email,
            occurred_at: new Date().toISOString(),
          });
        }

        const nextStatus = str(body.status) === "inactive" ? "inactive" : "active";
        const oldStatus = existing.status === "inactive" ? "inactive" : "active";
        if (nextStatus !== oldStatus) {
          updatePayload.status = nextStatus;
          changesForAudit.status = { from: oldStatus, to: nextStatus };
          if (nextStatus === "inactive") {
            updatePayload.left_at = new Date().toISOString();
            updatePayload.owner_decision_status = "marked_inactive";
            updatePayload.owner_decision_at = new Date().toISOString();
            updatePayload.owner_decision_by = user.id;
            historyRows.push({
              gym_id: gym.id,
              member_id: memberId,
              event_type: "marked_inactive",
              title: "Member Marked Inactive",
              description: "Status changed manually by owner",
              actor_id: user.id,
              actor_email: user.email,
              occurred_at: new Date().toISOString(),
            });
          } else {
            updatePayload.returned_at = new Date().toISOString();
            updatePayload.owner_decision_status = "kept_active";
            historyRows.push({
              gym_id: gym.id,
              member_id: memberId,
              event_type: "member_returned",
              title: "Member Marked Active",
              description: "Returned / reactivated manually by owner",
              actor_id: user.id,
              actor_email: user.email,
              occurred_at: new Date().toISOString(),
            });
          }
        }

        if (body.due_amount !== undefined && str(body.due_amount).trim() !== "") {
          const nextDue = Math.max(0, Number(body.due_amount));
          if (Number.isFinite(nextDue) && nextDue !== Number(existing.due_amount || 0)) {
            updatePayload.due_amount = nextDue;
            changesForAudit.due_amount = {
              from: Number(existing.due_amount || 0),
              to: nextDue,
            };
          }
        }
      }

      const { error: updErr } = await supabase
        .from("members")
        .update(updatePayload)
        .eq("gym_id", gym.id)
        .eq("id", memberId);

      if (updErr) {
        const msg =
          updErr.code === "23505"
            ? "That Reg # is already used in this branch."
            : updErr.message;
        return NextResponse.json({ ok: false, error: msg }, { status: 400 });
      }

      if (isOwner) {
        const nextLife = getMemberLifecycle(
          {
            status: str(updatePayload.status || existing.status),
            expiry_date: str(updatePayload.expiry_date || existing.expiry_date),
            owner_decision_status: (updatePayload.owner_decision_status ??
              existing.owner_decision_status) as
              | "pending"
              | "kept_active"
              | "marked_inactive"
              | null,
          },
          todayStr
        );
        const membershipPatch: Record<string, unknown> = {
          plan_id: updatePayload.plan_id ?? existing.plan_id,
          trainer_shift: updatePayload.trainer_shift ?? existing.trainer_shift,
          class_enrolled: updatePayload.class_enrolled ?? existing.class_enrolled,
          expiry_date: updatePayload.expiry_date ?? existing.expiry_date,
          status:
            nextLife.state === "inactive"
              ? "inactive"
              : nextLife.state === "grace_period"
              ? "grace_period"
              : nextLife.state === "pending_decision"
              ? "pending_decision"
              : "active",
          updated_at: new Date().toISOString(),
        };
        if (changesForAudit.expiry_date) {
          membershipPatch.previous_expiry_date = toDateStr(existing.expiry_date, "") || null;
        }
        await supabase
          .from("memberships")
          .update(membershipPatch)
          .eq("gym_id", gym.id)
          .eq("member_id", memberId)
          .eq("is_current", true);

        if (changesForAudit.join_date) {
          const prevJoinDate = toDateStr(existing.join_date, "");
          const startDateQuery = supabase
            .from("memberships")
            .update({
              start_date: str(updatePayload.join_date),
              updated_at: new Date().toISOString(),
            })
            .eq("gym_id", gym.id)
            .eq("member_id", memberId)
            .eq("is_current", true);
          if (prevJoinDate) {
            await startDateQuery.eq("start_date", prevJoinDate);
          } else {
            await startDateQuery;
          }
        }
      }

      if (historyRows.length > 0) {
        await supabase.from("member_history").insert(historyRows);
      }
      if (Object.keys(changesForAudit).length > 0) {
        await supabase.from("audit_logs").insert({
          gym_id: gym.id,
          entity_type: "member",
          entity_id: memberId,
          action: "member_edit",
          old_data: {
            reg_no: existing.reg_no,
            registration_fee: existing.registration_fee,
            plan_id: existing.plan_id,
            join_date: existing.join_date,
            expiry_date: existing.expiry_date,
            status: existing.status,
            due_amount: existing.due_amount,
          },
          new_data: changesForAudit,
          reason: str(body.reason).trim() || "Member profile edit",
          actor_id: user.id,
          actor_email: user.email,
        });
      }

      const { data: updated } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("id", memberId)
        .single();

      return NextResponse.json({ ok: true, member: updated as MemberRecord });
    }

    // ---------------------------------------------------------
    // 4. DELETE MEMBER (Owner Only)
    // ---------------------------------------------------------
    if (action === "delete_member") {
      const memberId = str(body.member_id).trim();
      if (!memberId) {
        return NextResponse.json({ ok: false, error: "Missing member_id." }, { status: 400 });
      }
      const { error } = await supabase
        .from("members")
        .delete()
        .eq("gym_id", gym.id)
        .eq("id", memberId);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }

    // ---------------------------------------------------------
    // 5. OWNER EXPIRY DECISION
    // ---------------------------------------------------------
    if (action === "owner_decision") {
      const memberId = str(body.member_id).trim();
      const decision = str(body.decision).trim();
      const notes = str(body.notes).trim() || null;

      const { data: rpcRes, error } = await supabase.rpc(
        "record_owner_expiry_decision",
        {
          p_member_id: memberId,
          p_decision: decision,
          p_notes: notes,
        }
      );

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }

      const { data: updated } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("id", memberId)
        .single();

      return NextResponse.json({
        ok: true,
        result: rpcRes,
        member: updated as MemberRecord,
      });
    }

    // ---------------------------------------------------------
    // 6. RENEW / REACTIVATE WITH ONE COMBINED INVOICE
    // ---------------------------------------------------------
    if (action === "renew_member") {
      const memberId = str(body.member_id).trim();
      if (!memberId) {
        return NextResponse.json({ ok: false, error: "Missing member_id." }, { status: 400 });
      }

      const { data: existing } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("gym_id", gym.id)
        .eq("id", memberId)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ ok: false, error: "Member not found." }, { status: 404 });
      }

      const regParsed = parseOptionalAmount(str(body.registration_fee));
      const gymParsed = parseOptionalAmount(str(body.gym_fee));
      const classParsed = parseOptionalAmount(str(body.class_fee));
      const ptParsed = parseOptionalAmount(str(body.pt_fee));
      const otherParsed = parseOptionalAmount(str(body.other_fee));

      if (
        regParsed.invalid ||
        gymParsed.invalid ||
        classParsed.invalid ||
        ptParsed.invalid ||
        otherParsed.invalid
      ) {
        return NextResponse.json(
          { ok: false, error: "Fee fields must be valid numbers, blank, or Nil." },
          { status: 400 }
        );
      }

      const rawPtShift = str(body.pt_shift).trim().toLowerCase();
      if (
        ptParsed.value > 0 &&
        rawPtShift !== "morning" &&
        rawPtShift !== "evening"
      ) {
        return NextResponse.json(
          {
            ok: false,
            error: "Please choose Morning or Evening shift for Personal Training.",
          },
          { status: 400 }
        );
      }
      const ptShift: "morning" | "evening" | "" =
        rawPtShift === "evening"
          ? "evening"
          : rawPtShift === "morning"
          ? "morning"
          : "";

      const planId = str(body.plan_id).trim() || existing.plan_id || null;
      const existingPlan = getPlanObject(existing.plans as MemberRecord["plans"]);
      let planDays = Number(existingPlan?.duration_days || 30);
      let planName = existingPlan?.name || null;
      let planType = existingPlan?.plan_type || null;

      if (planId && planId !== existing.plan_id) {
        const { data: pRow } = await supabase
          .from("plans")
          .select("name, plan_type, duration_days, price")
          .eq("gym_id", gym.id)
          .eq("id", planId)
          .maybeSingle();
        if (pRow) {
          planDays = Number(pRow.duration_days || 30);
          planName = pRow.name || null;
          planType = pRow.plan_type || null;
        }
      }

      const durationOverride = parseOptionalPositiveInt(str(body.duration_days));
      const days = durationOverride || planDays;
      const billingDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.billing_date))
        ? str(body.billing_date)
        : todayStr;
      const oldExpiry = toDateStr(existing.expiry_date, "");
      const wasInactive = existing.status === "inactive";

      const rawRenewMode = str(body.renew_mode).trim().toLowerCase();
      const rawStartDate = str(body.start_date).trim().slice(0, 10);

      let baseStart: string;
      let resolvedRenewMode: "old_date" | "new_date";

      if (rawRenewMode === "old_date") {
        if (!oldExpiry || !/^\d{4}-\d{2}-\d{2}$/.test(oldExpiry)) {
          return NextResponse.json(
            {
              ok: false,
              error:
                "This member has no previous expiry date. Please choose Start from New Date.",
            },
            { status: 400 }
          );
        }
        baseStart = oldExpiry;
        resolvedRenewMode = "old_date";
      } else if (rawRenewMode === "new_date") {
        baseStart = /^\d{4}-\d{2}-\d{2}$/.test(rawStartDate)
          ? rawStartDate
          : billingDate;
        resolvedRenewMode = "new_date";
      } else {
        baseStart =
          wasInactive || !oldExpiry || oldExpiry < billingDate
            ? billingDate
            : oldExpiry;
        resolvedRenewMode =
          oldExpiry && baseStart === oldExpiry ? "old_date" : "new_date";
      }

      const newExpiry = /^\d{4}-\d{2}-\d{2}$/.test(str(body.expiry_date))
        ? str(body.expiry_date)
        : addDays(baseStart, days);

      const gymLabel = planName
        ? `Gym Membership Fee (${planName}${
            planType && planType !== planName ? ` • ${planType}` : ""
          })`
        : "Gym Membership Fee";

      const items = buildCombinedItems({
        regFee: regParsed.value,
        gymFee: gymParsed.value,
        gymLabel,
        classFee: classParsed.value,
        ptFee: ptParsed.value,
        ptShift,
        otherFee: otherParsed.value,
        otherDesc: str(body.other_desc),
      });

      if (items.length === 0) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Enter at least one fee greater than Rs. 0 to generate an invoice.",
          },
          { status: 400 }
        );
      }

      const discountAmount = Math.max(0, Number(body.discount_amount || 0));
      const subtotal = items.reduce((s, it) => s + it.amount, 0);
      if (discountAmount > subtotal) {
        return NextResponse.json(
          { ok: false, error: "Discount cannot exceed invoice subtotal." },
          { status: 400 }
        );
      }
      const total = Math.max(0, subtotal - discountAmount);
      const rawPaid = str(body.paid_amount).trim();
      const paidAmount = rawPaid === "" ? total : Math.max(0, Number(rawPaid));
      if (!Number.isFinite(paidAmount) || paidAmount > total) {
        return NextResponse.json(
          { ok: false, error: "Amount paid cannot exceed invoice grand total." },
          { status: 400 }
        );
      }

      const finalShift =
        ptParsed.value > 0 && ptShift
          ? ptShift
          : classParsed.value > 0
          ? "morning"
          : existing.trainer_shift;
      const finalClass =
        classParsed.value > 0 ? true : Boolean(existing.class_enrolled);

      const memberPatch: Record<string, unknown> = {
        plan_id: planId,
        trainer_shift: finalShift || null,
        class_enrolled: finalClass,
        status: "active",
        current_cycle_start: baseStart,
        expiry_date: newExpiry,
        grace_started_at: null,
        grace_ends_at: null,
        owner_decision_status: null,
        owner_decision_at: null,
        owner_decision_by: null,
        updated_at: new Date().toISOString(),
      };
      if (wasInactive) {
        memberPatch.returned_at = new Date().toISOString();
      }
      if (body.update_registration_fee === true && regParsed.value >= 0) {
        memberPatch.registration_fee = regParsed.value;
      }

      let membershipId: string | null = null;
      if (isOwner) {
        await supabase
          .from("memberships")
          .update({
            is_current: false,
            status: "renewed",
            updated_at: new Date().toISOString(),
          })
          .eq("gym_id", gym.id)
          .eq("member_id", memberId)
          .eq("is_current", true);

        const { data: newMembership } = await supabase
          .from("memberships")
          .insert({
            gym_id: gym.id,
            member_id: memberId,
            plan_id: planId,
            plan_name: planName,
            plan_type: planType,
            trainer_shift: finalShift || null,
            class_enrolled: finalClass,
            start_date: baseStart,
            expiry_date: newExpiry,
            previous_expiry_date: oldExpiry || null,
            status: "active",
            is_current: true,
          })
          .select("id")
          .single();
        membershipId = newMembership?.id || null;
      } else {
        const { data: curM } = await supabase
          .from("memberships")
          .select("id")
          .eq("gym_id", gym.id)
          .eq("member_id", memberId)
          .eq("is_current", true)
          .maybeSingle();
        membershipId = curM?.id || null;
      }

      const { data: rpcRes, error: rpcError } = await supabase.rpc(
        "record_payment_with_invoice",
        {
          p_gym_id: gym.id,
          p_member_id: memberId,
          p_membership_id: membershipId,
          p_billing_date: billingDate,
          p_items: items,
          p_discount_amount: discountAmount,
          p_paid_amount: paidAmount,
          p_payment_method: str(body.payment_method).trim() || "cash",
          p_notes:
            str(body.notes).trim() ||
            (wasInactive
              ? "Reactivated Membership"
              : `Membership Renewal (+${days}d)`),
          p_idempotency_key: str(body.idempotency_key).trim() || null,
        }
      );

      if (rpcError) {
        return NextResponse.json(
          { ok: false, error: rpcError.message },
          { status: 400 }
        );
      }
      const invoiceResult = (rpcRes || null) as Record<string, unknown> | null;

      const { error: memUpdErr } = await supabase
        .from("members")
        .update(memberPatch)
        .eq("gym_id", gym.id)
        .eq("id", memberId);

      if (memUpdErr) {
        return NextResponse.json(
          { ok: false, error: memUpdErr.message },
          { status: 400 }
        );
      }

      await supabase.from("member_history").insert({
        gym_id: gym.id,
        member_id: memberId,
        event_type: wasInactive ? "member_returned" : "membership_renewed",
        title: wasInactive ? "Inactive Member Returned" : "Membership Renewed",
        description: `Cycle: ${formatDateDMY(baseStart)} → ${formatDateDMY(
          newExpiry
        )} (Previous expiry: ${oldExpiry ? formatDateDMY(oldExpiry) : "none"} • ${
          resolvedRenewMode === "old_date"
            ? "Continued from previous date"
            : "Started from new date"
        })`,
        metadata: {
          previous_expiry: oldExpiry,
          cycle_start: baseStart,
          new_expiry: newExpiry,
          renew_mode: resolvedRenewMode,
        },
        actor_id: user.id,
        actor_email: user.email,
        occurred_at: new Date().toISOString(),
      });

      const { data: updated } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("id", memberId)
        .single();

      return NextResponse.json({
        ok: true,
        member: updated as MemberRecord,
        invoice: invoiceResult,
        items,
      });
    }

    // ---------------------------------------------------------
    // 7. ATTENDANCE (CHECK-IN / BY REG # / UNDO)
    // ---------------------------------------------------------
    if (action === "check_in" || action === "check_in_by_reg") {
      const checkInDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.check_in_date))
        ? str(body.check_in_date)
        : todayStr;

      let targetMember: {
        id: string;
        reg_no: number | null;
        full_name: string | null;
        status: string | null;
        expiry_date: string | null;
        due_amount: number | null;
        owner_decision_status: string | null;
      } | null = null;

      if (action === "check_in_by_reg") {
        const parsedReg = parseOptionalPositiveInt(str(body.reg_no));
        if (!parsedReg) {
          return NextResponse.json(
            { ok: false, error: "Enter a valid Reg # (e.g. 42)." },
            { status: 400 }
          );
        }
        const { data } = await supabase
          .from("members")
          .select(
            "id, reg_no, full_name, status, expiry_date, due_amount, owner_decision_status"
          )
          .eq("gym_id", gym.id)
          .eq("reg_no", parsedReg)
          .maybeSingle();
        targetMember = data;
      } else {
        const memberId = str(body.member_id).trim();
        const { data } = await supabase
          .from("members")
          .select(
            "id, reg_no, full_name, status, expiry_date, due_amount, owner_decision_status"
          )
          .eq("gym_id", gym.id)
          .eq("id", memberId)
          .maybeSingle();
        targetMember = data;
      }

      if (!targetMember) {
        return NextResponse.json(
          { ok: false, error: "Member not found in this branch." },
          { status: 404 }
        );
      }

      const life = getMemberLifecycle(
        {
          status: targetMember.status,
          expiry_date: targetMember.expiry_date,
          owner_decision_status: targetMember.owner_decision_status as
            | "pending"
            | "kept_active"
            | "marked_inactive"
            | null,
        },
        checkInDate
      );

      if (life.isInactive) {
        return NextResponse.json(
          {
            ok: false,
            error: `ACCESS DENIED — ${targetMember.full_name} is marked Inactive. Renew or reactivate first.`,
          },
          { status: 400 }
        );
      }

      const { data: existingCi } = await supabase
        .from("check_ins")
        .select("created_at")
        .eq("gym_id", gym.id)
        .eq("member_id", targetMember.id)
        .eq("checked_in_date", checkInDate)
        .limit(1)
        .maybeSingle();

      if (existingCi) {
        return NextResponse.json({
          ok: true,
          alreadyMarked: true,
          member_id: targetMember.id,
          created_at: existingCi.created_at || new Date().toISOString(),
          warning: life.isExpired,
          message: `${targetMember.full_name} is already marked Present on ${formatDateDMY(
            checkInDate
          )}.`,
        });
      }

      const { data: insertedCi, error: ciErr } = await supabase
        .from("check_ins")
        .insert({
          gym_id: gym.id,
          member_id: targetMember.id,
          checked_in_date: checkInDate,
        })
        .select("created_at")
        .single();

      if (ciErr && ciErr.code !== "23505") {
        return NextResponse.json({ ok: false, error: ciErr.message }, { status: 400 });
      }

      const warningParts: string[] = [];
      if (life.isExpired) {
        warningParts.push(
          life.inGracePeriod
            ? `Grace period (${life.daysOverdue}/7d overdue)`
            : `Overdue ${life.daysOverdue}d — pending owner decision`
        );
      }
      if (Number(targetMember.due_amount || 0) > 0) {
        warningParts.push(
          `Due: Rs. ${Number(targetMember.due_amount).toLocaleString("en-US")}`
        );
      }

      const msg =
        warningParts.length > 0
          ? `PRESENT (WARNING) — ${targetMember.full_name} checked in • ${warningParts.join(" • ")}`
          : `PRESENT — ${targetMember.full_name} checked in on ${formatDateDMY(
              checkInDate
            )}`;

      return NextResponse.json({
        ok: true,
        member_id: targetMember.id,
        reg_no: targetMember.reg_no,
        created_at: insertedCi?.created_at || new Date().toISOString(),
        warning: warningParts.length > 0,
        message: msg,
      });
    }

    if (action === "undo_check_in") {
      const memberId = str(body.member_id).trim();
      const checkInDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.check_in_date))
        ? str(body.check_in_date)
        : todayStr;
      const { error } = await supabase
        .from("check_ins")
        .delete()
        .eq("gym_id", gym.id)
        .eq("member_id", memberId)
        .eq("checked_in_date", checkInDate);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, member_id: memberId, check_in_date: checkInDate });
    }

    // ---------------------------------------------------------
    // 8. INVOICES & FOLLOW-UP PAYMENTS (Edit/Void/Delete = Owner Only)
    // ---------------------------------------------------------
    if (action === "create_invoice") {
      const memberId = str(body.member_id).trim();
      const items = (Array.isArray(body.items) ? body.items : []) as InvoiceItemRecord[];
      const { data: rpcRes, error } = await supabase.rpc(
        "record_payment_with_invoice",
        {
          p_gym_id: gym.id,
          p_member_id: memberId,
          p_membership_id: str(body.membership_id).trim() || null,
          p_billing_date: /^\d{4}-\d{2}-\d{2}$/.test(str(body.billing_date))
            ? str(body.billing_date)
            : todayStr,
          p_items: items,
          p_discount_amount: Math.max(0, Number(body.discount_amount || 0)),
          p_paid_amount: Math.max(0, Number(body.paid_amount || 0)),
          p_payment_method: str(body.payment_method).trim() || "cash",
          p_notes: str(body.notes).trim() || null,
          p_idempotency_key: str(body.idempotency_key).trim() || null,
        }
      );
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, invoice: rpcRes });
    }

    if (action === "add_invoice_payment") {
      const targetInvoiceId = str(body.invoice_id).trim();
      const { data: payCheck } = await supabase
        .from("invoices")
        .select("total_amount, paid_amount, written_off_amount, status")
        .eq("gym_id", gym.id)
        .eq("id", targetInvoiceId)
        .maybeSingle();

      if (payCheck && payCheck.status !== "void") {
        const collectible = Math.max(
          0,
          Number(payCheck.total_amount || 0) -
            Number(payCheck.paid_amount || 0) -
            Number(payCheck.written_off_amount || 0)
        );
        if (Number(body.amount || 0) > collectible) {
          return NextResponse.json(
            {
              ok: false,
              error: `Amount exceeds remaining collectible balance (Rs. ${collectible.toLocaleString("en-US")}).`,
            },
            { status: 400 }
          );
        }
      }

      const { data: rpcRes, error } = await supabase.rpc(
        "add_payment_to_invoice",
        {
          p_invoice_id: targetInvoiceId,
          p_amount: Number(body.amount || 0),
          p_paid_on: /^\d{4}-\d{2}-\d{2}$/.test(str(body.paid_on))
            ? str(body.paid_on)
            : todayStr,
          p_payment_method: str(body.payment_method).trim() || "cash",
          p_notes: str(body.notes).trim() || null,
          p_idempotency_key: str(body.idempotency_key).trim() || null,
        }
      );
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, result: rpcRes });
    }

    if (action === "update_invoice") {
      const targetInvoiceId = str(body.invoice_id).trim();
      const { data: woCheck } = await supabase
        .from("invoices")
        .select("written_off_amount")
        .eq("gym_id", gym.id)
        .eq("id", targetInvoiceId)
        .maybeSingle();

      if (Number(woCheck?.written_off_amount || 0) > 0) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Cannot edit an invoice after its unpaid due has been written off.",
          },
          { status: 400 }
        );
      }

      const rawNewPaid = body.new_paid_amount;
      const { data: rpcRes, error } = await supabase.rpc(
        "update_invoice_with_audit",
        {
          p_invoice_id: targetInvoiceId,
          p_items: Array.isArray(body.items) ? body.items : [],
          p_discount_amount: Math.max(0, Number(body.discount_amount || 0)),
          p_notes: str(body.notes).trim() || null,
          p_new_paid_amount:
            rawNewPaid === null || rawNewPaid === undefined || str(rawNewPaid).trim() === ""
              ? null
              : Number(rawNewPaid),
          p_reason: str(body.reason).trim() || "Invoice correction",
        }
      );
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, result: rpcRes });
    }

    if (action === "void_invoice") {
      const { data: rpcRes, error } = await supabase.rpc(
        "void_invoice_with_audit",
        {
          p_invoice_id: str(body.invoice_id).trim(),
          p_reason: str(body.reason).trim() || "Voided by owner",
        }
      );
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, result: rpcRes });
    }

    if (action === "delete_invoice") {
      const invoiceId = str(body.invoice_id).trim();
      const reason = str(body.reason).trim() || "Deleted by owner";
      if (!invoiceId) {
        return NextResponse.json(
          { ok: false, error: "Missing invoice_id." },
          { status: 400 }
        );
      }

      const { data: existingInv } = await supabase
        .from("invoices")
        .select("id, gym_id, member_id, invoice_no, status, total_amount, paid_amount")
        .eq("gym_id", gym.id)
        .eq("id", invoiceId)
        .maybeSingle();

      if (!existingInv) {
        return NextResponse.json(
          { ok: false, error: "Invoice not found." },
          { status: 404 }
        );
      }

      if (existingInv.status !== "void") {
        const { error: voidErr } = await supabase.rpc(
          "void_invoice_with_audit",
          {
            p_invoice_id: invoiceId,
            p_reason: reason,
          }
        );
        if (voidErr) {
          return NextResponse.json(
            { ok: false, error: voidErr.message },
            { status: 400 }
          );
        }
      }

      const { data: linkedPays } = await supabase
        .from("payments")
        .select("id")
        .eq("gym_id", gym.id)
        .eq("invoice_id", invoiceId);
      const linkedPayIds = (linkedPays || []).map((p) => p.id).filter(Boolean);

      await supabase
        .from("notifications")
        .update({ related_invoice_id: null, related_payment_id: null })
        .eq("gym_id", gym.id)
        .eq("related_invoice_id", invoiceId);

      if (linkedPayIds.length > 0) {
        await supabase
          .from("notifications")
          .update({ related_payment_id: null })
          .eq("gym_id", gym.id)
          .in("related_payment_id", linkedPayIds);
      }

      const { error: payDelErr } = await supabase
        .from("payments")
        .delete()
        .eq("gym_id", gym.id)
        .eq("invoice_id", invoiceId);
      if (payDelErr) {
        return NextResponse.json(
          { ok: false, error: payDelErr.message },
          { status: 400 }
        );
      }

      const { error: itemsDelErr } = await supabase
        .from("invoice_items")
        .delete()
        .eq("gym_id", gym.id)
        .eq("invoice_id", invoiceId);
      if (itemsDelErr) {
        return NextResponse.json(
          { ok: false, error: itemsDelErr.message },
          { status: 400 }
        );
      }

      const { error: invDelErr } = await supabase
        .from("invoices")
        .delete()
        .eq("gym_id", gym.id)
        .eq("id", invoiceId);
      if (invDelErr) {
        return NextResponse.json(
          { ok: false, error: invDelErr.message },
          { status: 400 }
        );
      }

      await supabase.from("audit_logs").insert({
        gym_id: gym.id,
        entity_type: "invoice",
        entity_id: invoiceId,
        action: "invoice_deleted",
        old_data: {
          invoice_no: existingInv.invoice_no,
          status: existingInv.status,
          total_amount: existingInv.total_amount,
          paid_amount: existingInv.paid_amount,
        },
        new_data: null,
        reason,
        actor_id: user.id,
        actor_email: user.email,
      });

      return NextResponse.json({ ok: true, deleted_id: invoiceId });
    }

    // ---------------------------------------------------------
    // 8B. WRITE OFF UNPAID DUE (Owner Only — NO payment/revenue added)
    // ---------------------------------------------------------
    if (action === "write_off_due") {
      const invoiceId = str(body.invoice_id).trim();
      const memberIdInput = str(body.member_id).trim();
      const reason =
        str(body.reason).trim() || "Member left gym with unpaid dues";
      const markInactive = Boolean(body.mark_inactive);
      const nowIso = new Date().toISOString();

      if (!invoiceId && !memberIdInput) {
        return NextResponse.json(
          { ok: false, error: "Missing member_id or invoice_id." },
          { status: 400 }
        );
      }

      // Case A: Write off a single invoice's unpaid remainder
      if (invoiceId) {
        const { data: inv, error: invFetchErr } = await supabase
          .from("invoices")
          .select(
            "id, gym_id, member_id, invoice_no, total_amount, paid_amount, written_off_amount, status"
          )
          .eq("gym_id", gym.id)
          .eq("id", invoiceId)
          .maybeSingle();

        if (invFetchErr || !inv) {
          return NextResponse.json(
            { ok: false, error: invFetchErr?.message || "Invoice not found." },
            { status: 404 }
          );
        }
        if (inv.status === "void") {
          return NextResponse.json(
            { ok: false, error: "Cannot write off a voided invoice." },
            { status: 400 }
          );
        }

        const prevWo = Number(inv.written_off_amount || 0);
        const remaining = Math.max(
          0,
          Number(inv.total_amount || 0) - Number(inv.paid_amount || 0) - prevWo
        );
        if (remaining <= 0) {
          return NextResponse.json(
            {
              ok: false,
              error: "This invoice has no pending due left to write off.",
            },
            { status: 400 }
          );
        }

        const { error: invUpdErr } = await supabase
          .from("invoices")
          .update({
            written_off_amount: prevWo + remaining,
            written_off_at: nowIso,
            written_off_reason: reason,
            updated_at: nowIso,
          })
          .eq("gym_id", gym.id)
          .eq("id", inv.id);

        if (invUpdErr) {
          return NextResponse.json(
            { ok: false, error: invUpdErr.message },
            { status: 400 }
          );
        }

        let updatedMember: MemberRecord | null = null;
        if (inv.member_id) {
          const { data: mem } = await supabase
            .from("members")
            .select("id, full_name, due_amount, written_off_due, status")
            .eq("gym_id", gym.id)
            .eq("id", inv.member_id)
            .maybeSingle();

          if (mem) {
            const nextDue = Math.max(
              0,
              Number(mem.due_amount || 0) - remaining
            );
            const nextWoDue = Number(mem.written_off_due || 0) + remaining;
            const memPatch: Record<string, unknown> = {
              due_amount: nextDue,
              written_off_due: nextWoDue,
              updated_at: nowIso,
            };

            const shouldDeactivate =
              markInactive && (mem.status || "active") !== "inactive";
            if (shouldDeactivate) {
              memPatch.status = "inactive";
              memPatch.left_at = nowIso;
              memPatch.owner_decision_status = "marked_inactive";
              memPatch.owner_decision_at = nowIso;
              memPatch.owner_decision_by = user.id;
            }

            const { error: memUpdErr } = await supabase
              .from("members")
              .update(memPatch)
              .eq("gym_id", gym.id)
              .eq("id", mem.id);

            if (memUpdErr) {
              return NextResponse.json(
                { ok: false, error: memUpdErr.message },
                { status: 400 }
              );
            }

            if (shouldDeactivate) {
              await supabase
                .from("memberships")
                .update({ status: "inactive", updated_at: nowIso })
                .eq("gym_id", gym.id)
                .eq("member_id", mem.id)
                .eq("is_current", true);
            }

            await supabase.from("member_history").insert({
              gym_id: gym.id,
              member_id: mem.id,
              event_type: "due_written_off",
              title: "Unpaid Due Written Off (Member Left)",
              description: `Rs. ${remaining.toLocaleString("en-US")} written off on ${
                inv.invoice_no
              } — NOT counted in Revenue or Net Profit.${
                shouldDeactivate ? " Member marked Inactive." : ""
              } Reason: ${reason}`,
              metadata: {
                invoice_id: inv.id,
                invoice_no: inv.invoice_no,
                written_off_amount: remaining,
                marked_inactive: shouldDeactivate,
                reason,
              },
              actor_id: user.id,
              actor_email: user.email,
              occurred_at: nowIso,
            });

            const { data: fullMem } = await supabase
              .from("members")
              .select(MEMBER_SELECT)
              .eq("id", mem.id)
              .single();
            updatedMember = (fullMem || null) as MemberRecord | null;
          }
        }

        await supabase.from("audit_logs").insert({
          gym_id: gym.id,
          entity_type: "invoice",
          entity_id: inv.id,
          action: "due_written_off",
          old_data: {
            invoice_no: inv.invoice_no,
            total_amount: inv.total_amount,
            paid_amount: inv.paid_amount,
            written_off_amount: prevWo,
          },
          new_data: {
            written_off_amount: prevWo + remaining,
            amount_removed: remaining,
            marked_inactive: markInactive,
          },
          reason,
          actor_id: user.id,
          actor_email: user.email,
        });

        return NextResponse.json({
          ok: true,
          invoice_id: inv.id,
          written_off_amount: remaining,
          member: updatedMember,
        });
      }

      // Case B: Write off all pending dues for a member (invoices + any old/manual due_amount)
      const { data: mem } = await supabase
        .from("members")
        .select("id, full_name, due_amount, written_off_due, status")
        .eq("gym_id", gym.id)
        .eq("id", memberIdInput)
        .maybeSingle();

      if (!mem) {
        return NextResponse.json(
          { ok: false, error: "Member not found." },
          { status: 404 }
        );
      }

      const { data: memberInvs, error: invListErr } = await supabase
        .from("invoices")
        .select(
          "id, invoice_no, total_amount, paid_amount, written_off_amount, status"
        )
        .eq("gym_id", gym.id)
        .eq("member_id", mem.id)
        .neq("status", "void");

      if (invListErr) {
        return NextResponse.json(
          { ok: false, error: invListErr.message },
          { status: 400 }
        );
      }

      const openInvs = (memberInvs || [])
        .map((inv) => {
          const prevWo = Number(inv.written_off_amount || 0);
          const rem = Math.max(
            0,
            Number(inv.total_amount || 0) - Number(inv.paid_amount || 0) - prevWo
          );
          return { ...inv, prevWo, rem };
        })
        .filter((inv) => inv.rem > 0);

      const invoicesRemTotal = openInvs.reduce((s, inv) => s + inv.rem, 0);
      const currentDue = Math.max(0, Number(mem.due_amount || 0));
      const totalWrittenOff = Math.max(invoicesRemTotal, currentDue);

      if (totalWrittenOff <= 0) {
        return NextResponse.json(
          { ok: false, error: "This member has no pending due to write off." },
          { status: 400 }
        );
      }

      for (const inv of openInvs) {
        const { error: invErr } = await supabase
          .from("invoices")
          .update({
            written_off_amount: inv.prevWo + inv.rem,
            written_off_at: nowIso,
            written_off_reason: reason,
            updated_at: nowIso,
          })
          .eq("gym_id", gym.id)
          .eq("id", inv.id);

        if (invErr) {
          return NextResponse.json(
            { ok: false, error: invErr.message },
            { status: 400 }
          );
        }
      }

      const shouldDeactivate =
        markInactive && (mem.status || "active") !== "inactive";
      const memPatch: Record<string, unknown> = {
        due_amount: 0,
        written_off_due: Number(mem.written_off_due || 0) + totalWrittenOff,
        updated_at: nowIso,
      };
      if (shouldDeactivate) {
        memPatch.status = "inactive";
        memPatch.left_at = nowIso;
        memPatch.owner_decision_status = "marked_inactive";
        memPatch.owner_decision_at = nowIso;
        memPatch.owner_decision_by = user.id;
      }

      const { error: memUpdErr } = await supabase
        .from("members")
        .update(memPatch)
        .eq("gym_id", gym.id)
        .eq("id", mem.id);

      if (memUpdErr) {
        return NextResponse.json(
          { ok: false, error: memUpdErr.message },
          { status: 400 }
        );
      }

      if (shouldDeactivate) {
        await supabase
          .from("memberships")
          .update({ status: "inactive", updated_at: nowIso })
          .eq("gym_id", gym.id)
          .eq("member_id", mem.id)
          .eq("is_current", true);
      }

      const invNos = openInvs.map((inv) => inv.invoice_no).join(", ");
      await supabase.from("member_history").insert({
        gym_id: gym.id,
        member_id: mem.id,
        event_type: "due_written_off",
        title: "Unpaid Due Written Off (Member Left)",
        description: `Rs. ${totalWrittenOff.toLocaleString("en-US")} written off${
          invNos ? ` (${invNos})` : ""
        } — NOT counted in Revenue or Net Profit.${
          shouldDeactivate ? " Member marked Inactive." : ""
        } Reason: ${reason}`,
        metadata: {
          invoices: openInvs.map((i) => ({
            invoice_id: i.id,
            invoice_no: i.invoice_no,
            amount: i.rem,
          })),
          written_off_amount: totalWrittenOff,
          marked_inactive: shouldDeactivate,
          reason,
        },
        actor_id: user.id,
        actor_email: user.email,
        occurred_at: nowIso,
      });

      await supabase.from("audit_logs").insert({
        gym_id: gym.id,
        entity_type: "member",
        entity_id: mem.id,
        action: "due_written_off",
        old_data: {
          due_amount: mem.due_amount,
          status: mem.status,
          written_off_due: mem.written_off_due || 0,
        },
        new_data: {
          due_amount: 0,
          written_off_due: Number(mem.written_off_due || 0) + totalWrittenOff,
          amount_removed: totalWrittenOff,
          marked_inactive: shouldDeactivate,
        },
        reason,
        actor_id: user.id,
        actor_email: user.email,
      });

      const { data: fullMem } = await supabase
        .from("members")
        .select(MEMBER_SELECT)
        .eq("id", mem.id)
        .single();

      return NextResponse.json({
        ok: true,
        written_off_amount: totalWrittenOff,
        member: fullMem as MemberRecord,
      });
    }

    // ---------------------------------------------------------
    // 9. EXPENSES (Owner Only — includes Cleared/Paid status)
    // ---------------------------------------------------------
    if (action === "add_expense") {
      const title = str(body.title).trim();
      const amount = Number(body.amount || 0);
      if (!title || !Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          { ok: false, error: "Title and positive amount are required." },
          { status: 400 }
        );
      }
      const isPaid = Boolean(body.is_paid);
      const { data: expense, error } = await supabase
        .from("expenses")
        .insert({
          gym_id: gym.id,
          title,
          category: str(body.category).trim() || "Utilities",
          amount,
          expense_date: /^\d{4}-\d{2}-\d{2}$/.test(str(body.expense_date))
            ? str(body.expense_date)
            : todayStr,
          is_paid: isPaid,
          paid_at: isPaid ? new Date().toISOString() : null,
        })
        .select(
          "id, gym_id, title, category, amount, expense_date, is_paid, paid_at, created_at"
        )
        .single();
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, expense });
    }

    if (action === "toggle_expense_paid") {
      const expenseId = str(body.expense_id).trim();
      const nextPaid = Boolean(body.is_paid);
      if (!expenseId) {
        return NextResponse.json(
          { ok: false, error: "Missing expense_id." },
          { status: 400 }
        );
      }
      const { data: expense, error } = await supabase
        .from("expenses")
        .update({
          is_paid: nextPaid,
          paid_at: nextPaid ? new Date().toISOString() : null,
        })
        .eq("gym_id", gym.id)
        .eq("id", expenseId)
        .select(
          "id, gym_id, title, category, amount, expense_date, is_paid, paid_at, created_at"
        )
        .single();
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, expense });
    }

    if (action === "delete_expense") {
      const expenseId = str(body.expense_id).trim();
      const { error } = await supabase
        .from("expenses")
        .delete()
        .eq("gym_id", gym.id)
        .eq("id", expenseId);
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true });
    }

    // ---------------------------------------------------------
    // 10. WHATSAPP NOTIFICATION LOGGING
    // ---------------------------------------------------------
    if (action === "log_notification") {
      const memberId = str(body.member_id).trim();
      const notificationType = str(body.notification_type).trim();
      const dedupeKey = str(body.dedupe_key).trim();
      const messageBody = str(body.message_body);

      if (!memberId || !notificationType || !dedupeKey || !messageBody) {
        return NextResponse.json(
          { ok: false, error: "Missing notification fields." },
          { status: 400 }
        );
      }

      const { data: existingLog } = await supabase
        .from("notifications")
        .select(
          "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
        )
        .eq("gym_id", gym.id)
        .eq("dedupe_key", dedupeKey)
        .maybeSingle();

      if (existingLog) {
        return NextResponse.json({
          ok: true,
          duplicate: true,
          notification: existingLog,
        });
      }

      const { data: created, error } = await supabase
        .from("notifications")
        .insert({
          gym_id: gym.id,
          member_id: memberId,
          notification_type: notificationType,
          channel: "wa_link",
          recipient_phone: str(body.recipient_phone).trim() || null,
          message_body: messageBody,
          status: "opened_manual",
          dedupe_key: dedupeKey,
          related_invoice_id: str(body.related_invoice_id).trim() || null,
          related_payment_id: str(body.related_payment_id).trim() || null,
          sent_by: user.id,
          sent_at: new Date().toISOString(),
        })
        .select(
          "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
        )
        .single();

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, duplicate: false, notification: created });
    }

    if (action === "mark_notification_sent") {
      const notifId = str(body.notification_id).trim();
      const { data: updated, error } = await supabase
        .from("notifications")
        .update({ status: "sent", sent_at: new Date().toISOString() })
        .eq("gym_id", gym.id)
        .eq("id", notifId)
        .select(
          "id, member_id, notification_type, channel, recipient_phone, message_body, status, dedupe_key, related_invoice_id, related_payment_id, sent_at"
        )
        .single();
      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
      }
      return NextResponse.json({ ok: true, notification: updated });
    }

    return NextResponse.json(
      { ok: false, error: `Unknown action: ${action}` },
      { status: 400 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Server error.";
    const status = message.includes("Forbidden")
      ? 403
      : message.includes("log in")
      ? 401
      : 400;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
