import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Страница не найдена — Floria" };

/** Букет сняли с продажи или ссылка старая: ведём в каталог, а не в тупик. */
export default function SiteNotFound() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-24 text-center sm:px-6">
      <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">Такой страницы нет</h1>
      <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
        Возможно, букет уже сняли с продажи или ссылка устарела. Посмотрите, что есть сейчас.
      </p>
      <Link
        href="/catalog"
        className="mt-8 inline-flex items-center rounded-full bg-gold-500 px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide text-white transition hover:bg-gold-600"
      >
        Открыть каталог
      </Link>
      <Link href="/" className="mt-4 font-body text-sm text-ink/60 underline underline-offset-4 hover:text-ink">
        На главную
      </Link>
    </div>
  );
}
