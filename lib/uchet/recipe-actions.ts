"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireStaffAction } from "@/lib/auth/server";
import { canUseSiteAdmin, canUseUchetWork } from "@/lib/auth/roles";
import { IMAGE_TYPE_ERROR, imageExtension } from "@/lib/image-upload";
import { generateProductSlug } from "@/lib/product-slug";
import { recipePrice } from "@/lib/uchet/recipe-price";
import { mainFlowerKinds, siteCompositionLines } from "@/lib/uchet/recipe-names";

// ================================================================
// Рецепты (039): сохранение и букет на сайте.
//
// Рецепт правят все, кто работает в учёте: флорист заводит букет, который
// собирает. Сайт — только владельцы и менеджер: обновить букет на сайте
// по рецепту, создать новый, связать рецепт с букетом.
// ================================================================

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const PHOTO_BUCKET = "product-images";
const MAX_PHOTO_SIZE = 8 * 1024 * 1024;

function refreshUchet() {
  revalidatePath("/uchet", "layout");
}

function refreshSite(slug?: string) {
  revalidatePath("/");
  revalidatePath("/catalog");
  if (slug) revalidatePath(`/catalog/${slug}`);
  revalidatePath("/admin/catalog");
}

// ---------------------------------------------------------------
// Сохранение
// ---------------------------------------------------------------

export type RecipeInput = {
  id: string | null;
  title: string;
  nickname: string;
  photoUrl: string | null;
  priceMode: "composition" | "fixed";
  fixedPrice: number | null;
  items: { itemId: string; qty: number }[];
};

export async function saveRecipe(input: RecipeInput): Promise<Result<{ id: string }>> {
  const staff = await requireStaffAction(canUseUchetWork);
  const title = input.title.replace(/\s+/g, " ").trim();
  if (!title) return { success: false, error: "Назовите рецепт: «Букет из …»" };
  if (title.length > 160) return { success: false, error: "Название длиннее 160 знаков" };
  const nickname = input.nickname.replace(/\s+/g, " ").trim();
  if (nickname.length > 60) return { success: false, error: "Маленькое название — до 60 знаков" };
  if (input.items.length === 0) return { success: false, error: "Добавьте в рецепт цветы" };
  const seen = new Set<string>();
  for (const [i, l] of input.items.entries()) {
    if (!isUuid(l.itemId)) return { success: false, error: `Строка ${i + 1}: позиция не выбрана` };
    if (!Number.isFinite(l.qty) || l.qty <= 0) return { success: false, error: `Строка ${i + 1}: количество больше нуля` };
    if (seen.has(l.itemId)) return { success: false, error: `Строка ${i + 1}: эта позиция уже в составе` };
    seen.add(l.itemId);
  }
  if (input.priceMode === "fixed" && !(Number(input.fixedPrice) > 0)) return { success: false, error: "Укажите свою цену или выберите «по составу»" };

  const admin = getSupabaseAdmin();
  const row = {
    title,
    nickname: nickname || null,
    photo_url: input.photoUrl,
    price_mode: input.priceMode,
    fixed_price: input.priceMode === "fixed" ? Math.round(Number(input.fixedPrice) * 100) / 100 : null,
  };

  let id = input.id;
  if (id) {
    if (!isUuid(id)) return { success: false, error: "Нет такого рецепта" };
    const { error } = await admin.from("pos_recipes").update(row).eq("id", id);
    if (error) return { success: false, error: `Не удалось сохранить рецепт: ${error.message}` };
  } else {
    const { data, error } = await admin.from("pos_recipes").insert({ ...row, created_by: staff.id }).select("id").single();
    if (error || !data) return { success: false, error: `Не удалось сохранить рецепт: ${error?.message ?? "нет ответа"}` };
    id = data.id as string;
  }

  // Состав — целиком заново: строк немного, а частичная правка путалась бы с порядком.
  const del = await admin.from("pos_recipe_items").delete().eq("recipe_id", id);
  if (del.error) return { success: false, error: `Не удалось обновить состав: ${del.error.message}` };
  const ins = await admin.from("pos_recipe_items").insert(input.items.map((l, i) => ({ recipe_id: id, item_id: l.itemId, qty: l.qty, sort: i })));
  if (ins.error) return { success: false, error: `Состав не сохранился: ${ins.error.message}. Откройте рецепт и сохраните ещё раз.` };

  refreshUchet();
  return { success: true, data: { id: id as string } };
}

/** Рецепты не удаляются: ненужный скрывают, и он остаётся в истории. */
export async function setRecipeActive(id: string, active: boolean): Promise<Result> {
  await requireStaffAction(canUseUchetWork);
  if (!isUuid(id)) return { success: false, error: "Нет такого рецепта" };
  const { error } = await getSupabaseAdmin().from("pos_recipes").update({ is_active: active }).eq("id", id);
  if (error) return { success: false, error: error.message };
  refreshUchet();
  return { success: true, data: undefined };
}

/** Фото рецепта. Файл уже ужат в браузере (lib/prepare-image.ts). */
export async function uploadRecipePhoto(formData: FormData): Promise<Result<{ url: string }>> {
  await requireStaffAction(canUseUchetWork);
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { success: false, error: "Файл не выбран" };
  const ext = imageExtension(file.type);
  if (!ext) return { success: false, error: IMAGE_TYPE_ERROR };
  if (file.size > MAX_PHOTO_SIZE) return { success: false, error: "Фото больше 8 МБ" };
  const path = `recipes/${randomUUID()}.${ext}`;
  const admin = getSupabaseAdmin();
  const { error } = await admin.storage.from(PHOTO_BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
  if (error) return { success: false, error: "Не удалось загрузить фото" };
  return { success: true, data: { url: admin.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl } };
}

// ---------------------------------------------------------------
// Букет на сайте
// ---------------------------------------------------------------

type RecipeForSite = {
  id: string;
  title: string;
  nickname: string | null;
  photo_url: string | null;
  price_mode: "composition" | "fixed";
  fixed_price: number | string | null;
  product_id: string | null;
  pos_recipe_items: { item_id: string; qty: number | string; sort: number; inv_items: { title: string; sale_price: number | string | null } | { title: string; sale_price: number | string | null }[] | null }[];
};

async function loadForSite(id: string): Promise<RecipeForSite | null> {
  const { data } = await getSupabaseAdmin()
    .from("pos_recipes")
    .select("id, title, nickname, photo_url, price_mode, fixed_price, product_id, pos_recipe_items(item_id, qty, sort, inv_items(title, sale_price))")
    .eq("id", id)
    .maybeSingle();
  return (data as unknown as RecipeForSite) ?? null;
}

function siteFields(r: RecipeForSite) {
  const items = [...r.pos_recipe_items].sort((a, b) => a.sort - b.sort).map((l) => {
    const it = Array.isArray(l.inv_items) ? l.inv_items[0] : l.inv_items;
    return { itemId: l.item_id, qty: Number(l.qty), title: it?.title ?? "", price: it?.sale_price === null || it?.sale_price === undefined ? null : Number(it.sale_price) };
  });
  const price = recipePrice(
    { priceMode: r.price_mode, fixedPrice: r.fixed_price === null ? null : Number(r.fixed_price), items },
    (itemId) => items.find((i) => i.itemId === itemId)?.price
  );
  return { items, price, composition: siteCompositionLines(items) };
}

/**
 * Обновить букет на сайте по рецепту: название, маленькое название, цена,
 * состав. Фото и раздел каталога не трогаем — их ведут в админке сайта.
 * Прежние название и цена сохраняются в attributes.beforeRecipe — один раз,
 * чтобы было видно и можно было вернуть то, что было до рецептов.
 */
export async function applyRecipeToSite(id: string): Promise<Result<{ slug: string; price: number }>> {
  await requireStaffAction(canUseSiteAdmin);
  if (!isUuid(id)) return { success: false, error: "Нет такого рецепта" };
  const r = await loadForSite(id);
  if (!r) return { success: false, error: "Нет такого рецепта" };
  if (!r.product_id) return { success: false, error: "Рецепт не связан с букетом на сайте — выберите букет или создайте новый" };
  const { items, price, composition } = siteFields(r);
  if (price.unpriced.length) return { success: false, error: `У ${price.unpriced.length === 1 ? "позиции" : `${price.unpriced.length} позиций`} в составе нет цены — сначала поставьте цену на складе` };
  if (!(price.price > 0)) return { success: false, error: "У рецепта нет цены" };
  if (items.length === 0) return { success: false, error: "В рецепте нет состава" };

  const admin = getSupabaseAdmin();
  const { data: product } = await admin.from("products").select("id, slug, name, price, nickname, attributes").eq("id", r.product_id).maybeSingle();
  if (!product) return { success: false, error: "Букет на сайте не найден — свяжите рецепт заново" };
  const attributes = (product.attributes ?? {}) as Record<string, unknown>;
  const next = {
    ...attributes,
    composition,
    beforeRecipe: attributes.beforeRecipe ?? { name: product.name, price: Number(product.price), nickname: product.nickname ?? null, composition: attributes.composition ?? null, at: new Date().toISOString() },
  };
  const { error } = await admin
    .from("products")
    // Пустое маленькое название в рецепте не стирает то, что уже есть на сайте.
    .update({ name: r.title, nickname: r.nickname ?? product.nickname ?? null, price: Math.round(price.price), attributes: next })
    .eq("id", product.id);
  if (error) return { success: false, error: `Сайт не обновился: ${error.message}` };
  refreshSite(product.slug);
  refreshUchet();
  return { success: true, data: { slug: product.slug, price: Math.round(price.price) } };
}

/** Новый букет на сайте из рецепта: один вид — «Монобукет», несколько — «Авторские букеты». */
export async function createSiteProductFromRecipe(id: string): Promise<Result<{ slug: string }>> {
  await requireStaffAction(canUseSiteAdmin);
  if (!isUuid(id)) return { success: false, error: "Нет такого рецепта" };
  const r = await loadForSite(id);
  if (!r) return { success: false, error: "Нет такого рецепта" };
  if (r.product_id) return { success: false, error: "Рецепт уже связан с букетом на сайте" };
  if (!r.photo_url) return { success: false, error: "Без фото букет на сайт не ставим — добавьте фото в рецепт" };
  const { items, price, composition } = siteFields(r);
  if (price.unpriced.length || !(price.price > 0)) return { success: false, error: "У рецепта нет полной цены — проверьте цены позиций на складе" };

  const admin = getSupabaseAdmin();
  // Букет уже создавали, а связь не записалась — связываем, а не создаём второй.
  const sourceId = `recipe:${r.id}`;
  const { data: already } = await admin.from("products").select("id, slug").eq("posiflora_product_id", sourceId).maybeSingle();
  if (already) {
    const link = await admin.from("pos_recipes").update({ product_id: already.id }).eq("id", r.id);
    if (link.error) return { success: false, error: `Букет на сайте есть, но связь с рецептом не записалась: ${link.error.message}` };
    refreshUchet();
    return { success: true, data: { slug: already.slug as string } };
  }
  const categorySlug = mainFlowerKinds(items) <= 1 ? "mono-buket" : "avtorskie-bukety";
  const { data: cat } = await admin.from("product_categories").select("id").eq("slug", categorySlug).maybeSingle();
  if (!cat) return { success: false, error: `На сайте нет раздела «${categorySlug}»` };

  const slug = generateProductSlug(r.title, r.id);
  const { data, error } = await admin
    .from("products")
    .insert({
      posiflora_product_id: sourceId,
      category_id: cat.id,
      name: r.title,
      nickname: r.nickname,
      slug,
      description: null,
      price: Math.round(price.price),
      stock_quantity: 0,
      is_available: true,
      is_active: true,
      // Как у остальных букетов сайта; «в наличии» ставят в админке, когда решат.
      availability_mode: "made_to_order",
      pricing_mode: "bouquet",
      availability_source: "manual",
      images: [r.photo_url],
      attributes: { composition, sizes: [{ id: "std", label: "Стандарт", priceModifier: 0 }], source: "recipe" },
    })
    .select("id, slug")
    .single();
  if (error || !data) return { success: false, error: `Букет на сайте не создался: ${error?.message ?? "нет ответа"}` };
  refreshSite(data.slug);
  const link = await admin.from("pos_recipes").update({ product_id: data.id }).eq("id", r.id);
  if (link.error) return { success: false, error: `Букет на сайте создан, но связь с рецептом не записалась — нажмите кнопку ещё раз (${link.error.message})` };
  refreshUchet();
  return { success: true, data: { slug: data.slug } };
}

export async function linkRecipeToProduct(id: string, productId: string | null): Promise<Result> {
  await requireStaffAction(canUseSiteAdmin);
  if (!isUuid(id) || (productId !== null && !isUuid(productId))) return { success: false, error: "Неверный букет" };
  const { error } = await getSupabaseAdmin().from("pos_recipes").update({ product_id: productId }).eq("id", id);
  if (error) return { success: false, error: error.message };
  refreshUchet();
  return { success: true, data: undefined };
}
