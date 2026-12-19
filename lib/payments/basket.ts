import type { PaymentBasketItem } from "@/lib/payments/vtb";

// ================================================================
// Корзина для чека (54-ФЗ).
//
// Сумма позиций обязана до копейки совпасть с тем, что платит человек.
// Раньше сюда уходили только букеты по полной цене: без доставки, без
// скидки по промокоду и без бонусов, — то есть почти любой заказ с
// доставкой дал бы чек не на ту сумму. Поэтому:
//   * доставка — отдельная строка чека (услуга);
//   * скидка и бонусы раскладываются по строкам пропорционально цене;
//   * цена × количество всегда равна сумме строки: если копейки на штуку
//     не делятся, строка разбивается на две.
// Считаем в копейках — в рублях с дробями сумма уезжает на копейку.
// ================================================================

type Line = { name: string; quantity: number; kind: PaymentBasketItem["kind"]; amount: number };

const toKopecks = (rub: number) => Math.round(rub * 100);

export function buildPaymentBasket(order: {
  items: { name: string; quantity: number; price: number }[];
  deliveryPrice: number;
  /** Сколько человек платит на самом деле — после скидки и бонусов. */
  total: number;
}): PaymentBasketItem[] {
  const lines: Line[] = order.items
    .filter((i) => i.quantity > 0 && i.price > 0)
    .map((i) => ({ name: i.name, quantity: i.quantity, kind: "goods" as const, amount: toKopecks(i.price) * i.quantity }));
  if (order.deliveryPrice > 0) {
    lines.push({ name: "Доставка", quantity: 1, kind: "service", amount: toKopecks(order.deliveryPrice) });
  }

  const gross = lines.reduce((sum, l) => sum + l.amount, 0);
  const total = toKopecks(order.total);
  // Платят больше, чем стоит всё вместе, — такой чек выбивать нельзя.
  if (total <= 0 || total > gross) {
    throw new Error(`Сумма заказа ${order.total} ₽ не сходится с составом на ${gross / 100} ₽`);
  }

  // Делим скидку накопительным итогом: округление каждой строки отдельно
  // потеряло бы или добавило копейку, а так строки всегда дают ровно total.
  let grossBefore = 0;
  let paidBefore = 0;
  const result: PaymentBasketItem[] = [];
  for (const line of lines) {
    grossBefore += line.amount;
    const paidAfter = Math.round((total * grossBefore) / gross);
    const amount = paidAfter - paidBefore;
    paidBefore = paidAfter;
    if (amount <= 0) continue;

    const unit = Math.floor(amount / line.quantity);
    const extra = amount - unit * line.quantity; // столько штук на копейку дороже
    if (line.quantity - extra > 0 && unit > 0) {
      result.push({ name: line.name, quantity: line.quantity - extra, price: unit / 100, kind: line.kind });
    }
    if (extra > 0) result.push({ name: line.name, quantity: extra, price: (unit + 1) / 100, kind: line.kind });
  }
  return result;
}
