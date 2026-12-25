import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffUser } from "@/lib/auth/server";
import { canUseSiteOrders } from "@/lib/auth/roles";
import { getSupabaseAdmin } from "@/lib/supabase";
import { OrderStatusControl } from "@/components/admin/orders/OrderStatusControl";
import { FloristAcceptedCheckbox } from "@/components/admin/orders/FloristAcceptedCheckbox";
import { AssembledPhoto } from "@/components/admin/orders/AssembledPhoto";
import { MarkOrderPaid } from "@/components/admin/orders/MarkOrderPaid";
import { SetOrderAddress } from "@/components/admin/orders/SetOrderAddress";
import { SetOrderGift } from "@/components/admin/orders/SetOrderGift";
import { isYandexOrder } from "@/lib/yandex-buy/source";
import { isTelegramLinked } from "@/lib/telegram/bot-link";
import { ContactLink } from "@/components/orders/ContactLink";
import type { OrderStatus } from "@/lib/actions/orders";

export const metadata: Metadata = {
  title: "Заказ — Админка Floria",
};

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

type OrderDetail = {
  id: string;
  order_number: string;
  status: OrderStatus;
  /** Фотографии собранных букетов для клиента — см. AssembledPhoto. */
  assembled_photos: string[] | null;
  assembled_photo_sent_at: string | null;
  payment_status: string;
  payment_method: string | null;
  payment_provider_id: string | null;
  paid_at: string | null;
  customer_widget_message_id: number | null;
  customer_name: string;
  customer_phone: string;
  recipient_name: string;
  recipient_phone: string;
  is_recipient_self: boolean;
  is_pickup: boolean;
  delivery_city: string;
  delivery_address: string | null;
  delivery_apartment: string | null;
  delivery_entrance: string | null;
  delivery_floor: string | null;
  delivery_intercom_code: string | null;
  delivery_date: string;
  delivery_time_from: string | null;
  delivery_time_to: string | null;
  courier_comment: string | null;
  card_text: string | null;
  is_anonymous: boolean;
  items_total: number;
  delivery_price: number;
  discount_total: number;
  bonus_used: number;
  bonus_earned: number;
  total_amount: number;
  admin_comment: string | null;
  created_at: string;
  florist_accepted_at: string | null;
  contact_via: string | null;
  contact_request: boolean;
  utm_source: string | null;
};

type OrderItemRow = {
  id: string;
  product_name: string;
  unit_price: number;
  quantity: number;
  total_price: number;
};

const currency = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0,
});

const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

function timeRangeLabel(from: string | null, to: string | null): string {
  if (!from || !to) return "Как можно скорее";
  return `${from.slice(0, 5)}–${to.slice(0, 5)}`;
}

export default async function AdminOrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaffUser("/admin/orders", canUseSiteOrders);

  const { id } = await params;
  const supabase = getSupabaseAdmin();

  const [{ data: order, error: orderError }, { data: items, error: itemsError }] = await Promise.all([
    supabase.from("orders").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("order_items")
      .select("id, product_name, unit_price, quantity, total_price")
      .eq("order_id", id)
      .order("created_at", { ascending: true }),
  ]);

  if (orderError) console.error("[AdminOrderDetailPage] order", orderError.message);
  if (itemsError) console.error("[AdminOrderDetailPage] items", itemsError.message);
  if (!order) notFound();

  const detail = order as OrderDetail;
  const orderItems = (items ?? []) as OrderItemRow[];
  // Подключён ли заказчик к боту — от этого зависит, дойдут ли фото и этапы.
  const telegram = await isTelegramLinked(detail.customer_phone);
  const fromYandex = isYandexOrder(detail.utm_source);
  const paidHow =
    detail.payment_status !== "paid"
      ? null
      : fromYandex && !detail.payment_method
        ? "онлайн в Яндексе"
      : detail.payment_provider_id
        ? "онлайн на сайте"
        : detail.payment_method === "cash"
          ? "наличными (отметили вручную)"
          : "переводом / по СБП (отметили вручную)";

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      <Link
        href="/admin/orders"
        className="mb-6 inline-flex items-center gap-1 font-body text-sm text-ink/50 transition hover:text-ink"
      >
        ← Все заказы
      </Link>

      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-display text-xs font-semibold uppercase tracking-widest text-gold-600">
            Заказ
          </span>
          <h1 className="mt-1 font-display text-2xl font-bold text-ink sm:text-3xl">{detail.order_number}</h1>
          <p className="mt-1 font-body text-xs text-ink/40">
            Оформлен {dateTimeFormatter.format(new Date(detail.created_at))}
            {fromYandex && " в Яндексе, кнопкой «Купить»"}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <OrderStatusControl orderId={detail.id} status={detail.status} />
          <FloristAcceptedCheckbox orderId={detail.id} accepted={!!detail.florist_accepted_at} />
        </div>
      </div>

      {fromYandex && detail.status !== "cancelled" && detail.status !== "completed" && (
        <div className="mb-6">
          <SetOrderGift
            orderId={detail.id}
            name={detail.recipient_name}
            phone={detail.recipient_phone}
            cardText={detail.card_text}
            anonymous={detail.is_anonymous === true}
          />
        </div>
      )}

      <div className="grid gap-6 sm:grid-cols-2">
        <section className="rounded-3xl border border-lavender-100 bg-white p-6">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wide text-ink/50">Клиент</h2>
          <p className="mt-3 font-body text-sm text-ink">{detail.customer_name}</p>
          <p className="font-body text-sm text-ink/60">{detail.customer_phone}</p>
          {telegram === true && (
            <p className="mt-2 inline-flex rounded-full bg-emerald-50 px-3 py-1 font-body text-xs font-semibold text-emerald-800">
              Telegram-бот подключён{detail.customer_widget_message_id ? " · живая карточка заказа у клиента" : ""}
            </p>
          )}
          {telegram === false && (
            <p className="mt-2 inline-flex rounded-full bg-amber-50 px-3 py-1 font-body text-xs font-semibold text-amber-900">
              Telegram-бот не подключён — фото и новости отправьте сами
            </p>
          )}
          <p className="mt-3 font-body text-sm text-ink/60">
            Связаться:{" "}
            <ContactLink
              via={detail.contact_via}
              phone={detail.customer_phone}
              className="font-medium text-gold-700 underline underline-offset-2"
            />
          </p>
          {detail.contact_request && (
            <p className="mt-2 rounded-xl bg-gold-500/10 px-3 py-2 font-body text-sm font-semibold text-ink">
              Просит уточнить букет — свяжитесь до сборки
            </p>
          )}

          {!detail.is_recipient_self && (
            <>
              <h2 className="mt-5 font-display text-sm font-semibold uppercase tracking-wide text-ink/50">
                Получатель
              </h2>
              <p className="mt-3 font-body text-sm text-ink">{detail.recipient_name}</p>
              <p className="font-body text-sm text-ink/60">{detail.recipient_phone}</p>
            </>
          )}
        </section>

        <section className="rounded-3xl border border-lavender-100 bg-white p-6">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wide text-ink/50">Доставка</h2>
          <p className="mt-3 font-body text-sm text-ink">
            {dateTimeFormatter.format(new Date(detail.delivery_date))}, {timeRangeLabel(detail.delivery_time_from, detail.delivery_time_to)}
          </p>
          {detail.is_pickup ? (
            <p className="mt-1 font-body text-sm text-ink/60">Самовывоз</p>
          ) : !detail.delivery_address && detail.status !== "cancelled" ? (
            <SetOrderAddress orderId={detail.id} recipientPhone={detail.recipient_phone} anonymous={detail.is_anonymous === true} />
          ) : (
            <p className="mt-1 font-body text-sm text-ink/60">
              {detail.delivery_address ? `${detail.delivery_city}, ${detail.delivery_address}` : "адрес не указан"}
              {detail.delivery_apartment && `, кв. ${detail.delivery_apartment}`}
              {detail.delivery_entrance && `, подъезд ${detail.delivery_entrance}`}
              {detail.delivery_floor && `, этаж ${detail.delivery_floor}`}
              {detail.delivery_intercom_code && `, домофон ${detail.delivery_intercom_code}`}
            </p>
          )}
          {detail.courier_comment && (
            <p className="mt-3 rounded-xl bg-lavender-50/60 p-3 font-body text-sm text-ink/70">
              <span className="font-semibold text-ink/50">Комментарий курьеру: </span>
              {detail.courier_comment}
            </p>
          )}
          {detail.card_text && (
            <p className="mt-3 rounded-xl bg-gold-500/5 p-3 font-body text-sm text-ink/70">
              <span className="font-semibold text-ink/50">Текст открытки: </span>
              {detail.card_text}
            </p>
          )}
          {detail.is_anonymous && (
            <p className="mt-3 rounded-xl bg-lavender-100 p-3 font-body text-sm font-semibold text-ink">
              Анонимный букет: открытку не подписывать, курьеру не называть отправителя
            </p>
          )}
        </section>
      </div>

      <AssembledPhoto
        orderId={detail.id}
        photoUrls={detail.assembled_photos ?? []}
        sentAt={detail.assembled_photo_sent_at ?? null}
        telegram={telegram}
      />

      <section className="mt-6 rounded-3xl border border-lavender-100 bg-white p-6">
        <h2 className="font-display text-sm font-semibold uppercase tracking-wide text-ink/50">Состав заказа</h2>
        <ul className="mt-4 flex flex-col gap-3">
          {orderItems.map((item) => (
            <li key={item.id} className="flex items-center justify-between font-body text-sm">
              <span className="text-ink">
                {item.product_name} <span className="text-ink/40">× {item.quantity}</span>
              </span>
              <span className="text-ink/60">{currency.format(item.total_price)}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex flex-col gap-1.5 border-t border-lavender-100 pt-4 font-body text-sm">
          <div className="flex justify-between text-ink/60">
            <span>Товары</span>
            <span>{currency.format(detail.items_total)}</span>
          </div>
          <div className="flex justify-between text-ink/60">
            <span>Доставка</span>
            <span>{currency.format(detail.delivery_price)}</span>
          </div>
          {detail.discount_total > 0 && (
            <div className="flex justify-between text-ink/60">
              <span>Скидка</span>
              <span>−{currency.format(detail.discount_total)}</span>
            </div>
          )}
          {detail.bonus_used > 0 && (
            <div className="flex justify-between text-ink/60">
              <span>Списано бонусов</span>
              <span>−{currency.format(detail.bonus_used)}</span>
            </div>
          )}
          <div className="flex justify-between font-display text-base font-semibold text-ink">
            <span>Итого</span>
            <span>{currency.format(detail.total_amount)}</span>
          </div>
          <div className="mt-2 flex flex-col gap-2">
            {paidHow ? (
              <p className="font-body text-sm font-semibold text-emerald-700">Оплачено {paidHow}</p>
            ) : detail.status === "cancelled" ? (
              <p className="font-body text-sm text-ink/50">Не оплачен, заказ отменён</p>
            ) : (
              <>
                <p className="font-body text-sm font-semibold text-red-700">Не оплачено — отметьте, когда клиент заплатит</p>
                <MarkOrderPaid orderId={detail.id} total={Number(detail.total_amount)} />
              </>
            )}
          </div>
        </div>
      </section>

      {detail.admin_comment && (
        <p className="mt-6 font-body text-xs text-ink/40">{detail.admin_comment}</p>
      )}
    </div>
  );
}
