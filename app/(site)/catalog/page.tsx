import type { Metadata } from "next";
import { CatalogView } from "@/components/catalog/CatalogView";
import { getCategories } from "@/lib/categories";
import { getPriceBounds, getProducts } from "@/lib/products";

export const metadata: Metadata = {
  title: "Букеты с доставкой по Симферополю — каталог студии Floria",
  description:
    "Авторские букеты и монобукеты с ценами и фото. Доставка по Симферополю в день заказа, самовывоз с Киевской бесплатно.",
  alternates: { canonical: "/catalog" },
};

// Каталог правят в админке — перегенерируем
// страницу не чаще раза в минуту вместо запроса к БД на каждый заход.
export const revalidate = 60;

type CatalogPageProps = {
  searchParams: Promise<{ category?: string; q?: string }>;
};

export default async function CatalogPage({ searchParams }: CatalogPageProps) {
  const [params, products, priceBounds, categories] = await Promise.all([
    searchParams,
    getProducts(),
    getPriceBounds(),
    getCategories(),
  ]);

  return (
    <CatalogView
      products={products}
      categories={categories}
      priceBounds={priceBounds}
      initialCategorySlug={params.category}
      initialQuery={params.q}
    />
  );
}
