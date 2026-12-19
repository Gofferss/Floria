"use client";

import { useEffect, useState } from "react";
import type { PickableEmployee } from "@/lib/uchet/people";
import { ui } from "@/components/uchet/ui";
import { NumPad, PinDots } from "@/components/uchet/NumPad";

const PIN_LENGTH = 4;

/**
 * Подтверждение чужим PIN: выбрать, кто подтверждает, и набрать четыре
 * цифры. Отправляется само на последней. Одно на всё, что флорист не может
 * решить сам: скидку сверх лимита и чек, который не прошёл.
 */
export function ApproverPin({
  approvers,
  onSubmit,
}: {
  approvers: PickableEmployee[];
  /** Возвращает, что не так, или null, если всё получилось. */
  onSubmit: (approverId: string, pin: string) => Promise<string | null>;
}) {
  const [approver, setApprover] = useState<string | null>(approvers.length === 1 ? approvers[0].id : null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (pin.length !== PIN_LENGTH || !approver) return;
    let cancelled = false;
    setBusy(true);
    setError(null);
    onSubmit(approver, pin)
      .catch(() => "Нет связи — подтвердить можно, когда она вернётся")
      .then((problem) => {
        if (cancelled) return;
        setBusy(false);
        setPin("");
        setError(problem);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  if (approvers.length === 0) {
    return (
      <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
        Подтвердить пока некому: владелец отмечает таких людей в «Сотрудниках» и задаёт им PIN.
      </p>
    );
  }

  return (
    <div className="mt-4">
      <p className="mb-2 text-sm text-zinc-600">Кто подтверждает</p>
      <div className="flex flex-wrap gap-2">
        {approvers.map((a) => (
          <button
            key={a.id}
            type="button"
            disabled={busy}
            onClick={() => {
              setApprover(a.id);
              setPin("");
              setError(null);
            }}
            aria-pressed={approver === a.id}
            className={`${ui.chip} ${approver === a.id ? "bg-lavender-600 text-white" : ui.chipOff}`}
          >
            {a.shortName}
          </button>
        ))}
      </div>
      {approver && (
        <div className="mt-4">
          <PinDots length={PIN_LENGTH} filled={pin.length} />
          <p className="mt-2 min-h-[1.25rem] text-center text-sm text-red-600" role="alert">
            {busy ? <span className="text-zinc-500">Проверяем…</span> : error}
          </p>
          <NumPad value={pin} onChange={(v) => !busy && setPin(v)} maxLength={PIN_LENGTH} pin />
        </div>
      )}
    </div>
  );
}
