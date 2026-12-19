import { CARRY_OVER_METHOD } from "@/lib/uchet/carry-over";
import { getSupabaseAdmin } from "@/lib/supabase";

// ================================================================
// Чтение торгового зала: смена, наличные, витрина, справочники кассы.
//
// Как и на складе, себестоимость отдаётся только тем, кому её видно
// (withCosts) — сервер просто не кладёт её в данные страницы.
// ================================================================

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

// ---------------------------------------------------------------
// Смена
// ---------------------------------------------------------------

export type OpenShift = {
  id: string;
  openedAt: string;
  openedBy: string | null;
  openingCash: number;
  previousCounted: number | null;
  expectedCash: number;
};

export async function getOpenShift(locationId: string): Promise<OpenShift | null> {
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("pos_shifts")
    .select("id, opened_at, opening_cash, previous_counted_cash, hr_employees!pos_shifts_opened_by_fkey(short_name)")
    .eq("location_id", locationId)
    .eq("status", "open")
    .maybeSingle();
  if (error) throw new Error(`Смена: ${error.message}`);
  if (!data) return null;

  const { data: expected, error: e2 } = await admin.rpc("pos_shift_expected_cash", { p_shift: data.id });
  if (e2) throw new Error(`Наличные в кассе: ${e2.message}`);

  const opener = one(data.hr_employees as { short_name: string } | { short_name: string }[] | null);
  return {
    id: data.id,
    openedAt: data.opened_at,
    openedBy: opener?.short_name ?? null,
    openingCash: num(data.opening_cash),
    previousCounted: data.previous_counted_cash === null ? null : num(data.previous_counted_cash),
    expectedCash: num(expected),
  };
}

/** Последняя закрытая смена — чтобы при открытии предложить её пересчёт. */
export async function getLastClosedShift(locationId: string): Promise<{ closedAt: string; counted: number; expected: number } | null> {
  const { data } = await getSupabaseAdmin()
    .from("pos_shifts")
    .select("closed_at, counted_cash, expected_cash")
    .eq("location_id", locationId)
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return { closedAt: data.closed_at, counted: num(data.counted_cash), expected: num(data.expected_cash) };
}

export type CashLine = {
  id: string;
  at: string;
  kind: "sale" | "in" | "out" | "open";
  title: string;
  note: string | null;
  amount: number;
  who: string | null;
  receiptDocId: string | null;
};

/** Всё, что двигало наличные в смене, — от новых к старым. */
export async function listShiftCash(shift: OpenShift): Promise<CashLine[]> {
  const admin = getSupabaseAdmin();
  const [moves, sales] = await Promise.all([
    admin
      .from("pos_cash_movements")
      .select(
        "id, created_at, direction, amount, comment, receipt_doc_id, pos_cash_reasons(title), " +
          "who:hr_employees!pos_cash_movements_employee_id_fkey(short_name), paid:hr_employees!pos_cash_movements_paid_employee_id_fkey(short_name)"
      )
      .eq("shift_id", shift.id)
      .order("created_at", { ascending: false }),
    admin
      .from("pos_sales")
      .select("id, sale_no, created_at, total, hr_employees!pos_sales_employee_id_fkey(short_name), pos_payments(method, amount, pos_payment_methods(is_cash))")
      .eq("shift_id", shift.id)
      .eq("status", "paid")
      .eq("carried_over", false)
      .order("created_at", { ascending: false }),
  ]);
  if (moves.error) throw new Error(`Движения наличных: ${moves.error.message}`);
  if (sales.error) throw new Error(`Продажи смены: ${sales.error.message}`);

  type MoveRow = {
    id: string;
    created_at: string;
    direction: "in" | "out";
    amount: number | string;
    comment: string | null;
    receipt_doc_id: string | null;
    pos_cash_reasons: { title: string } | { title: string }[] | null;
    who: { short_name: string } | { short_name: string }[] | null;
    paid: { short_name: string } | { short_name: string }[] | null;
  };
  type SaleRow = {
    id: string;
    sale_no: string;
    created_at: string;
    total: number | string;
    hr_employees: { short_name: string } | { short_name: string }[] | null;
    pos_payments: { method: string; amount: number | string; pos_payment_methods: { is_cash: boolean } | { is_cash: boolean }[] | null }[];
  };

  const lines: CashLine[] = [];
  for (const m of (moves.data ?? []) as unknown as MoveRow[]) {
    const paid = one(m.paid)?.short_name;
    lines.push({
      id: m.id,
      at: m.created_at,
      kind: m.direction,
      title: `${m.direction === "in" ? "Внесение" : "Изъятие"} · ${one(m.pos_cash_reasons)?.title ?? ""}${paid ? ` · ${paid}` : ""}`,
      note: m.comment,
      amount: m.direction === "in" ? num(m.amount) : -num(m.amount),
      who: one(m.who)?.short_name ?? null,
      receiptDocId: m.receipt_doc_id,
    });
  }
  for (const s of (sales.data ?? []) as unknown as SaleRow[]) {
    const cash = s.pos_payments.filter((p) => one(p.pos_payment_methods)?.is_cash).reduce((sum, p) => sum + num(p.amount), 0);
    if (cash <= 0) continue;
    lines.push({
      id: s.id,
      at: s.created_at,
      kind: "sale",
      title: `Продажа ${s.sale_no}`,
      note: cash < num(s.total) ? `из ${num(s.total).toLocaleString("ru-RU")} ₽ — остальное не наличными` : null,
      amount: cash,
      who: one(s.hr_employees)?.short_name ?? null,
      receiptDocId: null,
    });
  }
  lines.sort((a, b) => b.at.localeCompare(a.at));
  lines.push({ id: "open", at: shift.openedAt, kind: "open", title: "Открытие смены", note: null, amount: shift.openingCash, who: shift.openedBy, receiptDocId: null });
  return lines;
}

export type StuckTotals = { count: number; amount: number; cash: number };

/** Чеки этой смены, которые не прошли и убраны по PIN (048): из-за них касса покажет излишек. */
export async function getShiftStuck(shiftId: string): Promise<StuckTotals> {
  const { data, error } = await getSupabaseAdmin().from("pos_stuck_sales").select("amount, cash").eq("shift_id", shiftId);
  if (error) throw new Error(`Непрошедшие чеки: ${error.message}`);
  const rows = data ?? [];
  return { count: rows.length, amount: rows.reduce((s, r) => s + num(r.amount), 0), cash: rows.reduce((s, r) => s + num(r.cash), 0) };
}

/** Итоги смены по способам оплаты — для экрана смены и закрытия. */
export async function getShiftTotals(shiftId: string): Promise<{ count: number; total: number; byMethod: { title: string; amount: number }[] }> {
  const { data, error } = await getSupabaseAdmin()
    .from("pos_sales")
    .select("total, pos_payments(amount, pos_payment_methods(title, sort))")
    .eq("shift_id", shiftId)
    .eq("status", "paid")
    // Предоплата, полученная до запуска Учёта, — не выручка этой смены (034).
    .eq("carried_over", false);
  if (error) throw new Error(`Итоги смены: ${error.message}`);

  type Row = { total: number | string; pos_payments: { amount: number | string; pos_payment_methods: { title: string; sort: number } | { title: string; sort: number }[] | null }[] };
  const by = new Map<string, { amount: number; sort: number }>();
  let total = 0;
  for (const s of (data ?? []) as unknown as Row[]) {
    total += num(s.total);
    for (const p of s.pos_payments) {
      const m = one(p.pos_payment_methods);
      const key = m?.title ?? "Другое";
      const cur = by.get(key) ?? { amount: 0, sort: m?.sort ?? 99 };
      cur.amount += num(p.amount);
      by.set(key, cur);
    }
  }
  return {
    count: (data ?? []).length,
    total,
    byMethod: [...by.entries()].sort((a, b) => a[1].sort - b[1].sort).map(([title, v]) => ({ title, amount: v.amount })),
  };
}

// ---------------------------------------------------------------
// Справочники кассы
// ---------------------------------------------------------------

export type PaymentMethodOption = { code: string; title: string; isCash: boolean };
export type CashReasonOption = { id: string; direction: "in" | "out"; title: string; kind: "purchase" | "salary" | "collection" | "other" };
export type PosSettings = { discountLimitPercent: number; compositionRequired: boolean; bonusesEnabled: boolean; bonusPercent: number; bonusMaxPercent: number; bonusesSince: string | null };

export async function listPaymentMethods(): Promise<PaymentMethodOption[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("pos_payment_methods")
    .select("code, title, is_cash")
    .eq("is_active", true)
    .neq("code", CARRY_OVER_METHOD)
    .order("sort");
  if (error) throw new Error(`Способы оплаты: ${error.message}`);
  return (data ?? []).map((m) => ({ code: m.code, title: m.title, isCash: m.is_cash }));
}

export async function listCashReasons(): Promise<CashReasonOption[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("pos_cash_reasons")
    .select("id, direction, title, kind")
    .eq("is_active", true)
    .order("sort");
  if (error) throw new Error(`Причины движения наличных: ${error.message}`);
  return (data ?? []) as CashReasonOption[];
}

export async function getPosSettings(): Promise<PosSettings> {
  const { data, error } = await getSupabaseAdmin()
    .from("pos_settings")
    .select("discount_limit_percent, composition_required, bonuses_enabled, bonus_percent, bonus_max_percent, bonuses_since")
    .eq("id", true)
    .maybeSingle();
  if (error || !data) throw new Error(`Настройки кассы: ${error?.message ?? "нет строки"}`);
  return {
    discountLimitPercent: num(data.discount_limit_percent),
    compositionRequired: data.composition_required,
    bonusesEnabled: data.bonuses_enabled,
    bonusPercent: num(data.bonus_percent),
    bonusMaxPercent: num(data.bonus_max_percent),
    bonusesSince: data.bonuses_since ?? null,
  };
}

// ---------------------------------------------------------------
// Витрина
// ---------------------------------------------------------------

export type VitrineBouquet = {
  id: string;
  title: string;
  price: number;
  photoUrls: string[];
  assembledAt: string;
  assembledBy: string | null;
  /** Сколько календарных дней назад собран (по Симферополю): 0 — сегодня, 1 — вчера. */
  days: number;
  composition: { itemId: string; title: string; qty: number }[];
  /** Только владельцам. */
  cost: number | null;
};

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Simferopol" });

/** Полночь календарного дня по Симферополю — для «какой день на витрине». */
function simferopolDay(d: Date): number {
  return new Date(`${dayFmt.format(d)}T00:00:00Z`).getTime();
}

export async function listVitrine(locationId: string, withCosts: boolean): Promise<VitrineBouquet[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("pos_bouquets")
    .select(
      "id, title, price, photo_urls, assembled_at, cost, hr_employees!pos_bouquets_assembled_by_fkey(short_name), " +
        "pos_bouquet_items(item_id, qty, inv_items(title))"
    )
    .eq("location_id", locationId)
    .eq("status", "vitrine")
    .order("assembled_at");
  if (error) throw new Error(`Витрина: ${error.message}`);

  type Row = {
    id: string;
    title: string;
    price: number | string;
    photo_urls: string[] | null;
    assembled_at: string;
    cost: number | string | null;
    hr_employees: { short_name: string } | { short_name: string }[] | null;
    pos_bouquet_items: { item_id: string; qty: number | string; inv_items: { title: string } | { title: string }[] | null }[];
  };

  const today = simferopolDay(new Date());
  return ((data ?? []) as unknown as Row[]).map((b) => ({
    id: b.id,
    title: b.title,
    price: num(b.price),
    photoUrls: b.photo_urls ?? [],
    assembledAt: b.assembled_at,
    assembledBy: one(b.hr_employees)?.short_name ?? null,
    days: Math.round((today - simferopolDay(new Date(b.assembled_at))) / 86_400_000),
    composition: b.pos_bouquet_items.map((i) => ({ itemId: i.item_id, title: one(i.inv_items)?.title ?? "—", qty: num(i.qty) })),
    cost: withCosts && b.cost !== null ? num(b.cost) : null,
  }));
}

// ---------------------------------------------------------------
// Ассортимент кассы
// ---------------------------------------------------------------

export type KassaItem = {
  id: string;
  title: string;
  groupId: string | null;
  price: number | null;
  qty: number;
  minQty: number | null;
  isTracked: boolean;
  /** Отдельной строкой в чеке, а не в букет: игрушки, шары, открытки, услуги. */
  standalone: boolean;
  oldestDays: number | null;
  freshDays: number | null;
  /** Фото — чтобы находить глазами, а не читать названия. */
  photoUrl: string | null;
  /** Отложено в чеках на любом айпаде (039): ещё в остатке, но уже обещано. */
  held: number;
  /** Стоит в букетах на витрине: со склада уже списано, но в магазине есть. */
  inBouquets: number;
};

export type KassaGroup = { id: string; title: string; icon: string | null; kind: string };

const STANDALONE_KINDS = new Set(["gift", "print", "service", "bouquet"]);

export async function listKassaAssortment(
  locationId: string
): Promise<{ items: KassaItem[]; groups: KassaGroup[]; frequent: string[] }> {
  const admin = getSupabaseAdmin();
  const [items, groups, fresh, freq, held, vitrineStems, recipeItems] = await Promise.all([
    admin
      .from("inv_items")
      .select("id, title, group_id, sale_price, min_qty, is_tracked, fresh_days, photo_url, inv_groups(kind), inv_stock(qty, location_id)")
      .eq("is_active", true)
      .order("title")
      .limit(2000),
    admin.from("inv_groups").select("id, title, icon, kind, sort").eq("is_active", true).order("sort").order("title"),
    admin.from("inv_item_freshness").select("item_id, oldest_batch_days").eq("location_id", locationId),
    // Частые — по продажам за 30 дней в этом месте.
    admin
      .from("inv_document_lines")
      .select("item_id, qty, inv_documents!inner(doc_type, location_id, status, doc_date)")
      .eq("inv_documents.doc_type", "sale")
      .eq("inv_documents.location_id", locationId)
      .eq("inv_documents.status", "posted")
      .gte("inv_documents.doc_date", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .limit(5000),
    // Отложенные чеки за сутки — старше считаются забытыми (так же решает holdCheck).
    admin
      .from("pos_held_checks")
      .select("items")
      .eq("location_id", locationId)
      .gte("updated_at", new Date(Date.now() - 86_400_000).toISOString()),
    admin
      .from("pos_bouquet_items")
      .select("item_id, qty, pos_bouquets!inner(status, location_id)")
      .eq("pos_bouquets.status", "vitrine")
      .eq("pos_bouquets.location_id", locationId),
    admin.from("pos_recipe_items").select("item_id, pos_recipes!inner(is_active)").eq("pos_recipes.is_active", true).limit(5000),
  ]);
  if (items.error) throw new Error(`Ассортимент: ${items.error.message}`);
  if (groups.error) throw new Error(`Группы: ${groups.error.message}`);
  // Без этих чисел плитка показала бы, что всё свободно, — это хуже, чем ошибка.
  if (held.error) throw new Error(`Отложенные чеки: ${held.error.message}`);
  if (vitrineStems.error) throw new Error(`Состав витрины: ${vitrineStems.error.message}`);

  const heldBy = new Map<string, number>();
  for (const row of (held.data ?? []) as { items: { item_id?: string; qty?: number | string }[] | null }[]) {
    for (const l of row.items ?? []) if (l.item_id) heldBy.set(l.item_id, (heldBy.get(l.item_id) ?? 0) + num(l.qty));
  }
  const inVitrine = new Map<string, number>();
  for (const l of (vitrineStems.data ?? []) as { item_id: string; qty: number | string }[]) {
    inVitrine.set(l.item_id, (inVitrine.get(l.item_id) ?? 0) + num(l.qty));
  }

  const freshMap = new Map((fresh.data ?? []).map((f) => [f.item_id as string, f.oldest_batch_days as number]));

  type ItemRow = {
    id: string;
    title: string;
    group_id: string | null;
    sale_price: number | string | null;
    min_qty: number | string | null;
    is_tracked: boolean;
    fresh_days: number | null;
    photo_url: string | null;
    inv_groups: { kind: string } | { kind: string }[] | null;
    inv_stock: { qty: number | string; location_id: string }[] | null;
  };

  const list: KassaItem[] = ((items.data ?? []) as unknown as ItemRow[]).map((r) => {
    const kind = one(r.inv_groups)?.kind ?? "other";
    return {
      id: r.id,
      title: r.title,
      groupId: r.group_id,
      price: r.sale_price === null ? null : num(r.sale_price),
      qty: (r.inv_stock ?? []).filter((s) => s.location_id === locationId).reduce((s, x) => s + num(x.qty), 0),
      minQty: r.min_qty === null ? null : num(r.min_qty),
      isTracked: r.is_tracked,
      standalone: STANDALONE_KINDS.has(kind) || !r.is_tracked,
      oldestDays: freshMap.get(r.id) ?? null,
      freshDays: r.fresh_days,
      photoUrl: r.photo_url,
      held: heldBy.get(r.id) ?? 0,
      inBouquets: inVitrine.get(r.id) ?? 0,
    };
  });

  const counts = new Map<string, number>();
  for (const l of (freq.data ?? []) as { item_id: string; qty: number | string }[]) {
    counts.set(l.item_id, (counts.get(l.item_id) ?? 0) + num(l.qty));
  }
  const frequent = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id]) => id);

  // Пока своих продаж мало, дополняем тем, что чаще всего стоит в рецептах, —
  // иначе в первые дни «Частые» пустовали бы.
  if (frequent.length < 12) {
    const inRecipes = new Map<string, number>();
    for (const l of recipeItems.data ?? []) inRecipes.set(l.item_id, (inRecipes.get(l.item_id) ?? 0) + 1);
    const fill = [...inRecipes.entries()]
      .filter(([id]) => !counts.has(id) && list.some((i) => i.id === id && !i.standalone))
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);
    frequent.push(...fill.slice(0, 12 - frequent.length));
  }

  return {
    items: list,
    groups: (groups.data ?? []).map((g) => ({ id: g.id, title: g.title, icon: g.icon, kind: g.kind })),
    frequent,
  };
}

// ---------------------------------------------------------------
// Клиенты
// ---------------------------------------------------------------

export type CustomerHit = {
  id: string;
  name: string | null;
  phone: string;
  bonusBalance: number;
  lastOrderAt: string | null;
};
