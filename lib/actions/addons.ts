"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { requireStaffAction } from "@/lib/auth/server";
import { canUseSiteAdmin } from "@/lib/auth/roles";
import { generateProductSlug } from "@/lib/product-slug";
import { getSupabaseAdmin } from "@/lib/supabase";

// ================================================================
// Дополнения к букету в /admin/catalog/addons.
//
// Форма своя, а не та, что у букетов: у игрушки нет состава, размеров,
// сезона и адреса страницы. Скрыть и удалить — общие действия каталога
// (lib/actions/catalog.ts): строка лежит в той же таблице.
// ================================================================

export type AddonInput = { name: string; price: number; image: string | null; isActive: boolean };

type SaveResult = { success: true } | { success: false; error: string };

const NAME_MAX = 80;

/** id — правим существующее, null — заводим новое. */
export async function saveAddon(id: string | null, input: AddonInput): Promise<SaveResult> {
  await requireStaffAction(canUseSiteAdmin);

  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name) return { success: false, error: "Укажите название" };
  if (name.length > NAME_MAX) return { success: false, error: `Название длиннее ${NAME_MAX} символов — в корзине оно не поместится` };
  if (!Number.isFinite(input.price) || input.price <= 0) return { success: false, error: "Укажите цену больше нуля" };
  // Без фото покупатель не поймёт, что ему предлагают.
  if (input.isActive && !input.image) return { success: false, error: "Добавьте фото — без него дополнение на сайте не показать" };

  const fields = { name, price: input.price, images: input.image ? [input.image] : [], is_active: input.isActive };
  const products = getSupabaseAdmin().from("products");

  if (id) {
    // is_addon в условии: по чужому id этой формой нельзя испортить букет.
    const { data, error } = await products.update(fields).eq("id", id).eq("is_addon", true).select("id").maybeSingle();
    if (error) {
      console.error("[saveAddon]", error.message);
      return { success: false, error: "Не удалось сохранить" };
    }
    if (!data) return { success: false, error: "Дополнение не найдено — возможно, его удалили" };
  } else {
    const key = randomUUID();
    const { error } = await products.insert({
      ...fields,
      posiflora_product_id: `admin:${key}`,
      slug: generateProductSlug(name, key),
      is_addon: true,
      is_available: true,
      availability_mode: "in_stock",
      availability_source: "manual",
    });
    if (error) {
      console.error("[saveAddon]", error.message);
      return { success: false, error: "Не удалось сохранить" };
    }
  }

  revalidatePath("/admin/catalog/addons");
  return { success: true };
}
