import type { Sales } from "@/lib/uchet/summary";
import { formatMoney } from "@/lib/uchet/format";
import { ui } from "@/components/uchet/ui";

/** Как платили: доля каждого способа в деньгах. */
export function PaymentShares({ payments }: { payments: Sales["payments"] }) {
  return (
    <section className={ui.cardPad}>
      <h2 className={ui.h2}>Как платили</h2>
      {payments.length === 0 ? (
        <p className={`${ui.muted} mt-3`}>Оплат за период нет.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {payments.map((p) => (
            <li key={p.id}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate font-medium text-zinc-900">{p.title}</span>
                <span className="shrink-0 tabular-nums text-zinc-800">
                  {formatMoney(p.amount)} <span className="text-zinc-500">· {p.share.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%</span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-zinc-100">
                <div className="h-2 rounded-full bg-lavender-600" style={{ width: `${Math.max(1, Math.min(100, p.share))}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
