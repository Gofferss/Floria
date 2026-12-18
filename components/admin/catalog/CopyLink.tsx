"use client";

import { useState } from "react";

/** Адрес и кнопка «Скопировать». Буфер недоступен — адрес выделяется одним касанием. */
export function CopyLink({ url }: { url: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("failed");
    }
    setTimeout(() => setState("idle"), 3000);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 select-all break-all rounded-xl bg-lavender-50 px-4 py-3 text-sm text-ink ring-1 ring-lavender-100">{url}</code>
      <button
        type="button"
        onClick={copy}
        className="rounded-full bg-lavender-600 px-5 py-3 font-display text-sm font-semibold text-white transition hover:bg-lavender-700"
      >
        {state === "copied" ? "Скопировано" : state === "failed" ? "Скопируйте вручную" : "Скопировать"}
      </button>
    </div>
  );
}
