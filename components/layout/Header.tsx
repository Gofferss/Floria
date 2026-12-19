import { createSupabaseServerClient } from "@/lib/auth/server";
import { HeaderView } from "@/components/layout/HeaderView";

function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "string" ? Number.parseFloat(value) : value;
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Серверная обёртка над HeaderView: раньше бонусы в шапке были захардкожены
 * ("Бонусы: 480" всегда). Теперь — баланс из карточки клиента.
 */
export async function Header({ hat = false }: { hat?: boolean }) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let bonusBalance: number | null = null;

  if (user) {
    const { data: customer } = await supabase
      .from("customers")
      .select("bonus_balance")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    bonusBalance = toNumber(customer?.bonus_balance);
  }

  return <HeaderView isLoggedIn={!!user} bonusBalance={bonusBalance} hat={hat} />;
}
