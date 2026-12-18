"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setProductAvailability } from "@/lib/actions/catalog";
import type { AvailabilityMode } from "@/lib/products";

const OPTIONS: { mode: AvailabilityMode; label: string }[] = [
  { mode: "in_stock", label: "В наличии" },
  { mode: "made_to_order", label: "Под заказ" },
];

/**
 * Наличие прямо в списке. Две кнопки рядом, а не одна «переключить»: видно и
 * нынешнее состояние, и то, куда нажимать, а случайное касание активной
 * ничего не меняет.
 */
export function AvailabilityToggle({ productId, productName, mode }: { productId: string; productName: string; mode: AvailabilityMode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Кнопка перекрашивается сразу, не дожидаясь сервера. Как только список
  // пришёл с новым наличием, снова верим ему, а не своему нажатию.
  const [chosen, setChosen] = useState<AvailabilityMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = chosen ?? mode;

  useEffect(() => setChosen(null), [mode]);

  function choose(next: AvailabilityMode) {
    if (next === shown || isPending) return;
    setError(null);
    setChosen(next);
    startTransition(async () => {
      const result = await setProductAvailability(productId, next).catch(() => ({
        success: false as const,
        error: "Нет связи — не сохранено",
      }));
      if (!result.success) {
        setChosen(null);
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div>
      <div role="group" aria-label={`Наличие: ${productName}`} className="inline-flex rounded-full bg-lavender-100 p-0.5">
        {OPTIONS.map((o) => {
          const on = shown === o.mode;
          return (
            <button
              key={o.mode}
              type="button"
              aria-pressed={on}
              onClick={() => choose(o.mode)}
              className={`min-h-[36px] whitespace-nowrap rounded-full px-3 font-body text-xs font-medium transition ${
                on
                  ? o.mode === "in_stock"
                    ? "bg-green-600 text-white shadow-sm"
                    : "bg-gold-500 text-white shadow-sm"
                  : "text-ink/55 hover:text-ink"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-1 font-body text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
