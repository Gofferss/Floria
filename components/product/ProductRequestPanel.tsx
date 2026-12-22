"use client";

import { useState } from "react";
import { ContactForm } from "@/components/info/ContactForm";
import { PhoneIcon, TelegramIcon } from "@/components/ui/Icons";
import { trackEvent } from "@/lib/analytics/track";
import { CONTACTS } from "@/lib/contacts";
import { orderTitle } from "@/lib/product-title";
import type { Product } from "@/lib/products";

/**
 * Вместо корзины у букетов с ценой по запросу: свадебные, оформление стола.
 * Заявка приходит сотрудникам туда же, куда вопросы со страницы контактов.
 */
export function ProductRequestPanel({ product }: { product: Product }) {
  const [formOpen, setFormOpen] = useState(false);

  function openForm() {
    trackEvent("button_click", `Узнать цену: ${product.name}`);
    setFormOpen(true);
  }

  return (
    <div>
      <p className="font-display text-3xl font-bold text-ink">Цена по запросу</p>
      <p className="mt-3 font-body text-sm leading-relaxed text-ink/70">
        Собираем под заказ. Цена зависит от размера, сезона и цветов, которые вы выберете. Напишите дату и пожелания —
        рассчитаем и ответим.
      </p>

      {formOpen ? (
        <div className="mt-6">
          <ContactForm
            title="Узнать цену"
            text="Оставьте номер — перезвоним, уточним детали и назовём цену."
            initialMessage={`Сколько стоит: ${orderTitle(product)}?\nДата: `}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={openForm}
          className="mt-6 flex w-full items-center justify-center rounded-full bg-gold-500 px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide text-white shadow-sm transition hover:bg-gold-600"
        >
          Узнать цену
        </button>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 font-display text-sm font-medium text-ink/70">
        <a href={`tel:${CONTACTS.phoneHref}`} className="inline-flex items-center gap-2 transition hover:text-gold-600">
          <PhoneIcon className="h-4 w-4" />
          {CONTACTS.phone}
        </a>
        <a
          href={CONTACTS.telegramChat}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 transition hover:text-gold-600"
        >
          <TelegramIcon className="h-4 w-4" />
          Написать в Telegram
        </a>
      </div>

      <p className="mt-4 font-body text-xs text-ink/50">
        Цветы закупаем специально для вас, поэтому лучше написать заранее. Оттенок и состав можно изменить.
      </p>
    </div>
  );
}
