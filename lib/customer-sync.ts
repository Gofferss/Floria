import { getSupabaseAdmin } from "@/lib/supabase";
import { requireE164RussianPhone } from "@/lib/phone-mask";

function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "string" ? Number.parseFloat(value) : value;
  return Number.isFinite(parsed) ? parsed : 0;
}

export type ResolvedCustomer = {
  customerId: string | null;
  bonusBalance: number;
};

/**
 * Находит клиента по телефону в customers или создаёт нового (гостевой
 * чекаут — auth_user_id остаётся null). Заодно чинит связь заказов с
 * клиентом: раньше orders.customer_id никогда не заполнялся, теперь у
 * вызывающего кода (app/api/orders/route.ts) есть customerId для insert.
 */
export async function resolveOrCreateCustomerByPhone(
  phone: string,
  fullName?: string
): Promise<ResolvedCustomer> {
  phone = requireE164RussianPhone(phone);

  const supabaseAdmin = getSupabaseAdmin();

  const { data: existing, error: selectError } = await supabaseAdmin
    .from("customers")
    .select("id, bonus_balance")
    .eq("phone", phone)
    .maybeSingle();

  if (selectError) {
    throw new Error(`Не удалось найти клиента по телефону: ${selectError.message}`);
  }

  if (existing) {
    return { customerId: existing.id, bonusBalance: toNumber(existing.bonus_balance) };
  }

  const { data: created, error: insertError } = await supabaseAdmin
    .from("customers")
    .insert({ phone, full_name: fullName || null })
    .select("id")
    .single();

  if (insertError) {
    // Гонка: параллельный запрос успел создать карточку с этим же
    // телефоном на долю секунды раньше (например, двойной клик "Оплатить").
    // unique-констрейнт на phone — это код 23505 в Postgres.
    if (insertError.code === "23505") {
      const { data: raceWinner } = await supabaseAdmin
        .from("customers")
        .select("id, bonus_balance")
        .eq("phone", phone)
        .maybeSingle();

      if (raceWinner) {
        return {
          customerId: raceWinner.id,
          bonusBalance: toNumber(raceWinner.bonus_balance),
        };
      }
    }

    throw new Error(`Не удалось создать карточку клиента: ${insertError.message}`);
  }

  return { customerId: created.id, bonusBalance: 0 };
}

/**
 * Клиент вошёл через VK (у VK OAuth просто нет телефона в данных входа —
 * см. миграцию 006) и теперь сам вводит номер на /account. Два сценария:
 *
 *   1. Телефона с таким номером в customers ещё нет — просто дописываем
 *      его в уже существующую (созданную триггером при входе) карточку.
 *
 *   2. Телефон уже встречается — это гостевая карточка, оставшаяся от
 *      заказа, оформленного до входа через VK (там настоящая история
 *      заказов). Переносим auth_user_id на НЕЁ, а не наоборот — иначе
 *      история потеряется. Пустую карточку, которую создал вход через
 *      VK, не удаляем (риск каскадных последствий для чужого кода в
 *      будущем не стоит той минимальной уборки) — просто отвязываем от
 *      аккаунта, обнуляя auth_user_id: она станет неактивным сиротским
 *      рядом без всякого значения, но безопасно.
 */
export async function linkAuthenticatedCustomerToPhone(
  authUserId: string,
  phone: string
): Promise<ResolvedCustomer> {
  phone = requireE164RussianPhone(phone);

  const supabaseAdmin = getSupabaseAdmin();

  const { data: myCustomer, error: myError } = await supabaseAdmin
    .from("customers")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();

  if (myError || !myCustomer) {
    throw new Error(
      `Не найдена карточка клиента для auth_user_id=${authUserId}: ${myError?.message ?? "нет строки"}`
    );
  }

  const { data: existingByPhone, error: phoneError } = await supabaseAdmin
    .from("customers")
    .select("id")
    .eq("phone", phone)
    .neq("id", myCustomer.id)
    .maybeSingle();

  if (phoneError) {
    throw new Error(`Не удалось проверить телефон на дубли: ${phoneError.message}`);
  }

  let targetCustomerId = myCustomer.id;

  if (existingByPhone) {
    // Сценарий 2 — сливаем на существующую (гостевую) карточку.
    //
    // Сначала отвязываем свою: auth_user_id уникален, и раньше привязка
    // гостевой при ещё привязанной своей падала на этой уникальности —
    // слияние не проходило ни разу, человек видел «не удалось сохранить».
    const { error: unlinkError } = await supabaseAdmin
      .from("customers")
      .update({ auth_user_id: null })
      .eq("id", myCustomer.id);

    if (unlinkError) {
      throw new Error(`Не удалось отвязать пустую карточку: ${unlinkError.message}`);
    }

    const { error: relinkError } = await supabaseAdmin
      .from("customers")
      .update({ auth_user_id: authUserId })
      .eq("id", existingByPhone.id);

    if (relinkError) {
      // Возвращаем как было — иначе аккаунт остался бы вовсе без карточки.
      await supabaseAdmin.from("customers").update({ auth_user_id: authUserId }).eq("id", myCustomer.id);
      throw new Error(`Не удалось перепривязать гостевую карточку: ${relinkError.message}`);
    }

    targetCustomerId = existingByPhone.id;
  } else {
    // Сценарий 1 — просто дописываем телефон в свою карточку.
    const { error: updateError } = await supabaseAdmin
      .from("customers")
      .update({ phone })
      .eq("id", myCustomer.id);

    if (updateError) {
      throw new Error(`Не удалось сохранить телефон: ${updateError.message}`);
    }
  }

  const { data: target } = await supabaseAdmin
    .from("customers")
    .select("bonus_balance")
    .eq("id", targetCustomerId)
    .maybeSingle();

  return { customerId: targetCustomerId, bonusBalance: toNumber(target?.bonus_balance) };
}
