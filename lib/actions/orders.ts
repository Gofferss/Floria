"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { randomUUID } from "crypto";
import { notifyCustomerAboutStatus, sendAssembledPhotoToCustomer } from "@/lib/telegram/order-notify";
import { requireStaffAction } from "@/lib/auth/server";
import { IMAGE_TYPE_ERROR, imageExtension } from "@/lib/image-upload";
import { canUseSiteOrders } from "@/lib/auth/roles";
import { getSupabaseAdmin } from "@/lib/supabase";
import { reverseSiteOrderBonuses, settleSiteOrderBonuses } from "@/lib/bonuses";
import { notifyStaffTelegram } from "@/lib/n8n";
import { escapeTelegramHtml } from "@/lib/telegram/bot";
import { refreshOrderWidget } from "@/lib/telegram/order-widget";
import { cancelPaymentOrder, getPaymentOrder, isVtbSandbox, PAID_STATUSES } from "@/lib/payments/vtb";
import { currentGatewayId } from "@/lib/payments/gateway-id";
import { confirmPaidOrder } from "@/lib/payments/confirm";
import { CARD_TEXT_MAX } from "@/lib/card-message";
import { toE164RussianPhone } from "@/lib/phone-mask";
import { tellYandex } from "@/lib/yandex-buy/push";
import { YANDEX_BUY_SOURCE } from "@/lib/yandex-buy/source";

// ================================================================
// Управление статусом заказа из /admin/orders: сотрудник меняет его
// здесь, клиент видит изменение в /account (components/account/OrderHistoryList.tsx читает
// orders.status напрямую, без дополнительных правок).
// ================================================================

async function requireStaff() {
  return requireStaffAction(canUseSiteOrders);
}

export type OrderStatus =
  | "new"
  | "confirmed"
  | "assembling"
  | "ready"
  | "delivering"
  | "completed"
  | "cancelled";

type ActionResult = { success: true } | { success: false; error: string };

/**
 * Закрыть открытую ссылку на оплату: заказ отменили или деньги взяли иначе.
 * Иначе клиент заплатил бы по ней второй раз или за отменённый заказ.
 * Возвращает true, если по ссылке уже заплатили: тогда оплата записана.
 * Сбой банка не мешает сотруднику, но он о нём узнаёт. У отменённого заказа
 * ссылку продолжит проверять сверка, у оплаченного вручную — уже нет.
 */
async function closePaymentLink(orderId: string, reason: string): Promise<boolean> {
  const admin = getSupabaseAdmin();
  const { data: o } = await admin
    .from("orders")
    .select("order_number, status, payment_status, payment_provider_id, payment_url")
    .eq("id", orderId)
    .maybeSingle();
  if (!o || o.payment_status === "paid" || !o.payment_url) return false;
  const gatewayId = currentGatewayId(o);
  if (!gatewayId) return false;
  try {
    const state = await getPaymentOrder(gatewayId);
    if (PAID_STATUSES.has(state.status)) {
      await confirmPaidOrder(o.order_number, state.amount, { via: "bank", gatewayId });
      return true;
    }
    await cancelPaymentOrder(gatewayId, reason);
    await admin.from("orders").update({ payment_url: null, payment_expires_at: null }).eq("id", orderId).eq("payment_status", "pending");
  } catch (e) {
    console.error(`[closePaymentLink] заказ ${o.order_number}:`, e instanceof Error ? e.message : e);
    if (o.status !== "cancelled") {
      await notifyStaffTelegram(
        `⚠️ <b>Заказ ${escapeTelegramHtml(o.order_number)}</b>: отметили оплаченным, но ссылка на онлайн-оплату могла остаться открытой (до 30 минут).\n\n` +
          `Предупредите клиента, чтобы не платил по ней второй раз.`
      );
    }
  }
  return false;
}

export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<ActionResult> {
  const staff = await requireStaff();

  const { error } = await getSupabaseAdmin().from("orders").update({ status }).eq("id", orderId);
  if (error) {
    console.error("[updateOrderStatus]", error.message);
    return { success: false, error: "Не удалось обновить статус" };
  }

  const { error: historyError } = await getSupabaseAdmin()
    .from("order_status_history")
    .insert({ order_id: orderId, status, changed_by: staff.id });
  if (historyError) console.error("[updateOrderStatus] history", historyError.message);

  // Отменили оплаченный заказ — бонусы Учёта назад: списанные вернуть,
  // начисленные снять. Если бонусы двигались, это есть в журнале; если нет —
  // ничего не произойдёт. Сбой не откатывает отмену, но студия о нём узнаёт.
  if (status === "cancelled") {
    let number = orderId;
    // Оплату, найденную прямо сейчас, confirmPaidOrder уже назвал студии сам.
    const justPaid = await closePaymentLink(orderId, "Заказ отменён");
    try {
      const { data: o } = await getSupabaseAdmin()
        .from("orders")
        .select("order_number, payment_status, payment_provider_id, total_amount")
        .eq("id", orderId)
        .maybeSingle();
      number = o?.order_number ?? orderId;
      // Сайт обещает оформить возврат за рабочий день — напоминаем сразу.
      if (!justPaid && o?.payment_status === "paid" && o.payment_provider_id && !isVtbSandbox()) {
        await notifyStaffTelegram(
          `↩️ <b>Отменён оплаченный заказ ${escapeTelegramHtml(number)}</b>\n\n` +
            `Клиент заплатил онлайн ${Number(o.total_amount)} ₽. Оформите возврат в кабинете ВТБ в течение рабочего дня.`
        );
      }
      await reverseSiteOrderBonuses(orderId, number);
    } catch (e) {
      console.error("[updateOrderStatus] бонусы при отмене", e instanceof Error ? e.message : e);
      await notifyStaffTelegram(`⚠️ Заказ ${escapeTelegramHtml(number)} отменён, но бонусы клиенту не вернулись. Поправьте баланс в «Клиентах».`);
    }
  }

  // Клиенту в бот — если он его подключил. Внутри функция сама решает, о
  // каких статусах писать стоит: «новый» он только что видел на экране, а
  // «готов» и «отменён» требуют разговора, а не автосообщения.
  // Сбой отправки статус не откатывает: он уже сохранён.
  await notifyCustomerAboutStatus(orderId, status);
  after(() => tellYandex(orderId, status));

  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
  return { success: true };
}

/**
 * Отдельная от статуса отметка «флорист увидел и взял в работу» — быстрый
 * чек-бокс в списке заказов, не требует открывать карточку и выбирать
 * стадию. accepted=false очищает отметку (снять галочку по ошибке).
 */
export async function setOrderFloristAccepted(orderId: string, accepted: boolean): Promise<ActionResult> {
  await requireStaff();

  const { error } = await getSupabaseAdmin()
    .from("orders")
    .update({ florist_accepted_at: accepted ? new Date().toISOString() : null })
    .eq("id", orderId);

  if (error) {
    console.error("[setOrderFloristAccepted]", error.message);
    return { success: false, error: "Не удалось сохранить отметку" };
  }

  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
  return { success: true };
}

// ================================================================
// Фото собранного букета.
//
// Главный страх при заказе цветов — «пришлют не то». Флорист собрал,
// сфотографировал, отправил — клиент видит СВОЙ букет до выезда курьера
// и успевает сказать, если что-то не так.
//
// Отправка отделена от загрузки намеренно: снимок можно переснять и
// заменить, а уйдёт клиенту только то, что флорист сознательно отправил.
// ================================================================

const ORDER_PHOTO_BUCKET = "product-images";
const MAX_ORDER_PHOTO_SIZE = 8 * 1024 * 1024;

/** Потолок на заказ. Двадцать букетов в одном заказе — это уже не розница. */
const MAX_ORDER_PHOTOS = 20;

/**
 * Из публичной ссылки обратно в путь внутри бакета.
 *
 * Разбираем ссылку, а не храним путь отдельной колонкой: пути в массиве
 * и ссылки в массиве пришлось бы держать синхронными, и они однажды
 * разъехались бы. Если ссылка не нашего вида — возвращаем null, и файл
 * просто останется в хранилище.
 */
function storagePathFromPublicUrl(publicUrl: string): string | null {
  const marker = `/storage/v1/object/public/${ORDER_PHOTO_BUCKET}/`;
  const at = publicUrl.indexOf(marker);
  if (at === -1) return null;
  const path = publicUrl.slice(at + marker.length).split("?")[0];
  return path || null;
}

export async function uploadAssembledPhoto(
  orderId: string,
  formData: FormData
): Promise<ActionResult> {
  await requireStaff();

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return { success: false, error: "Файл не выбран" };
  }
  const ext = imageExtension(file.type);
  if (!ext) {
    return { success: false, error: IMAGE_TYPE_ERROR };
  }
  if (file.size > MAX_ORDER_PHOTO_SIZE) {
    return { success: false, error: "Максимальный размер файла — 8 МБ" };
  }

  // Набор читаем ДО загрузки: иначе отказ по лимиту оставил бы файл в
  // хранилище, на который никто не ссылается.
  const { data: current, error: readError } = await getSupabaseAdmin()
    .from("orders")
    .select("assembled_photos")
    .eq("id", orderId)
    .maybeSingle();

  if (readError || !current) {
    console.error("[uploadAssembledPhoto] чтение заказа", readError?.message ?? "нет строки");
    return { success: false, error: "Заказ не найден" };
  }

  const existing = (current.assembled_photos as string[] | null) ?? [];
  if (existing.length >= MAX_ORDER_PHOTOS) {
    return { success: false, error: `Больше ${MAX_ORDER_PHOTOS} фотографий к заказу не прикрепить` };
  }

  const path = `orders/${orderId}/${randomUUID()}.${ext}`;

  const { error: uploadError } = await getSupabaseAdmin()
    .storage.from(ORDER_PHOTO_BUCKET)
    .upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });

  if (uploadError) {
    console.error("[uploadAssembledPhoto]", uploadError.message);
    return { success: false, error: "Не удалось загрузить фото" };
  }

  const {
    data: { publicUrl },
  } = getSupabaseAdmin().storage.from(ORDER_PHOTO_BUCKET).getPublicUrl(path);

  // Снимок ДОБАВЛЯЕТСЯ к набору, а не заменяет его: в заказе может быть
  // несколько букетов, и каждый нужно показать клиенту отдельно.
  const photos = [...existing, publicUrl];

  // Изменение набора сбрасывает отметку об отправке: этот набор клиент
  // ещё не видел, и кнопка «Отправить» должна стать доступной снова.
  const { error } = await getSupabaseAdmin()
    .from("orders")
    .update({ assembled_photos: photos, assembled_photo_sent_at: null })
    .eq("id", orderId);

  if (error) {
    console.error("[uploadAssembledPhoto] запись в заказ", error.message);
    return { success: false, error: "Фото загрузилось, но не привязалось к заказу" };
  }

  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * Убирает один снимок из набора — флорист переснял букет или добавил лишнее.
 *
 * Файл из хранилища тоже удаляем: иначе за год накопится гора снимков,
 * на которые никто не ссылается. Если удалить файл не вышло, ссылку из
 * заказа всё равно убираем — для флориста важен набор, а осиротевший файл
 * это мусор, а не поломка.
 */
export async function removeAssembledPhoto(orderId: string, photoUrl: string): Promise<ActionResult> {
  await requireStaff();

  const { data: current, error: readError } = await getSupabaseAdmin()
    .from("orders")
    .select("assembled_photos")
    .eq("id", orderId)
    .maybeSingle();

  if (readError || !current) {
    console.error("[removeAssembledPhoto] чтение заказа", readError?.message ?? "нет строки");
    return { success: false, error: "Заказ не найден" };
  }

  const photos = ((current.assembled_photos as string[] | null) ?? []).filter((u) => u !== photoUrl);

  const { error } = await getSupabaseAdmin()
    .from("orders")
    .update({ assembled_photos: photos, assembled_photo_sent_at: null })
    .eq("id", orderId);

  if (error) {
    console.error("[removeAssembledPhoto] запись в заказ", error.message);
    return { success: false, error: "Не удалось убрать фото" };
  }

  const path = storagePathFromPublicUrl(photoUrl);
  if (path) {
    const { error: removeError } = await getSupabaseAdmin()
      .storage.from(ORDER_PHOTO_BUCKET)
      .remove([path]);
    if (removeError) {
      console.error("[removeAssembledPhoto] файл остался в хранилище:", removeError.message);
    }
  }

  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

export async function sendAssembledPhoto(orderId: string): Promise<ActionResult> {
  await requireStaff();

  const { data: order } = await getSupabaseAdmin()
    .from("orders")
    .select("assembled_photos")
    .eq("id", orderId)
    .maybeSingle();

  const photos = (order?.assembled_photos as string[] | null) ?? [];
  if (photos.length === 0) {
    return { success: false, error: "Сначала загрузите фото" };
  }

  const result = await sendAssembledPhotoToCustomer(orderId, photos);
  if (!result.ok) return { success: false, error: result.reason };

  await getSupabaseAdmin()
    .from("orders")
    .update({ assembled_photo_sent_at: new Date().toISOString() })
    .eq("id", orderId);

  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * Вписать адрес, который уточнили у получателя.
 *
 * Клиент может заказать букет, не зная адреса («Не знаю адрес» в форме).
 * Студия звонит получателю, и адрес нужно куда-то записать, иначе его не
 * увидят ни флорист, ни курьер. Точку на карте сбрасываем: она от старого.
 */
export async function setOrderAddress(orderId: string, address: string, apartment: string): Promise<ActionResult> {
  await requireStaff();
  const line = address.trim().slice(0, 300);
  if (!line) return { success: false, error: "Впишите улицу и дом" };

  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .update({
      delivery_address: line,
      delivery_apartment: apartment.trim().slice(0, 50) || null,
      delivery_lat: null,
      delivery_lon: null,
      geo_quality: null,
    })
    .eq("id", orderId)
    .eq("is_pickup", false)
    .select("id");
  if (error || !data?.length) {
    console.error("[setOrderAddress]", error?.message ?? "заказ не найден или самовывоз");
    return { success: false, error: "Не удалось сохранить адрес" };
  }
  await refreshOrderWidget(orderId);
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/uchet/zakazy");
  revalidatePath("/uchet/dostavki");
  return { success: true };
}

/**
 * Заказ из Яндекса: вписать получателя, открытку и анонимность — их узнают
 * по телефону (components/admin/orders/SetOrderGift.tsx).
 */
export async function setOrderGift(
  orderId: string,
  gift: { name: string; phone: string; cardText: string; anonymous: boolean }
): Promise<ActionResult> {
  await requireStaff();
  const name = gift.name.trim().slice(0, 200);
  const phone = toE164RussianPhone(gift.phone);
  const card = gift.cardText.trim();
  if (!name) return { success: false, error: "Впишите имя получателя" };
  if (!phone) return { success: false, error: "Проверьте телефон получателя" };
  if (card.length > CARD_TEXT_MAX) return { success: false, error: `Текст открытки длиннее ${CARD_TEXT_MAX} символов` };

  const admin = getSupabaseAdmin();
  const { data: order } = await admin.from("orders").select("customer_name, customer_phone").eq("id", orderId).maybeSingle();
  if (!order) return { success: false, error: "Заказ не найден" };
  const self = phone === order.customer_phone && name === order.customer_name;
  if (self && gift.anonymous) return { success: false, error: "Букет самому покупателю не бывает анонимным — впишите получателя" };

  const { data, error } = await admin
    .from("orders")
    .update({ recipient_name: name, recipient_phone: phone, is_recipient_self: self, card_text: card || null, is_anonymous: gift.anonymous })
    .eq("id", orderId)
    .eq("utm_source", YANDEX_BUY_SOURCE)
    .not("status", "in", "(completed,cancelled)")
    .select("id");
  if (error || !data?.length) {
    console.error("[setOrderGift]", error?.message ?? "не заказ Яндекса или уже закрыт");
    return { success: false, error: "Не удалось сохранить — обновите страницу" };
  }
  await refreshOrderWidget(orderId);
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/uchet", "layout");
  return { success: true };
}

/**
 * Оплату получили не через сайт: наличными или переводом/по СБП на номер.
 *
 * Пока на сайте нет онлайн-оплаты (lib/payments/online.ts), заказ с сайта
 * оплачивают по договорённости — и без отметки курьер видел бы «не оплачено»
 * и мог попросить деньги второй раз. Ставится только на неоплаченный заказ;
 * отличить от оплаты через банк можно по пустому payment_provider_id (его
 * пишет только шлюз).
 *
 * Бонусы Учёта двигаются так же, как при оплате онлайн: списываются
 * потраченные, начисляется процент. Поэтому такой заказ не надо ещё раз
 * пробивать в кассе Учёта — бонусы начислились бы дважды.
 */
export async function markOrderPaid(orderId: string, method: "cash" | "sbp"): Promise<ActionResult> {
  const staff = await requireStaff();
  if (method !== "cash" && method !== "sbp") return { success: false, error: "Неизвестный способ оплаты" };
  if (await closePaymentLink(orderId, "Оплачен другим способом")) {
    revalidatePath(`/admin/orders/${orderId}`);
    return { success: false, error: "Клиент уже заплатил онлайн — второй раз деньги брать не нужно. Обновите страницу" };
  }

  const now = new Date().toISOString();
  const { data, error } = await getSupabaseAdmin()
    .from("orders")
    .update({
      payment_status: "paid",
      paid_at: now,
      payment_checked_at: now,
      payment_method: method,
      // Номер онлайн-платежа убираем: по нему заказ считался бы оплаченным на сайте.
      payment_provider_id: null,
      payment_url: null,
      payment_expires_at: null,
    })
    .eq("id", orderId)
    .eq("payment_status", "pending")
    .neq("status", "cancelled")
    .select("id, order_number, customer_id, bonus_used, total_amount");
  if (error) {
    console.error("[markOrderPaid]", error.message);
    return { success: false, error: "Не удалось отметить оплату — попробуйте ещё раз" };
  }
  if (!data || data.length === 0) {
    return { success: false, error: "Заказ уже оплачен или отменён — обновите страницу" };
  }
  console.log(`[markOrderPaid] заказ ${data[0].order_number}: оплата ${method} отмечена (${staff.fullName})`);

  await settleSiteOrderBonuses({
    id: data[0].id,
    number: data[0].order_number,
    customerId: data[0].customer_id,
    bonusUsed: Number(data[0].bonus_used) || 0,
    total: Number(data[0].total_amount) || 0,
    paidVia: "manual",
  });

  // Живая карточка у клиента — «оплачен».
  await refreshOrderWidget(orderId);

  revalidatePath("/admin/orders");
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/uchet/zakazy");
  revalidatePath("/uchet/dostavki");
  return { success: true };
}
