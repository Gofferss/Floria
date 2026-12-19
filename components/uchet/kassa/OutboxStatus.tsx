"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { recordSale, stuckSaleApprovers, writeOffStuckSale } from "@/lib/uchet/pos-actions";
import { formatMoney } from "@/lib/uchet/format";
import { ui } from "@/components/uchet/ui";
import { useToast } from "@/components/uchet/Toast";
import { CloseButton, Dialog, Panel } from "@/components/uchet/Overlay";
import { ApproverPin } from "@/components/uchet/ApproverPin";
import { SERVER_FAILURE, classifyFailure, offlineInput, readOutbox, removePending, setPendingError, useOutbox, type Pending } from "./outbox";

const RETRY_MS = 20_000;
const timeFmt = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Simferopol" });

// Одна отправка за раз на всю страницу: значок может смонтироваться
// дважды (разные раскладки), а чек не должен уходить параллельно сам с собой.
let flushing: Promise<void> | null = null;

/**
 * Значок в шапке учёта: «N продаж ждут отправки». Пока такие есть,
 * досылает их сам — при открытии, при появлении связи и раз в 20 секунд.
 * Продажа, которую сервер отклонил по делу (букет уже продан, способ оплаты
 * выключен), сама не повторяется: её видно в панели с причиной. Убрать её
 * можно только по PIN — и запись о ней остаётся у владельца.
 */
export function OutboxStatus() {
  const router = useRouter();
  const toast = useToast();
  const pending = useOutbox();
  const [stale, setStale] = useState(false);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Pending | null>(null);
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);

  const flush = useCallback(async () => {
    if (flushing) return flushing;
    const run = (async () => {
      const queue = readOutbox().filter((p) => !p.error);
      if (!queue.length) return;
      setSending(true);
      let sent = 0;
      for (const p of queue) {
        try {
          const r = await recordSale(offlineInput(p));
          if (r.success) {
            removePending(p.id);
            sent += 1;
          } else {
            setPendingError(p.id, r.error);
          }
        } catch (e) {
          const why = classifyFailure(e);
          if (why === "stale") setStale(true);
          // Ответил ошибкой сам сервер — эта продажа ждёт «Повторить»,
          // иначе с истёкшим входом она бы молча висела «в очереди».
          if (why === "server") setPendingError(p.id, SERVER_FAILURE);
          break; // остальные — в следующий раз
        }
      }
      if (mounted.current) setSending(false);
      if (sent) {
        toast({ tone: "ok", text: sent === 1 ? "Продажа без связи отправлена" : `Отправлено продаж без связи: ${sent}` });
        router.refresh();
      }
    })();
    flushing = run.finally(() => {
      flushing = null;
    });
    return flushing;
  }, [router, toast]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const waiting = pending.filter((p) => !p.error).length;
  const failed = pending.length - waiting;

  useEffect(() => {
    if (!waiting) return;
    flush();
    const onOnline = () => flush();
    window.addEventListener("online", onOnline);
    const id = window.setInterval(() => flush(), RETRY_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearInterval(id);
    };
  }, [waiting, flush]);

  // Очередь опустела — панель закрываем, иначе она сама всплыла бы при
  // следующей продаже без связи.
  const empty = !pending.length && !stale;
  useEffect(() => {
    if (empty) setOpen(false);
  }, [empty]);

  if (empty) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`rounded-full px-3 py-1 text-xs font-semibold ${failed || stale ? "bg-red-50 text-red-800" : "bg-amber-100 text-amber-900"}`}
        title="Продажи, сохранённые на айпаде без связи"
      >
        {stale ? "Обновите страницу" : failed ? `Не прошло: ${failed}` : sending ? "Отправляем…" : `Ждут отправки: ${waiting}`}
      </button>
      {removing ? (
        <RemoveDialog sale={removing} onClose={() => setRemoving(null)} />
      ) : (
        open && <OutboxPanel pending={pending} stale={stale} sending={sending} onRetry={flush} onRemove={setRemoving} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function OutboxPanel({
  pending,
  stale,
  sending,
  onRetry,
  onRemove,
  onClose,
}: {
  pending: Pending[];
  stale: boolean;
  sending: boolean;
  onRetry: () => void;
  onRemove: (sale: Pending) => void;
  onClose: () => void;
}) {
  return (
    <Panel label="Продажи без связи" onClose={onClose}>
      <div className="flex items-start justify-between gap-3 border-b border-zinc-200 p-5">
        <div>
          <h2 className="font-display text-lg font-semibold">Продажи без связи</h2>
          <p className="mt-0.5 text-sm text-zinc-500">Сохранены на этом айпаде. Пока они здесь, не очищайте браузер и не закрывайте смену.</p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div className="space-y-3 p-5">
        {stale && (
          <div className="rounded-xl bg-red-50 p-4 text-sm text-red-900">
            <p className="font-semibold">Вышла новая версия учёта.</p>
            <p className="mt-1">Обновите страницу — продажи не потеряются и уйдут сами.</p>
            <button type="button" onClick={() => window.location.reload()} className={`${ui.btnPrimary} mt-3 w-full`}>
              Обновить страницу
            </button>
          </div>
        )}
        {pending.length === 0 && <p className={ui.muted}>Всё отправлено.</p>}
        <ul className="space-y-2">
          {pending.map((p) => (
            <li key={p.id} className={`rounded-xl p-4 ring-1 ring-inset ${p.error ? "bg-red-50 ring-red-200" : "ring-zinc-200"}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold tabular-nums">{formatMoney(p.amount)}</span>
                <span className="text-sm text-zinc-500">
                  в {timeFmt.format(new Date(p.savedAt))}
                  {p.sellerName ? ` · ${p.sellerName}` : ""}
                </span>
              </div>
              <p className="text-sm text-zinc-600">{p.title || `Позиций в чеке: ${p.input.lines.length}`}</p>
              {p.error ? (
                <>
                  <p className="mt-1 text-sm text-red-800">Не прошло: {p.error}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingError(p.id, null);
                        onRetry();
                      }}
                      className={`${ui.btnSecondary} min-h-[38px] px-4`}
                    >
                      Повторить
                    </button>
                    <button type="button" onClick={() => onRemove(p)} className={`${ui.btnGhost} min-h-[38px]`}>
                      Убрать по PIN
                    </button>
                  </div>
                </>
              ) : (
                <p className="mt-1 text-sm text-amber-800">Ждёт связи</p>
              )}
            </li>
          ))}
        </ul>
        {pending.some((p) => !p.error) && (
          <button type="button" disabled={sending} onClick={onRetry} className={`${ui.btnPrimary} w-full`}>
            {sending ? "Отправляем…" : "Отправить сейчас"}
          </button>
        )}
      </div>
    </Panel>
  );
}

/**
 * Убрать чек, который не проходит. Без этого смену было бы не закрыть, а
 * кнопка «Убрать» без спроса стирала бы продажу насовсем. Запись остаётся
 * на сервере: владелец видит её в «Деньгах».
 */
function RemoveDialog({ sale, onClose }: { sale: Pending; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [access, setAccess] = useState<Awaited<ReturnType<typeof stuckSaleApprovers>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    stuckSaleApprovers().then(
      (a) => !cancelled && setAccess(a),
      () => !cancelled && setError("Сервер не ответил. Проверьте связь или войдите заново — чек останется на айпаде.")
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function remove(approverId: string | null, pin: string): Promise<string | null> {
    const result = await writeOffStuckSale({
      sale: offlineInput(sale),
      amount: sale.amount,
      title: sale.title || `Позиций в чеке: ${sale.input.lines.length}`,
      reason: sale.error ?? "",
      approverId,
      pin,
    });
    if (!result.success) return result.error;
    removePending(sale.id);
    toast({
      tone: "ok",
      text: result.data.recorded ? "Этот чек уже был проведён — всё в порядке" : `Чек на ${formatMoney(sale.amount)} убран. Запись — у владельца в «Деньгах»`,
    });
    onClose();
    router.refresh();
    return null;
  }

  async function removeSelf() {
    setBusy(true);
    const problem = await remove(null, "").catch(() => "Нет связи — чек остался на айпаде");
    setBusy(false);
    setError(problem);
  }

  return (
    <Dialog label="Убрать чек" onClose={onClose}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Убрать чек на {formatMoney(sale.amount)}</h2>
          <p className="mt-0.5 text-sm text-zinc-500">
            {timeFmt.format(new Date(sale.savedAt))}
            {sale.sellerName ? ` · ${sale.sellerName}` : ""}
          </p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      {sale.title && <p className="mt-3 text-sm text-zinc-800">{sale.title}</p>}
      <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
        В выручку и зарплату чек не войдёт. Если покупатель заплатил, пробейте продажу заново.
      </p>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      {!access && !error && <p className="mt-4 text-sm text-zinc-500">Загружаем…</p>}
      {access?.self && (
        <button type="button" disabled={busy} onClick={removeSelf} className={`${ui.btnDanger} mt-4 min-h-[52px] w-full`}>
          {busy ? "Убираем…" : "Убрать чек"}
        </button>
      )}
      {access && !access.self && <ApproverPin approvers={access.approvers} onSubmit={remove} />}
    </Dialog>
  );
}
