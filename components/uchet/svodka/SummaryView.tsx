import Link from "next/link";
import { isFailed, monthTitle, type Sales, type Summary } from "@/lib/uchet/summary";
import { formatMoney } from "@/lib/uchet/format";
import { ui } from "@/components/uchet/ui";
import { fmtPct, fmtRange } from "./fmt";
import { PeriodBar } from "./PeriodBar";
import { RevenueChart } from "./RevenueChart";
import { PaymentShares } from "./PaymentShares";

function Change({ value, against }: { value: number | null; against: string }) {
  if (!value) return null;
  const up = value > 0;
  return (
    <p className={`mt-1 text-sm font-medium tabular-nums ${up ? "text-emerald-700" : "text-red-700"}`} title={`Изменение ${against}`}>
      <span aria-hidden>{up ? "▲" : "▼"}</span> {fmtPct(value)} <span className="font-normal text-zinc-500">{against}</span>
    </p>
  );
}

function Kpi({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className={`${ui.card} p-4 sm:p-6`}>
      <p className={ui.label}>{label}</p>
      <p className="mt-1 whitespace-nowrap font-display text-[19px] font-bold tabular-nums text-zinc-900 sm:text-[28px]">{value}</p>
      {children}
    </div>
  );
}

/**
 * Сводка для владельцев: три главные цифры за период, выручка по дням,
 * как платили и кто продавал. Магазин и сайт — вместе, сколько пришло с
 * сайта — подписано.
 */
export function SummaryView({ summary }: { summary: Summary }) {
  const { period, today, sales, site, stuck, launched } = summary;

  const thisMonth = today.slice(0, 7);
  const prev = Number(thisMonth.slice(5, 7)) === 1 ? `${Number(thisMonth.slice(0, 4)) - 1}-12` : `${thisMonth.slice(0, 4)}-${String(Number(thisMonth.slice(5, 7)) - 1).padStart(2, "0")}`;
  const chips = [
    { key: "today", href: "/uchet/svodka?p=today", label: "Сегодня" },
    { key: "week", href: "/uchet/svodka?p=week", label: "7 дней" },
    { key: "month", href: "/uchet/svodka", label: monthTitle(thisMonth) },
    { key: "prev", href: "/uchet/svodka?p=prev", label: monthTitle(prev) },
    { key: "year", href: "/uchet/svodka?p=year", label: "С начала года" },
  ];

  return (
    <div className={`${ui.page} space-y-5`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={ui.h1}>Сводка</h1>
          <p className={ui.muted}>{fmtRange(period.from, period.to, today)} · магазин и сайт</p>
        </div>
        <PeriodBar period={period} chips={chips} today={today} />
      </div>

      {!launched && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-sm text-amber-900">
          <b>Учёт ещё не запущен.</b> Продажи магазина появятся здесь после запуска, пока видны только оплаченные заказы сайта.
        </p>
      )}

      {stuck !== null && stuck.count > 0 && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-sm text-amber-900">
          <b>
            Не прошло чеков: {stuck.count} на {formatMoney(stuck.amount)}.
          </b>{" "}
          В выручку они не вошли.{" "}
          <Link href={`/uchet/dengi?m=${period.to.slice(0, 7)}`} className="font-semibold underline underline-offset-2">
            Что за чеки
          </Link>
        </p>
      )}
      {stuck === null && <p className="rounded-2xl border border-red-200 bg-red-50 px-5 py-3.5 text-sm text-red-900">Не удалось узнать, все ли чеки прошли. Обновите страницу через минуту.</p>}

      {isFailed(sales) ? (
        <section className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-900">
          <p className="font-semibold">Чеки магазина за {fmtRange(period.from, period.to, today)} не загрузились.</p>
          <p className="mt-1 text-sm">Это не ноль продаж. Обновите страницу через минуту; если повторится — напишите, текст ошибки ниже.</p>
          <p className="mt-2 break-all text-xs text-red-800/80">{sales.error.slice(0, 300)}</p>
        </section>
      ) : (
        <Figures sales={sales} site={site} today={today} against={period.key === "today" ? "к вчера" : "к прошлому периоду"} />
      )}

      <p className="text-sm leading-relaxed text-zinc-500">
        Магазин и сайт считаются вместе. Списания смотрите в «Складе», в документах списания.
      </p>
    </div>
  );
}

function Figures({ sales, site, today, against }: { sales: Sales; site: Summary["site"]; today: string; against: string }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi label="Выручка" value={formatMoney(Math.round(sales.revenue))}>
          <Change value={sales.change.revenue} against={against} />
          {site.amount > 0 && <p className="mt-1 text-xs text-zinc-500">в т.ч. сайт {formatMoney(Math.round(site.amount))}</p>}
        </Kpi>
        <Kpi label="Чеков" value={sales.checks.toLocaleString("ru-RU")}>
          <Change value={sales.change.checks} against={against} />
        </Kpi>
        <Kpi label="Средний чек" value={formatMoney(Math.round(sales.avgCheck))}>
          <Change value={sales.change.avgCheck} against={against} />
        </Kpi>
      </div>

      {sales.series.points.length >= 2 && <RevenueChart points={sales.series.points} step={sales.series.step} today={today} />}

      <div className="grid gap-5 lg:grid-cols-2">
        <PaymentShares payments={sales.payments} />
        <Workers workers={sales.workers} />
      </div>
    </>
  );
}

function Workers({ workers }: { workers: Sales["workers"] }) {
  return (
    <section className={ui.cardPad}>
      <h2 className={ui.h2}>Кто продавал</h2>
      {workers.length === 0 ? (
        <p className={`${ui.muted} mt-3`}>Продаж за период нет.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {workers.map((w) => (
            <li key={w.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium text-zinc-900">{w.name}</span>
                <span className="shrink-0 tabular-nums text-zinc-800">
                  {formatMoney(Math.round(w.amount))} <span className="text-zinc-500">· {w.share.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%</span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-zinc-100">
                <div className="h-2 rounded-full bg-lavender-600" style={{ width: `${Math.max(1, Math.min(100, w.share))}%` }} />
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">средний чек {formatMoney(Math.round(w.avgCheck))}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
