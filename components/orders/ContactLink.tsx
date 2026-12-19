import { contactHref, contactWay } from "@/lib/checkout";

/** Как просил связаться заказчик: звонок и чат открываются нажатием. Один вид в админке и в Учёте. */
export function ContactLink({ via, phone, className }: { via: string | null; phone: string; className?: string }) {
  const way = contactWay(via);
  const href = contactHref(way.id, phone);
  if (!href) return <span>{way.label} — найдите по номеру</span>;
  return (
    <a href={href} target={way.id === "call" ? undefined : "_blank"} rel="noopener noreferrer" className={className}>
      {way.label}
    </a>
  );
}
