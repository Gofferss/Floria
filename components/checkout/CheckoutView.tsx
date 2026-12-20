"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddonOffers } from "@/components/cart/AddonOffers";
import { useCart, type CartItem } from "@/components/cart/CartProvider";
import { checkCart } from "@/lib/actions/cart";
import { PayOrderButton } from "@/components/account/PayOrderButton";
import { BotInvite } from "@/components/checkout/BotInvite";
import { createSupabaseBrowserClient } from "@/lib/auth/client";
import { ContactFields } from "@/components/checkout/ContactFields";
import { RecipientFields } from "@/components/checkout/RecipientFields";
import { DeliveryFields } from "@/components/checkout/DeliveryFields";
import { CardMessageField } from "@/components/checkout/CardMessageField";
import { OrderSummaryPanel } from "@/components/checkout/OrderSummaryPanel";
import { BloomMark } from "@/components/ui/BloomMark";
import { ArrowRightIcon, CheckIcon } from "@/components/ui/Icons";
import { trackEvent } from "@/lib/analytics/track";
import { orderPlaced } from "@/lib/metrika";
import { CARD_TEXT_MAX, NO_FILM, composeCardText, isValidFilmTime, type CardFilm } from "@/lib/card-message";
import {
  calcDeliveryPrice,
  contactWay,
  earliestDeliveryDate,
  isAsapAvailable,
  isSlotOver,
  maxBonusForOrder,
  studioNow,
  SAME_DAY_CUTOFF_HOUR,
  isValidPhone,
  isValidEmail,
  type CheckoutPayload,
  type ContactWay,
} from "@/lib/checkout";

type FormErrors = Partial<
  Record<
    | "customerName"
    | "customerPhone"
    | "customerEmail"
    | "recipientName"
    | "recipientPhone"
    | "deliveryDate"
    | "timeSlot"
    | "street"
    | "house"
    | "cardText"
    | "cardFilm"
    | "cardFilmTime",
    string
  >
>;

/**
 * onlinePayment — принимает ли сайт оплату онлайн (lib/payments/online.ts).
 * Нет — заказ оформляется без перехода в банк, студия звонит или пишет в
 * Telegram и договаривается об оплате.
 */
export function CheckoutView({ onlinePayment }: { onlinePayment: boolean }) {
  const { items, subtotal, needsBouquet, clear, syncItems } = useCart();
  // Сверка с каталогом читает корзину, но не должна запускаться от каждой её правки.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [contactVia, setContactVia] = useState<ContactWay>("call");
  const [contactRequest, setContactRequest] = useState(false);
  const [isRecipientSelf, setIsRecipientSelf] = useState(true);
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [isPickup, setIsPickup] = useState(false);
  const [deliveryDate, setDeliveryDate] = useState("");
  const [timeSlot, setTimeSlot] = useState("");
  const [addressUnknownChecked, setAddressUnknown] = useState(false);
  const [street, setStreet] = useState("");
  const [house, setHouse] = useState("");
  const [apartment, setApartment] = useState("");
  const [courierComment, setCourierComment] = useState("");
  const [cardText, setCardText] = useState("");
  const [cardFilm, setCardFilm] = useState<CardFilm>(NO_FILM);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [bonusInput, setBonusInput] = useState("");
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [promoDiscount, setPromoDiscount] = useState(0);
  const [promoStatus, setPromoStatus] = useState<"idle" | "checking" | "applied" | "error">("idle");
  const [promoError, setPromoError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [status, setStatus] = useState<"form" | "submitting" | "success">("form");
  // Заказ создан, а ссылку на оплату получить не удалось — редкий, но
  // возможный случай (банк недоступен). Экран успеха должен сказать об этом.
  const [paymentFailed, setPaymentFailed] = useState(false);
  const [orderNumber, setOrderNumber] = useState("");
  const [orderId, setOrderId] = useState<string | null>(null);
  /** Заказ закрыт бонусами или промокодом целиком — платить нечего. */
  const [nothingToPay, setNothingToPay] = useState(false);
  const [cartNotice, setCartNotice] = useState<string | null>(null);
  /** Сумма, которую сервер насчитал иначе, чем форма: её человек и подтверждает повторным нажатием. */
  const [serverTotal, setServerTotal] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** К какой ошибке прокрутить страницу; новый объект — новая прокрутка. */
  const [problem, setProblem] = useState<{ at: string } | null>(null);

  // Реальный баланс бонусов клиента. Раньше подтягивался по номеру,
  // вписанному в форму, — а сервер после отправки заказа доверял этому
  // же номеру для лимита списания. Из-за этого можно было списать чужие
  // бонусы, просто зная (или подобрав) чей-то телефон. Теперь баланс
  // виден и списываем только для реально вошедшей сессии (SMS-код на
  // /login) — /api/customer-bonus больше не принимает номер, отдаёт
  // баланс только текущего пользователя, то же самое проверяет и
  // /api/orders на момент оформления.
  const [availableBonus, setAvailableBonus] = useState(0);
  /** Бонусы, занятые в другом ещё не оплаченном заказе. */
  const [heldBonus, setHeldBonus] = useState(0);
  const [bonusPercent, setBonusPercent] = useState(0);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadBonusForSession() {
      const supabase = createSupabaseBrowserClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        if (!cancelled) {
          setIsLoggedIn(false);
          setAvailableBonus(0);
        }
        return;
      }

      try {
        const response = await fetch("/api/customer-bonus");
        const result = await response.json();
        if (cancelled) return;
        setIsLoggedIn(Boolean(result?.loggedIn));
        setAvailableBonus(Number(result?.bonusBalance) || 0);
        setHeldBonus(Number(result?.held) || 0);
        setBonusPercent(Number(result?.maxPercent) || 0);
      } catch (error) {
        console.error("Не удалось получить баланс бонусов:", error);
        if (!cancelled) {
          setIsLoggedIn(false);
          setAvailableBonus(0);
        }
      }
    }

    loadBonusForSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Корзина могла пролежать неделю: сверяем цены и наличие с каталогом, чтобы
  // человек видел ту же сумму, на которую сервер оформит заказ.
  const refreshCart = useCallback(async () => {
    const before = itemsRef.current;
    if (before.length === 0) return;
    try {
      const fresh = await checkCart(before.map((i) => ({ id: i.id, productSlug: i.productSlug, size: i.size })));
      const gone: string[] = [];
      let priceChanged = false;
      const patch = new Map<string, Partial<CartItem> | null>();
      for (const f of fresh) {
        const old = before.find((i) => i.id === f.id);
        if (!old) continue;
        if (!f.available) {
          gone.push(old.name);
          patch.set(f.id, null);
          continue;
        }
        if (f.price !== old.price) priceChanged = true;
        patch.set(f.id, { name: f.name, size: f.size, price: f.price, image: f.image, availabilityMode: f.availabilityMode, isAddon: f.isAddon });
      }
      syncItems(patch);
      const notes = [
        gone.length > 0 && `Убрали из корзины то, чего сейчас нет в каталоге: ${gone.join(", ")}.`,
        priceChanged && "Цены в корзине обновились — проверьте сумму.",
      ].filter(Boolean);
      if (notes.length > 0) setCartNotice(notes.join(" "));
    } catch (error) {
      // Сверка — подсказка. Не вышла — сумму всё равно проверит сервер.
      console.error("Не удалось сверить корзину с каталогом:", error);
    }
  }, [syncItems]);

  const hasItems = items.length > 0;
  useEffect(() => {
    if (hasItems) void refreshCart();
    // Один раз, когда корзина прочиталась из браузера.
  }, [hasItems, refreshCart]);

  // Спросить адрес можно только у другого человека и только при доставке.
  const addressUnknown = addressUnknownChecked && !isRecipientSelf && !isPickup;

  // «Под заказ» в корзине сдвигает минимальную дату — товар нужно успеть
  // собрать. Итоговую проверку всё равно делает сервер, здесь — подсказка
  // и ограничение календаря, чтобы клиент не выбрал заведомо невозможное.
  const hasMadeToOrder = useMemo(
    () => items.some((item) => item.availabilityMode === "made_to_order"),
    [items]
  );
  const minDate = useMemo(() => earliestDeliveryDate({ hasMadeToOrder }), [hasMadeToOrder]);
  const isAfterCutoff = useMemo(() => studioNow().getUTCHours() >= SAME_DAY_CUTOFF_HOUR, []);

  // Если выбранная дата стала недоступной (сменили корзину, наступил
  // вечер) — подставляем ближайшую возможную, чтобы форма не отправляла
  // заведомо отклоняемое значение.
  useEffect(() => {
    if (!deliveryDate || deliveryDate < minDate) setDeliveryDate(minDate);
  }, [minDate, deliveryDate]);

  // Выбрали «8:00–10:00» на завтра, а потом переставили дату на сегодня —
  // прошедшее время снимаем, чтобы его не отправили.
  useEffect(() => {
    if (timeSlot && (isSlotOver(timeSlot, deliveryDate) || (timeSlot === "asap" && !isAsapAvailable(deliveryDate)))) {
      setTimeSlot("");
    }
  }, [timeSlot, deliveryDate]);

  const deliveryPrice = calcDeliveryPrice({ isPickup, timeSlot, itemsTotal: subtotal });
  // Предел бонусов считает та же функция, что и на сервере (см.
  // /api/orders): показать больше, чем он спишет, значит обмануть.
  const amountAfterDiscount = Math.max(subtotal + deliveryPrice - promoDiscount, 0);
  const maxBonus = Math.min(availableBonus, maxBonusForOrder({ itemsTotal: subtotal, discount: promoDiscount, percent: bonusPercent }));
  // Целые бонусы — как считает сервер: иначе итог разошёлся бы на копейки.
  const bonusApplied = Math.min(Math.max(Math.round(Number(bonusInput) || 0), 0), maxBonus);
  const total = Math.max(amountAfterDiscount - bonusApplied, 0);

  async function handleApplyPromo() {
    if (!promoInput.trim() || promoStatus === "checking") return;

    if (!isValidPhone(customerPhone)) {
      setPromoStatus("error");
      setPromoError("Сначала укажите ваш телефон");
      return;
    }

    setPromoStatus("checking");
    setPromoError(null);

    try {
      const response = await fetch("/api/promo/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: promoInput, customerPhone, itemsTotal: subtotal }),
      });
      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(result?.error ?? "Не удалось проверить промокод");
      }

      setAppliedPromoCode(promoInput.trim().toUpperCase());
      setPromoDiscount(Number(result?.discountAmount) || 0);
      setPromoStatus("applied");
    } catch (error) {
      setAppliedPromoCode(null);
      setPromoDiscount(0);
      setPromoStatus("error");
      setPromoError(error instanceof Error ? error.message : "Не удалось проверить промокод");
    }
  }

  function handleRemovePromo() {
    setAppliedPromoCode(null);
    setPromoDiscount(0);
    setPromoStatus("idle");
    setPromoError(null);
    setPromoInput("");
  }

  // Промокод проверен под конкретный телефон (лимит "на клиента" считается
  // по нему) — если телефон поменяли после применения, старая проверка
  // больше не гарантированно верна, просим применить код заново.
  useEffect(() => {
    if (appliedPromoCode) handleRemovePromo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerPhone]);

  // С корзиной то же: скидка посчитана от прежней суммы. Код оставляем в
  // поле — достаточно нажать «Применить» ещё раз.
  useEffect(() => {
    if (!appliedPromoCode) return;
    setAppliedPromoCode(null);
    setPromoDiscount(0);
    setPromoStatus("error");
    setPromoError("Состав корзины изменился — примените промокод ещё раз");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal]);

  // Человек поправил заказ — сумма от сервера к нему больше не относится.
  useEffect(() => setServerTotal(null), [total]);

  const checkoutItems = useMemo(
    () =>
      items.map((item) => ({
        productSlug: item.productSlug,
        name: item.name,
        size: item.size,
        price: item.price,
        quantity: item.quantity,
        image: item.image,
        isAddon: item.isAddon,
      })),
    [items]
  );

  function validate(): boolean {
    const next: FormErrors = {};
    if (!customerName.trim()) next.customerName = "Укажите имя";
    if (!isValidPhone(customerPhone)) next.customerPhone = "Проверьте номер телефона";
    if (!customerEmail.trim()) next.customerEmail = "Укажите почту — на неё придёт чек";
    else if (!isValidEmail(customerEmail)) next.customerEmail = "Проверьте адрес почты";
    if (!isRecipientSelf) {
      if (!recipientName.trim()) next.recipientName = "Укажите имя получателя";
      if (!isValidPhone(recipientPhone)) next.recipientPhone = "Проверьте номер телефона";
    }
    if (!deliveryDate) next.deliveryDate = "Выберите дату";
    else if (deliveryDate < minDate) next.deliveryDate = "На эту дату уже нельзя — выберите позже";
    if (!timeSlot) next.timeSlot = "Выберите время";
    else if (isSlotOver(timeSlot, deliveryDate)) next.timeSlot = "Это время на сегодня уже прошло — выберите другое";
    // При самовывозе адрес не нужен — клиент забирает из студии.
    if (!isPickup && !addressUnknown) {
      if (!street.trim()) next.street = "Укажите улицу";
      if (!house.trim()) next.house = "Укажите номер дома";
    }
    // Время без фильма или время с ошибкой — не выбрасываем молча: человек
    // рассчитывает, что получатель найдёт сцену, и должен узнать, что
    // строка на открытку не попадёт.
    if (cardFilm.on && cardFilm.time) {
      if (!cardFilm.title.trim()) next.cardFilm = "Укажите фильм";
      if (!isValidFilmTime(cardFilm.time)) next.cardFilmTime = "Например, 1:55:10";
    }
    if (composeCardText(cardText, cardFilm).length > CARD_TEXT_MAX) {
      next.cardText = `Открытка вмещает ${CARD_TEXT_MAX} символов — сократите текст`;
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  // Кнопка внизу, а ошибка может быть в самом верху: на телефоне казалось,
  // что кнопка не работает. Показываем человеку, что именно поправить, —
  // эффектом, чтобы ошибка к этому моменту уже была на странице.
  useEffect(() => {
    if (!problem) return;
    document.querySelector(problem.at)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [problem]);

  async function handleSubmit() {
    if (items.length === 0 || status === "submitting") return;
    if (!consentGiven) return;
    if (!validate()) {
      setProblem({ at: "[data-field-error]" });
      return;
    }

    trackEvent("button_click", onlinePayment ? "Перейти к оплате" : "Оформить заказ");
    setStatus("submitting");
    setSubmitError(null);

    const payload: CheckoutPayload = {
      customerName,
      customerPhone,
      customerEmail: customerEmail.trim(),
      contactVia,
      contactRequest,
      isRecipientSelf,
      recipientName: isRecipientSelf ? customerName : recipientName,
      recipientPhone: isRecipientSelf ? customerPhone : recipientPhone,
      isPickup,
      deliveryDate,
      deliveryTimeSlot: timeSlot,
      deliveryAddress: isPickup || addressUnknown ? "" : `${street}, ${house}`,
      addressUnknown,
      deliveryApartment: isPickup || addressUnknown ? "" : apartment,
      courierComment: isPickup ? "" : courierComment,
      // Текст и момент из фильма — одной строкой: так открытку видят
      // флорист, курьер и Учёт, ничего нового им читать не нужно.
      cardText: composeCardText(cardText, cardFilm),
      // Себе анонимно не дарят: если галочку поставили, а потом
      // переключились на «получатель — я», она не должна уехать в заказ.
      isAnonymous: !isRecipientSelf && isAnonymous,
      bonusUsed: bonusApplied,
      promoCode: appliedPromoCode,
      items: checkoutItems,
      itemsTotal: subtotal,
      deliveryPrice,
      totalAmount: serverTotal ?? total,
    };

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const result = await response.json().catch(() => null);

      if (result?.code === "total_changed") {
        await refreshCart();
        setServerTotal(Number(result.totalAmount));
      }
      if (!response.ok) {
        throw new Error(result?.error ?? "Не удалось оформить заказ. Попробуйте ещё раз.");
      }

      setOrderNumber(result?.orderNumber ?? "");
      setOrderId(result?.orderId ?? null);
      orderPlaced(
        result?.orderNumber ?? "",
        serverTotal ?? total,
        items.map((i) => ({ id: i.productSlug, name: i.name, price: i.price, quantity: i.quantity, variant: i.size || undefined }))
      );

      // ================================================================
      // Заказ создан — уводим на оплату.
      //
      // Корзину чистим ДО перехода: человек уходит на сайт банка и может
      // вернуться кнопкой «назад». Если корзина останется полной, он
      // увидит те же букеты и оформит второй такой же заказ.
      //
      // Сбой создания платежа НЕ откатывает заказ: он уже в базе, и
      // правильнее показать «оплатите по ссылке», чем стереть всё, что
      // человек заполнял пять минут.
      // ================================================================
      clear();

      // Онлайн-оплаты пока нет — заказ принят, дальше студия на связи сама.
      if (!onlinePayment) {
        setStatus("success");
        return;
      }

      const payResponse = await fetch("/api/payments/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: result?.orderId }),
      });

      const payResult = await payResponse.json().catch(() => null);

      if (payResponse.ok && payResult?.paymentUrl) {
        window.location.href = payResult.paymentUrl as string;
        return;
      }

      if (payResponse.ok && payResult?.paid) {
        setNothingToPay(true);
        setStatus("success");
        return;
      }

      console.error("Не удалось создать оплату:", payResult?.error);
      setPaymentFailed(true);
      setStatus("success");
    } catch (error) {
      console.error("Ошибка оформления заказа:", error);
      setSubmitError(
        error instanceof Error ? error.message : "Не удалось оформить заказ. Попробуйте ещё раз."
      );
      setStatus("form");
      setProblem({ at: "[data-submit-error]" });
    }
  }

  // ---------- Экран успеха ----------
  if (status === "success") {
    return (
      <div className="ym-hide-content mx-auto flex max-w-xl flex-col items-center px-4 py-20 text-center sm:px-6">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gold-500 text-white">
          <CheckIcon className="h-7 w-7" />
        </span>
        <h1 className="mt-6 font-display text-2xl font-bold text-ink sm:text-3xl">
          Заказ {orderNumber} принят
        </h1>
        {nothingToPay ? (
          <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
            Доплачивать ничего не нужно: заказ закрыт бонусами или промокодом и уже передан
            флористу.{" "}
            {contactRequest
              ? `Скоро ${contactWay(contactVia).soon}, чтобы уточнить букет. Ваш номер: ${customerPhone}.`
              : `Если понадобится что-то уточнить, ${contactWay(contactVia).soon}. Ваш номер: ${customerPhone}.`}
          </p>
        ) : paymentFailed ? (
          // Сюда попадают, только если заказ создался, а платёж — нет.
          // Не делаем вид, что всё хорошо: человек ждёт оплаты, и молчание
          // про неё обернётся звонком «а вы мой заказ получили?».
          <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
            Заказ сохранён, но открыть оплату не получилось. Мы позвоним вам на{" "}
            {customerPhone} и поможем оплатить — или наберите нас сами, номер внизу
            страницы.
            {orderId && (
              <span className="mt-4 flex justify-center">
                <PayOrderButton orderId={orderId} />
              </span>
            )}
          </p>
        ) : !onlinePayment ? (
          <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
            Скоро {contactWay(contactVia).soon}, чтобы {contactRequest ? "уточнить букет" : "подтвердить заказ"} и
            договориться об оплате. Ваш номер: {customerPhone}. Спасибо, что выбрали Floria!
          </p>
        ) : (
          <p className="mt-3 font-body text-base leading-relaxed text-ink/60">
            Мы свяжемся с вами по телефону {customerPhone} в ближайшее время, чтобы
            подтвердить детали. Спасибо, что выбрали Floria!
          </p>
        )}
        <Link
          href="/catalog"
          className="mt-8 inline-flex items-center gap-2 rounded-full bg-gold-500 px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide text-white transition hover:bg-gold-600"
        >
          Вернуться в каталог
          <ArrowRightIcon className="h-4 w-4" />
        </Link>

        <BotInvite />
      </div>
    );
  }

  // ---------- Пустая корзина или одни дополнения ----------
  if (items.length === 0 || needsBouquet) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-20 text-center sm:px-6">
        <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-lavender-100 to-gold-50 text-lavender-400">
          <BloomMark className="h-11 w-11" />
        </div>
        <h1 className="mt-6 font-display text-2xl font-bold text-ink">
          {needsBouquet ? "Не хватает букета" : "Корзина пуста"}
        </h1>
        <p className="mt-3 font-body text-base text-ink/60">
          {needsBouquet
            ? "Дополнения привозим вместе с букетом. Выберите букет — то, что уже в корзине, останется."
            : "Добавьте букет из каталога, чтобы оформить заказ."}
        </p>
        <Link
          href="/catalog"
          className="mt-8 inline-flex items-center gap-2 rounded-full bg-gold-500 px-8 py-4 font-display text-sm font-semibold uppercase tracking-wide text-white transition hover:bg-gold-600"
        >
          В каталог
          <ArrowRightIcon className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  // ---------- Форма ----------
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      <span className="font-display text-xs font-semibold uppercase tracking-widest text-gold-600">
        Оформление заказа
      </span>
      <h1 className="mt-2 font-display text-3xl font-bold text-ink sm:text-4xl">
        Почти готово
      </h1>

      {cartNotice && (
        <div className="mt-6 rounded-2xl border border-gold-400/40 bg-gold-300/20 px-4 py-3 font-body text-sm text-ink/80">
          {cartNotice}
        </div>
      )}

      {submitError && (
        <div data-submit-error className="mt-6 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 font-body text-sm text-red-700">
          {submitError}
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-10 lg:grid-cols-[1fr_380px] lg:gap-14">
        <div className="flex flex-col gap-8 divide-y divide-lavender-100 [&>section:not(:first-child)]:pt-8">
          <ContactFields
            name={customerName}
            phone={customerPhone}
            email={customerEmail}
            onNameChange={setCustomerName}
            onPhoneChange={setCustomerPhone}
            onEmailChange={setCustomerEmail}
            contactVia={contactVia}
            onContactViaChange={setContactVia}
            contactRequest={contactRequest}
            onContactRequestChange={setContactRequest}
            contactHint={
              onlinePayment
                ? "Обратимся, только если понадобится что-то уточнить."
                : "Свяжемся сами: подтвердим заказ и договоримся об оплате."
            }
            errors={{
              name: errors.customerName,
              phone: errors.customerPhone,
              email: errors.customerEmail,
            }}
          />
          <RecipientFields
            isSelf={isRecipientSelf}
            onToggleSelf={setIsRecipientSelf}
            name={recipientName}
            phone={recipientPhone}
            onNameChange={setRecipientName}
            onPhoneChange={setRecipientPhone}
            errors={{ name: errors.recipientName, phone: errors.recipientPhone }}
          />
          <DeliveryFields
            isPickup={isPickup}
            onPickupChange={setIsPickup}
            date={deliveryDate}
            onDateChange={setDeliveryDate}
            minDate={minDate}
            hasMadeToOrder={hasMadeToOrder}
            isAfterCutoff={isAfterCutoff}
            timeSlot={timeSlot}
            onTimeSlotChange={setTimeSlot}
            canSkipAddress={!isRecipientSelf}
            addressUnknown={addressUnknown}
            onAddressUnknownChange={setAddressUnknown}
            street={street}
            onStreetChange={setStreet}
            house={house}
            onHouseChange={setHouse}
            apartment={apartment}
            onApartmentChange={setApartment}
            comment={courierComment}
            onCommentChange={setCourierComment}
            errors={{
              date: errors.deliveryDate,
              timeSlot: errors.timeSlot,
              street: errors.street,
              house: errors.house,
            }}
          />
          <CardMessageField
            value={cardText}
            onChange={setCardText}
            film={cardFilm}
            onFilmChange={setCardFilm}
            showAnonymous={!isRecipientSelf}
            anonymous={isAnonymous}
            onAnonymousChange={setIsAnonymous}
            errors={{ text: errors.cardText, film: errors.cardFilm, filmTime: errors.cardFilmTime }}
          />
          <AddonOffers active className="max-w-xl" />
        </div>

        <div className="lg:sticky lg:top-28 lg:self-start">
          <OrderSummaryPanel
            items={checkoutItems}
            itemsTotal={subtotal}
            deliveryPrice={deliveryPrice}
            promoInput={promoInput}
            onPromoInputChange={setPromoInput}
            onApplyPromo={handleApplyPromo}
            onRemovePromo={handleRemovePromo}
            appliedPromoCode={appliedPromoCode}
            promoDiscount={promoDiscount}
            promoStatus={promoStatus}
            promoError={promoError}
            bonusInput={bonusInput}
            onBonusInputChange={setBonusInput}
            bonusApplied={bonusApplied}
            availableBonus={maxBonus}
            heldBonus={heldBonus}
            bonusPercent={bonusPercent}
            isLoggedIn={isLoggedIn}
            total={serverTotal ?? total}
            onSubmit={handleSubmit}
            onlinePayment={onlinePayment}
            isSubmitting={status === "submitting"}
            consentGiven={consentGiven}
            onConsentChange={setConsentGiven}
          />
        </div>
      </div>
    </div>
  );
}
