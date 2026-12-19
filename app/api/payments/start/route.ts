import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { createPaymentOrder, getPaymentOrder, PAID_STATUSES } from "@/lib/payments/vtb";
import { buildPaymentBasket } from "@/lib/payments/basket";
import { currentGatewayId, nextGatewayId } from "@/lib/payments/gateway-id";
import { confirmPaidOrder } from "@/lib/payments/confirm";
import { rateLimit, clientIp, tooManyRequests } from "@/lib/rate-limit";
import { CONTACTS } from "@/lib/contacts";
import { onlinePaymentEnabled } from "@/lib/payments/online";

export const runtime = "nodejs";

// ================================================================
// Создание платежа по уже существующему заказу.
//
// Почему это отдельный запрос, а не часть оформления. Если создавать
// платёж внутри /api/orders, то недоступность банка означала бы провал
// всего оформления: человек заполнил форму, а в ответ — ошибка и пустота.
// Разделив, мы получаем заказ в базе при любом раскладе, а оплату можно
// повторить — из личного кабинета или по ссылке, не заполняя всё заново.
//
// Идентификатор заказа здесь — UUID, а не человекочитаемый номер: номера
// предсказуемы, и по ним можно было бы перебором проверять чужие заказы.
// UUID не подберёшь, а больше эта ручка ничего и не отдаёт: она лишь
// создаёт ссылку на оплату этого заказа. Оплатить чужой заказ вреда не
// причиняет — деньги уйдут за него же.
// ================================================================

const START_LIMIT = 10;
const START_WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  // Пока у сайта нет боевых ключей ВТБ, платёж не создаём вовсе: тестовая
  // «оплата» без денег могла бы убедить покупателя, что он заплатил.
  if (!onlinePaymentEnabled()) {
    return NextResponse.json(
      { error: "Онлайн-оплата пока не подключена — мы позвоним или напишем в Telegram и договоримся об оплате." },
      { status: 409 }
    );
  }

  const limit = rateLimit(`pay-start:${clientIp(request)}`, START_LIMIT, START_WINDOW_MS);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let body: { orderId?: string };
  try {
    body = (await request.json()) as { orderId?: string };
  } catch {
    return NextResponse.json({ error: "Некорректный запрос" }, { status: 400 });
  }

  const orderId = body.orderId?.trim();
  if (!orderId) return NextResponse.json({ error: "Не указан заказ" }, { status: 400 });

  const supabaseAdmin = getSupabaseAdmin();

  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select(
      "id, order_number, status, total_amount, delivery_price, payment_status, payment_provider_id, payment_url, payment_expires_at, customer_email, customer_phone"
    )
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    console.error("[payments/start] выборка заказа:", error.message);
    return NextResponse.json({ error: "Не удалось загрузить заказ" }, { status: 500 });
  }
  if (!order) return NextResponse.json({ error: "Заказ не найден" }, { status: 404 });

  if (order.payment_status === "paid") {
    return NextResponse.json({ error: "Заказ уже оплачен", alreadyPaid: true }, { status: 409 });
  }

  if (order.status === "cancelled") {
    return NextResponse.json({ error: "Заказ отменён. Оформите новый или позвоните нам." }, { status: 409 });
  }

  // Заказ целиком закрыт бонусами или промокодом: банк ноль не примет, а
  // ждать оплаты нечего — сразу отдаём в работу.
  if (Number(order.total_amount) <= 0) {
    try {
      await confirmPaidOrder(order.order_number, 0, { via: "bonus" });
      return NextResponse.json({ paid: true });
    } catch (err) {
      console.error(`[payments/start] заказ ${order.order_number} без доплаты:`, err);
      return NextResponse.json({ error: "Не получилось подтвердить заказ. Позвоните нам." }, { status: 500 });
    }
  }

  // Ссылка ещё жива — отдаём её же, а не плодим ордера в шлюзе. Минута
  // запаса, чтобы не выдать ссылку, которая протухнет по дороге.
  const existingExpiry = order.payment_expires_at ? new Date(order.payment_expires_at).getTime() : 0;
  if (order.payment_url && existingExpiry > Date.now() + 60_000) {
    return NextResponse.json({ paymentUrl: order.payment_url, expiresAt: order.payment_expires_at });
  }

  // Прежняя ссылка истекла. Прежде чем выдать новую, спрашиваем банк про
  // старую: человек мог заплатить в последнюю минуту, а уведомление не дойти.
  const previous = currentGatewayId(order);
  if (previous) {
    try {
      const state = await getPaymentOrder(previous);
      if (PAID_STATUSES.has(state.status)) {
        await confirmPaidOrder(order.order_number, state.amount, { via: "bank", gatewayId: previous });
        return NextResponse.json({ error: "Этот заказ уже оплачен", alreadyPaid: true }, { status: 409 });
      }
    } catch (err) {
      // Банк не знает старого платежа или не ответил. Если не ответил, ниже
      // не создастся и новая ссылка — человек увидит понятную ошибку.
      console.warn(`[payments/start] заказ ${order.order_number}: прежний платёж не проверить:`, err instanceof Error ? err.message : err);
    }
  }

  const { data: items, error: itemsError } = await supabaseAdmin
    .from("order_items")
    .select("product_name, quantity, unit_price")
    .eq("order_id", order.id);

  if (itemsError) {
    console.error("[payments/start] выборка состава:", itemsError.message);
    return NextResponse.json({ error: "Не удалось загрузить состав заказа" }, { status: 500 });
  }

  try {
    const basket = buildPaymentBasket({
      items: (items ?? []).map((i) => ({
        name: i.product_name as string,
        quantity: Number(i.quantity),
        price: Number(i.unit_price),
      })),
      deliveryPrice: Number(order.delivery_price) || 0,
      total: Number(order.total_amount),
    });
    const create = (gatewayId: string) =>
      createPaymentOrder({
        orderId: gatewayId,
        orderName: `Floria, заказ ${order.order_number}`,
        amount: Number(order.total_amount),
        customerEmail: order.customer_email ?? null,
        customerPhone: order.customer_phone ?? "",
        returnUrl: `${CONTACTS.siteUrl}/orders/${order.id}/payment-return`,
        items: basket,
      });

    let gatewayId = nextGatewayId(order.order_number, previous);
    let result = await create(gatewayId);
    // По знакомому номеру банк отдаёт старый платёж. Так бывает, если в
    // прошлый раз он создался, а записать его к заказу не удалось. Истёк —
    // берём следующий номер, иначе человек получил бы мёртвую ссылку.
    if (new Date(result.expire).getTime() <= Date.now() + 60_000) {
      gatewayId = nextGatewayId(order.order_number, gatewayId);
      result = await create(gatewayId);
    }

    // sbpUrl приходит только если у ресурса подключена СБП. Пишем в лог:
    // это единственный надёжный способ узнать, доехала ли регистрация в
    // Системе быстрых платежей, — по документации об этом не судить.
    if (!result.sbpUrl) {
      console.warn(
        `[payments/start] заказ ${order.order_number}: шлюз не вернул ссылку СБП — ` +
          `похоже, СБП не подключена к ресурсу. Платёжная форма всё равно откроется.`
      );
    }

    const { error: saveError } = await supabaseAdmin
      .from("orders")
      .update({
        payment_method: "sbp",
        payment_provider_id: gatewayId,
        payment_url: result.payUrl,
        payment_expires_at: result.expire,
      })
      .eq("id", order.id);
    // Не записали — не отправляем платить: сверка не узнала бы о платеже.
    if (saveError) throw new Error(`не записали ссылку к заказу: ${saveError.message}`);

    return NextResponse.json({
      paymentUrl: result.payUrl,
      sbpAvailable: Boolean(result.sbpUrl),
      expiresAt: result.expire,
    });
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    console.error(`[payments/start] заказ ${order.order_number}:`, text);
    return NextResponse.json(
      { error: "Не получилось создать оплату. Попробуйте ещё раз или позвоните нам." },
      { status: 502 }
    );
  }
}
