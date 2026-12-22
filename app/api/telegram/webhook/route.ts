import { answerPanelQuery, handlePanelCallback, isPanelChat, sendOwnerPanel, type WidgetQuery } from "@/lib/telegram/owner-panel";
import { handleOwnerPhoto, handleOwnerPhotoText, handlePhotoCallback, handlePhotoCaptionText, type IncomingPhoto } from "@/lib/telegram/photo-jobs";
import { NextResponse } from "next/server";
import crypto from "node:crypto";
import {
  sendMessage,
  editMessageText,
  editMessageReplyMarkup,
  deleteMessage,
  answerCallbackQuery,
  type InlineKeyboardMarkup,
  type ReplyKeyboardMarkup,
} from "@/lib/telegram/bot";
import { parseReminderDate, formatDayMonth } from "@/lib/telegram/date-parse";
import { CONTACTS } from "@/lib/contacts";
import { saveOrderFeedback } from "@/lib/telegram/order-notify";
import { toE164RussianPhone } from "@/lib/phone-mask";
import { sendPhoneOtp, verifyPhoneOtp } from "@/lib/auth/otp";
import { bonusBalanceByPhone } from "@/lib/bonuses";
import {
  ensureBotUser,
  addReminder,
  listReminders,
  getReminder,
  updateReminder,
  deleteReminder,
  getSession,
  setSession,
  nextOccurrence,
  type BotReminder,
  type BotSession,
} from "@/lib/telegram/reminders";
import {
  findRecurringOccasionCandidates,
  isOccasionDismissed,
  dismissOccasion,
  linkBotUserPhone,
} from "@/lib/telegram/occasions";

// Node-рантайм ради crypto.timingSafeEqual и service-role supabase-js
// клиента — та же причина, что у остальных внутренних роутов проекта.
export const runtime = "nodejs";

// ================================================================
// Вебхук бота-напоминальщика Floria. Диалог многошаговый, а вебхук
// Telegram стейтлесс — состояние между сообщениями хранится в таблице
// bot_sessions (lib/telegram/reminders.ts), включая id "рабочего"
// сообщения (pending.menuMessageId): вместо того чтобы на каждый шаг
// слать новое сообщение, бот держит только ОДНО активное своё сообщение
// и меняет его — см. render() и RenderMode ниже. Два способа "сменить
// экран", по источнику события:
//
//   - клик по кнопке (callback_query) → EDIT на месте (editMessageText).
//     Пользователь и так смотрит именно в это сообщение — тут это и
//     быстро, и не дёргает скролл.
//   - ответ обычным текстом (дата, телефон, число дней) → DELETE
//     старого рабочего сообщения + отправка нового. Если вместо этого
//     редактировать старое, оно рискует остаться далеко вверху экрана,
//     пока сообщения самого пользователя (а их бывает несколько подряд,
//     если он не сразу попал в нужный формат) уезжают вниз — тогда
//     кажется, что бот не отвечает, хотя он просто "ответил" где-то
//     невидимо в истории чата. Удаление+новое сообщение держит ответ
//     бота рядом с тем, что печатает пользователь, и при этом в чате
//     всё равно висит только одно сообщение бота одновременно — то же
//     сокращение "простыни", просто отслеживающее место, а не только
//     количество сообщений.
//
// Текст, который печатает сам пользователь, никогда не трогаем —
// удаляется только СВОЁ сообщение бота, и только предыдущее рабочее.
//
// Сама рассылка "за N дней до даты" сюда не входит — см.
// app/api/telegram/send-due-reminders, его дёргает по расписанию n8n
// (в этом вебхуке только диалог с пользователем).
// ================================================================

function isValidSecret(received: string | null, expected: string): boolean {
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const MAIN_MENU: InlineKeyboardMarkup = {
  inline_keyboard: [
    [{ text: "🎁 Узнать бонусный баланс", callback_data: "bonus_balance" }],
    [{ text: "➕ Добавить напоминание", callback_data: "add" }],
    [{ text: "📋 Мои напоминания", callback_data: "list" }],
    [{ text: "🔐 Получать код входа сюда", callback_data: "link_phone" }],
    [{ text: "🌐 Наш сайт", url: CONTACTS.siteUrl }],
    [{ text: "📱 Каталог в Telegram", url: CONTACTS.telegram }],
  ],
};

const CANCEL_KEYBOARD: InlineKeyboardMarkup = {
  inline_keyboard: [[{ text: "◀️ Отмена", callback_data: "menu" }]],
};

const WELCOME_TEXT =
  "Здравствуйте! 🌸 Я — помощник студии цветов Floria в Симферополе.\n\n" +
  "Подскажу баланс бонусов, заранее напомню о дне рождения или годовщине, " +
  "чтобы вы точно успели с букетом, и помогу быстрее оформить заказ.\n\n" +
  "С чего начнём?";

const ADD_PROMPT =
  "Напишите, что и когда напомнить, одним сообщением.\n\n" +
  "Например: «День рождения жены 17.08» или «Годовщина 5 марта».";

const PARSE_ERROR_TEXT =
  "Не нашёл дату в сообщении 🤔 Укажите её числом (17.08) или словами (17 августа), например: «День рождения жены 17.08».";

const REMIND_DAYS_PICKS = [3, 7, 10, 14, 30];

function remindDaysPromptText(day: number, month: number): string {
  return (
    `За сколько дней до ${formatDayMonth(day, month)} напомнить?\n\n` +
    "Выберите вариант или напишите своё число, например: 21."
  );
}

function remindDaysKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      REMIND_DAYS_PICKS.map((n) => ({ text: `${n}`, callback_data: `remind_days:${n}` })),
      [{ text: "◀️ Отмена", callback_data: "menu" }],
    ],
  };
}

const REMIND_DAYS_INVALID_TEXT = "Нужно целое число от 1 до 365 🤔 Сколько дней напомнить заранее?";

const BONUS_PHONE_PROMPT =
  "Введите номер телефона, на который оформлялись заказы (или который " +
  "зарегистрирован в студии) — пришлю баланс бонусов.\n\n" +
  "Например: +7 978 123-45-67";

const BONUS_INVALID_PHONE_TEXT =
  "Не похоже на номер телефона 🤔 Введите 10 цифр после +7, например: +7 978 123-45-67";

const BONUS_ERROR_TEXT = "Не получилось проверить баланс — сервис временно недоступен. Попробуйте чуть позже 🙏";

// Баланс бонусов — чувствительные данные (по сути деньги), поэтому перед
// показом номер подтверждаем кодом из СМС — тем же способом, что и вход
// на сайте (lib/auth/otp.ts). Без этого шага кто угодно, зная чужой
// номер, мог бы узнать (а на сайте раньше — ещё и потратить) чужие бонусы.
function otpPromptText(displayPhone: string): string {
  return `Отправили код на ${displayPhone} — введите его, чтобы посмотреть баланс.\n\nКод действует несколько минут.`;
}

const OTP_SEND_ERROR_TEXT = "Не получилось отправить код — проверьте номер или попробуйте чуть позже 🙏";
const OTP_INVALID_TEXT = "Неверный или устаревший код 🤔 Проверьте и попробуйте снова.";

// ================================================================
// Привязка номера через "поделиться контактом" — отдельно от проверки
// бонуса выше: там номер подтверждается кодом из СМС, потому что вводится
// текстом (мог бы ввести чужой). Здесь Telegram сам присылает номер,
// привязанный к аккаунту нажавшего кнопку (contact.user_id), — второй
// код не нужен, это и так подтверждённый номер, но per contact.user_id
// обязательно сверяем с отправителем (см. handleMessage), иначе можно
// было бы прислать боту чужую визитку и получать чужие коды входа.
// ================================================================

const LINK_PHONE_PROMPT_TEXT =
  "Поделитесь номером телефона — и в следующий раз код для входа на сайт " +
  "придёт сюда, в Telegram, а не по СМС. Быстрее и без сбоев у операторов связи.";

const LINK_PHONE_KEYBOARD: ReplyKeyboardMarkup = {
  keyboard: [[{ text: "📱 Поделиться номером", request_contact: true }], [{ text: "◀️ Отмена" }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

const LINK_PHONE_SUCCESS_TEXT = "Готово! Теперь код для входа на сайт будет приходить сюда. 🎉";

// Тексты отказов не заканчиваются тупиком: после каждого человек попадает
// либо на ввод номера с подтверждением кодом, либо в главное меню.
const LINK_PHONE_WRONG_CONTACT_TEXT =
  "Это визитка другого человека — привязать её к вашему чату нельзя 🙏\n\n" +
  "Давайте иначе: введите свой номер, и я пришлю на него код для подтверждения.";

const LINK_PHONE_NO_USER_ID_TEXT =
  "Telegram не передал подтверждение, что номер ваш — так бывает при некоторых " +
  "настройках приватности.\n\nНичего страшного: введите номер, и я пришлю на него код.";

const LINK_PHONE_BY_CODE_PROMPT =
  "Введите свой номер телефона — пришлю на него код для подтверждения.\n\n" +
  "После этого код для входа на сайт будет приходить сюда, в Telegram.\n\n" +
  "Например: +7 978 123-45-67";

const LINK_PHONE_INVALID_PHONE_TEXT =
  "Пока я умею работать только с российскими номерами (+7) — доставка и бонусы " +
  "у нас завязаны на них.\n\nЕсли у вас российский номер, напишите нам, разберёмся.";

function formatPhoneForDisplay(e164: string): string {
  // +79781234567 → +7 978 123-45-67
  const d = e164.slice(2);
  return `+7 ${d.slice(0, 3)} ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type TelegramUpdate = {
  message?: {
    message_id: number;
    chat: { id: number };
    from?: { id: number; first_name?: string; username?: string; is_bot?: boolean };
    text?: string;
    contact?: { phone_number: string; user_id?: number };
    /** Фото букета от владельца — lib/telegram/photo-jobs.ts. */
    photo?: IncomingPhoto["photo"];
    document?: IncomingPhoto["document"];
    caption?: string;
    media_group_id?: string;
    /** Служебное «… закрепил(а) сообщение» — приходит, когда бот закрепляет панель. */
    pinned_message?: unknown;
  };
  callback_query?: {
    id: string;
    from: { id: number; first_name?: string; username?: string };
    message?: { message_id: number; chat: { id: number } };
    data?: string;
  };
  /** Запрос из живой карточки (виджета) — панель владельца, lib/telegram/owner-panel.ts. */
  widget_query?: WidgetQuery;
};

/**
 * "edit" — событие пришло из клика по кнопке, messageId точно известен
 * (Telegram присылает его в самом callback_query) и точно свежий.
 * "fresh" — событие пришло из текста пользователя; oldMessageId — то,
 * что было активным рабочим сообщением до этого (может быть null,
 * если это первое сообщение вообще).
 */
type RenderMode = { kind: "edit"; messageId: number } | { kind: "fresh"; oldMessageId: number | null };

/**
 * Единая точка показа "рабочего экрана" — см. RenderMode и комментарий
 * в начале файла. Вызывающий код каждый раз обязан сохранить
 * возвращённый id обратно в сессию (pending.menuMessageId).
 */
async function render(chatId: number, mode: RenderMode, text: string, keyboard?: InlineKeyboardMarkup): Promise<number> {
  if (mode.kind === "edit") {
    try {
      await editMessageText(chatId, mode.messageId, text, keyboard);
      return mode.messageId;
    } catch (error) {
      console.warn("[render] edit failed, falling back to delete+send:", error);
    }
  }

  const staleId = mode.kind === "edit" ? mode.messageId : mode.oldMessageId;
  if (staleId) {
    try {
      await deleteMessage(chatId, staleId);
    } catch (error) {
      console.warn("[render] delete of stale message failed (likely already gone):", error);
    }
  }
  const sent = await sendMessage(chatId, text, keyboard);
  return sent.message_id;
}

function menuMessageIdOf(session: BotSession): number | null {
  const id = session.pending.menuMessageId;
  return typeof id === "number" ? id : null;
}

function remindersListText(reminders: BotReminder[]): string {
  if (reminders.length === 0) return "Напоминаний пока нет.";
  return reminders
    .map((r, i) => {
      const occurrence = nextOccurrence(r.eventDay, r.eventMonth);
      return (
        `${i + 1}. <b>${escapeHtml(r.title)}</b>\n` +
        `Напомню за ${r.remindDaysBefore} дн. до ${formatDayMonth(r.eventDay, r.eventMonth)} (${occurrence.getUTCFullYear()})`
      );
    })
    .join("\n\n");
}

function remindersListKeyboard(reminders: BotReminder[], confirmDeleteId?: string): InlineKeyboardMarkup {
  const rows = reminders.map((r, i) => {
    if (r.id === confirmDeleteId) {
      return [
        { text: "Да, удалить", callback_data: `delete_confirm:${r.id}` },
        { text: "Отмена", callback_data: `delete_cancel:${r.id}` },
      ];
    }
    return [
      { text: `✏️ ${i + 1}`, callback_data: `edit:${r.id}` },
      { text: `🗑 ${i + 1}`, callback_data: `delete:${r.id}` },
    ];
  });
  rows.push([{ text: "◀️ Меню", callback_data: "menu" }]);
  return { inline_keyboard: rows };
}

async function showMainMenu(chatId: number, mode: RenderMode): Promise<void> {
  const newId = await render(chatId, mode, WELCOME_TEXT, MAIN_MENU);
  await setSession(chatId, "idle", { menuMessageId: newId });
}

async function startAddFlow(chatId: number, mode: RenderMode): Promise<void> {
  const newId = await render(chatId, mode, ADD_PROMPT, CANCEL_KEYBOARD);
  await setSession(chatId, "awaiting_add", { menuMessageId: newId });
}

async function startBonusFlow(chatId: number, mode: RenderMode): Promise<void> {
  const newId = await render(chatId, mode, BONUS_PHONE_PROMPT, CANCEL_KEYBOARD);
  await setSession(chatId, "awaiting_phone", { menuMessageId: newId });
}

/**
 * Тот же путь, что и у проверки баланса (состояние awaiting_phone,
 * подтверждение кодом), но с другим приглашением: сюда человек попадает не
 * за бонусами, а потому что кнопка «Поделиться номером» не сработала.
 * Спрашивать его про баланс в этот момент — сбивать с толку.
 *
 * Номер по итогам всё равно привяжется: handleBonusOtpSubmitted после
 * верного кода делает и revealBonusBalance, и linkBotUserPhone.
 */
async function startPhoneLinkByCode(chatId: number, mode: RenderMode): Promise<void> {
  const newId = await render(chatId, mode, LINK_PHONE_BY_CODE_PROMPT, CANCEL_KEYBOARD);
  await setSession(chatId, "awaiting_phone", { menuMessageId: newId });
}

async function showReminders(chatId: number, mode: RenderMode): Promise<void> {
  const reminders = await listReminders(chatId);
  const newId = await render(chatId, mode, remindersListText(reminders), remindersListKeyboard(reminders));
  await setSession(chatId, "idle", { menuMessageId: newId });
}

/** Общий финальный шаг для "добавить" и "изменить" — оба доходят сюда после выбора срока напоминания. */
async function finalizeReminder(chatId: number, session: BotSession, remindDaysBefore: number, mode: RenderMode): Promise<void> {
  const pending = session.pending as {
    mode?: "add" | "edit";
    title?: string;
    day?: number;
    month?: number;
    editingId?: string;
  };

  if (!pending.title || !pending.day || !pending.month) {
    const newId = await render(chatId, mode, "Что-то пошло не так, начните заново.", MAIN_MENU);
    await setSession(chatId, "idle", { menuMessageId: newId });
    return;
  }

  let resultText: string;
  if (pending.mode === "edit" && pending.editingId) {
    const ok = await updateReminder(pending.editingId, chatId, pending.title, pending.day, pending.month, remindDaysBefore);
    resultText = ok
      ? `Обновил: напомню за ${remindDaysBefore} дн. до ${formatDayMonth(pending.day, pending.month)} 🌷`
      : "Не получилось обновить, попробуйте ещё раз.";
  } else {
    const reminder = await addReminder(chatId, pending.title, pending.day, pending.month, remindDaysBefore);
    resultText = reminder
      ? `Готово! Напомню за ${remindDaysBefore} дн. до ${formatDayMonth(pending.day, pending.month)} 🌷`
      : "Не получилось сохранить, попробуйте ещё раз.";
  }

  const newId = await render(chatId, mode, resultText, MAIN_MENU);
  await setSession(chatId, "idle", { menuMessageId: newId });
}

/**
 * Первый шаг проверки баланса — только принимает номер и отправляет код
 * подтверждения, баланс ещё не показываем. Всегда в ответ на
 * текст пользователя — mode всегда "fresh".
 */
async function handleBonusPhoneSubmitted(chatId: number, rawText: string, oldMessageId: number | null): Promise<void> {
  const phone = toE164RussianPhone(rawText);
  if (!phone) {
    // Сессию не сбрасываем — следующее сообщение можно сразу слать поправленным.
    const newId = await render(chatId, { kind: "fresh", oldMessageId }, BONUS_INVALID_PHONE_TEXT, CANCEL_KEYBOARD);
    await setSession(chatId, "awaiting_phone", { menuMessageId: newId });
    return;
  }

  const sent = await sendPhoneOtp(phone);
  if (!sent.ok) {
    console.error("[handleBonusPhoneSubmitted] sendPhoneOtp", sent.error);
    const newId = await render(chatId, { kind: "fresh", oldMessageId }, OTP_SEND_ERROR_TEXT, CANCEL_KEYBOARD);
    await setSession(chatId, "awaiting_phone", { menuMessageId: newId });
    return;
  }

  const newId = await render(
    chatId,
    { kind: "fresh", oldMessageId },
    otpPromptText(formatPhoneForDisplay(phone)),
    CANCEL_KEYBOARD
  );
  await setSession(chatId, "awaiting_otp_code", { phone, menuMessageId: newId });
}

/**
 * Второй шаг — код из СМС подтверждён, теперь можно спрашивать баланс.
 * Баланс — из карточки клиента, одной на сайт и магазин.
 * Ошибка базы не должна выглядеть как "такого номера нет" —
 * это разные ответы пользователю.
 */
async function revealBonusBalance(chatId: number, phone: string, oldMessageId: number | null): Promise<void> {
  const displayPhone = formatPhoneForDisplay(phone);

  let balance: number | null;
  try {
    balance = await bonusBalanceByPhone(phone);
  } catch (error) {
    console.error("[revealBonusBalance]", error);
    const newId = await render(chatId, { kind: "fresh", oldMessageId }, BONUS_ERROR_TEXT, MAIN_MENU);
    await setSession(chatId, "idle", { menuMessageId: newId });
    return;
  }

  if (balance === null) {
    const newId = await render(
      chatId,
      { kind: "fresh", oldMessageId },
      `Не нашли номер ${displayPhone} в нашей базе 🤔\n\n` +
        "Зарегистрируйтесь на сайте — это займёт меньше минуты, и бонусы начнут копиться с первого заказа.",
      {
        inline_keyboard: [
          [{ text: "Зарегистрироваться", url: `${CONTACTS.siteUrl}/login` }],
          [{ text: "◀️ Меню", callback_data: "menu" }],
        ],
      }
    );
    await setSession(chatId, "idle", { menuMessageId: newId });
    return;
  }

  const newId = await render(
    chatId,
    { kind: "fresh", oldMessageId },
    `🎁 Баланс бонусов по номеру ${displayPhone}: <b>${balance} ₽</b>\n\n` +
      "Можно списать их при оформлении букета на сайте — просто укажите этот же номер при заказе.",
    {
      inline_keyboard: [
        [{ text: "🌷 Выбрать букет", url: `${CONTACTS.siteUrl}/catalog` }],
        [{ text: "◀️ Меню", callback_data: "menu" }],
      ],
    }
  );
  await setSession(chatId, "idle", { menuMessageId: newId });
}

/**
 * Если в заказах клиента (по delivery_date) один и тот же день±3 повторяется
 * в разных годах — предлагаем завести на него напоминание. Шлём ОТДЕЛЬНЫМ
 * новым сообщением после баланса (не поверх него) — у баланса уже своя
 * финальная клавиатура со ссылками на сайт, её лучше не перезатирать.
 * Не больше одного предложения за раз, чтобы не забрасывать сообщениями.
 */
async function maybeSuggestOccasion(chatId: number, phone: string): Promise<void> {
  const candidates = await findRecurringOccasionCandidates(phone);
  if (candidates.length === 0) return;

  const reminders = await listReminders(chatId);

  for (const candidate of candidates) {
    const alreadyHasReminder = reminders.some(
      (r) => r.eventMonth === candidate.month && r.eventDay === candidate.day
    );
    if (alreadyHasReminder) continue;
    if (await isOccasionDismissed(chatId, candidate.month, candidate.day)) continue;

    const sent = await sendMessage(
      chatId,
      `Заметил: у вас заказы в районе ${formatDayMonth(candidate.day, candidate.month)} повторяются каждый год 🌸\n\n` +
        "Добавить напоминание на эту дату, чтобы не забыть в следующем году?",
      {
        inline_keyboard: [
          [{ text: "Добавить напоминание", callback_data: `occ_add:${candidate.month}:${candidate.day}` }],
          [{ text: "Не сейчас", callback_data: `occ_skip:${candidate.month}:${candidate.day}` }],
        ],
      }
    );
    await setSession(chatId, "idle", { menuMessageId: sent.message_id });
    return;
  }
}

/** Третий шаг — проверяем код, введённый пользователем, и только при успехе идём в revealBonusBalance. */
async function handleBonusOtpSubmitted(chatId: number, code: string, phone: string, oldMessageId: number | null): Promise<void> {
  const trimmed = code.trim();
  if (!trimmed) {
    const newId = await render(chatId, { kind: "fresh", oldMessageId }, OTP_INVALID_TEXT, CANCEL_KEYBOARD);
    await setSession(chatId, "awaiting_otp_code", { phone, menuMessageId: newId });
    return;
  }

  const verified = await verifyPhoneOtp(phone, trimmed);
  if (!verified.ok) {
    const newId = await render(chatId, { kind: "fresh", oldMessageId }, OTP_INVALID_TEXT, CANCEL_KEYBOARD);
    await setSession(chatId, "awaiting_otp_code", { phone, menuMessageId: newId });
    return;
  }

  await revealBonusBalance(chatId, phone, oldMessageId);
  await linkBotUserPhone(chatId, phone);
  await maybeSuggestOccasion(chatId, phone);
}

/**
 * Контакт пришёл либо по кнопке request_contact, либо (реже) человек
 * вручную прикрепил визитку из списка контактов Telegram — во втором
 * случае это может быть ЧУЖОЙ номер, а бот его привяжет к ЭТОМУ чату.
 * contact.user_id у настоящего "поделиться своим номером" равен id
 * отправителя; если там ДРУГОЙ id — это чужая визитка, не привязываем.
 *
 * Про тупик, который здесь был (жалоба 2026-08-29). Раньше любой отказ
 * отвечал сообщением и ТОЙ ЖЕ кнопкой «Поделиться номером». Человек жал
 * её снова, получал тот же отказ, снова ту же кнопку — и так по кругу,
 * без единого способа выйти и без единой строчки в журнале, почему его
 * не пускают. Поэтому теперь:
 *
 *   1. каждый отказ пишется в журнал — иначе следующий такой случай опять
 *      будет невоспроизводим;
 *   2. из отказа всегда есть выход — предлагаем ввести номер руками, с
 *      подтверждением кодом. Это НЕ дыра: код приходит на сам номер, так
 *      что доказательство владения не слабее, чем у визитки Telegram;
 *   3. отсутствие user_id больше не считается подделкой. Поле в Bot API
 *      необязательное, и блокировать из-за него живого человека нельзя —
 *      просто уводим его на путь с кодом, где номер всё равно проверяется.
 */
async function handleContactShared(
  chatId: number,
  contact: NonNullable<NonNullable<TelegramUpdate["message"]>["contact"]>,
  fromId: number | undefined,
  oldMessageId: number | null
): Promise<void> {
  const freshMode: RenderMode = { kind: "fresh", oldMessageId };

  // Чужая визитка: id есть, но не наш. Единственный случай, где отказ по сути.
  if (fromId && contact.user_id && contact.user_id !== fromId) {
    console.warn(
      `[handleContactShared] чат ${chatId}: прислана чужая визитка ` +
        `(contact.user_id=${contact.user_id}, from.id=${fromId}) — не привязываем`
    );
    await sendMessage(chatId, LINK_PHONE_WRONG_CONTACT_TEXT, { remove_keyboard: true });
    await startPhoneLinkByCode(chatId, freshMode);
    return;
  }

  // user_id не пришёл — не отказ, а неизвестность. Уводим на путь с кодом.
  if (!fromId || !contact.user_id) {
    console.warn(
      `[handleContactShared] чат ${chatId}: у контакта нет user_id ` +
        `(from.id=${fromId ?? "нет"}) — отправляем на подтверждение кодом`
    );
    await sendMessage(chatId, LINK_PHONE_NO_USER_ID_TEXT, { remove_keyboard: true });
    await startPhoneLinkByCode(chatId, freshMode);
    return;
  }

  const phone = toE164RussianPhone(contact.phone_number);
  if (!phone) {
    // Чаще всего это не сбой, а нероссийский номер: нормализатор принимает
    // только 10 цифр после 7/8. Так и говорим — «не получилось распознать»
    // человека с +380 отправляло жать ту же кнопку до бесконечности.
    console.warn(
      `[handleContactShared] чат ${chatId}: номер не приводится к российскому формату ` +
        `(длина ${contact.phone_number.replace(/\D/g, "").length} цифр)`
    );
    await sendMessage(chatId, LINK_PHONE_INVALID_PHONE_TEXT, { remove_keyboard: true });
    await showMainMenu(chatId, freshMode);
    return;
  }

  await linkBotUserPhone(chatId, phone);
  // remove_keyboard в этом же сообщении убирает клавиатуру "Поделиться
  // номером" снизу экрана — она сама по себе не пропадёт от инлайн-кнопок ниже.
  await sendMessage(chatId, LINK_PHONE_SUCCESS_TEXT, { remove_keyboard: true });
  await showMainMenu(chatId, { kind: "fresh", oldMessageId });
}

async function handleMessage(message: NonNullable<TelegramUpdate["message"]>): Promise<void> {
  const chatId = message.chat.id;
  // У фото и файлов текст лежит в подписи, а не в text.
  const text = (message.text ?? message.caption ?? "").trim();

  // Служебные сообщения (бот закрепил панель владельца) и сообщения ботов —
  // не ответ человека. Раньше на них проваливалось в «Выберите действие:», а
  // в ожидании отзыва пустое служебное сообщение сохранилось бы как отзыв.
  if (message.pinned_message || message.from?.is_bot) return;

  await ensureBotUser(chatId, message.from?.first_name, message.from?.username);

  // Фото от владельца — в очередь на обработку. От остальных — как раньше.
  if ((message.photo || message.document) && (await handleOwnerPhoto(chatId, message))) return;
  if (message.text && (await handleOwnerPhotoText(chatId, message.message_id, text))) return;

  if (message.contact) {
    const priorSession = await getSession(chatId);
    await handleContactShared(chatId, message.contact, message.from?.id, menuMessageIdOf(priorSession));
    return;
  }

  if (text === "◀️ Отмена") {
    const priorSession = await getSession(chatId);
    await sendMessage(chatId, "Хорошо, отменил.", { remove_keyboard: true });
    await showMainMenu(chatId, { kind: "fresh", oldMessageId: menuMessageIdOf(priorSession) });
    return;
  }

  // Панель владельца: заново прислать только в чат, который уже записан как
  // чат владельца (bot_users тут ни при чём — /panel не выдаёт данные чужим).
  if (text === "/panel" || text.startsWith("/panel@")) {
    if (await isPanelChat(chatId)) {
      await sendOwnerPanel(chatId);
    } else {
      await sendMessage(chatId, "Эта команда — для владельца студии.");
    }
    return;
  }

  if (text.startsWith("/start")) {
    // /start тоже отвечает на текст пользователя — тот же приём: убрать
    // старое рабочее сообщение (если было) и прислать новое рядом с текущим.
    const priorSession = await getSession(chatId);
    await showMainMenu(chatId, { kind: "fresh", oldMessageId: menuMessageIdOf(priorSession) });
    return;
  }

  const session = await getSession(chatId);
  const menuMessageId = menuMessageIdOf(session);
  const freshMode: RenderMode = { kind: "fresh", oldMessageId: menuMessageId };

  if (text === "/add" || text.startsWith("/add@")) {
    await startAddFlow(chatId, freshMode);
    return;
  }
  if (text === "/reminders" || text.startsWith("/reminders@")) {
    await showReminders(chatId, freshMode);
    return;
  }
  if (text === "/bonus" || text.startsWith("/bonus@")) {
    await startBonusFlow(chatId, freshMode);
    return;
  }

  if (session.state === "awaiting_add") {
    const parsed = parseReminderDate(text);
    if (!parsed) {
      const newId = await render(chatId, freshMode, PARSE_ERROR_TEXT, CANCEL_KEYBOARD);
      await setSession(chatId, "awaiting_add", { menuMessageId: newId });
      return;
    }

    const newId = await render(chatId, freshMode, remindDaysPromptText(parsed.day, parsed.month), remindDaysKeyboard());
    await setSession(chatId, "awaiting_remind_days", {
      mode: "add",
      title: text,
      day: parsed.day,
      month: parsed.month,
      menuMessageId: newId,
    });
    return;
  }

  if (session.state === "awaiting_edit") {
    const editingId = session.pending.editingId as string | undefined;
    if (!editingId) {
      const newId = await render(chatId, freshMode, "Что-то пошло не так, начните заново.", MAIN_MENU);
      await setSession(chatId, "idle", { menuMessageId: newId });
      return;
    }

    const parsed = parseReminderDate(text);
    if (!parsed) {
      const newId = await render(chatId, freshMode, PARSE_ERROR_TEXT, CANCEL_KEYBOARD);
      await setSession(chatId, "awaiting_edit", { editingId, menuMessageId: newId });
      return;
    }

    const newId = await render(chatId, freshMode, remindDaysPromptText(parsed.day, parsed.month), remindDaysKeyboard());
    await setSession(chatId, "awaiting_remind_days", {
      mode: "edit",
      editingId,
      title: text,
      day: parsed.day,
      month: parsed.month,
      menuMessageId: newId,
    });
    return;
  }

  if (session.state === "awaiting_remind_days") {
    const trimmed = text.trim();
    const n = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(n) || n < 1 || n > 365 || String(n) !== trimmed) {
      const newId = await render(chatId, freshMode, REMIND_DAYS_INVALID_TEXT, remindDaysKeyboard());
      await setSession(chatId, "awaiting_remind_days", { ...session.pending, menuMessageId: newId });
      return;
    }
    await finalizeReminder(chatId, session, n, freshMode);
    return;
  }

  if (session.state === "awaiting_photo_caption") {
    await handlePhotoCaptionText(chatId, String(session.pending.photoJobId ?? ""), text);
    return;
  }

  if (session.state === "awaiting_phone") {
    await handleBonusPhoneSubmitted(chatId, text, menuMessageId);
    return;
  }

  if (session.state === "awaiting_otp_code") {
    const phone = session.pending.phone as string | undefined;
    if (!phone) {
      const newId = await render(chatId, freshMode, "Что-то пошло не так, начните заново.", MAIN_MENU);
      await setSession(chatId, "idle", { menuMessageId: newId });
      return;
    }
    await handleBonusOtpSubmitted(chatId, text, phone, menuMessageId);
    return;
  }

  // ================================================================
  // Ответ на просьбу об отзыве.
  //
  // Раньше этой ветки не было, и текст проваливался ниже — в общий
  // ответ «Выберите действие:». То есть на «букет привезли мятым» бот
  // показывал меню, а написанное не сохранялось и никому не уходило.
  // Причём именно у недовольных: довольные уходили на Яндекс.Карты по
  // ссылке, а этих мы сами позвали написать нам и обещали разобраться.
  //
  // Отвечаем по-человечески и без кнопок: человек только что рассказал
  // о проблеме, подсовывать ему меню в этот момент — издевательство.
  // ================================================================
  if (session.state === "awaiting_review_reply") {
    const orderId = session.pending.orderId as string | undefined;
    const orderNumber = (session.pending.orderNumber as string | undefined) ?? "—";

    // Фото, голосовое или наклейка без слов: раньше сохранялся пустой отзыв,
    // а клиенту обещали разобраться. Просим описать словами и ждём дальше.
    if (!text) {
      await sendMessage(chatId, "Фото и голосовые я передать не умею. Напишите, пожалуйста, словами, что случилось, — передам в студию.");
      return;
    }

    if (orderId) {
      await saveOrderFeedback(orderId, orderNumber, text);
    } else {
      console.error(`[webhook] отзыв по чату ${chatId} без orderId в сессии — не сохранён`);
    }

    // Благодарим независимо от того, дошло ли до студии прямо сейчас:
    // для клиента его сообщение принято, и это правда — оно в базе.
    await sendMessage(
      chatId,
      "Спасибо, что написали. Передал вашу заявку — с вами свяжутся, разберёмся."
    );
    await setSession(chatId, "idle", {});
    return;
  }

  // idle + произвольный текст — просто показываем меню, не пытаемся угадать намерение.
  const newId = await render(chatId, freshMode, "Выберите действие:", MAIN_MENU);
  await setSession(chatId, "idle", { menuMessageId: newId });
}

async function handleCallbackQuery(
  callbackQuery: NonNullable<TelegramUpdate["callback_query"]>
): Promise<void> {
  const chatId = callbackQuery.message?.chat.id;
  const messageId = callbackQuery.message?.message_id;
  const data = callbackQuery.data ?? "";

  if (!chatId || !messageId) {
    await answerCallbackQuery(callbackQuery.id);
    return;
  }

  // Кнопки панели владельца (пока Telegram не пускает к виджетам) — свой обработчик.
  if (data.startsWith("panel:")) {
    await handlePanelCallback({ id: callbackQuery.id, data, chatId, messageId });
    return;
  }

  // Кнопки под готовым фото букета: переделать, подписи, файлами.
  if (data.startsWith("photo:")) {
    await handlePhotoCallback({ id: callbackQuery.id, data, chatId });
    return;
  }

  await ensureBotUser(chatId, callbackQuery.from.first_name, callbackQuery.from.username);
  const session = await getSession(chatId);
  const editMode: RenderMode = { kind: "edit", messageId };

  if (data === "menu") {
    await answerCallbackQuery(callbackQuery.id);
    await showMainMenu(chatId, editMode);
    return;
  }

  if (data === "add") {
    await answerCallbackQuery(callbackQuery.id);
    await startAddFlow(chatId, editMode);
    return;
  }

  if (data === "bonus_balance") {
    await answerCallbackQuery(callbackQuery.id);
    await startBonusFlow(chatId, editMode);
    return;
  }

  if (data === "list") {
    await answerCallbackQuery(callbackQuery.id);
    await showReminders(chatId, editMode);
    return;
  }

  if (data === "link_phone") {
    await answerCallbackQuery(callbackQuery.id);
    // Отдельным новым сообщением, не через render(): у него другой тип
    // клавиатуры (снизу экрана, а не под сообщением), редактировать
    // существующее "рабочее" сообщение под неё нельзя.
    await sendMessage(chatId, LINK_PHONE_PROMPT_TEXT, LINK_PHONE_KEYBOARD);
    return;
  }

  if (data.startsWith("remind_days:")) {
    const n = Number(data.slice("remind_days:".length));
    await answerCallbackQuery(callbackQuery.id);
    if (session.state !== "awaiting_remind_days" || !Number.isInteger(n)) {
      await showMainMenu(chatId, editMode);
      return;
    }
    await finalizeReminder(chatId, session, n, editMode);
    return;
  }

  if (data.startsWith("edit:")) {
    const id = data.slice("edit:".length);
    const reminder = await getReminder(id, chatId);
    await answerCallbackQuery(callbackQuery.id);

    if (!reminder) {
      const newId = await render(chatId, editMode, "Это напоминание уже не найдено.", MAIN_MENU);
      await setSession(chatId, "idle", { menuMessageId: newId });
      return;
    }

    const newId = await render(
      chatId,
      editMode,
      `Сейчас: «${escapeHtml(reminder.title)}» (${formatDayMonth(reminder.eventDay, reminder.eventMonth)}, ` +
        `за ${reminder.remindDaysBefore} дн.).\n\nПришлите новый текст с датой — целиком, одним сообщением.`,
      CANCEL_KEYBOARD
    );
    await setSession(chatId, "awaiting_edit", { editingId: id, menuMessageId: newId });
    return;
  }

  if (data.startsWith("delete_confirm:")) {
    const id = data.slice("delete_confirm:".length);
    await deleteReminder(id, chatId);
    await answerCallbackQuery(callbackQuery.id, "Удалено");
    await showReminders(chatId, editMode);
    return;
  }

  if (data.startsWith("delete_cancel:")) {
    await answerCallbackQuery(callbackQuery.id, "Отменено");
    const reminders = await listReminders(chatId);
    await editMessageReplyMarkup(chatId, messageId, remindersListKeyboard(reminders));
    return;
  }

  if (data.startsWith("delete:")) {
    const id = data.slice("delete:".length);
    await answerCallbackQuery(callbackQuery.id);
    const reminders = await listReminders(chatId);
    await editMessageReplyMarkup(chatId, messageId, remindersListKeyboard(reminders, id));
    return;
  }

  if (data.startsWith("occ_add:")) {
    const [, monthStr, dayStr] = data.split(":");
    const month = Number(monthStr);
    const day = Number(dayStr);
    await answerCallbackQuery(callbackQuery.id);

    if (!Number.isInteger(month) || !Number.isInteger(day)) {
      await showMainMenu(chatId, editMode);
      return;
    }

    const reminder = await addReminder(chatId, `Повторяющийся повод (${formatDayMonth(day, month)})`, day, month, 10);
    const text = reminder
      ? `Готово! Напомню за 10 дн. до ${formatDayMonth(day, month)} 🌷\n\n` +
        "Название можно поменять в «Мои напоминания» → ✏️"
      : "Не получилось сохранить, попробуйте ещё раз.";
    const newId = await render(chatId, editMode, text, MAIN_MENU);
    await setSession(chatId, "idle", { menuMessageId: newId });
    return;
  }

  if (data.startsWith("occ_skip:")) {
    const [, monthStr, dayStr] = data.split(":");
    const month = Number(monthStr);
    const day = Number(dayStr);
    if (Number.isInteger(month) && Number.isInteger(day)) {
      await dismissOccasion(chatId, month, day);
    }
    await answerCallbackQuery(callbackQuery.id, "Хорошо, не буду напоминать про эту дату");
    await showMainMenu(chatId, editMode);
    return;
  }

  await answerCallbackQuery(callbackQuery.id);
}

export async function POST(request: Request) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!expectedSecret) {
    console.error("TELEGRAM_WEBHOOK_SECRET не задан в переменных окружения");
    return NextResponse.json({ error: "Бот не настроен" }, { status: 500 });
  }

  const receivedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!isValidSecret(receivedSecret, expectedSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = await request.json();
  } catch {
    return NextResponse.json({ error: "Невалидный JSON" }, { status: 400 });
  }

  // Всегда отвечаем 200, даже если внутри что-то упало — иначе Telegram
  // будет бесконечно ретраить один и тот же update.
  //
  // Но 200 в ответ Telegram'у — это не ответ ЧЕЛОВЕКУ. Раньше падение
  // обработчика заканчивалось строкой в логе, и с той стороны бот просто
  // замолкал: ни ошибки, ни объяснения, ни подсказки, что делать. Со
  // стороны это неотличимо от «бот сломался» — именно так выглядела
  // жалоба на зависшую привязку номера. Теперь человек хотя бы знает,
  // что его услышали и что дело в нас.
  try {
    if (update.message) {
      await handleMessage(update.message);
    } else if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
    } else if (update.widget_query) {
      await answerPanelQuery(update.widget_query);
    }
  } catch (error) {
    console.error("[telegram webhook]", error);

    const chatId = update.message?.chat.id ?? update.callback_query?.message?.chat.id;
    if (chatId) {
      // Своя обёртка: если упала именно отправка в Telegram, это
      // сообщение тоже не уйдёт — и ронять на нём обработчик незачем.
      try {
        await sendMessage(
          chatId,
          "Что-то пошло не так с моей стороны 🙈 Попробуйте ещё раз или напишите /start, " +
            "чтобы начать заново. Если повторится — позвоните нам, мы поможем."
        );
      } catch (sendError) {
        console.error("[telegram webhook] не удалось даже извиниться:", sendError);
      }
    }
  }

  return new NextResponse(null, { status: 200 });
}
