"use client";

import { useEffect } from "react";
import { CONTACTS } from "@/lib/contacts";

/** Страница сломалась: по-русски, с повтором и телефоном, а не английская заглушка. */
export default function SiteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-24 text-center sm:px-6">
      <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">Страница не открылась</h1>
      <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
        Это наша ошибка. Попробуйте ещё раз или позвоните — примем заказ по телефону:{" "}
        <a href={`tel:${CONTACTS.phoneHref}`} className="text-gold-700 hover:underline">
          {CONTACTS.phone}
        </a>
      </p>
      <button
        type="button"
        onClick={reset}
        className="mt-8 inline-flex items-center rounded-full bg-gold-500 px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide text-white transition hover:bg-gold-600"
      >
        Попробовать ещё раз
      </button>
    </div>
  );
}
