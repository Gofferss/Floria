import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProductCard } from "@/components/catalog/ProductCard";
import { holidayProducts } from "@/components/holiday/holidayProducts";
import { PageHeader } from "@/components/info/PageHeader";
import { ArrowRightIcon, PhoneIcon } from "@/components/ui/Icons";
import { CONTACTS } from "@/lib/contacts";
import { holidayPage, holidayPath } from "@/lib/holiday-pages";
import { holidayByKey, HOLIDAYS } from "@/lib/holidays";
import { safeJsonLd } from "@/lib/json-ld";

// ================================================================
// Страница праздника: работает круглый год, чтобы поиск знал её заранее
// (зачем — lib/holiday-pages.ts). Букеты — из категории праздника, а пока
// она пуста — подходящие из каталога.
// ================================================================

type Props = { params: Promise<{ key: string }> };

/**
 * Предел для подбора по названию: туда попадает полкаталога. Своя категория
 * праздника видна целиком, иначе новые букеты молча не попадают на страницу.
 */
const MAX_PICKED = 12;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const holiday = holidayByKey((await params).key);
  if (!holiday) return {};
  const { title, description } = holidayPage(holiday);
  const photo = (await holidayProducts(holiday)).products[0]?.images[0];
  return {
    title,
    description,
    alternates: { canonical: holidayPath(holiday) },
    openGraph: { title, description, url: holidayPath(holiday), ...(photo && { images: [photo] }) },
  };
}

export default async function HolidayPage({ params }: Props) {
  const holiday = holidayByKey((await params).key);
  if (!holiday) notFound();

  const { heading, about, faq } = holidayPage(holiday);
  const { products: all, own } = await holidayProducts(holiday);
  const products = own ? all : all.slice(0, MAX_PICKED);

  const breadcrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { name: "Floria", path: "" },
      { name: "Букеты к праздникам", path: "/prazdniki" },
      { name: holiday.name, path: holidayPath(holiday) },
    ].map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: `${CONTACTS.siteUrl}${c.path}` })),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbs) }} />
      <PageHeader eyebrow={holiday.name} title={heading} description={holiday.lead} />

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
        {products.length > 0 ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4">
              {products.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
            <Link
              href="/catalog"
              className="mt-8 inline-flex items-center gap-2 rounded-full bg-lavender-600 px-8 py-4 font-display text-sm font-semibold text-white transition hover:bg-lavender-700"
            >
              Все букеты
              <ArrowRightIcon className="h-4 w-4" />
            </Link>
          </>
        ) : (
          <div className="rounded-3xl border border-dashed border-lavender-200 px-6 py-12 text-center">
            <p className="font-display text-lg font-semibold text-ink">Праздничная подборка появится ближе к дате</p>
            <p className="mx-auto mt-2 max-w-md font-body text-sm leading-relaxed text-ink/60">
              Пока посмотрите букеты этого сезона или позвоните: подскажем, что соберём к празднику.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
              <Link href="/catalog" className="rounded-full bg-lavender-600 px-7 py-3.5 font-display text-sm font-semibold text-white transition hover:bg-lavender-700">
                Смотреть букеты
              </Link>
              <a href={`tel:${CONTACTS.phoneHref}`} className="inline-flex items-center gap-2 font-display text-sm font-medium text-ink/75 transition hover:text-gold-700">
                <PhoneIcon className="h-4 w-4" />
                {CONTACTS.phone}
              </a>
            </div>
          </div>
        )}

        <div className="mt-14 grid gap-10 lg:mt-20 lg:grid-cols-2 lg:gap-16">
          <section>
            <h2 className="font-display text-2xl font-bold text-ink">Как выбрать</h2>
            {about.map((text) => (
              <p key={text} className="mt-4 font-body text-base leading-relaxed text-ink/75">
                {text}
              </p>
            ))}
            <h2 className="mt-10 font-display text-2xl font-bold text-ink">Другие праздники</h2>
            <ul className="mt-4 flex flex-wrap gap-2">
              {HOLIDAYS.filter((h) => h.key !== holiday.key).map((h) => (
                <li key={h.key}>
                  <Link
                    href={holidayPath(h)}
                    className="inline-block rounded-full border border-lavender-200 bg-white px-5 py-2.5 font-body text-sm text-ink/75 transition hover:border-gold-400 hover:text-gold-700"
                  >
                    {h.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="font-display text-2xl font-bold text-ink">Частые вопросы</h2>
            <dl className="mt-4 divide-y divide-lavender-100 border-y border-lavender-100">
              {faq.map(({ q, a }) => (
                <div key={q} className="py-4">
                  <dt className="font-display text-base font-semibold text-ink">{q}</dt>
                  <dd className="mt-1.5 font-body text-sm leading-relaxed text-ink/70">{a}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 font-body text-sm text-ink/60">
              Подробнее —{" "}
              <Link href="/delivery" className="text-gold-700 underline underline-offset-2">
                доставка и оплата
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
