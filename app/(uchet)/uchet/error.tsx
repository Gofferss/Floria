"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ui } from "@/components/uchet/ui";

/** Раздел сломался: меню остаётся на месте, вместо белого экрана на английском — что делать дальше. */
export default function UchetError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();

  useEffect(() => {
    console.error(error);
  }, [error]);

  // Чаще всего ломаются данные с сервера: одного reset мало, их надо запросить заново.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });

  return (
    <div className={`${ui.page} max-w-xl`}>
      <section className={`${ui.cardPad} text-center`}>
        <h1 className={ui.h1}>Раздел не открылся</h1>
        <p className={`${ui.muted} mt-2`}>
          Это ошибка программы, а не ваша. Попробуйте ещё раз. Если не помогло, работайте в других разделах и сообщите владельцу
          {error.digest ? `, код ошибки ${error.digest}` : ""}.
        </p>
        <button type="button" onClick={retry} className={`${ui.btnPrimary} mt-5`}>
          Попробовать ещё раз
        </button>
      </section>
    </div>
  );
}
