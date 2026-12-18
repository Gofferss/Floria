"use server";

import { revalidatePath } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireStaffAction } from "@/lib/auth/server";
import { canUseUchetWork, isOwnerRole } from "@/lib/auth/roles";
import { toE164RussianPhone } from "@/lib/phone-mask";
import { getBonusHistory, getCustomerHistory, type BonusMoveRow, type Purchase } from "@/lib/uchet/customers";

// ================================================================
// Клиенты: завести на кассе, поправить карточку и бонусы.
// ================================================================

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const fail = <T,>(error: string): Result<T> => ({ success: false, error });

export type NewCustomer = { id: string; name: string | null; phone: string; bonusBalance: number };

/** С кассы: телефон обязателен, имя — по желанию. Уже есть — вернём того же. */
export async function createCustomerAtTill(phoneRaw: string, nameRaw: string): Promise<Result<NewCustomer>> {
  await requireStaffAction(canUseUchetWork);
  const phone = toE164RussianPhone(phoneRaw);
  if (!phone) return fail("Нужен российский номер: +7 и 10 цифр");
  const name = nameRaw.trim().slice(0, 80) || null;
  const admin = getSupabaseAdmin();

  const { data: existing, error: findError } = await admin.from("customers").select("id, full_name, phone, bonus_balance").eq("phone", phone).maybeSingle();
  if (findError) return fail(findError.message);
  if (existing) return { success: true, data: { id: existing.id, name: existing.full_name, phone: existing.phone, bonusBalance: Number(existing.bonus_balance) || 0 } };

  const { data: created, error } = await admin.from("customers").insert({ phone, full_name: name }).select("id, full_name, phone").single();
  if (error) {
    // Гонка с сайтом или вторым айпадом — карточка уже появилась.
    if (error.code === "23505") {
      const { data: winner } = await admin.from("customers").select("id, full_name, phone, bonus_balance").eq("phone", phone).maybeSingle();
      if (winner) return { success: true, data: { id: winner.id, name: winner.full_name, phone: winner.phone, bonusBalance: Number(winner.bonus_balance) || 0 } };
    }
    return fail(`Не сохранилось: ${error.message}`);
  }
  return { success: true, data: { id: created.id, name: created.full_name, phone: created.phone, bonusBalance: 0 } };
}

/** Карточка клиента: имя, день рождения, заметка. Телефон не меняется — по нему клиент входит на сайт. */
export async function updateCustomer(id: string, input: { name: string; birthday: string | null; notes: string }): Promise<Result> {
  await requireStaffAction(isOwnerRole);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Клиент не найден");
  if (input.birthday && !/^\d{4}-\d{2}-\d{2}$/.test(input.birthday)) return fail("Дата рождения не та");
  const { error } = await getSupabaseAdmin()
    .from("customers")
    .update({ full_name: input.name.trim().slice(0, 80) || null, birthday: input.birthday || null, notes: input.notes.trim().slice(0, 1000) || null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return fail(`Не сохранилось: ${error.message}`);
  revalidatePath("/uchet/klienty");
  return { success: true, data: undefined };
}

export async function loadCustomerHistory(id: string): Promise<Result<{ purchases: Purchase[]; bonuses: BonusMoveRow[] }>> {
  await requireStaffAction(isOwnerRole);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Клиент не найден");
  try {
    const [purchases, bonuses] = await Promise.all([getCustomerHistory(id), getBonusHistory(id)]);
    return { success: true, data: { purchases, bonuses } };
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Не загрузилось");
  }
}

/** Ручная правка бонусов: подарок к празднику, исправление ошибки. */
export async function adjustBonus(id: string, delta: number, comment: string): Promise<Result> {
  const staff = await requireStaffAction(isOwnerRole);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail("Клиент не найден");
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 1_000_000) return fail("Сумма не может быть нулём");
  if (!comment.trim()) return fail("Напишите, за что");
  const { error } = await getSupabaseAdmin().rpc("bonus_move", {
    p_customer: id,
    p_delta: Math.round(delta),
    p_kind: "manual",
    p_sale: null,
    p_site_order: null,
    p_staff: staff.id,
    p_comment: comment.trim().slice(0, 200),
    p_clamp: false,
  });
  if (error) return fail(error.message);
  revalidatePath("/uchet/klienty");
  return { success: true, data: undefined };
}
