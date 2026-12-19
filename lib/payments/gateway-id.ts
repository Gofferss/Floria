// ================================================================
// Номер заказа на стороне банка.
//
// ВТБ создаёт по одному номеру только один платёж: повторный запрос с тем
// же номером возвращает СТАРЫЙ, даже если его ссылка уже истекла. Поэтому
// человек, не успевший заплатить за полчаса, не смог бы заплатить никогда.
// Теперь у каждой новой ссылки свой номер: первая — сам номер заказа,
// дальше FL-…-2, FL-…-3. Последний хранится в orders.payment_provider_id.
// ================================================================

const GATEWAY_ID = /^(FL-[A-Z0-9]{6,24})(?:-(\d{1,2}))?$/;

/** Номер из уведомления банка → номер нашего заказа. null — не наш вид. */
export function orderNumberFromGatewayId(gatewayId: string): string | null {
  return GATEWAY_ID.exec(gatewayId)?.[1] ?? null;
}

/**
 * Под каким номером банк знает текущий платёж заказа. null — платёж не
 * заводили. У заказов до 19.12.2026 в этом поле лежит внутренний код банка,
 * их номер в банке — номер заказа.
 */
export function currentGatewayId(order: { order_number: string; payment_provider_id: string | null }): string | null {
  if (!order.payment_provider_id) return null;
  return orderNumberFromGatewayId(order.payment_provider_id) === order.order_number
    ? order.payment_provider_id
    : order.order_number;
}

/** Номер для следующей ссылки на оплату. */
export function nextGatewayId(orderNumber: string, current: string | null): string {
  if (!current) return orderNumber;
  const attempt = Number(GATEWAY_ID.exec(current)?.[2] ?? 1);
  return `${orderNumber}-${attempt + 1}`;
}
