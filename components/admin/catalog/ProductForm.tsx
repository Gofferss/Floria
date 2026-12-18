"use client";

import { useEffect, useRef, useState } from "react";
import { prepareImageForUpload } from "@/lib/prepare-image";
import { useRouter } from "next/navigation";
import {
  createProduct,
  updateProduct,
  uploadProductImage,
  searchInventoryItemsAction,
  type AdminCategory,
  type AdminProductDetail,
  type AvailabilitySource,
  type RecipeItemInput,
} from "@/lib/actions/catalog";
import { slugify } from "@/lib/blog";
import type { AvailabilityMode, PricingMode, ProductSize } from "@/lib/products";
import { FormField } from "@/components/ui/FormField";
import { inputClass } from "@/components/ui/input-styles";
import { CloseIcon } from "@/components/ui/Icons";
import { ProductSeasonField } from "@/components/admin/catalog/ProductSeasonField";
import { catalogReturn } from "@/components/admin/catalog/CatalogPlace";
import { normalizeSeasonMonths } from "@/lib/season";
import { isValidProductSlug } from "@/lib/posiflora/slug";

type ErrorKey = "name" | "slug" | "categoryId" | "price";
type Errors = Partial<Record<ErrorKey, string>>;

/** Обязательные поля в том порядке, в каком они стоят в форме. */
const REQUIRED_FIELDS: { key: ErrorKey; id: string }[] = [
  { key: "name", id: "productName" },
  { key: "slug", id: "productSlug" },
  { key: "categoryId", id: "productCategory" },
  { key: "price", id: "productPrice" },
];

/** Строка состава в форме: количество держим строкой — см. updateRecipeQuantity. */
type RecipeRow = Omit<RecipeItemInput, "quantity"> & { quantity: string; key: string };

function randomSizeId(): string {
  return Math.random().toString(36).slice(2, 8);
}

const DEFAULT_SIZE: ProductSize = { id: "std", label: "Стандарт", priceModifier: 0 };

type ProductFormProps = {
  categories: AdminCategory[];
  /** Есть — редактируем существующий товар, нет — создаём новый. */
  product?: AdminProductDetail;
};

export function ProductForm({ categories, product }: ProductFormProps) {
  const router = useRouter();
  const isEditing = !!product;

  const imagesInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(product?.name ?? "");
  const [nickname, setNickname] = useState(product?.nickname ?? "");
  const [slug, setSlug] = useState(product?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(isEditing);
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? categories[0]?.id ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(product ? String(product.price) : "");
  const [pricingMode, setPricingMode] = useState<PricingMode>(product?.pricingMode ?? "bouquet");
  const [oldPrice, setOldPrice] = useState(product?.oldPrice != null ? String(product.oldPrice) : "");
  const [stockQuantity, setStockQuantity] = useState(product ? String(product.stockQuantity) : "0");
  const [availabilityMode, setAvailabilityMode] = useState<AvailabilityMode>(
    product?.availabilityMode ?? "in_stock"
  );
  const [availabilitySource, setAvailabilitySource] = useState<AvailabilitySource>(
    product?.availabilitySource ?? "manual"
  );
  const [recipeItems, setRecipeItems] = useState<RecipeRow[]>(
    (product?.recipeItems ?? []).map((r) => ({ ...r, quantity: String(r.quantity), key: randomSizeId() }))
  );
  const [recipeSearch, setRecipeSearch] = useState("");
  const [recipeSearchResults, setRecipeSearchResults] = useState<{ id: string; title: string }[]>([]);
  const [recipeSearchLoading, setRecipeSearchLoading] = useState(false);
  const [isActive, setIsActive] = useState(product?.isActive ?? true);
  const [seasonMonths, setSeasonMonths] = useState<number[]>(product?.seasonMonths ?? []);

  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [imagesUploading, setImagesUploading] = useState(false);
  const [imagesError, setImagesError] = useState<string | null>(null);

  const [composition, setComposition] = useState<string[]>(
    product?.composition && product.composition.length > 0 ? product.composition : [""]
  );
  const [sizes, setSizes] = useState<(ProductSize & { key: string })[]>(
    (product?.sizes && product.sizes.length > 0 ? product.sizes : [DEFAULT_SIZE]).map((s) => ({
      ...s,
      key: randomSizeId(),
    }))
  );

  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "submitting">("idle");

  function handleNameChange(value: string) {
    setName(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  function handleSlugChange(value: string) {
    setSlugTouched(true);
    setSlug(value);
  }

  async function handleImagesChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setImagesUploading(true);
    setImagesError(null);

    const uploaded: string[] = [];
    for (const file of files) {
      const ready = await prepareImageForUpload(file);
      if (!ready.ok) {
        setImagesError(ready.error);
        break;
      }
      const prepared = ready.file;

      const formData = new FormData();
      formData.append("file", prepared);
      const result = await uploadProductImage(formData);
      if (!result.success) {
        setImagesError(result.error);
        break;
      }
      uploaded.push(result.data.url);
    }

    if (uploaded.length > 0) setImages((prev) => [...prev, ...uploaded]);
    setImagesUploading(false);
    if (imagesInputRef.current) imagesInputRef.current.value = "";
  }

  function removeImage(index: number) {
    setImages((prev) => prev.filter((_, i) => i !== index));
  }


  // Живой поиск позиций склада Posiflora по мере ввода — debounce, чтобы
  // не дёргать API на каждое нажатие клавиши.
  useEffect(() => {
    const query = recipeSearch.trim();
    if (query.length < 2) {
      setRecipeSearchResults([]);
      return;
    }

    let cancelled = false;
    setRecipeSearchLoading(true);
    const timeoutId = window.setTimeout(async () => {
      const results = await searchInventoryItemsAction(query);
      if (!cancelled) {
        setRecipeSearchResults(results);
        setRecipeSearchLoading(false);
      }
    }, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [recipeSearch]);

  function addRecipeItem(item: { id: string; title: string }) {
    if (recipeItems.some((r) => r.posifloraInventoryItemId === item.id)) return;
    setRecipeItems((prev) => [
      ...prev,
      { posifloraInventoryItemId: item.id, itemName: item.title, quantity: "1", key: randomSizeId() },
    ]);
    setRecipeSearch("");
    setRecipeSearchResults([]);
  }

  /**
   * Количество хранится СТРОКОЙ, а не числом.
   *
   * Раньше значение сразу прогонялось через Number(), а Number("") — это 0,
   * причём конечный. Поэтому стоило стереть содержимое поля, как в него тут
   * же возвращался ноль: удалить его было невозможно, и чтобы ввести «12»,
   * приходилось воевать с полем, получая «012». Пустая строка теперь живёт
   * в состоянии как есть, а в число превращается только при отправке — тот
   * же приём уже использован для цены.
   */
  function updateRecipeQuantity(key: string, value: string) {
    if (value !== "" && !/^\d{1,4}$/.test(value)) return;
    setRecipeItems((prev) => prev.map((r) => (r.key === key ? { ...r, quantity: value } : r)));
  }

  function removeRecipeItem(key: string) {
    setRecipeItems((prev) => prev.filter((r) => r.key !== key));
  }

  function updateComposition(index: number, value: string) {
    setComposition((prev) => prev.map((c, i) => (i === index ? value : c)));
  }

  function addCompositionRow() {
    setComposition((prev) => [...prev, ""]);
  }

  function removeCompositionRow(index: number) {
    setComposition((prev) => prev.filter((_, i) => i !== index));
  }

  function updateSize(key: string, field: keyof ProductSize, value: string) {
    setSizes((prev) =>
      prev.map((s) =>
        s.key === key
          ? { ...s, [field]: field === "priceModifier" ? Number(value) || 0 : value }
          : s
      )
    );
  }

  function addSize() {
    setSizes((prev) => [...prev, { id: "", label: "", priceModifier: 0, key: randomSizeId() }]);
  }

  function removeSize(key: string) {
    setSizes((prev) => (prev.length > 1 ? prev.filter((s) => s.key !== key) : prev));
  }

  function validate(): boolean {
    const next: Errors = {};
    if (!name.trim()) next.name = "Укажите название";
    if (!slug.trim()) next.slug = "Укажите URL-адрес";
    else if (!isValidProductSlug(slug.trim())) {
      next.slug = "Только латиница, цифры и дефисы";
    }
    if (!categoryId) next.categoryId = "Выберите категорию";
    const priceNumber = Number(price);
    if (!price || !Number.isFinite(priceNumber) || priceNumber <= 0) {
      next.price = "Укажите цену больше нуля";
    }
    setErrors(next);
    // Кнопка «Сохранить» видна всегда, а поле с ошибкой может быть за экраном —
    // показываем первое.
    const first = REQUIRED_FIELDS.find((f) => next[f.key]);
    if (first) document.getElementById(first.id)?.scrollIntoView({ block: "center" });
    return !first;
  }

  async function handleSubmit() {
    if (status === "submitting") return;
    if (!validate()) {
      setFormError("Не сохранено: исправьте поля, отмеченные красным");
      return;
    }

    setStatus("submitting");
    setFormError(null);

    const payload = {
      name: name.trim(),
      nickname,
      slug: slug.trim(),
      categoryId,
      description,
      price: Number(price),
      pricingMode,
      oldPrice: oldPrice ? Number(oldPrice) : null,
      stockQuantity: Number(stockQuantity) || 0,
      availabilityMode,
      availabilitySource,
      recipeItems: recipeItems.map(({ posifloraInventoryItemId, itemName, quantity }) => ({
        posifloraInventoryItemId,
        itemName,
        // Поле оставили пустым — ингредиент всё равно в составе, значит хотя
        // бы одна штука. Ноль тут означал бы «не нужен», а для этого есть
        // кнопка «убрать из состава».
        quantity: Math.max(Number(quantity) || 0, 1),
      })),
      isActive,
      seasonMonths: normalizeSeasonMonths(seasonMonths),
      images,
      composition: composition.map((c) => c.trim()).filter(Boolean),
      sizes: sizes
        .filter((s) => s.id.trim() && s.label.trim())
        .map(({ id, label, priceModifier }) => ({ id: id.trim(), label: label.trim(), priceModifier })),
    };

    if (payload.sizes.length === 0) {
      setFormError("Заполните хотя бы один размер (ID и название)");
      setStatus("idle");
      return;
    }

    const result = isEditing ? await updateProduct(product.id, payload) : await createProduct(payload);

    if (!result.success) {
      setFormError(result.error);
      setStatus("idle");
      return;
    }

    // После правки — туда же, откуда открыли карточку; новый букет стоит первым,
    // поэтому к нему — в начало списка.
    const to = isEditing ? catalogReturn() : { url: "/admin/catalog", scroll: true };
    router.push(to.url, { scroll: to.scroll });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Основное</h2>

        <div className="mt-5 flex flex-col gap-4">
          <FormField label="Название" htmlFor="productName" required error={errors.name}>
            <input
              id="productName"
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="Например: Букет из хризантемы бигуди и кустовой розы"
              className={inputClass(!!errors.name)}
            />
          </FormField>

          <FormField
            label="Маленькое название"
            htmlFor="productNickname"
            hint="Необязательно. Показывается мелко под основным: «Солнышко». Помогает различать похожие букеты."
          >
            <input
              id="productNickname"
              type="text"
              value={nickname}
              maxLength={60}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Солнышко"
              className={inputClass()}
            />
          </FormField>

          <FormField
            label="URL-адрес (slug)"
            htmlFor="productSlug"
            required
            error={errors.slug}
            hint={!errors.slug ? `floria.ru/catalog/${slug || "..."}` : undefined}
          >
            <input
              id="productSlug"
              type="text"
              value={slug}
              onChange={(e) => handleSlugChange(e.target.value)}
              placeholder="buket-nevesty-klassika"
              className={inputClass(!!errors.slug)}
            />
          </FormField>

          <FormField label="Категория" htmlFor="productCategory" required error={errors.categoryId}>
            <select
              id="productCategory"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className={inputClass(!!errors.categoryId)}
            >
              {categories.length === 0 && <option value="">Нет категорий</option>}
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Описание" htmlFor="productDescription">
            <textarea
              id="productDescription"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              placeholder="Пара предложений о букете — что в составе, для какого повода"
              className={`${inputClass()} resize-none`}
            />
          </FormField>
        </div>
      </div>

      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Наличие</h2>
        <p className="mt-1 font-body text-xs text-ink/50">
          «В наличии» — уже собран или можно собрать из остатков на складе прямо сейчас. «Под заказ» — в основном
          свадебная флористика, которая собирается только после оформления заказа.
        </p>

        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-lavender-50/60 px-4 py-3">
          <button
            type="button"
            role="switch"
            aria-checked={availabilitySource === "recipe"}
            onClick={() => setAvailabilitySource((v) => (v === "recipe" ? "manual" : "recipe"))}
            className={`relative h-6 w-11 shrink-0 rounded-full transition ${
              availabilitySource === "recipe" ? "bg-gold-500" : "bg-lavender-200"
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition ${
                availabilitySource === "recipe" ? "left-[22px]" : "left-0.5"
              }`}
            />
          </button>
          <div>
            <span className="block font-display text-sm font-semibold text-ink">
              Определять автоматически по составу
            </span>
            <span className="block font-body text-xs text-ink/50">
              Сверяем состав с остатками на складе Posiflora — если ингредиента не хватает, статус меняется сам.
              Можно в любой момент вернуть на ручное управление.
            </span>
          </div>
        </div>

        {availabilitySource === "manual" ? (
          <>
            <div className="mt-4 flex flex-wrap gap-3">
              {(["in_stock", "made_to_order"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAvailabilityMode(mode)}
                  className={`rounded-full border px-4 py-2 font-display text-sm font-medium transition ${
                    availabilityMode === mode
                      ? "border-gold-500 bg-gold-500 text-white"
                      : "border-lavender-200 bg-white text-ink/70 hover:border-gold-300"
                  }`}
                >
                  {mode === "in_stock" ? "В наличии" : "Под заказ"}
                </button>
              ))}
            </div>

            {availabilityMode === "in_stock" && (
              <div className="mt-5 max-w-[200px]">
                <FormField label="Остаток на складе, шт." htmlFor="productStock">
                  <input
                    id="productStock"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className={inputClass()}
                  />
                </FormField>
              </div>
            )}
          </>
        ) : (
          <div className="mt-5">
            <p className="font-display text-sm font-medium text-ink">Состав для проверки остатков</p>
            <p className="mt-1 font-body text-xs text-ink/50">
              Ищите настоящие позиции склада Posiflora — рецепт ссылается на них, чтобы остатки сверялись с реальными
              данными.
            </p>

            <div className="relative mt-3">
              <input
                type="text"
                value={recipeSearch}
                onChange={(e) => setRecipeSearch(e.target.value)}
                placeholder="Начните вводить название цветка на складе…"
                className={inputClass()}
              />
              {recipeSearch.trim().length >= 2 && (
                <div className="absolute inset-x-0 top-full z-10 mt-1.5 max-h-64 overflow-y-auto rounded-2xl border border-lavender-100 bg-white shadow-lg">
                  {recipeSearchLoading ? (
                    <p className="px-4 py-3 font-body text-xs text-ink/50">Ищем…</p>
                  ) : recipeSearchResults.length === 0 ? (
                    <p className="px-4 py-3 font-body text-xs text-ink/50">Ничего не нашли на складе</p>
                  ) : (
                    recipeSearchResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => addRecipeItem(item)}
                        className="block w-full px-4 py-2.5 text-left font-body text-sm text-ink transition hover:bg-lavender-50"
                      >
                        {item.title}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-col gap-2.5">
              {recipeItems.length === 0 && (
                <p className="font-body text-sm text-ink/50">Пока ничего не добавлено</p>
              )}
              {recipeItems.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center gap-3 rounded-xl border border-lavender-100 px-4 py-2.5"
                >
                  <span className="min-w-0 flex-1 font-body text-sm text-ink">{item.itemName}</span>
                  <input
                    // type="text", а не "number": у числового поля браузер
                    // сам решает, что считать допустимым, и на промежуточных
                    // состояниях отдаёт пустую строку — с ним поле ведёт себя
                    // непредсказуемо. inputMode="numeric" всё равно открывает
                    // цифровую клавиатуру на телефоне, а что можно вводить,
                    // решает updateRecipeQuantity, и только он.
                    type="text"
                    inputMode="numeric"
                    value={item.quantity}
                    onChange={(e) => updateRecipeQuantity(item.key, e.target.value)}
                    // Ширина стилем, а не классом: inputClass() начинается с
                    // w-full, и какой из двух классов победит, зависит от
                    // порядка правил в собранном CSS. Из-за этого поле
                    // растягивалось на всю строку, а название ингредиента
                    // сжималось в три строки.
                    style={{ width: 88 }}
                    className={`${inputClass()} shrink-0 text-center`}
                  />
                  <span className="shrink-0 font-body text-xs text-ink/40">шт</span>
                  <button
                    type="button"
                    onClick={() => removeRecipeItem(item.key)}
                    aria-label="Убрать из состава"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink/40 transition hover:bg-lavender-100 hover:text-red-600"
                  >
                    <CloseIcon className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <ProductSeasonField months={seasonMonths} onChange={setSeasonMonths} />

      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Цена</h2>

        {/* За что назначена цена. Влияет на витрину: у поштучных товаров
            рядом с ценой появляется «/ шт», а количество в корзине означает
            штуки, а не букеты. */}
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:gap-3">
          {([
            { value: "bouquet", label: "За букет", hint: "цена за готовый букет целиком" },
            { value: "per_stem", label: "За штуку", hint: "поштучная срезка, количество выбирает покупатель" },
          ] as const).map((option) => (
            <label
              key={option.value}
              className={`flex flex-1 cursor-pointer flex-col gap-0.5 rounded-2xl border px-4 py-3 transition ${
                pricingMode === option.value
                  ? "border-gold-400 bg-gold-50"
                  : "border-lavender-100 hover:border-lavender-200"
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="pricingMode"
                  value={option.value}
                  checked={pricingMode === option.value}
                  onChange={() => setPricingMode(option.value)}
                  className="accent-gold-500"
                />
                <span className="font-display text-sm font-semibold text-ink">{option.label}</span>
              </span>
              <span className="pl-6 font-body text-xs text-ink/50">{option.hint}</span>
            </label>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Цена, ₽" htmlFor="productPrice" required error={errors.price}>
            <input
              id="productPrice"
              type="number"
              inputMode="numeric"
              min={0}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className={inputClass(!!errors.price)}
            />
          </FormField>

          <FormField label="Старая цена, ₽" htmlFor="productOldPrice" hint="Заполните, если действует скидка">
            <input
              id="productOldPrice"
              type="number"
              inputMode="numeric"
              min={0}
              value={oldPrice}
              onChange={(e) => setOldPrice(e.target.value)}
              className={inputClass()}
            />
          </FormField>
        </div>
      </div>

      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Фото</h2>

        <div className="mt-5 flex flex-wrap gap-3">
          {images.map((url, index) => (
            <div key={url} className="relative h-24 w-24 overflow-hidden rounded-xl border border-lavender-100">
              <img src={url} alt="" className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => removeImage(index)}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-ink/60 text-white transition hover:bg-ink/80"
                aria-label="Удалить фото"
              >
                <CloseIcon className="h-3 w-3" />
              </button>
            </div>
          ))}

          <label
            htmlFor="productImages"
            className="flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-lavender-300 bg-lavender-50 text-center transition hover:bg-lavender-100"
          >
            <span className="font-body text-[11px] font-medium leading-tight text-ink/60 px-1">
              {imagesUploading ? "Грузим..." : "+ Добавить"}
            </span>
          </label>
          <input
            ref={imagesInputRef}
            id="productImages"
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            onChange={handleImagesChange}
            disabled={imagesUploading}
            className="sr-only"
          />
        </div>
        {imagesError && <p className="mt-2 font-body text-xs text-red-600">{imagesError}</p>}
      </div>


      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Состав</h2>
        <div className="mt-4 flex flex-col gap-2.5">
          {composition.map((line, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                type="text"
                value={line}
                onChange={(e) => updateComposition(index, e.target.value)}
                placeholder="Например: Роза белая — 9 шт"
                className={inputClass()}
              />
              <button
                type="button"
                onClick={() => removeCompositionRow(index)}
                aria-label="Удалить строку состава"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink/40 transition hover:bg-lavender-100 hover:text-red-600"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addCompositionRow}
            className="self-start font-body text-sm text-gold-600 underline underline-offset-4"
          >
            + Добавить строку
          </button>
        </div>
      </div>

      <div className="rounded-3xl border border-lavender-100 bg-white p-5 sm:p-7">
        <h2 className="font-display text-base font-semibold text-ink">Размеры</h2>
        <p className="mt-1 font-body text-xs text-ink/50">
          Доплата — на сколько рублей размер дороже базовой цены (0 для стандартного)
        </p>

        <div className="mt-4 flex flex-col gap-3">
          {sizes.map((size) => (
            <div key={size.key} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={size.id}
                onChange={(e) => updateSize(size.key, "id", e.target.value)}
                placeholder="id (s, m, l)"
                className={`${inputClass()} w-24`}
              />
              <input
                type="text"
                value={size.label}
                onChange={(e) => updateSize(size.key, "label", e.target.value)}
                placeholder="Название (S, M, L)"
                className={`${inputClass()} w-36`}
              />
              <input
                type="number"
                value={size.priceModifier}
                onChange={(e) => updateSize(size.key, "priceModifier", e.target.value)}
                placeholder="Доплата, ₽"
                className={`${inputClass()} w-32`}
              />
              <button
                type="button"
                onClick={() => removeSize(size.key)}
                disabled={sizes.length === 1}
                aria-label="Удалить размер"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink/40 transition hover:bg-lavender-100 hover:text-red-600 disabled:opacity-30"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={addSize}
            className="self-start font-body text-sm text-gold-600 underline underline-offset-4"
          >
            + Добавить размер
          </button>
        </div>
      </div>

      {/* Закреплено у нижнего края экрана: сохранить можно с любого места формы.
          Показ на сайте — здесь же, это вторая по частоте правка. */}
      <div className="sticky bottom-3 z-30 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-lavender-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:px-5">
        {formError && (
          <p role="alert" className="w-full rounded-2xl bg-red-50 px-4 py-2.5 font-body text-sm text-red-700">
            {formError}
          </p>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-label="Показывать в каталоге"
            aria-checked={isActive}
            onClick={() => setIsActive((v) => !v)}
            className={`relative h-7 w-12 shrink-0 rounded-full transition ${
              isActive ? "bg-gold-500" : "bg-lavender-200"
            }`}
          >
            <span
              className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow-sm transition ${
                isActive ? "left-[22px]" : "left-0.5"
              }`}
            />
          </button>
          <div>
            <span className="block font-display text-sm font-semibold text-ink">Показывать в каталоге</span>
            <span className="block font-body text-xs text-ink/50">
              {isActive ? "Виден на витрине" : "Скрыт от покупателей"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          disabled={status === "submitting" || imagesUploading}
          className="ml-auto rounded-full bg-gold-500 px-6 py-3.5 font-display text-sm font-semibold uppercase tracking-wide text-white shadow-sm transition hover:bg-gold-600 disabled:cursor-not-allowed disabled:opacity-70"
        >
          {status === "submitting" ? "Сохраняем..." : imagesUploading ? "Грузим фото..." : isEditing ? "Сохранить" : "Добавить букет"}
        </button>
      </div>
    </div>
  );
}
