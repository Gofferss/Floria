import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getProductBySlug } from "@/lib/products";
import { validatePromoCode, recordPromoCodeRedemption } from "@/lib/promo-codes";
import { resolveOrCreateCustomerByPhone } from "@/lib/customer-sync";
import { toE164RussianPhone } from "@/lib/phone-mask";
import { notifyN8n, notifyStaffTelegram } from "@/lib/n8n";
import { escapeTelegramHtml } from "@/lib/telegram/bot";
import { confirmOrderToCustomer } from "@/lib/telegram/order-notify";
import { onlinePaymentEnabled } from "@/lib/payments/online";
import { createSupabaseServerClient } from "@/lib/auth/server";
import { rateLimit, clientIp, tooManyRequests } from "@/lib/rate-limit";
import { CARD_TEXT_MAX } from "@/lib/card-message";
import { isInSeason } from "@/lib/season";
import { orderTitle } from "@/lib/product-title";
import { bonusMaxPercent, spendableBonuses } from "@/lib/bonuses";
import {
  TIME_SLOTS,
  calcDeliveryPrice,
  contactHref,
  contactWay,
  earliestDeliveryDate,
  isAsapAvailable,
  isContactWay,
  isSlotOver,
  maxBonusForOrder,
  MADE_TO_ORDER_LEAD_DAYS,
  SAME_DAY_CUTOFF_HOUR,
  type CheckoutPayload,
  isValidEmail,
} from "@/lib/checkout";

// Используем service-role ключ Supabase и Node-совместимые API — нужен
// node-рантайм, не edge.
export const runtime = "nodejs";

/** Потолок количества одной позиции в заказе — см. проверку в validatePayload. */
const MAX_ITEM_QUANTITY = 500;

type ValidationResult =
  | { valid: true; data: CheckoutPayload }
  | { valid: false; error: string };

function validatePayload(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null) {
    return { valid: false, error: "Некорректное тело запроса" };
  }

  const payload = body as Partial<CheckoutPayload>;

  if (!payload.customerName?.trim()) {
    return { valid: false, error: "Не указано имя заказчика" };
  }

  // Приводим к E.164 (+7XXXXXXXXXX) — тот же формат, в котором телефон
  // хранится в customers.phone у клиентов, вошедших по SMS. Без этого
  // resolveOrCreateCustomerByPhone ниже не находил бы существующую
  // карточку клиента из-за разного форматирования одного и того же номера.
  const normalizedCustomerPhone = payload.customerPhone
    ? toE164RussianPhone(payload.customerPhone)
    : null;
  if (!normalizedCustomerPhone) {
    return { valid: false, error: "Некорректный телефон заказчика" };
  }
  payload.customerPhone = normalizedCustomerPhone;

  // Почта обязательна: на неё ОФД отправляет фискальный чек после оплаты
  // (54-ФЗ). Проверяем на сервере, а не только в форме, — форму можно
  // обойти, а заказ без адреса оставил бы покупателя без чека и нас без
  // выполненного требования закона.
  const email = payload.customerEmail?.trim() ?? "";
  if (!email) {
    return { valid: false, error: "Не указана электронная почта — на неё придёт чек" };
  }
  if (!isValidEmail(email)) {
    return { valid: false, error: "Проверьте адрес электронной почты" };
  }
  payload.customerEmail = email;

  if (!payload.isRecipientSelf) {
    if (!payload.recipientName?.trim()) {
      return { valid: false, error: "Не указано имя получателя" };
    }
    const normalizedRecipientPhone = payload.recipientPhone
      ? toE164RussianPhone(payload.recipientPhone)
      : null;
    if (!normalizedRecipientPhone) {
      return { valid: false, error: "Некорректный телефон получателя" };
    }
    payload.recipientPhone = normalizedRecipientPhone;
  }
  if (!payload.deliveryDate) {
    return { valid: false, error: "Не указана дата доставки" };
  }
  if (!payload.deliveryTimeSlot) {
    return { valid: false, error: "Не указано время доставки" };
  }
  if (!TIME_SLOTS.some((slot) => slot.id === payload.deliveryTimeSlot)) {
    return { valid: false, error: "Некорректный интервал доставки" };
  }
  // Самовывоз — адрес не нужен; для доставки он обязателен.
  // Открытка бумажная: больше CARD_TEXT_MAX символов флорист на неё не
  // впишет. Форма столько набрать не даёт — это на случай обхода формы.
  payload.cardText = typeof payload.cardText === "string" ? payload.cardText.trim() : "";
  if (payload.cardText.length > CARD_TEXT_MAX) {
    return { valid: false, error: `Текст открытки длиннее ${CARD_TEXT_MAX} символов` };
  }
  // Связь — не повод отказать в заказе: чужое значение просто не берём.
  if (!isContactWay(payload.contactVia)) payload.contactVia = undefined;
  payload.contactRequest = payload.contactRequest === true;
  payload.isPickup = payload.isPickup === true;
  // «Не знаю адрес» — только для подарка другому: спросить можно у получателя.
  payload.addressUnknown = payload.addressUnknown === true && !payload.isPickup && !payload.isRecipientSelf;
  if (!payload.isPickup && !payload.addressUnknown && !payload.deliveryAddress?.trim()) {
    return { valid: false, error: "Не указан адрес доставки" };
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return { valid: false, error: "Корзина пуста" };
  }
  for (const item of payload.items) {
    if (
      !item ||
      typeof item.name !== "string" ||
      typeof item.price !== "number" ||
      typeof item.quantity !== "number" ||
      item.price < 0
    ) {
      return { valid: false, error: "Некорректный состав заказа" };
    }

    // Количество: целое и в разумных пределах.
    //
    // Раньше проверялось только «число и не меньше 1», поэтому проходили
    // и 1.5 штуки (итог считался с копейками, а собрать полтора букета
    // нельзя), и 999999 штук. Пока оплаты нет, это лишь мусорный заказ,
    // который флорист отменит вручную. С появлением оплаты цена ошибки
    // вырастет, поэтому закрываем заранее.
    //
    // Верхняя граница щедрая: поштучную срезку берут и по 101 цветку,
    // а вот 500 — это уже не розничный заказ, а опечатка или перебор.
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_ITEM_QUANTITY) {
      return {
        valid: false,
        error: `Количество должно быть целым числом от 1 до ${MAX_ITEM_QUANTITY}. Нужно больше — позвоните нам, оформим отдельно.`,
      };
    }
  }

  return { valid: true, data: payload as CheckoutPayload };
}

function generateOrderNumber(): string {
  const time = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `FL-${time}${random}`;
}

// Каждый заказ — уведомление флористу и строка в БД. Живой клиент за час
// столько заказов не оформляет, а поток фальшивых способен похоронить
// настоящие среди уведомлений.
const ORDER_LIMIT = 10;
const ORDER_WINDOW_MS = 60 * 60 * 1000;

export async function POST(request: Request) {
  const limit = rateLimit(`orders:${clientIp(request)}`, ORDER_LIMIT, ORDER_WINDOW_MS);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Невалидный JSON в теле запроса" }, { status: 400 });
  }

  const validation = validatePayload(body);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }
  const payload = validation.data;

  // Название и цену каждой позиции пересчитываем на сервере по каталогу,
  // а не берём из тела запроса — иначе через devtools можно отправить
  // {price: 1} за настоящий товар и оформить заказ почти бесплатно.
  // Раньше здесь пересчитывалась только СУММА (payload.items.reduce),
  // но цену за штуку клиент по-прежнему присылал сам и она шла прямиком
  // в БД без проверки.
  type ResolvedItem = { productId: string; name: string; size: string; price: number; quantity: number; isAddon: boolean };
  const resolvedItems: ResolvedItem[] = [];
  let hasMadeToOrder = false;
  for (const item of payload.items) {
    const product = item.productSlug ? await getProductBySlug(item.productSlug) : null;
    if (!product) {
      return NextResponse.json(
        { error: `Товар «${item.name}» больше недоступен — обновите корзину` },
        { status: 400 }
      );
    }
    // Корзина живёт в браузере неделями: букет мог уйти из сезона уже после
    // того, как его туда положили, а цветов для него теперь нет.
    if (!isInSeason(product.seasonMonths)) {
      return NextResponse.json(
        { error: `Букет «${product.name}» сейчас не в сезоне — уберите его из корзины` },
        { status: 400 }
      );
    }
    // Букет могли перевести на «цену по запросу», пока он лежал в корзине:
    // иначе он ушёл бы в заказ за ноль рублей.
    if (product.pricingMode === "on_request") {
      return NextResponse.json(
        { error: `Цену букета «${product.name}» нужно уточнить — уберите его из корзины и оставьте заявку на его странице` },
        { status: 400 }
      );
    }
    if (product.availabilityMode === "made_to_order") hasMadeToOrder = true;
    const size = product.sizes.find((s) => s.label === item.size) ?? product.sizes[0];
    resolvedItems.push({
      productId: product.id,
      name: orderTitle(product, size.label),
      size: size.label,
      price: product.basePrice + size.priceModifier,
      quantity: item.quantity,
      isAddon: product.isAddon,
    });
  }
  // Везти одну игрушку курьер не поедет. Форма до этого не доводит, но
  // букет мог исчезнуть из корзины, а запрос — прийти в обход формы.
  if (resolvedItems.every((item) => item.isAddon)) {
    return NextResponse.json(
      { error: "Дополнения привозим только вместе с букетом — добавьте букет в корзину" },
      { status: 400 }
    );
  }

  // Дату проверяем на сервере по тем же правилам, что показывает форма
  // (после 21:00 сегодня уже нельзя, «под заказ» — минимум через двое
  // суток). Признак «под заказ» берём из каталога, а не из тела запроса:
  // иначе срок можно было бы обойти, подменив его в devtools.
  const earliest = earliestDeliveryDate({ hasMadeToOrder });
  if (payload.deliveryDate < earliest) {
    return NextResponse.json(
      {
        error: hasMadeToOrder
          ? `Букет «под заказ» собирается минимум за ${MADE_TO_ORDER_LEAD_DAYS} дня — выберите дату с ${earliest}`
          : `Заказы на сегодня принимаем до ${SAME_DAY_CUTOFF_HOUR}:00 — выберите дату с ${earliest} или позвоните нам`,
      },
      { status: 400 }
    );
  }

  // Форма могла провисеть открытой с утра, а время — пройти.
  if (isSlotOver(payload.deliveryTimeSlot, payload.deliveryDate)) {
    return NextResponse.json(
      { error: "Выбранное время на сегодня уже прошло — выберите другое или позвоните нам" },
      { status: 400 }
    );
  }

  if (payload.deliveryTimeSlot === "asap" && !isAsapAvailable(payload.deliveryDate)) {
    return NextResponse.json(
      { error: "«Как можно скорее» — только для заказа на сегодня. Выберите удобный интервал" },
      { status: 400 }
    );
  }

  // Суммы пересчитываем на сервере — не доверяем итогам, посчитанным на
  // клиенте (клиент мог отправить что угодно).
  const itemsTotal = resolvedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const deliveryPrice = calcDeliveryPrice({
    isPickup: payload.isPickup,
    timeSlot: payload.deliveryTimeSlot,
    itemsTotal,
  });

  // Промокод перепроверяем заново на сервере — ровно по той же причине,
  // что и цены товаров выше: клиент мог заранее проверить код на другую
  // сумму или подставить скидку, которую сервер не подтверждал.
  let promoCodeId: string | null = null;
  let discountAmount = 0;
  if (payload.promoCode?.trim()) {
    const promoResult = await validatePromoCode(payload.promoCode, payload.customerPhone, itemsTotal);
    if (!promoResult.valid) {
      return NextResponse.json({ error: promoResult.error }, { status: 400 });
    }
    promoCodeId = promoResult.promoCodeId;
    discountAmount = promoResult.discountAmount;
  }

  // Резолвим клиента по телефону — к кому привязать заказ, но НЕ для
  // лимита списания бонусов (см. ниже).
  let customerId: string | null = null;
  try {
    const resolved = await resolveOrCreateCustomerByPhone(payload.customerPhone, payload.customerName);
    customerId = resolved.customerId;
  } catch (error) {
    console.error("Не удалось определить клиента для заказа:", error);
  }

  // Лимит списания бонусов берём ТОЛЬКО из настоящей вошедшей сессии
  // (SMS-код на /login), а не из payload.customerPhone. Раньше баланс
  // резолвился по любому телефону, который прислал клиент в теле
  // запроса, — это позволяло указать чужой номер получателем/заказчиком
  // и списать ЕГО бонусы на скидку себе, зная (или подобрав) только сам
  // номер. Гость без входа бонусов списать не может — currentBonusBalance
  // остаётся 0, что дальше просто обнуляет bonusUsed через тот же Math.min,
  // что был и раньше.
  let currentBonusBalance = 0;
  let bonusPercent = 0;
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      const supabaseAdmin = getSupabaseAdmin();
      const { data: authCustomer } = await supabaseAdmin
        .from("customers")
        .select("id, bonus_balance")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      if (authCustomer) {
        // Заказ вошедшего — на ЕГО карточку, а не на карточку номера из
        // формы. Иначе, указав чужой номер, человек списал бы бонусы при
        // оплате с чужой карточки (списание идёт по orders.customer_id —
        // lib/bonuses.ts), начислил бы их туда же, а заказ появился бы в
        // чужом личном кабинете. Номер из формы остаётся в заказе как
        // контакт — для связи и доставки.
        customerId = authCustomer.id;
        bonusPercent = await bonusMaxPercent();
        currentBonusBalance = await spendableBonuses(authCustomer.id, Number(authCustomer.bonus_balance) || 0);
      }
    }
  } catch (error) {
    console.error("Не удалось определить баланс бонусов вошедшего клиента:", error);
  }

  // Бонусами — не больше доли букетов из настроек Учёта, и доля считается
  // ПОСЛЕ скидки по промокоду: вместе они не должны увести итог в ноль.
  const amountAfterDiscount = Math.max(itemsTotal + deliveryPrice - discountAmount, 0);
  const maxBonus = Math.min(currentBonusBalance, maxBonusForOrder({ itemsTotal, discount: discountAmount, percent: bonusPercent }));
  const bonusUsed = Math.min(Math.max(Math.round(payload.bonusUsed ?? 0), 0), maxBonus);
  const totalAmount = Math.max(amountAfterDiscount - bonusUsed, 0);

  // Заказ записываем только на ту сумму, которую человек видел. Разошлась
  // (букет подорожал, пока лежал в корзине, или кончился промокод) —
  // показываем новую и ждём повторного нажатия, а не меняем её молча.
  if (typeof payload.totalAmount === "number" && Math.abs(payload.totalAmount - totalAmount) > 0.01) {
    return NextResponse.json(
      {
        error: `Сумма заказа изменилась: сейчас ${totalAmount.toLocaleString("ru-RU")} ₽. Проверьте состав и нажмите кнопку ещё раз.`,
        code: "total_changed",
        totalAmount,
      },
      { status: 409 }
    );
  }

  const timeSlot = TIME_SLOTS.find((slot) => slot.id === payload.deliveryTimeSlot);
  const orderNumber = generateOrderNumber();

  // --- Supabase: запись заказа ---
  const supabaseAdmin = getSupabaseAdmin();

  const { data: order, error: orderError } = await supabaseAdmin
    .from("orders")
    .insert({
      order_number: orderNumber,
      customer_id: customerId,

      customer_name: payload.customerName,
      customer_phone: payload.customerPhone,
      customer_email: payload.customerEmail,
      contact_via: payload.contactVia ?? null,
      contact_request: payload.contactRequest,

      recipient_name: payload.isRecipientSelf ? payload.customerName : payload.recipientName,
      recipient_phone: payload.isRecipientSelf ? payload.customerPhone : payload.recipientPhone,
      is_recipient_self: payload.isRecipientSelf,

      is_pickup: payload.isPickup,
      delivery_address: payload.isPickup || payload.addressUnknown ? null : payload.deliveryAddress,
      delivery_apartment: payload.isPickup || payload.addressUnknown ? null : payload.deliveryApartment || null,
      delivery_date: payload.deliveryDate,
      delivery_time_from: timeSlot?.from ?? null,
      delivery_time_to: timeSlot?.to ?? null,
      courier_comment: payload.courierComment || null,

      card_text: payload.cardText || null,
      // Строго true и только для чужого получателя — старая вкладка
      // браузера поля не пришлёт, а себе анонимно не дарят.
      is_anonymous: payload.isAnonymous === true && !payload.isRecipientSelf,

      items_total: itemsTotal,
      delivery_price: deliveryPrice,
      discount_total: discountAmount,
      bonus_used: bonusUsed,
      total_amount: totalAmount,

      status: "new",
      payment_status: "pending",

      admin_comment:
        [
          timeSlot?.id === "asap" && "Клиент выбрал доставку «как можно скорее»",
          payload.addressUnknown && "Адрес клиент не знает — уточнить у получателя",
        ]
          .filter(Boolean)
          .join(". ") || null,
    })
    .select()
    .single();

  if (orderError || !order) {
    console.error("Ошибка записи заказа в Supabase:", orderError);
    return NextResponse.json({ error: "Не удалось сохранить заказ" }, { status: 500 });
  }

  // --- Supabase: фиксируем использование промокода (best-effort: сбой не отменяет заказ) ---
  if (promoCodeId) {
    await recordPromoCodeRedemption(promoCodeId, order.id, payload.customerPhone, discountAmount);
  }

  // --- Supabase: состав заказа ---
  //
  // product_id заполняем. Старый комментарий здесь утверждал, что каталог
  // «ещё не синхронизирован с таблицей products» — это давно не так:
  // lib/products.ts читает ту же самую таблицу, а сервер и без того
  // поднимает каждый товар целиком, чтобы проверить цену.
  //
  // Название и цену всё равно дублируем строками: товар могут
  // переименовать, подорожать или снять с публикации, а в истории заказа
  // должно остаться то, что человек покупал. Ссылка нужна для другого —
  // чтобы знать, КАКОЙ товар продан: без неё не построить ни списание
  // со склада, ни честную статистику продаж.
  const orderItemsRows = resolvedItems.map((item) => ({
    order_id: order.id,
    product_id: item.productId,
    product_name: item.name,
    unit_price: item.price,
    quantity: item.quantity,
    total_price: item.price * item.quantity,
  }));

  const { error: itemsError } = await supabaseAdmin.from("order_items").insert(orderItemsRows);

  if (itemsError) {
    console.error("Ошибка записи состава заказа в Supabase:", itemsError);
    // Заказ уже создан — не откатываем. Но без состава его не собрать и не
    // оплатить, поэтому студия должна узнать сразу, а не из журнала.
    await notifyStaffTelegram(
      `🚨 <b>Заказ ${escapeTelegramHtml(order.order_number)} записан без состава</b>\n\n` +
        `Клиент: ${escapeTelegramHtml(payload.customerName)}, ${escapeTelegramHtml(payload.customerPhone)}\n` +
        `Заказывал:\n${resolvedItems.map((i) => `• ${escapeTelegramHtml(i.name)} × ${i.quantity}`).join("\n")}\n` +
        `Сумма: ${totalAmount} ₽. Позвоните клиенту и оформите заказ вручную.`
    );
    return NextResponse.json(
      {
        orderId: order.id,
        orderNumber: order.order_number,
        totalAmount,
        warning: "Заказ создан, но состав сохранить не удалось — нужна ручная проверка",
      },
      { status: 207 }
    );
  }

  // --- Алерт сотрудникам (fire-and-forget) ---
  const recipientName = payload.isRecipientSelf ? payload.customerName : payload.recipientName;
  const recipientPhone = payload.isRecipientSelf ? payload.customerPhone : payload.recipientPhone;
  const deliveryTimeLabel = timeSlot?.label ?? payload.deliveryTimeSlot;
  const address = payload.isPickup
    ? "Самовывоз"
    : payload.addressUnknown
      ? "уточнить у получателя"
      : `${payload.deliveryAddress}${payload.deliveryApartment ? `, кв. ${payload.deliveryApartment}` : ""}`;
  const itemsCount = resolvedItems.reduce((sum, item) => sum + item.quantity, 0);

  notifyN8n({
    event: "order.created",
    orderNumber: order.order_number,
    customerName: payload.customerName,
    customerPhone: payload.customerPhone,
    recipientName,
    deliveryDate: payload.deliveryDate,
    deliveryTimeLabel,
    address,
    totalAmount,
    itemsCount,
  });
  // Экранируем всё, что ввёл клиент, — иначе через имя/адрес/комментарий
  // в HTML-уведомление сотруднику можно было бы вставить кликабельную
  // ссылку (Telegram отрисует её как настоящий <a href>). Состав заказа,
  // открытку и комментарий курьеру раньше сюда не включали — флорист
  // видел только количество товаров и сумму, без единой подсказки, что
  // именно собирать (issue замечен 2026-08-20).
  const itemsLines = resolvedItems
    // Подарок рядом с букетом легко забыть при сборке — выделяем.
    .map((item) => `${item.isAddon ? "🎁" : "•"} ${escapeTelegramHtml(item.name)} × ${item.quantity} — ${item.price * item.quantity} ₽`)
    .join("\n");

  // Клиенту — сразу, а не когда кто-то вспомнит сменить статус. Между
  // «нажал оформить» и первым ответом человек как раз и сомневается,
  // получили ли его заказ вообще.
  void confirmOrderToCustomer(order.id, {
    deliveryDate: payload.deliveryDate,
    timeLabel: timeSlot?.label ?? "время уточним",
    total: totalAmount,
    isPickup: payload.isPickup,
  });

  // Состав, адрес и открытка для сообщения студии. Сохраняем в заказ: если
  // сейчас сообщение не дойдёт, досылка и подтверждение оплаты возьмут их
  // отсюда, а не соберут заново.
  const way = contactWay(payload.contactVia);
  const wayHref = way.id === "call" ? null : contactHref(way.id, payload.customerPhone);
  const detailsForStaff =
    `Связаться: <b>${way.label}</b>${wayHref ? ` — <a href="${wayHref}">открыть чат</a>` : ""}\n` +
    (payload.contactRequest ? `💬 <b>Просит уточнить букет</b> — свяжитесь до сборки\n` : "") +
    `Получатель: ${escapeTelegramHtml(recipientName)}, ${escapeTelegramHtml(recipientPhone)}\n` +
    `${payload.isPickup ? "🏪 <b>САМОВЫВОЗ</b>" : "🚚 Доставка"}: ${escapeTelegramHtml(payload.deliveryDate)}, ${escapeTelegramHtml(deliveryTimeLabel)}\n` +
    `${payload.isPickup ? "Заберут из студии" : payload.addressUnknown ? `❗️ <b>Адрес неизвестен</b> — позвоните получателю${order.is_anonymous ? ", отправителя не называйте" : ""}` : `Адрес: ${escapeTelegramHtml(address)}`}\n\n` +
    `<b>Состав:</b>\n${itemsLines}\n` +
    (order.is_anonymous ? `\n🤫 <b>АНОНИМНО</b> — открытку не подписывать, курьеру не называть отправителя\n` : "") +
    (payload.cardText ? `\n<b>Текст открытки:</b> ${escapeTelegramHtml(payload.cardText)}\n` : "") +
    (payload.courierComment ? `\n<b>Комментарий курьеру:</b> ${escapeTelegramHtml(payload.courierComment)}\n` : "") +
    (discountAmount > 0 ? `\nСкидка по промокоду: −${discountAmount} ₽` : "");

  await supabaseAdmin
    .from("orders")
    .update({ staff_notify_details: detailsForStaff })
    .eq("id", order.id);

  // ================================================================
  // Студии — сразу, при оформлении (с 12.11.2026).
  //
  // Раньше студия узнавала о заказе только после онлайн-оплаты. Но оплата
  // на сайте ещё в тестовом режиме ВТБ, а экран успеха при сбое оплаты
  // обещает клиенту «мы позвоним». 12.11 так потерялся настоящий заказ:
  // платёж не создался, клиент ждал, студия не знала, пока он сам не
  // написал. Теперь о каждом заказе сообщаем сразу, с пометкой об оплате,
  // а об оплате приходит отдельное короткое сообщение (lib/payments/confirm.ts).
  // Не дошло — отметки staff_notified_at нет, задача добора дошлёт.
  // ================================================================
  const online = onlinePaymentEnabled();
  const staffNotified = await notifyStaffTelegram(
    `🆕 <b>Новый заказ ${escapeTelegramHtml(order.order_number)}</b> — ждёт оплаты\n\n` +
      `Клиент: ${escapeTelegramHtml(payload.customerName)}, ${escapeTelegramHtml(payload.customerPhone)}\n` +
      detailsForStaff +
      `\nСумма: ${totalAmount} ₽\n\n` +
      (online
        ? totalAmount > 0
          ? "Об оплате придёт отдельное сообщение. Если его нет через час — позвоните клиенту."
          : "Доплаты нет: заказ закрыт бонусами или промокодом."
        : `💳 Онлайн-оплаты на сайте пока нет: ${way.todo}, подтвердите заказ и договоритесь об оплате.`)
  );
  if (staffNotified) {
    await supabaseAdmin.from("orders").update({ staff_notified_at: new Date().toISOString() }).eq("id", order.id);
  } else {
    console.error(`[orders] заказ ${order.order_number}: студии не сообщили — дошлёт задача добора`);
  }

  return NextResponse.json({
    orderId: order.id,
    orderNumber: order.order_number,
    totalAmount,
    discountAmount,
  });
}
