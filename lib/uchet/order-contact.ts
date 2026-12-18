// ================================================================
// Откуда пришёл заказ магазина и где отвечать клиенту.
//
// Список каналов — здесь и в проверке базы (миграция 046). Новый канал
// добавляется в оба места.
// ================================================================

export type OrderChannel = "shop" | "phone" | "telegram" | "whatsapp" | "max" | "vk" | "messenger" | "other";

/** Кнопки в форме заказа. «messenger» — только у заказов до миграции 046. */
export const ORDER_CHANNELS: { key: OrderChannel; label: string }[] = [
  { key: "shop", label: "В зале" },
  { key: "phone", label: "Звонок" },
  { key: "telegram", label: "Telegram" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "max", label: "MAX" },
  { key: "vk", label: "ВКонтакте" },
  { key: "other", label: "Прочее" },
];

export function channelLabel(channel: string): string {
  if (channel === "messenger") return "Мессенджер";
  return ORDER_CHANNELS.find((c) => c.key === channel)?.label ?? "Прочее";
}

export const isOrderChannel = (v: unknown): v is OrderChannel => v === "messenger" || ORDER_CHANNELS.some((c) => c.key === v);

/** Телефон, если в поле записан он, а не ник: «+79781234567». Иначе null. */
export function phoneFromContact(contact: string): string | null {
  const text = contact.trim();
  if (!/^\+?[\d\s()-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("9")) return `+7${digits}`;
  if (digits.length === 11 && /^[78]/.test(digits)) return `+7${digits.slice(1)}`;
  return null;
}

/**
 * Что открыть по нажатию. Флористы пишут как придётся — «@olga», «t.me/olga»,
 * «8 978 …», — поэтому ссылку достраиваем сами. Не разобрали — null, и
 * запись показывается просто текстом.
 */
export function contactLink(channel: string, contact: string | null): string | null {
  const text = contact?.trim() ?? "";
  if (!text) return null;

  const phone = phoneFromContact(text);
  if (phone) {
    if (channel === "whatsapp") return `https://wa.me/${phone.slice(1)}`;
    if (channel === "telegram") return `https://t.me/${phone}`;
    return `tel:${phone}`;
  }

  // Только http(s): адрес вида javascript: ссылкой стать не должен.
  const address = /^https?:\/\//i.test(text) ? text : /^[a-z0-9-]+(\.[a-z0-9-]+)+\/\S+$/i.test(text) ? `https://${text}` : null;
  if (address) {
    try {
      return new URL(address).href;
    } catch {
      return null;
    }
  }

  const nick = /^@?([a-z0-9_.]{3,64})$/i.exec(text)?.[1];
  if (nick && channel === "telegram") return `https://t.me/${nick}`;
  if (nick && channel === "vk") return `https://vk.com/${nick}`;
  return null;
}
