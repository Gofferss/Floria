import Link from "next/link";
import { ProductCard } from "@/components/catalog/ProductCard";
import { ArrowRightIcon } from "@/components/ui/Icons";
import type { Product } from "@/lib/products";

/** Полка с букетами на главной: заголовок, карточки с ценой и ссылка на остальные. */
export function BouquetShelf({ title, text, href, products }: { title: string; text: string; href: string; products: Product[] }) {
  return (
    <section className="relative z-10 mx-auto max-w-7xl px-4 pb-10 pt-2 sm:px-6 sm:pb-14 lg:px-8 lg:pb-16">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 sm:mb-8">
        <div>
          <h2 className="font-display text-2xl font-bold text-ink sm:text-3xl lg:text-4xl">{title}</h2>
          <p className="mt-2 font-body text-sm text-ink/60 sm:text-base">{text}</p>
        </div>
        <Link href={href} className="inline-flex items-center gap-1 font-display text-sm font-medium text-ink/70 transition hover:text-gold-600">
          Смотреть все
          <ArrowRightIcon className="h-3.5 w-3.5" />
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-6 lg:grid-cols-4">
        {products.map((p) => (
          <ProductCard key={p.id} product={p} />
        ))}
      </div>
    </section>
  );
}
