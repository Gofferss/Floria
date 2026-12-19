"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DeleteButton } from "@/components/admin/DeleteButton";
import { ToggleActiveButton } from "@/components/admin/catalog/ToggleActiveButton";
import { FormField } from "@/components/ui/FormField";
import { inputClass } from "@/components/ui/input-styles";
import { saveAddon } from "@/lib/actions/addons";
import { deleteProduct, uploadProductImage } from "@/lib/actions/catalog";
import { prepareImageForUpload } from "@/lib/prepare-image";

export type AdminAddon = { id: string; name: string; price: number; image: string | null; isActive: boolean };

const currency = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });

const smallButton =
  "whitespace-nowrap rounded-full border border-lavender-200 px-3 py-1.5 font-body text-xs font-medium text-ink/70 transition hover:border-gold-400 hover:text-gold-700";

export function AddonsEditor({ addons }: { addons: AdminAddon[] }) {
  /** null — форма закрыта, "new" — заводим новое, иначе id того, что правим. */
  const [editing, setEditing] = useState<string | null>(null);
  const shown = addons.filter((a) => a.isActive).length;

  return (
    <div className="mt-8">
      {editing === "new" ? (
        <AddonForm onClose={() => setEditing(null)} />
      ) : (
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="rounded-full bg-gold-500 px-6 py-3.5 font-display text-sm font-semibold uppercase tracking-wide text-white shadow-sm transition hover:bg-gold-600"
        >
          Добавить дополнение
        </button>
      )}

      {addons.length === 0 ? (
        <p className="mt-8 rounded-3xl border border-dashed border-lavender-200 px-6 py-14 text-center font-body text-sm text-ink/50">
          Пока ничего нет. Как только появится первое дополнение, корзина начнёт его предлагать.
        </p>
      ) : (
        <>
          <p className="mt-8 font-body text-xs text-ink/50">
            На сайте {shown} из {addons.length}
          </p>
          <ul className="mt-3 divide-y divide-lavender-50 overflow-hidden rounded-3xl border border-lavender-100 bg-white">
            {addons.map((addon) =>
              editing === addon.id ? (
                <li key={addon.id} className="p-3 sm:p-4">
                  <AddonForm addon={addon} onClose={() => setEditing(null)} />
                </li>
              ) : (
                <li key={addon.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-5">
                  <span className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-lavender-50 ring-1 ring-lavender-100 ${addon.isActive ? "" : "opacity-50"}`}>
                    {addon.image && <img src={addon.image} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  </span>
                  <span className="min-w-[9rem] flex-1">
                    <span className="block font-display text-sm font-semibold text-ink">{addon.name}</span>
                    <span className="mt-0.5 block font-body text-xs text-ink/55">
                      {currency.format(addon.price)} · {addon.isActive ? "на сайте" : "скрыто"}
                      {!addon.image && " · нет фото"}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {/* Без фото «Показать» ничего бы не изменило: корзина такое не предлагает. */}
                    {(addon.image || addon.isActive) && <ToggleActiveButton productId={addon.id} isActive={addon.isActive} />}
                    <button type="button" onClick={() => setEditing(addon.id)} className={smallButton}>
                      Изменить
                    </button>
                    <DeleteButton
                      iconOnly
                      what={`«${addon.name}»`}
                      consequence="В прошлых заказах название и цена останутся. Если дополнение просто закончилось, лучше скройте его."
                      action={deleteProduct.bind(null, addon.id)}
                    />
                  </span>
                </li>
              )
            )}
          </ul>
        </>
      )}
    </div>
  );
}

function AddonForm({ addon, onClose }: { addon?: AdminAddon; onClose: () => void }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(addon?.name ?? "");
  const [price, setPrice] = useState(addon ? String(addon.price) : "");
  const [image, setImage] = useState(addon?.image ?? null);
  const [isActive, setIsActive] = useState(addon?.isActive ?? true);
  const [busy, setBusy] = useState<"photo" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy("photo");
    setError(null);
    try {
      const ready = await prepareImageForUpload(file);
      if (!ready.ok) return setError(ready.error);
      const body = new FormData();
      body.append("file", ready.file);
      const result = await uploadProductImage(body);
      if (result.success) setImage(result.data.url);
      else setError(result.error);
    } catch {
      setError("Не удалось загрузить фото — проверьте связь и попробуйте ещё раз");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("save");
    setError(null);
    try {
      const result = await saveAddon(addon?.id ?? null, { name, price: Number(price), image, isActive });
      if (!result.success) return setError(result.error);
      router.refresh();
      onClose();
    } catch {
      setError("Не удалось сохранить — проверьте связь и попробуйте ещё раз");
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-3xl border border-lavender-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-5 sm:flex-row">
        <div>
          <label
            htmlFor="addonImage"
            className="flex h-32 w-32 cursor-pointer items-center justify-center overflow-hidden rounded-2xl border border-dashed border-lavender-300 bg-lavender-50 text-center font-body text-xs text-ink/60 transition hover:bg-lavender-100"
          >
            {busy === "photo" ? "Грузим…" : image ? <img src={image} alt="" className="h-full w-full object-cover" /> : "+ Фото"}
          </label>
          <input ref={fileRef} id="addonImage" type="file" accept="image/*,.heic,.heif" onChange={handleFile} disabled={busy !== null} className="sr-only" />
          <p className="mt-1.5 w-32 font-body text-xs text-ink/50">{image ? "Нажмите, чтобы заменить" : "Лучше квадратное"}</p>
        </div>

        <div className="flex flex-1 flex-col gap-4">
          <FormField label="Название" htmlFor="addonName" required hint="Как увидит покупатель: «Мишка в свитере, 20 см»">
            <input id="addonName" type="text" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputClass()} />
          </FormField>
          <FormField label="Цена, ₽" htmlFor="addonPrice" required>
            <input id="addonPrice" type="number" inputMode="numeric" min={1} value={price} onChange={(e) => setPrice(e.target.value)} className={`${inputClass()} max-w-[160px]`} />
          </FormField>
          <label className="flex items-center gap-2.5 font-body text-sm text-ink/80">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4 accent-gold-500" />
            Показывать на сайте
          </label>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-2.5 font-body text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="mt-5 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy !== null}
          className="rounded-full bg-gold-500 px-6 py-3 font-display text-sm font-semibold text-white transition hover:bg-gold-600 disabled:opacity-60"
        >
          {busy === "save" ? "Сохраняем…" : "Сохранить"}
        </button>
        <button type="button" onClick={onClose} className="font-body text-sm text-ink/50 underline underline-offset-4 hover:text-ink">
          Отмена
        </button>
      </div>
    </form>
  );
}
