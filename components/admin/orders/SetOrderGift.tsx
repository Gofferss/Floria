"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setOrderGift } from "@/lib/actions/orders";
import { CARD_TEXT_MAX } from "@/lib/card-message";

/**
 * Заказ из Яндекса: кому букет, что в открытке и называть ли отправителя, там
 * не спрашивают. Флорист узнаёт по телефону и вписывает сюда — иначе курьер
 * позвонит покупателю, а не получателю. Используется в админке и в учёте.
 */
export function SetOrderGift({
  orderId,
  name: savedName,
  phone: savedPhone,
  cardText: savedCard,
  anonymous: savedAnonymous,
}: {
  orderId: string;
  name: string;
  phone: string;
  cardText: string | null;
  anonymous: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(savedName);
  const [phone, setPhone] = useState(savedPhone);
  const [card, setCard] = useState(savedCard ?? "");
  const [anonymous, setAnonymous] = useState(savedAnonymous);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const result = await setOrderGift(orderId, { name, phone, cardText: card, anonymous });
      setMessage(result.success ? { ok: true, text: "Сохранено" } : { ok: false, text: result.error });
      if (result.success) router.refresh();
    });
  }

  const field = "w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-lavender-500";
  return (
    <form onSubmit={save} className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm text-zinc-800">
        <b>Заказ из Яндекса.</b> Позвоните покупателю до сборки: кому букет, что написать в открытке, называть ли отправителя.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <input aria-label="Имя получателя" placeholder="Имя получателя" value={name} onChange={(e) => setName(e.target.value)} className={field} />
        <input aria-label="Телефон получателя" placeholder="Телефон получателя" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={field} />
      </div>
      <textarea
        aria-label="Текст открытки"
        placeholder="Текст открытки, если нужна"
        rows={2}
        maxLength={CARD_TEXT_MAX}
        value={card}
        onChange={(e) => setCard(e.target.value)}
        className={`${field} mt-2`}
      />
      <label className="mt-1 flex items-center gap-2 text-sm text-zinc-800">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
        Не называть отправителя
      </label>
      <button
        type="submit"
        disabled={pending || !name.trim() || !phone.trim()}
        className="mt-3 rounded-full bg-lavender-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-lavender-700 disabled:opacity-60"
      >
        {pending ? "Сохраняем…" : "Сохранить"}
      </button>
      {message && (
        <p role="status" className={`mt-1 text-sm ${message.ok ? "text-emerald-800" : "text-red-700"}`}>
          {message.text}
        </p>
      )}
    </form>
  );
}
