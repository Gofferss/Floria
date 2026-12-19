import { CONTACTS } from "@/lib/contacts";
import { ArrowRightIcon } from "@/components/ui/Icons";

/**
 * Приглашение в бота сразу после заказа. Фото собранного букета и этапы
 * приходят только туда, а сайт их обещает, — значит, надо сказать, как их
 * получить. Стоит и на экране «заказ принят», и на странице после банка.
 */
export function BotInvite() {
  return (
    <div className="mt-10 w-full rounded-3xl border border-lavender-200 bg-lavender-50/60 p-5 text-left sm:p-6">
      <p className="font-display text-sm font-semibold text-ink">Получите фото букета до доставки</p>
      <p className="mt-1.5 font-body text-sm leading-relaxed text-ink/65">
        Фото и новости о заказе присылает наш Telegram-бот. Откройте его и поделитесь номером,
        который указали в заказе. Он же заранее напомнит о важной дате и покажет бонусы.
      </p>
      <a
        href={CONTACTS.telegramBot}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1.5 font-display text-sm font-semibold text-lavender-700 underline underline-offset-4 transition hover:text-lavender-600"
      >
        Подключить бота
        <ArrowRightIcon className="h-3.5 w-3.5" />
      </a>
    </div>
  );
}
