import type { Metadata } from "next";
import Link from "next/link";
import { AddonsEditor, type AdminAddon } from "@/components/admin/catalog/AddonsEditor";
import { requireStaffUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase";

export const metadata: Metadata = {
  title: "Дополнения к букету — Админка Floria",
};

export const dynamic = "force-dynamic";

/** Игрушки, вазы, сладости, которые корзина предлагает к букету. */
export default async function AdminAddonsPage() {
  await requireStaffUser();

  const { data, error } = await getSupabaseAdmin()
    .from("products")
    .select("id, name, price, images, is_active")
    .eq("is_addon", true)
    .order("is_active", { ascending: false })
    .order("price", { ascending: true })
    .order("name", { ascending: true });

  if (error) console.error("[AdminAddonsPage]", error.message);

  const addons: AdminAddon[] = (data ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    price: Number(row.price),
    image: (row.images as string[] | null)?.[0] ?? null,
    isActive: row.is_active as boolean,
  }));

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      <Link href="/admin/catalog" className="font-body text-sm text-ink/50 underline underline-offset-4 hover:text-gold-600">
        ← Каталог букетов
      </Link>
      <h1 className="mt-3 font-display text-2xl font-bold text-ink sm:text-3xl">Дополнения к букету</h1>
      <p className="mt-2 max-w-2xl font-body text-sm leading-relaxed text-ink/70">
        Игрушка, ваза, сладости. Покупатель видит их в корзине и при оформлении и добавляет одним нажатием. В каталог и
        Яндекс Карты они не попадают, без букета их не заказать. Закончилось — нажмите «Скрыть».
      </p>

      {error ? (
        <p role="alert" className="mt-8 rounded-2xl bg-red-50 px-4 py-3 font-body text-sm text-red-700">
          Не удалось прочитать список. Обновите страницу.
        </p>
      ) : (
        <AddonsEditor addons={addons} />
      )}
    </div>
  );
}
