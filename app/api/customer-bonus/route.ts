import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createSupabaseServerClient } from "@/lib/auth/server";
import { bonusMaxPercent, spendableBonuses } from "@/lib/bonuses";

export const runtime = "nodejs";

/**
 * Живой предпросмотр доступных бонусов на /checkout.
 *
 * РАНЬШЕ принимал ?phone=... и отдавал баланс ЛЮБОГО номера без всякой
 * проверки — по сути открытая ручка "узнать чужой баланс бонусов",
 * которой мог воспользоваться кто угодно, зная (или перебирая) номера
 * телефонов. Теперь баланс отдаётся только для ТЕКУЩЕЙ вошедшей сессии
 * (SMS-код на /login) — свой номер, а не произвольный из query.
 * Гость без входа бонусов не видит и не может ими воспользоваться —
 * см. также /api/orders, где то же самое применяется к списанию.
 *
 * bonusBalance — сколько можно потратить сейчас, без занятых в других
 * неоплаченных заказах; held — сколько занято; maxPercent — какую часть
 * букетов можно ими оплатить.
 */
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ bonusBalance: 0, held: 0, maxPercent: 0, loggedIn: false });
  }

  const { data, error } = await getSupabaseAdmin()
    .from("customers")
    .select("id, bonus_balance")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[GET /api/customer-bonus]", error.message);
    return NextResponse.json({ bonusBalance: 0, held: 0, maxPercent: 0, loggedIn: true });
  }

  const balance = Math.floor(Number(data?.bonus_balance) || 0);
  if (!data || balance <= 0) return NextResponse.json({ bonusBalance: 0, held: 0, maxPercent: 0, loggedIn: true });

  try {
    const [bonusBalance, maxPercent] = await Promise.all([spendableBonuses(data.id, balance), bonusMaxPercent()]);
    return NextResponse.json({ bonusBalance, held: balance - bonusBalance, maxPercent, loggedIn: true });
  } catch (error) {
    console.error("[GET /api/customer-bonus]", error);
    return NextResponse.json({ bonusBalance: 0, held: 0, maxPercent: 0, loggedIn: true });
  }
}
