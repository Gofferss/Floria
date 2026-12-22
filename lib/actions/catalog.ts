"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { requireStaffAction } from "@/lib/auth/server";
import { IMAGE_TYPE_ERROR, imageExtension } from "@/lib/image-upload";
import { canUseSiteAdmin } from "@/lib/auth/roles";
import { getSupabaseAdmin } from "@/lib/supabase";
import { parsePricingMode, type AvailabilityMode, type PricingMode, type ProductSize } from "@/lib/products";
import { normalizeSeasonMonths } from "@/lib/season";
import { isValidProductSlug } from "@/lib/product-slug";

// ================================================================
// Server Actions для ручного редактирования каталога в /admin/catalog.
//
// Колонка products.posiflora_product_id осталась от прежней кассы, но
// обязательная: у нас в ней пометка, откуда взялся букет, — 'admin:<uuid>'
// из админки, 'telegram:' из бота, 'recipe:' из рецепта, 'seed:' из первого
// наполнения.
// ================================================================

type ActionResult<T> = { success: true; data: T } | { success: false; error: string };

async function requireStaff() {
  return requireStaffAction(canUseSiteAdmin);
}

export type AdminCategory = { id: string; name: string; slug: string };

/** Категории для выпадающего списка в форме товара. */
export async function getCatalogCategories(): Promise<AdminCategory[]> {
  await requireStaff();

  const { data, error } = await getSupabaseAdmin()
    .from("product_categories")
    .select("id, name, slug")
    .order("sort_order", { ascending: true });

  if (error) {
    console.error("[getCatalogCategories]", error.message);
    return [];
  }
  return data ?? [];
}

export type ProductInput = {
  name: string;
  slug: string;
  categoryId: string;
  description: string;
  price: number;
  oldPrice: number | null;
  stockQuantity: number;
  availabilityMode: AvailabilityMode;
  pricingMode: PricingMode;
  isActive: boolean;
  images: string[];
  composition: string[];
  sizes: ProductSize[];
  /** Месяцы (1–12), когда букет виден на сайте; null — весь год. */
  seasonMonths: number[] | null;
  /** Маленькое название («Солнышко»); пусто — нет. */
  nickname: string;
};

function validateProductInput(input: ProductInput): string | null {
  if (!input.name.trim()) return "Укажите название букета";
  if (!input.slug.trim()) return "Укажите URL-адрес (slug)";
  if (!isValidProductSlug(input.slug.trim())) {
    return "URL-адрес может содержать только латиницу, цифры и дефисы";
  }
  if (!input.categoryId) return "Выберите категорию";
  if (input.pricingMode !== "on_request" && (!Number.isFinite(input.price) || input.price <= 0)) return "Укажите цену больше нуля";
  if (input.oldPrice !== null && input.oldPrice < input.price) {
    return "Старая цена не может быть меньше текущей";
  }
  if (input.sizes.length === 0) return "Добавьте хотя бы один размер";
  return null;
}

function buildAttributes(input: ProductInput) {
  return {
    sizes: input.sizes,
    composition: input.composition.map((c) => c.trim()).filter(Boolean),
  };
}

export async function createProduct(
  input: ProductInput
): Promise<ActionResult<{ id: string; slug: string }>> {
  await requireStaff();

  const validationError = validateProductInput(input);
  if (validationError) return { success: false, error: validationError };

  const { data: product, error } = await getSupabaseAdmin()
    .from("products")
    .insert({
      posiflora_product_id: `admin:${randomUUID()}`,
      category_id: input.categoryId,
      name: input.name.trim(),
      slug: input.slug.trim(),
      description: input.description.trim() || null,
      price: input.pricingMode === "on_request" ? 0 : input.price,
      old_price: input.pricingMode === "on_request" ? null : input.oldPrice,
      stock_quantity: input.stockQuantity,
      is_available: true,
      is_active: input.isActive,
      availability_mode: input.availabilityMode,
      pricing_mode: input.pricingMode,
      availability_source: "manual",
      season_months: normalizeSeasonMonths(input.seasonMonths),
      nickname: input.nickname.replace(/\s+/g, " ").trim().slice(0, 60) || null,
      images: input.images,
      attributes: buildAttributes(input),
    })
    .select("id, slug")
    .single();

  if (error || !product) {
    console.error("[createProduct]", error?.message);
    if (error?.code === "23505") {
      return { success: false, error: "Товар с таким URL-адресом уже существует" };
    }
    return { success: false, error: "Не удалось сохранить товар" };
  }

  revalidatePath("/admin/catalog");
  revalidatePath("/catalog");
  if (input.isActive) revalidatePath(`/catalog/${product.slug}`);

  return { success: true, data: { id: product.id, slug: product.slug } };
}

export async function updateProduct(
  id: string,
  input: ProductInput
): Promise<ActionResult<{ id: string; slug: string }>> {
  await requireStaff();

  const validationError = validateProductInput(input);
  if (validationError) return { success: false, error: validationError };

  const { data: oldProduct, error: oldError } = await getSupabaseAdmin()
    .from("products")
    .select("slug, attributes")
    .eq("id", id)
    .maybeSingle();
  // Без прежних attributes сохранение стёрло бы то, чего нет в форме
  // (прежние названия для отката, связь с рецептом, источник букета).
  if (oldError) return { success: false, error: "Не удалось прочитать букет — попробуйте ещё раз" };
  if (!oldProduct) return { success: false, error: "Букет не найден — возможно, его удалили" };
  const keptAttributes = (oldProduct.attributes ?? {}) as Record<string, unknown>;

  const { data: product, error } = await getSupabaseAdmin()
    .from("products")
    .update({
      category_id: input.categoryId,
      name: input.name.trim(),
      slug: input.slug.trim(),
      description: input.description.trim() || null,
      price: input.pricingMode === "on_request" ? 0 : input.price,
      old_price: input.pricingMode === "on_request" ? null : input.oldPrice,
      stock_quantity: input.stockQuantity,
      is_active: input.isActive,
      availability_mode: input.availabilityMode,
      pricing_mode: input.pricingMode,
      availability_source: "manual",
      season_months: normalizeSeasonMonths(input.seasonMonths),
      nickname: input.nickname.replace(/\s+/g, " ").trim().slice(0, 60) || null,
      images: input.images,
      attributes: { ...keptAttributes, ...buildAttributes(input) },
    })
    .eq("id", id)
    .select("id, slug")
    .single();

  if (error || !product) {
    console.error("[updateProduct]", error?.message);
    if (error?.code === "23505") {
      return { success: false, error: "Товар с таким URL-адресом уже существует" };
    }
    return { success: false, error: "Не удалось сохранить товар" };
  }

  revalidatePath("/admin/catalog");
  revalidatePath("/catalog");
  revalidatePath(`/catalog/${product.slug}`);
  if (oldProduct.slug !== product.slug) revalidatePath(`/catalog/${oldProduct.slug}`);

  return { success: true, data: { id: product.id, slug: product.slug } };
}

/** Показать/скрыть товар в каталоге — без удаления строки (на неё могут ссылаться заказы). */
export async function toggleProductActive(id: string, isActive: boolean): Promise<ActionResult<null>> {
  await requireStaff();

  // Букет могут завести заранее, скрытым и без цены. Форма такой не сохранит,
  // а кнопка «Показать» в списке отправила бы его на сайт за 0 ₽.
  let query = getSupabaseAdmin().from("products").update({ is_active: isActive }).eq("id", id);
  if (isActive) query = query.or("price.gt.0,pricing_mode.eq.on_request");
  const { data, error } = await query.select("id").maybeSingle();

  if (error) {
    console.error("[toggleProductActive]", error.message);
    return { success: false, error: "Не удалось изменить статус товара" };
  }
  if (!data) return { success: false, error: isActive ? "Сначала укажите цену" : "Букет не найден — возможно, его удалили" };

  revalidatePath("/admin/catalog");
  revalidatePath("/catalog");
  return { success: true, data: null };
}

/** Наличие прямо из списка. */
export async function setProductAvailability(id: string, mode: AvailabilityMode): Promise<ActionResult<null>> {
  await requireStaff();
  if (mode !== "in_stock" && mode !== "made_to_order") return { success: false, error: "Неизвестное наличие" };

  const { data, error } = await getSupabaseAdmin()
    .from("products")
    .update({ availability_mode: mode, availability_source: "manual" })
    .eq("id", id)
    .select("slug")
    .maybeSingle();

  if (error) {
    console.error("[setProductAvailability]", error.message);
    return { success: false, error: "Не удалось изменить наличие" };
  }
  if (!data) return { success: false, error: "Букет не найден — возможно, его удалили" };

  revalidatePath("/admin/catalog");
  revalidatePath("/catalog");
  revalidatePath(`/catalog/${data.slug}`);
  return { success: true, data: null };
}

/**
 * Удаляет товар насовсем.
 *
 * История заказов не пострадает: order_items хранит product_name, unit_price
 * и quantity снимком на момент покупки, а внешний ключ product_id объявлен с
 * ON DELETE SET NULL. В заказе останется всё, что нужно для чека, — исчезнет
 * только ссылка на карточку.
 *
 * Если букет просто временно не нужен, его лучше скрыть
 * (toggleProductActive): тогда не сломаются ссылки на него.
 */
export async function deleteProduct(id: string): Promise<ActionResult<null>> {
  await requireStaff();

  const { error } = await getSupabaseAdmin().from("products").delete().eq("id", id);

  if (error) {
    console.error("[deleteProduct]", error.message);
    return { success: false, error: "Не удалось удалить товар" };
  }

  revalidatePath("/admin/catalog");
  revalidatePath("/catalog");
  revalidatePath("/");
  return { success: true, data: null };
}

export type AdminProductDetail = ProductInput & { id: string };

/** Один товар для формы редактирования — включая скрытые. */
export async function getProductForEdit(id: string): Promise<AdminProductDetail | null> {
  await requireStaff();

  const { data, error } = await getSupabaseAdmin()
    .from("products")
    .select(
      "id, name, slug, category_id, description, price, old_price, stock_quantity, is_active, availability_mode, pricing_mode, season_months, nickname, images, attributes"
    )
    .eq("id", id)
    .maybeSingle();

  if (error || !data) return null;

  const attributes = (data.attributes ?? {}) as {
    sizes?: ProductSize[];
    composition?: string[];
  };

  return {
    id: data.id,
    name: data.name,
    slug: data.slug,
    categoryId: data.category_id ?? "",
    description: data.description ?? "",
    price: Number(data.price),
    oldPrice: data.old_price === null ? null : Number(data.old_price),
    stockQuantity: data.stock_quantity,
    availabilityMode: data.availability_mode === "made_to_order" ? "made_to_order" : "in_stock",
    pricingMode: parsePricingMode(data.pricing_mode),
    isActive: data.is_active,
    seasonMonths: normalizeSeasonMonths(data.season_months as number[] | null),
    nickname: (data.nickname as string | null) ?? "",
    images: (data.images as string[]) ?? [],
    composition: attributes.composition ?? [],
    sizes: attributes.sizes?.length ? attributes.sizes : [{ id: "std", label: "Стандарт", priceModifier: 0 }],
  };
}

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const PRODUCT_IMAGES_BUCKET = "product-images";

export async function uploadProductImage(formData: FormData): Promise<ActionResult<{ url: string }>> {
  await requireStaff();

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { success: false, error: "Файл не выбран" };
  }
  const ext = imageExtension(file.type);
  if (!ext) {
    return { success: false, error: IMAGE_TYPE_ERROR };
  }
  if (file.size > MAX_IMAGE_SIZE) {
    return { success: false, error: "Максимальный размер файла — 5 МБ" };
  }

  const path = `products/${randomUUID()}.${ext}`;

  const { error: uploadError } = await getSupabaseAdmin()
    .storage.from(PRODUCT_IMAGES_BUCKET)
    .upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });

  if (uploadError) {
    console.error("[uploadProductImage]", uploadError.message);
    return { success: false, error: "Не удалось загрузить изображение" };
  }

  const {
    data: { publicUrl },
  } = getSupabaseAdmin().storage.from(PRODUCT_IMAGES_BUCKET).getPublicUrl(path);

  return { success: true, data: { url: publicUrl } };
}
