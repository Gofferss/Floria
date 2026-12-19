"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOrderAddress } from "@/lib/actions/orders";

/**
 * «Адрес неизвестен» — клиент отметил это в заказе. Студия звонит
 * получателю и вписывает адрес сюда. Используется в админке и в учёте.
 */
export function SetOrderAddress({ orderId, recipientPhone, anonymous }: { orderId: string; recipientPhone: string | null; anonymous: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [address, setAddress] = useState("");
  const [apartment, setApartment] = useState("");
  const [error, setError] = useState<string | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await setOrderAddress(orderId, address, apartment);
      if (!result.success) return setError(result.error);
      router.refresh();
    });
  }

  const field = "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-lavender-500";
  return (
    <form onSubmit={save} className="mt-2 rounded-2xl border border-amber-200 bg-amber-50 p-3">
      <p className="text-sm text-zinc-800">
        <b>Адрес неизвестен.</b> Позвоните получателю
        {recipientPhone && (
          <>
            {" "}
            <a href={`tel:${recipientPhone}`} className="font-semibold underline underline-offset-2">
              {recipientPhone}
            </a>
          </>
        )}{" "}
        и впишите, куда везти.{anonymous && " Букет анонимный: не говорите, от кого он."}
      </p>
      <div className="mt-2 grid grid-cols-[1fr_5rem] gap-2">
        <input aria-label="Улица и дом" placeholder="Улица, дом" value={address} onChange={(e) => setAddress(e.target.value)} className={field} />
        <input aria-label="Квартира" placeholder="Кв." value={apartment} onChange={(e) => setApartment(e.target.value)} className={field} />
      </div>
      <button
        type="submit"
        disabled={pending || !address.trim()}
        className="mt-2 rounded-full bg-lavender-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-lavender-700 disabled:opacity-60"
      >
        {pending ? "Сохраняем…" : "Сохранить адрес"}
      </button>
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
    </form>
  );
}
