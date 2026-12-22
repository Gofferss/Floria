import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase";
import { escapeTelegramHtml as esc, sendMessage } from "@/lib/telegram/bot";
import { photoFailedKeyboard, photoWorkerKey } from "@/lib/telegram/photo-jobs";

export const runtime = "nodejs";

// ================================================================
// Очередь фото для программы на компьютере владельца (tools/photo-worker).
//
//   { do: "next", state: "ready"|"busy", restarted? } → { job | null }
//   { do: "finish", id, ok, error? }                  → { updated, collage }
//
// Программа приходит сюда сама: у домашнего компьютера нет адреса, по
// которому сервер мог бы его позвать. Готовые фото она отправляет в чат
// напрямую, а о неудаче пишет сайт — так сообщение дойдёт, даже если у
// программы пропала связь с Telegram.
// ================================================================

function allowed(request: Request): boolean {
  const expected = photoWorkerKey();
  const received = request.headers.get("x-photo-worker-key");
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function tellFailed(job: { id: string; chat_id: number; title: string | null }, reason: string): Promise<void> {
  try {
    await sendMessage(
      job.chat_id,
      `Не получилось сделать фото${job.title ? ` «${esc(job.title)}»` : ""}: ${esc(reason)}`,
      photoFailedKeyboard(job.id)
    );
  } catch (error) {
    console.error("[photo-jobs] не удалось сообщить о неудаче:", error);
  }
}

export async function POST(request: Request) {
  if (!allowed(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { do?: unknown; state?: unknown; restarted?: unknown; id?: unknown; ok?: unknown; error?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Нужен JSON" }, { status: 400 });
  }
  const admin = getSupabaseAdmin();

  if (body.do === "next") {
    const { data, error } = await admin.rpc("photo_job_next", {
      p_state: body.state === "busy" ? "busy" : "ready",
      p_restarted: body.restarted === true,
    });
    if (error) {
      console.error("[photo-jobs] next:", error.message);
      return NextResponse.json({ error: "Очередь недоступна" }, { status: 502 });
    }
    const { job, lost } = data as { job: unknown; lost: Array<{ id: string; chat_id: number; title: string | null }> };
    for (const one of lost) await tellFailed(one, "обработка трижды прервалась.");
    return NextResponse.json({ job });
  }

  if (body.do === "finish" && typeof body.id === "string" && /^[0-9a-f-]{36}$/.test(body.id)) {
    const ok = body.ok === true;
    const reason = typeof body.error === "string" && body.error.trim() ? body.error.trim().slice(0, 300) : "неизвестная ошибка";
    const { data, error } = await admin.rpc("photo_job_finish", { p_id: body.id, p_ok: ok, p_error: ok ? null : reason });
    if (error) {
      console.error("[photo-jobs] finish:", error.message);
      return NextResponse.json({ error: "Очередь недоступна" }, { status: 502 });
    }
    const done = data as { updated: boolean; collage?: boolean; chat_id?: number; title?: string | null };
    if (!ok && done.updated && done.chat_id) await tellFailed({ id: body.id, chat_id: done.chat_id, title: done.title ?? null }, reason);
    return NextResponse.json({ updated: done.updated, collage: done.collage ?? false });
  }

  return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
}
