"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { prepareImageForUpload } from "@/lib/prepare-image";
import { uploadShopOrderPhoto } from "@/lib/uchet/shop-order-actions";
import { PhotoView } from "@/components/uchet/Overlay";

/** Столько же принимает база (pos_order_photos, миграция 046). */
export const MAX_ORDER_PHOTOS = 10;

type Props = {
  urls: string[];
  /** Загрузились новые фото. Нет — только смотреть. */
  onAdd?: (urls: string[]) => void | Promise<void>;
  onRemove?: (url: string) => void;
  /** Идёт загрузка: форма на это время не даёт сохранить заказ без фото. */
  onBusy?: (busy: boolean) => void;
};

/** Фото к заказу — пример от клиента. Касание открывает снимок на весь экран. */
export function OrderPhotos({ urls, onAdd, onRemove, onBusy }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (!onAdd || list.length === 0) return;
    const room = MAX_ORDER_PHOTOS - urls.length;
    setBusy(true);
    onBusy?.(true);
    setError(list.length > room ? `К заказу можно приложить не больше ${MAX_ORDER_PHOTOS} фото` : null);

    const uploaded: string[] = [];
    for (const file of list.slice(0, room)) {
      const prepared = await prepareImageForUpload(file);
      if (!prepared.ok) {
        setError(prepared.error);
        break;
      }
      const data = new FormData();
      data.set("file", prepared.file);
      const up = await uploadShopOrderPhoto(data).catch(() => ({ success: false as const, error: "Нет связи — фото не загрузилось" }));
      if (!up.success) {
        setError(up.error);
        break;
      }
      uploaded.push(up.data.url);
    }
    // Что успело загрузиться, сохраняем, даже если следующее фото не прошло.
    if (uploaded.length > 0) await onAdd(uploaded);
    if (fileRef.current) fileRef.current.value = "";
    setBusy(false);
    onBusy?.(false);
  }

  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {urls.map((url, i) => (
          <div key={url} className="relative aspect-square overflow-hidden rounded-xl bg-zinc-100">
            <button type="button" onClick={() => setViewing(url)} aria-label={`Открыть фото ${i + 1}`} className="absolute inset-0">
              <Image src={url} alt="" fill sizes="110px" className="object-cover" />
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(url)}
                aria-label={`Убрать фото ${i + 1}`}
                className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900/65 text-sm text-white"
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {onAdd && urls.length < MAX_ORDER_PHOTOS && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="flex aspect-square items-center justify-center rounded-xl border border-dashed border-zinc-300 text-sm font-semibold text-lavender-700 transition hover:border-lavender-400 hover:bg-lavender-50 disabled:opacity-60"
          >
            {busy ? "Грузим…" : "+ Фото"}
          </button>
        )}
      </div>
      {onAdd && <input ref={fileRef} type="file" accept="image/*,.heic,.heif" multiple hidden onChange={(e) => add(e.target.files)} />}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {viewing && <PhotoView src={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
