import { getSupabaseAdmin } from "@/lib/supabase";
import { dayStart, studioDate } from "@/lib/uchet/order-queries";
import { getDefaultLocation } from "@/lib/uchet/queries";
import { addDays, daysIn, monthEnd, prevMonth, studioDay } from "@/lib/uchet/days";

// ================================================================
// «Сводка» для владельцев: деньги за период.
//
// Откуда цифры:
//   * Учёт — чеки настоящих точек. «Тренировка» не считается: это пробы.
//   * Сайт — оплаченные заказы. В чеки Учёта они не попадают, так что
//     дважды ничего не складывается.
//
// Если база не ответила, страница честно говорит «не загрузилось», а не
// показывает нули: ноль в сводке владелец прочтёт как «ничего не продали».
// ================================================================

const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

export const monthTitle = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month;

// ---------------------------------------------------------------
// Период
// ---------------------------------------------------------------

export type PeriodKey = "today" | "week" | "month" | "prev" | "year" | "m";
export type Period = { key: PeriodKey; from: string; to: string; title: string; month: string | null };

/** ?p=today|week|month|prev|year или ?m=2026-05 (месяц целиком). */
export function resolvePeriod(params: { p?: string; m?: string }): Period {
  const today = studioDate(0);
  const thisMonth = today.slice(0, 7);

  if (params.m && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.m) && params.m <= thisMonth) {
    const to = params.m === thisMonth ? today : monthEnd(params.m);
    return { key: "m", from: `${params.m}-01`, to, title: `${monthTitle(params.m)} ${params.m.slice(0, 4)}`, month: params.m };
  }
  switch (params.p) {
    case "today":
      return { key: "today", from: today, to: today, title: "Сегодня", month: null };
    case "week":
      return { key: "week", from: addDays(today, -6), to: today, title: "7 дней", month: null };
    case "prev": {
      const m = prevMonth(thisMonth);
      return { key: "prev", from: `${m}-01`, to: monthEnd(m), title: monthTitle(m), month: m };
    }
    case "year":
      return { key: "year", from: `${today.slice(0, 4)}-01-01`, to: today, title: "С начала года", month: null };
    default:
      return { key: "month", from: `${thisMonth}-01`, to: today, title: monthTitle(thisMonth), month: thisMonth };
  }
}

// ---------------------------------------------------------------
// Что получает страница
// ---------------------------------------------------------------

export type SeriesPoint = { date: string; revenue: number };

/** Магазин и сайт вместе. «Кто продавал» — только магазин: у заказа сайта продавца нет. */
export type Sales = {
  revenue: number;
  checks: number;
  avgCheck: number;
  /** Изменение к прошлому периоду той же длины, в процентах. null — не с чем сравнить. */
  change: { revenue: number | null; checks: number | null; avgCheck: number | null };
  series: { step: "day" | "month"; points: SeriesPoint[] };
  payments: { id: string; title: string; amount: number; share: number }[];
  workers: { name: string; amount: number; avgCheck: number; share: number }[];
};

export type Summary = {
  period: Period;
  today: string;
  sales: Sales | { error: string };
  /** Сколько из этого пришло с сайта. */
  site: { count: number; amount: number };
  /** Чеки без связи, которые сервер не принял (048): в выручку не вошли. null — узнать не удалось. */
  stuck: { count: number; amount: number } | null;
  /** Учёт запущен: основное место не «Тренировка». До запуска чеков магазина тут нет. */
  launched: boolean;
};

export const isFailed = (s: Summary["sales"]): s is { error: string } => "error" in s;

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// ---------------------------------------------------------------
// Учёт
// ---------------------------------------------------------------

export async function realLocationIds(): Promise<string[]> {
  const { data, error } = await getSupabaseAdmin().from("inv_locations").select("id").eq("is_training", false).eq("is_active", true);
  if (error) throw new Error(`Места: ${error.message}`);
  return (data ?? []).map((l) => l.id);
}

/** PostgREST отдаёт не больше 1000 строк за раз — дочитываем страницами. */
export async function allRows<T>(query: (fromRow: number, toRow: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < 100; page++) {
    const { data, error } = await query(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

type SaleRow = {
  total: number | string;
  created_at: string;
  hr_employees: { short_name: string } | { short_name: string }[] | null;
  pos_payments: { method: string; amount: number | string; pos_payment_methods: { title: string } | { title: string }[] | null }[];
};

const first = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);

async function paidSales(from: string, to: string, locations: string[]): Promise<SaleRow[]> {
  if (!locations.length) return [];
  return allRows<SaleRow>((a, b) =>
    getSupabaseAdmin()
      .from("pos_sales")
      .select("total, created_at, hr_employees!pos_sales_employee_id_fkey(short_name), pos_payments(method, amount, pos_payment_methods(title))")
      .in("location_id", locations)
      .eq("status", "paid")
      .eq("carried_over", false)
      .gte("created_at", dayStart(from))
      .lt("created_at", dayStart(addDays(to, 1)))
      .order("created_at")
      .range(a, b)
  );
}

/** На сколько процентов стало больше; прошлый период пустой — сравнивать не с чем. */
const change = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

async function loadSales(from: string, to: string, locations: string[], site: SitePaid): Promise<Sales> {
  const length = daysIn(from, to);
  const prev = { from: addDays(from, -length), to: addDays(from, -1) };
  const [sales, before, siteBefore] = await Promise.all([
    paidSales(from, to, locations),
    paidSales(prev.from, prev.to, locations),
    sitePaid(prev.from, prev.to),
  ]);

  const byDay = new Map(site.byDay);
  const byMethod = new Map<string, { title: string; amount: number }>();
  if (site.amount > 0) byMethod.set("site", { title: "Заказы сайта", amount: site.amount });
  const byWorker = new Map<string, { amount: number; checks: number }>();
  let shop = 0;
  for (const s of sales) {
    const total = num(s.total);
    shop += total;
    const day = studioDay(s.created_at);
    byDay.set(day, (byDay.get(day) ?? 0) + total);
    const who = first(s.hr_employees)?.short_name ?? "Без отметки";
    const w = byWorker.get(who) ?? { amount: 0, checks: 0 };
    byWorker.set(who, { amount: w.amount + total, checks: w.checks + 1 });
    for (const p of s.pos_payments) {
      const m = byMethod.get(p.method) ?? { title: first(p.pos_payment_methods)?.title ?? p.method, amount: 0 };
      byMethod.set(p.method, { ...m, amount: m.amount + num(p.amount) });
    }
  }

  const days: SeriesPoint[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, revenue: byDay.get(d) ?? 0 });
  const step = length > 62 ? "month" : "day";
  const share = (amount: number) => (shop > 0 ? Math.round((amount / shop) * 10_000) / 100 : 0);
  const paid = [...byMethod.values()].reduce((sum, m) => sum + m.amount, 0);

  const revenue = shop + site.amount;
  const checks = sales.length + site.count;
  const avgCheck = checks ? revenue / checks : 0;
  const revenueBefore = before.reduce((sum, s) => sum + num(s.total), 0) + siteBefore.amount;
  const checksBefore = before.length + siteBefore.count;

  return {
    revenue,
    checks,
    avgCheck,
    change: {
      revenue: change(revenue, revenueBefore),
      checks: change(checks, checksBefore),
      avgCheck: change(avgCheck, checksBefore ? revenueBefore / checksBefore : 0),
    },
    series: { step, points: step === "month" ? toMonths(days) : days },
    payments: [...byMethod.entries()]
      .map(([id, m]) => ({ id, title: m.title, amount: m.amount, share: paid > 0 ? Math.round((m.amount / paid) * 10_000) / 100 : 0 }))
      .sort((a, b) => b.amount - a.amount),
    workers: [...byWorker.entries()]
      .map(([name, w]) => ({ name, amount: w.amount, avgCheck: w.amount / w.checks, share: share(w.amount) }))
      .sort((a, b) => b.amount - a.amount),
  };
}

function toMonths(points: SeriesPoint[]): SeriesPoint[] {
  const out = new Map<string, SeriesPoint>();
  for (const p of points) {
    const key = `${p.date.slice(0, 7)}-01`;
    out.set(key, { date: key, revenue: (out.get(key)?.revenue ?? 0) + p.revenue });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------
// Сайт
// ---------------------------------------------------------------

type SitePaid = { count: number; amount: number; byDay: Map<string, number> };

async function sitePaid(from: string, to: string): Promise<SitePaid> {
  const list = await allRows<{ total_amount: number | string; paid_at: string }>((a, b) =>
    getSupabaseAdmin()
      .from("orders")
      .select("total_amount, paid_at")
      .eq("payment_status", "paid")
      .gte("paid_at", dayStart(from))
      .lt("paid_at", dayStart(addDays(to, 1)))
      .range(a, b)
  );
  const byDay = new Map<string, number>();
  let amount = 0;
  for (const o of list) {
    const day = studioDay(o.paid_at);
    amount += num(o.total_amount);
    byDay.set(day, (byDay.get(day) ?? 0) + num(o.total_amount));
  }
  return { count: list.length, amount, byDay };
}

// ---------------------------------------------------------------
// Всё вместе
// ---------------------------------------------------------------

async function stuckSales(from: string, to: string, locations: string[]): Promise<{ count: number; amount: number }> {
  if (!locations.length) return { count: 0, amount: 0 };
  const { data, error } = await getSupabaseAdmin()
    .from("pos_stuck_sales")
    .select("amount")
    .in("location_id", locations)
    .gte("sold_at", dayStart(from))
    .lt("sold_at", dayStart(addDays(to, 1)));
  if (error) throw new Error(error.message);
  return { count: (data ?? []).length, amount: (data ?? []).reduce((s, x) => s + num(x.amount), 0) };
}

export async function loadSummary(period: Period): Promise<Summary> {
  // Настоящее место «Магазин» есть с самого начала, просто до запуска
  // основное — «Тренировка». Запущен учёт = основное место не тренировочное.
  const [locations, main, site] = await Promise.all([realLocationIds(), getDefaultLocation(), sitePaid(period.from, period.to)]);
  const [sales, stuck] = await Promise.all([
    loadSales(period.from, period.to, locations, site).catch((e: unknown) => {
      const error = e instanceof Error ? e.message : String(e);
      console.error(`[svodka] ${period.from}…${period.to}:`, error);
      return { error };
    }),
    stuckSales(period.from, period.to, locations).catch((e: unknown) => {
      console.error("[svodka] непрошедшие чеки:", e instanceof Error ? e.message : e);
      return null;
    }),
  ]);
  return { period, today: studioDate(0), sales, stuck, site: { count: site.count, amount: site.amount }, launched: !main.isTraining };
}
