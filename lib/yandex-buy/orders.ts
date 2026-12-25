import { randomInt } from "node:crypto";
import { after } from "next/server";
import { reverseSiteOrderBonuses, settleSiteOrderBonuses } from "@/lib/bonuses";
import { isValidEmail } from "@/lib/checkout";
import { resolveOrCreateCustomerByPhone } from "@/lib/customer-sync";
import { notifyN8n, notifyStaffTelegram } from "@/lib/n8n";
import { toE164RussianPhone } from "@/lib/phone-mask";
import { getSupabaseAdmin } from "@/lib/supabase";
import { escapeTelegramHtml } from "@/lib/telegram/bot";
import { confirmOrderToCustomer } from "@/lib/telegram/order-notify";
import { refreshOrderWidget } from "@/lib/telegram/order-widget";
import { YandexReply, asObject, asText, required } from "@/lib/yandex-buy/api";
import { addressLine, earliestWhen, isInCity, isTooLate, readAddress, readWhen } from "@/lib/yandex-buy/delivery";
import { actualInventory, hasMadeToOrder, loadGoods, readItems } from "@/lib/yandex-buy/goods";

// ================================================================
// Заказ по кнопке «Купить» в Яндексе — от черновика до отмены.
//
// Черновик (yandex_orders) заводим, когда покупатель перешёл к оформлению,
// настоящий заказ в orders — только когда он его подтвердил. Дальше это
// обычный заказ сайта: та же админка, то же сообщение флористам.
//
// Кому букет, что написать в открытке и называть ли отправителя, Яндекс не
// спрашивает — об этом напоминаем флористу в сообщении и в карточке.
// ================================================================

type DraftItem = { product_id: string; name: string; price: number; quantity: number };

type Draft = {
  order: {
    customer_name: string;
    customer_phone: string;
    customer_email: string | null;
    is_pickup: boolean;
    delivery_address: string | null;
    delivery_apartment: string | null;
    delivery_entrance: string | null;
    delivery_floor: string | null;
    delivery_intercom_code: string | null;
    delivery_lat: number | null;
    delivery_lon: number | null;
    delivery_date: string;
    delivery_time_from: string | null;
    delivery_time_to: string | null;
    courier_comment: string | null;
    items_total: number;
    delivery_price: number;
  };
  items: DraftItem[];
  timeLabel: string;
  inCity: boolean;
  /** День, который пообещал Яндекс, если студия к нему не успевает. */
  promisedDate: string | null;
};

function newOrderNumber(): string {
  return `YA-${Date.now().toString(36).toUpperCase()}${randomInt(36 ** 3, 36 ** 4 - 1).toString(36).toUpperCase()}`;
}

/** Покупатель перешёл к подтверждению: ещё раз проверяем цены и день и запоминаем заказ. */
export async function openCheckout(body: Record<string, unknown>): Promise<{ order_number: string }> {
  const session = required(body.session_id, "session_id");
  const wanted = readItems(body.items);
  const items = wanted.map((w, i) => ({ ...w, price: Number(asObject((body.items as unknown[])[i]).final_price) }));

  const customer = asObject(body.customer);
  const phone = toE164RussianPhone(asText(customer.phone, 30));
  if (!phone) throw new YandexReply(400, "Invalid request format: customer.phone");
  const name = required(customer.full_name, "customer.full_name", 200);
  const email = asText(customer.email, 254);

  const delivery = asObject(body.delivery);
  const isPickup = delivery.delivery_method === "self_pickup";
  if (!isPickup && delivery.delivery_method !== "courier") {
    throw new YandexReply(400, "выбран пункт выдачи, а студия отдаёт букеты только курьером или самовывозом. Отключите пункты выдачи в кабинете YCP");
  }
  // У самовывоза Яндекс присылает адрес самой студии — в заказе он не нужен.
  const address = isPickup ? null : readAddress(delivery.address);
  if (address && !address.street) throw new YandexReply(400, "Invalid request format: delivery.address.address");
  const asked = readWhen(delivery.delivery_date_interval);
  if (!asked && !isPickup) throw new YandexReply(400, "Invalid request format: delivery.delivery_date_interval");
  const deliveryPrice = Number(delivery.price ?? (isPickup ? 0 : NaN));
  if (!Number.isFinite(deliveryPrice) || deliveryPrice < 0) throw new YandexReply(400, "Invalid request format: delivery.price");

  const admin = getSupabaseAdmin();
  const { data: known, error: readError } = await admin.from("yandex_orders").select("status, order_number").eq("session_id", session).maybeSingle();
  if (readError) throw new Error(`черновик: ${readError.message}`);
  if (known && known.status !== "open") {
    throw new YandexReply(409, known.status === "placed" ? "Заказ уже оформлен" : "Оформление уже отменено", { checkout_canceled: known.status === "cancelled" });
  }

  const goods = await loadGoods(items);
  const conflict = (message: string) => new YandexReply(409, message, { actual_inventory: actualInventory(items, goods), checkout_canceled: false });
  const lines = items.map((i): DraftItem => {
    const good = goods.get(i.id.toLowerCase());
    if (!good || good.available < i.quantity) throw conflict("Букет сейчас недоступен");
    if (good.price !== i.price) throw conflict("Цена изменилась");
    return { product_id: good.id, name: good.name, price: good.price, quantity: i.quantity };
  });
  const toOrder = hasMadeToOrder(goods);
  const late = asked !== null && isTooLate(asked, toOrder);
  // Дни считал сайт — покупатель выберет другой. Дни из настроек кабинета Яндекс
  // предложит те же самые, и отказ потерял бы заказ: берём и просим договориться.
  if (late && (delivery.service_type === "ycp" || delivery.ycp_delivery_option_id)) throw conflict("Выбранное время доставки уже недоступно");
  const when = asked && !late ? asked : earliestWhen(toOrder);

  const draft: Draft = {
    order: {
      customer_name: name,
      customer_phone: phone,
      customer_email: isValidEmail(email) ? email : null,
      is_pickup: isPickup,
      delivery_address: address && addressLine(address),
      delivery_apartment: address?.apartment || null,
      delivery_entrance: address?.entrance || null,
      delivery_floor: address?.floor || null,
      delivery_intercom_code: address?.intercom || null,
      delivery_lat: address?.lat ?? null,
      delivery_lon: address?.lon ?? null,
      delivery_date: when.date,
      delivery_time_from: when.from,
      delivery_time_to: when.to,
      courier_comment: asText(delivery.delivery_notes, 1000) || null,
      items_total: lines.reduce((sum, l) => sum + l.price * l.quantity, 0),
      // Сумма, которую покупатель увидел в Яндексе: её могли поменять в кабинете.
      delivery_price: Math.round(deliveryPrice * 100) / 100,
    },
    items: lines,
    timeLabel: when.label,
    inCity: !address || isInCity(address),
    promisedDate: late ? asked.date : null,
  };

  // Повтор того же запроса не меняет номер, который покупатель уже видел.
  if (known) {
    const { error } = await admin.from("yandex_orders").update({ draft }).eq("session_id", session).eq("status", "open");
    if (error) throw new Error(`черновик: ${error.message}`);
    return { order_number: known.order_number };
  }
  const { data, error } = await admin
    .from("yandex_orders")
    .upsert({ session_id: session, order_number: newOrderNumber(), draft }, { onConflict: "session_id", ignoreDuplicates: true })
    .select("order_number")
    .maybeSingle();
  if (error) throw new Error(`черновик: ${error.message}`);
  if (data) return { order_number: data.order_number };
  // Два одинаковых запроса пришли разом: номер выдал первый.
  const { data: first, error: secondRead } = await admin.from("yandex_orders").select("order_number").eq("session_id", session).single();
  if (secondRead) throw new Error(`черновик: ${secondRead.message}`);
  return { order_number: first.order_number };
}

/** О каких несохранённых заказах уже сказали: Яндекс повторяет запрос, а студии хватит одного сообщения. */
const lostReported = new Set<string>();

/** Покупатель подтвердил заказ в Яндексе. */
export async function placeOrder(query: URLSearchParams, body: Record<string, unknown>): Promise<Record<string, never>> {
  const session = required(body.session_id ?? query.get("session_id"), "session_id");
  const yandexId = required(body.order_id ?? query.get("order_id"), "order_id");
  const paid = (body.payment_method ?? query.get("payment_method")) === "online";
  const number = Number.isSafeInteger(Number(body.order_number)) && Number(body.order_number) > 0 ? Number(body.order_number) : null;

  try {
    const admin = getSupabaseAdmin();
    const { data: row, error } = await admin.from("yandex_orders").select("status, order_number, draft, yandex_order_id").eq("session_id", session).maybeSingle();
    if (error) throw new Error(`черновик: ${error.message}`);
    if (!row) throw new YandexReply(404, "Заказ не найден");
    if (row.status === "cancelled") throw new YandexReply(409, "Заказ уже отменён");
    if (row.status === "placed") {
      if (row.yandex_order_id === yandexId) return {};
      throw new YandexReply(409, "По этой сессии уже оформлен другой заказ");
    }

    const draft = row.draft as Draft;
    const o = draft.order;
    let customerId: string | null = null;
    try {
      customerId = (await resolveOrCreateCustomerByPhone(o.customer_phone, o.customer_name)).customerId;
    } catch (e) {
      console.error("[yandex-buy] карточка клиента:", e instanceof Error ? e.message : e);
    }

    const details = staffDetails(draft, number);
    const { data: placed, error: placeError } = await admin.rpc("yandex_order_place", {
      p_session: session,
      p_yandex_order: yandexId,
      p_yandex_number: number,
      p_order: { ...o, customer_id: customerId, paid, admin_comment: `Заказ из Яндекса${number ? ` № ${number}` : ""}`, staff_notify_details: details },
      p_items: draft.items,
    });
    if (placeError) throw new Error(`запись заказа: ${placeError.message}`);
    const { result, order_id: orderId } = placed as { result: string; order_id?: string };
    if (result === "missing") throw new YandexReply(404, "Заказ не найден");
    if (result === "cancelled" || result === "conflict") throw new YandexReply(409, "Заказ уже отменён");
    if (result === "created" && orderId) after(() => announce({ orderId, number: row.order_number, draft, details, paid, customerId }));
    return {};
  } catch (error) {
    if (!(error instanceof YandexReply) && !lostReported.has(yandexId)) {
      lostReported.add(yandexId);
      after(() =>
        notifyStaffTelegram(
          `🚨 <b>Заказ из Яндекса${number ? ` № ${number}` : ""} не записался на сайт</b>\n\n` +
            `Покупатель его уже оформил. Откройте кабинет Яндекса → «Заказы», позвоните покупателю и оформите заказ вручную.\n\n` +
            `Если следом придёт обычное сообщение об этом заказе — он записался, ничего делать не нужно.`
        )
      );
    }
    throw error;
  }
}

function staffDetails(draft: Draft, number: number | null): string {
  const o = draft.order;
  const extra = [
    o.delivery_apartment && `кв. ${o.delivery_apartment}`,
    o.delivery_entrance && `подъезд ${o.delivery_entrance}`,
    o.delivery_floor && `этаж ${o.delivery_floor}`,
    o.delivery_intercom_code && `домофон ${o.delivery_intercom_code}`,
  ].filter(Boolean);
  return (
    `Откуда: <b>кнопка «Купить» в Яндексе</b>${number ? `, № ${number}` : ""}\n` +
    `📞 <b>Позвоните до сборки</b>: Яндекс не спрашивает, кому букет, что написать в открытке и называть ли отправителя\n` +
    `${o.is_pickup ? "🏪 Самовывоз" : "🚚 Доставка"}: ${escapeTelegramHtml(o.delivery_date)}, ${escapeTelegramHtml(draft.timeLabel)}\n` +
    (draft.promisedDate ? `❗️ <b>Яндекс пообещал ${escapeTelegramHtml(draft.promisedDate)}, но к этому дню не успеть</b> — договоритесь о дне\n` : "") +
    (o.is_pickup ? "" : `Адрес: ${escapeTelegramHtml([o.delivery_address, ...extra].join(", "))}\n`) +
    (draft.inCity ? "" : `❗️ <b>Похоже, адрес не в Симферополе</b> — уточните, сможем ли привезти\n`) +
    `\n<b>Состав:</b>\n${draft.items.map((i) => `• ${escapeTelegramHtml(i.name)} × ${i.quantity} — ${i.price * i.quantity} ₽`).join("\n")}\n` +
    (o.courier_comment ? `\n<b>Комментарий${o.is_pickup ? "" : " курьеру"}:</b> ${escapeTelegramHtml(o.courier_comment)}\n` : "")
  );
}

/** Сообщения — после ответа Яндексу. Не дойдёт до студии — дошлёт задача добора, как у заказов сайта. */
async function announce(p: { orderId: string; number: string; draft: Draft; details: string; paid: boolean; customerId: string | null }): Promise<void> {
  const o = p.draft.order;
  const total = o.items_total + o.delivery_price;
  notifyN8n({
    event: "order.created",
    orderNumber: p.number,
    customerName: o.customer_name,
    customerPhone: o.customer_phone,
    recipientName: o.customer_name,
    deliveryDate: o.delivery_date,
    deliveryTimeLabel: p.draft.timeLabel,
    address: o.delivery_address ?? "Самовывоз",
    totalAmount: total,
    itemsCount: p.draft.items.reduce((sum, i) => sum + i.quantity, 0),
  });

  const told = await notifyStaffTelegram(
    `🆕 <b>Новый заказ ${escapeTelegramHtml(p.number)} из Яндекса</b>\n\n` +
      `Клиент: ${escapeTelegramHtml(o.customer_name)}, ${escapeTelegramHtml(o.customer_phone)}\n` +
      p.details +
      `\nСумма: ${total} ₽ — ${p.paid ? "<b>оплачено в Яндексе</b>" : "<b>оплата при получении</b>"}`
  );
  if (told) {
    const { error } = await getSupabaseAdmin().from("orders").update({ staff_notified_at: new Date().toISOString() }).eq("id", p.orderId);
    if (error) console.error("[yandex-buy] отметка о сообщении:", error.message);
  } else {
    console.error(`[yandex-buy] заказ ${p.number}: студии не сообщили — дошлёт задача добора`);
  }

  await confirmOrderToCustomer(p.orderId, { deliveryDate: o.delivery_date, timeLabel: p.draft.timeLabel, total, isPickup: o.is_pickup });
  if (p.paid) await settleSiteOrderBonuses({ id: p.orderId, number: p.number, customerId: p.customerId, bonusUsed: 0, total, paidVia: "manual" });
}

/** Покупатель не закончил оформление. Его данные больше не нужны. */
export async function cancelCheckout(query: URLSearchParams, body: Record<string, unknown>): Promise<Record<string, never>> {
  const session = required(query.get("session_id") ?? body.session_id, "session_id");
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from("yandex_orders").update({ status: "cancelled", draft: null }).eq("session_id", session).eq("status", "open").select("session_id");
  if (error) throw new Error(`отмена оформления: ${error.message}`);
  if (data.length > 0) return {};
  const { data: row, error: readError } = await admin.from("yandex_orders").select("status").eq("session_id", session).maybeSingle();
  if (readError) throw new Error(`отмена оформления: ${readError.message}`);
  if (!row) throw new YandexReply(404, "Сессия не найдена");
  if (row.status === "placed") throw new YandexReply(400, "Заказ уже оформлен — его отменяют методом /order/cancel");
  return {};
}

type LinkedOrder = { id: string; order_number: string; status: string; payment_status: string; created_at: string };

async function findOrder(yandexId: string): Promise<{ order: LinkedOrder | null } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("yandex_orders")
    .select("order_id, orders(id, order_number, status, payment_status, created_at)")
    .eq("yandex_order_id", yandexId)
    .maybeSingle();
  if (error) throw new Error(`заказ Яндекса: ${error.message}`);
  return data ? { order: data.orders as unknown as LinkedOrder | null } : null;
}

/**
 * Уже оформленный заказ отменили в Яндексе. Номер ждём и в адресе, и в теле:
 * в «заказ оформлен» Яндекс уже перенёс его в тело, адрес там устарел.
 */
export async function cancelOrder(query: URLSearchParams, body: Record<string, unknown>): Promise<Record<string, never>> {
  const yandexId = required(query.get("order_id") ?? body.order_id, "order_id");
  const found = await findOrder(yandexId);
  if (!found) throw new YandexReply(404, `Заказ ${yandexId} не найден`);
  const { order } = found;
  if (!order) return {};
  if (order.status === "completed") throw new YandexReply(400, `Заказ ${order.order_number} уже выполнен`);

  const admin = getSupabaseAdmin();
  if (order.status !== "cancelled") {
    // Условие на статус: флорист мог отменить или довезти заказ в ту же секунду.
    const { data, error } = await admin.from("orders").update({ status: "cancelled" }).eq("id", order.id).eq("status", order.status).select("id");
    if (error) throw new Error(`отмена заказа: ${error.message}`);
    if (data.length === 0) return cancelOrder(query, body);
    const { error: historyError } = await admin.from("order_status_history").insert({ order_id: order.id, status: "cancelled", comment: "Покупатель отменил в Яндексе" });
    if (historyError) console.error("[yandex-buy] история:", historyError.message);
    after(() => announceCancel(order));
  }
  const { error } = await admin.from("yandex_orders").update({ closed: "cancelled" }).eq("yandex_order_id", yandexId);
  if (error) console.error("[yandex-buy] отметка об отмене:", error.message);
  return {};
}

async function announceCancel(order: LinkedOrder): Promise<void> {
  const number = escapeTelegramHtml(order.order_number);
  await notifyStaffTelegram(
    `❌ <b>Заказ ${number} отменён покупателем в Яндексе</b>\n\n` +
      (order.status === "delivering" ? "Курьер уже в пути — верните его." : "Букет не собирайте.") +
      (order.payment_status === "paid" ? "\nЗаказ был оплачен — проверьте возврат." : "")
  );
  try {
    await reverseSiteOrderBonuses(order.id, order.order_number);
  } catch (e) {
    console.error("[yandex-buy] бонусы при отмене:", e instanceof Error ? e.message : e);
    await notifyStaffTelegram(`⚠️ Заказ ${number} отменён, но бонусы клиенту не вернулись. Поправьте баланс в «Клиентах».`);
  }
  await refreshOrderWidget(order.id);
}

const TO_YANDEX: Record<string, string> = {
  confirmed: "processing",
  assembling: "processing",
  ready: "processing",
  delivering: "in_progress",
  completed: "delivered",
  cancelled: "cancelled",
};

/** Где сейчас заказ — Яндекс показывает это покупателю. */
export async function orderState(query: URLSearchParams) {
  const yandexId = required(query.get("order_id"), "order_id");
  const order = (await findOrder(yandexId))?.order;
  if (!order) throw new YandexReply(400, "Заказ не найден");

  const admin = getSupabaseAdmin();
  const [items, history] = await Promise.all([
    admin.from("order_items").select("id, product_id, quantity").eq("order_id", order.id),
    admin.from("order_status_history").select("status, created_at").eq("order_id", order.id).order("created_at", { ascending: true }),
  ]);
  if (items.error) throw new Error(`состав заказа: ${items.error.message}`);
  if (history.error) throw new Error(`история заказа: ${history.error.message}`);

  const seconds = (at: string) => Math.floor(Date.parse(at) / 1000);
  const statuses = [{ status: "new", timestamp: seconds(order.created_at) }];
  for (const step of history.data) {
    const status = TO_YANDEX[step.status];
    if (status && status !== statuses[statuses.length - 1].status) statuses.push({ status, timestamp: seconds(step.created_at) });
  }
  // Если запись в историю не удалась, верим самому заказу.
  const now = TO_YANDEX[order.status];
  if (now && statuses[statuses.length - 1].status !== now) statuses.push({ status: now, timestamp: Math.floor(Date.now() / 1000) });

  const refused = order.status === "cancelled";
  return {
    items: items.data.map((i) => ({ id: String(i.product_id ?? i.id), quantity: i.quantity, refused_count: refused ? i.quantity : 0 })),
    delivery_statuses: statuses,
  };
}

const DRAFT_LIFE_MS = 2 * 86_400_000;

/** Брошенные черновики — это имена и адреса без заказа, хранить их незачем. */
export async function dropOldDrafts(): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("yandex_orders")
    .delete()
    .neq("status", "placed")
    .lt("updated_at", new Date(Date.now() - DRAFT_LIFE_MS).toISOString());
  if (error) throw new Error(`черновики Яндекса: ${error.message}`);
}
