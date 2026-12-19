import { stopPreviewLook } from "@/lib/actions/holidays";

/** Плашка предпросмотра: чтобы сотрудник не принял чужой праздник за настоящий вид сайта. */
export function PreviewBar({ name }: { name: string }) {
  return (
    <form
      action={stopPreviewLook}
      className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-full bg-ink/90 py-2 pl-5 pr-2 text-white shadow-xl backdrop-blur"
    >
      <span className="min-w-0 font-body text-sm">
        <span className="block truncate font-semibold">{name}</span>
        <span className="block text-xs text-white/70">Предпросмотр: видите только вы</span>
      </span>
      <button type="submit" className="shrink-0 rounded-full bg-white px-4 py-2 font-display text-xs font-semibold text-ink transition hover:bg-gold-300">
        Закончить
      </button>
    </form>
  );
}
