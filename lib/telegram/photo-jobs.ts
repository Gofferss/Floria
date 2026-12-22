import crypto from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import { answerCallbackQuery, escapeTelegramHtml as esc, sendMessage, type InlineKeyboardMarkup } from "@/lib/telegram/bot";
import { isPanelChat } from "@/lib/telegram/owner-panel";
import { parsePhotoCaption, type PhotoNoun } from "@/lib/telegram/photo-caption";
import { setSession } from "@/lib/telegram/reminders";

// ================================================================
// Фото букета от владельца → сторис, пост и фото для сайта.
//
// Здесь только приём и очередь (миграция 052). Рисует программа на
// компьютере владельца — tools/photo-worker: у сервера нет видеокарты.
// Она забирает задания через /api/telegram/photo-jobs и сама присылает
// готовое в чат.
//
// Принимаем фото только из чата владельца (bot_panels): остальные
// клиенты бота видят прежнее меню.
// ================================================================

const COLLAGE_SIZE = 6;
/** Больше 20 МБ Telegram боту не отдаёт. */
const FILE_LIMIT = 20 * 1024 * 1024;

export type IncomingPhoto = {
  message_id: number;
  media_group_id?: string;
  caption?: string;
  photo?: Array<{ file_id: string; width: number; height: number }>;
  document?: { file_id: string; mime_type?: string; file_size?: number };
};

export type PhotoJob = {
  id: string;
  chat_id: number;
  kind: "photo" | "collage";
  title: string | null;
  price: number | null;
  noun: PhotoNoun;
  status: "new" | "working" | "done" | "failed";
};

type WorkerState = "ready" | "busy" | "offline";

const rub = (n: number) => `${n.toLocaleString("ru-RU").replace(/\s/g, " ")} ₽`;

const HELP =
  "Пришлите фото букета, в подписи — название и цену. Например: «Рождество 3500» или «композиция Фейерверк 4200».\n\n" +
  "В ответ придут сторис, пост с ценой и фото для сайта, рядом — ваш снимок для сверки.\n\n" +
  "• Альбом из шести фото — сделаю ещё и коллаж.\n" +
  "• Слово «коллаж» — соберу его из последних шести готовых.\n" +
  "• Чтобы Telegram не сжимал снимок, отправьте его файлом.";

/** Ключ программы на компьютере. Отдельной переменной нет: он выводится из
 *  токена бота, который есть и у сервера, и у компьютера владельца. */
export function photoWorkerKey(): string | null {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  return token ? crypto.createHmac("sha256", token).update("floria-photo-worker-v1").digest("hex") : null;
}

function fileOf(message: IncomingPhoto): { fileId: string } | { error: string } | null {
  if (message.photo?.length) {
    const largest = message.photo.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
    return { fileId: largest.file_id };
  }
  const doc = message.document;
  if (!doc) return null;
  if (!/^image\/(jpeg|png|webp)$/i.test(doc.mime_type ?? "")) {
    return { error: "Такой файл я не открою. Пришлите снимок букета как обычное фото или файлом JPG, PNG, WEBP." };
  }
  if ((doc.file_size ?? 0) > FILE_LIMIT) return { error: "Файл больше 20 МБ, Telegram мне такой не отдаст. Пришлите его как обычное фото." };
  return { fileId: doc.file_id };
}

function whenReady(worker: WorkerState, ahead: number): string {
  if (worker === "offline") return "Компьютер сейчас не на связи. Сделаю, как только он включится.";
  if (worker === "busy") return "Видеокарта занята игрой или другой программой. Сделаю, как только освободится.";
  return ahead > 0 ? `Перед ним в очереди: ${ahead}. Пришлю сюда по готовности.` : "Делаю. Первое фото — до пяти минут, следующие подряд — около минуты.";
}

/** Фото от владельца. false — это не фото или не владелец: дальше обычный бот. */
export async function handleOwnerPhoto(chatId: number, message: IncomingPhoto): Promise<boolean> {
  const file = fileOf(message);
  if (!file || !(await isPanelChat(chatId))) return false;
  if ("error" in file) {
    await sendMessage(chatId, file.error);
    return true;
  }

  const { title, price, noun } = parsePhotoCaption(message.caption);
  const { data, error } = await getSupabaseAdmin().rpc("photo_job_add", {
    p_chat: chatId,
    p_message: message.message_id,
    p_group: message.media_group_id ?? null,
    p_file: file.fileId,
    p_noun: noun,
    p_title: title,
    p_price: price,
  });
  if (error) throw new Error(`photo_job_add: ${error.message}`);
  const added = data as { created: boolean; first: boolean; ahead: number; worker: WorkerState };
  // Telegram повторил тот же запрос, или это не первое фото альбома — уже ответили.
  if (!added.created || !added.first) return true;

  const when = whenReady(added.worker, added.ahead);
  if (message.media_group_id) {
    await sendMessage(chatId, `Принял альбом. ${when}\n\nНазвание и цену каждого букета можно указать кнопкой под готовым фото.`);
    return true;
  }
  const what = [title && `«${esc(title)}»`, price && rub(price)].filter(Boolean).join(", ");
  const missing = price ? "" : "\n\nЦены в подписи нет, поэтому поста с ценником не будет. Её можно добавить кнопкой под готовым фото.";
  await sendMessage(chatId, `Принял${what ? `: ${noun} ${what}` : ""}. ${when}${missing}`);
  return true;
}

/** Текстовые команды владельца: «фото» — подсказка, «коллаж» — из последних шести. */
export async function handleOwnerPhotoText(chatId: number, messageId: number, text: string): Promise<boolean> {
  const word = text.toLowerCase().replace(/[.!]+$/, "");
  const help = word === "фото" || word === "/photo";
  const collage = word === "коллаж" || word === "/collage";
  if ((!help && !collage) || !(await isPanelChat(chatId))) return false;
  if (help) {
    await sendMessage(chatId, HELP);
    return true;
  }

  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .from("photo_jobs")
    .select("id")
    .eq("chat_id", chatId)
    .eq("kind", "photo")
    .eq("status", "done")
    .order("created_at", { ascending: false })
    .limit(COLLAGE_SIZE);
  if (error) throw new Error(`photo_jobs: ${error.message}`);
  if ((data ?? []).length < COLLAGE_SIZE) {
    await sendMessage(chatId, `Для коллажа нужно шесть готовых фото, сейчас их ${data?.length ?? 0}. Пришлите ещё.`);
    return true;
  }
  const items = data!.map((row) => row.id as string).reverse();
  const { error: insertError } = await admin
    .from("photo_jobs")
    .insert({ chat_id: chatId, message_id: messageId, kind: "collage", items });
  // 23505 — Telegram прислал то же сообщение второй раз.
  if (insertError && insertError.code !== "23505") throw new Error(`photo_jobs: ${insertError.message}`);
  if (!insertError) await sendMessage(chatId, "Собираю коллаж из последних шести фото.");
  return true;
}

async function findJob(chatId: number, id: string): Promise<PhotoJob | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await getSupabaseAdmin()
    .from("photo_jobs")
    .select("id, chat_id, kind, title, price, noun, status")
    .eq("id", id)
    .eq("chat_id", chatId)
    .maybeSingle();
  return data as PhotoJob | null;
}

/** Вернуть готовое задание в очередь. false — оно уже в работе. */
async function requeue(job: PhotoJob, change: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("photo_jobs")
    .update({ ...change, status: "new", attempts: 0, error: null })
    .eq("id", job.id)
    .in("status", ["done", "failed"])
    .select("id");
  if (error) throw new Error(`photo_jobs: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Кнопки под готовым фото: photo:redo|edit|files:<id>. */
export async function handlePhotoCallback(q: { id: string; data: string; chatId: number }): Promise<void> {
  const [, action, id] = q.data.split(":");
  const job = (await isPanelChat(q.chatId)) ? await findJob(q.chatId, id ?? "") : null;
  if (!job) {
    await answerCallbackQuery(q.id, "Это фото уже не найти, пришлите его заново");
    return;
  }

  if (action === "edit") {
    await answerCallbackQuery(q.id);
    await setSession(q.chatId, "awaiting_photo_caption", { photoJobId: job.id });
    const now = [job.title && `«${esc(job.title)}»`, job.price && rub(job.price)].filter(Boolean).join(", ");
    await sendMessage(q.chatId, `${now ? `Сейчас: ${job.noun} ${now}.\n\n` : ""}Напишите название и цену одним сообщением, например: «Рождество 3500».`);
    return;
  }

  if (action === "redo" || action === "files") {
    // Другое зерно — другой рисунок; с прежним ИИ повторил бы то же самое.
    const change = action === "redo" ? { action: "full", seed: crypto.randomInt(2, 2_000_000_000) } : { action: "files" };
    const queued = await requeue(job, change);
    await answerCallbackQuery(q.id, queued ? (action === "redo" ? "Переделываю, пришлю сюда" : "Присылаю файлами") : "Ещё делаю, подождите немного");
    return;
  }
  await answerCallbackQuery(q.id);
}

/** Ответ на «напишите название и цену». */
export async function handlePhotoCaptionText(chatId: number, jobId: string, text: string): Promise<void> {
  const job = (await isPanelChat(chatId)) ? await findJob(chatId, jobId) : null;
  if (!job) {
    await setSession(chatId, "idle", {});
    await sendMessage(chatId, "Это фото уже не найти, пришлите его заново.");
    return;
  }
  const parsed = parsePhotoCaption(text);
  if (!parsed.title && !parsed.price) {
    await sendMessage(chatId, "Не понял. Напишите название и цену, например: «Рождество 3500».");
    return;
  }
  // Поправил только цену — название и вид остаются прежними, и наоборот.
  const change = {
    title: parsed.title ?? job.title,
    price: parsed.price ?? job.price,
    noun: /букет/i.test(text) || parsed.noun === "композиция" ? parsed.noun : job.noun,
    action: "cards",
  };
  if (!(await requeue(job, change))) {
    await sendMessage(chatId, "Это фото ещё в работе. Дождитесь готового и напишите ещё раз.");
    return;
  }
  await setSession(chatId, "idle", {});
  await sendMessage(chatId, "Записал. Меняю подписи, фото остаётся то же.");
}

export function photoFailedKeyboard(id: string): InlineKeyboardMarkup {
  return { inline_keyboard: [[{ text: "🔄 Попробовать ещё раз", callback_data: `photo:redo:${id}` }]] };
}
