"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { assembleBouquet, holdCheck, recordSale, releaseHeld } from "@/lib/uchet/pos-actions";
import type { KassaGroup, KassaItem, PaymentMethodOption, PosSettings, VitrineBouquet } from "@/lib/uchet/pos-queries";
import type { KassaRecipe } from "@/lib/uchet/recipes";
import type { PickableEmployee } from "@/lib/uchet/people";
import { formatMoney } from "@/lib/uchet/format";
import { useToast } from "@/components/uchet/Toast";
import { Assortment } from "@/components/uchet/kassa/Assortment";
import { CheckPanel } from "@/components/uchet/kassa/CheckPanel";
import { PaySheet } from "@/components/uchet/kassa/PaySheet";
import { AmountDialog, CustomerPanel, DiscountDialog, DoneSheet, RecipePicker, ToVitrineDialog, VitrinePicker } from "@/components/uchet/kassa/KassaDialogs";
import { SERVER_FAILURE, classifyFailure, enqueueSale, pendingVitrineIds, setPendingError, useOutbox } from "@/components/uchet/kassa/outbox";
import {
  bouquetPrice,
  checkContents,
  checkTitle,
  due,
  heldItems,
  isEmpty,
  loadSaved,
  newCheck,
  save,
  toSaleInput,
  vitrineLine,
  type BouquetLine,
  type Check,
} from "@/components/uchet/kassa/check";

type Props = {
  mode: "sale" | "assembly";
  /** Пришли с витрины кнопкой «Продать» — этот букет сразу в чек. */
  addVitrineId: string | null;
  /** Пришли из «Рецептов»: продать или собрать этот рецепт. */
  addRecipeId: string | null;
  recipes: KassaRecipe[];
  /** Сборка к заказу магазина, а не на витрину. */
  forOrder: { id: string; number: string; wishes: string | null; photos: string[] } | null;
  /** Открытая смена. Чек без связи запоминает её: к отправке она может закрыться. */
  shiftId: string | null;
  /** Кто продаёт: подпись сервера для чека без связи и имя. */
  seller: { token: string; name: string | null } | null;
  items: KassaItem[];
  groups: KassaGroup[];
  frequent: string[];
  vitrine: VitrineBouquet[];
  methods: PaymentMethodOption[];
  settings: PosSettings;
  /** «Тренировка»: бонусы не двигаются, даже если включены. */
  isTraining: boolean;
  approvers: PickableEmployee[];
};

type Dialog =
  | null
  | { kind: "pay" }
  | { kind: "price"; bouquetKey: string }
  | { kind: "itemPrice"; itemId: string }
  | { kind: "stemPrice"; bouquetKey: string; itemId: string }
  | { kind: "recipes" }
  | { kind: "priceBouquet" }
  | { kind: "discount" }
  | { kind: "customer" }
  | { kind: "vitrine" }
  | { kind: "toVitrine" }
  | { kind: "done"; text: string; note: string | null };

function newBouquet(n: number): BouquetLine {
  return { key: crypto.randomUUID(), title: `Букет ${n}`, manualPrice: null, stems: [] };
}

/**
 * Касса. Слева — что положить в чек, справа — чек. Самые частые дела —
 * в четыре касания: витрина → букет → оплата → способ.
 *
 * Режим «сборка на витрину» — та же касса, но вместо оплаты кнопка «На
 * витрину»: цветы списываются при сборке, на витрине появляется букет.
 */
export function Kassa({ mode, addVitrineId, addRecipeId, recipes, forOrder, shiftId, seller, items, groups, frequent, vitrine, methods, settings, isTraining, approvers }: Props) {
  const router = useRouter();
  const toast = useToast();
  const assembly = mode === "assembly";

  const index = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  /**
   * Букет по рецепту. Позиции, которых в кассе нет (скрыли на складе), в
   * букет не попадают — и об этом говорится, а не молча: иначе цена по
   * составу оказалась бы ниже, чем в рецепте.
   */
  function recipeBouquet(r: KassaRecipe): { line: BouquetLine; missing: number } {
    const stems = r.items.filter((s) => index.has(s.itemId)).map((s) => ({ itemId: s.itemId, qty: s.qty }));
    return {
      line: { key: crypto.randomUUID(), title: r.title, manualPrice: r.priceMode === "fixed" ? r.fixedPrice : null, stems, recipeId: r.id },
      missing: r.items.length - stems.length,
    };
  }

  function warnMissing(r: KassaRecipe, missing: number) {
    if (missing > 0) toast({ tone: "error", text: `В «${r.title}» ${missing === 1 ? "одной позиции" : `${missing} позиций`} нет в кассе — проверьте состав и цену` });
  }
  const [check, setCheck] = useState<Check>(() => newCheck());
  const [parked, setParked] = useState<Check[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const outbox = useOutbox();
  const restored = useRef(false);

  // Чек продажи переживает перезагрузку и закрытие приложения. Сборка —
  // нет: она короткая и всегда начинается с чистого листа.
  useEffect(() => {
    const startRecipe = addRecipeId ? recipes.find((r) => r.id === addRecipeId) ?? null : null;
    if (assembly) {
      let b = newBouquet(1);
      b.title = forOrder ? `Букет к заказу ${forOrder.number}` : "Букет на витрину";
      if (startRecipe) {
        const made = recipeBouquet(startRecipe);
        b = made.line;
        warnMissing(startRecipe, made.missing);
      }
      setCheck({ ...newCheck(), bouquets: [b] });
      setActiveKey(b.key);
      restored.current = true;
      return;
    }
    const saved = loadSaved();
    let current = saved?.current ?? newCheck();
    // Букеты витрины, которых уже нет на витрине (продал другой планшет),
    // из чека убираем — и говорим об этом.
    const onVitrine = new Set(vitrine.map((v) => v.id));
    const gone = current.vitrine.filter((v) => !onVitrine.has(v.bouquetId));
    if (gone.length) {
      current = { ...current, vitrine: current.vitrine.filter((v) => onVitrine.has(v.bouquetId)) };
      toast({ tone: "error", text: `«${gone[0].title}» уже не на витрине — убран из чека` });
    }
    // Позиции, которых в кассе больше нет (скрыли на складе), тоже убираем:
    // иначе в чеке висела бы строка «—», которую не продать.
    const known = (id: string) => index.has(id);
    const lost =
      current.items.filter((l) => !known(l.itemId)).length +
      current.bouquets.reduce((n, b) => n + b.stems.filter((s) => !known(s.itemId)).length, 0);
    if (lost) {
      current = {
        ...current,
        items: current.items.filter((l) => known(l.itemId)),
        bouquets: current.bouquets.map((b) => ({ ...b, stems: b.stems.filter((s) => known(s.itemId)) })),
      };
      toast({ tone: "error", text: "Часть позиций из отложенного чека скрыли на складе — они убраны из чека" });
    }
    if (addVitrineId && !current.vitrine.some((v) => v.bouquetId === addVitrineId)) {
      const b = vitrine.find((v) => v.id === addVitrineId);
      if (b) current = { ...current, vitrine: [...current.vitrine, vitrineLine(b)] };
    }
    if (startRecipe) {
      const made = recipeBouquet(startRecipe);
      current = { ...current, bouquets: [...current.bouquets, made.line] };
      warnMissing(startRecipe, made.missing);
    }
    setCheck(current);
    setParked(saved?.parked ?? []);
    setActiveKey(current.bouquets.at(-1)?.key ?? null);
    restored.current = true;
    if (addVitrineId || addRecipeId) router.replace("/uchet/kassa");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assembly]);

  useEffect(() => {
    if (restored.current && !assembly) save({ current: check, parked });
  }, [check, parked, assembly]);

  const update = (fn: (c: Check) => Check) => setCheck((c) => fn(c));

  // ---------------------------------------------------------------

  function addItem(item: KassaItem) {
    if (item.standalone && !assembly) {
      update((c) => {
        const existing = c.items.find((l) => l.itemId === item.id);
        return {
          ...c,
          items: existing
            ? c.items.map((l) => (l.itemId === item.id ? { ...l, qty: l.qty + 1 } : l))
            : [...c.items, { itemId: item.id, qty: 1, price: item.price ?? 0 }],
        };
      });
      if (!item.price) toast({ tone: "error", text: `У «${item.title}» нет цены — коснитесь суммы в чеке и поставьте` });
      return;
    }
    // Новый букет решаем здесь, а не внутри setCheck: функция обновления
    // должна быть чистой (React в разработке зовёт её дважды).
    let key = activeKey && check.bouquets.some((b) => b.key === activeKey) ? activeKey : null;
    const fresh = key ? null : newBouquet(check.bouquets.length + 1);
    if (fresh) {
      key = fresh.key;
      setActiveKey(fresh.key);
    }
    update((c) => ({
      ...c,
      bouquets: (fresh ? [...c.bouquets, fresh] : c.bouquets).map((b) => {
        if (b.key !== key) return b;
        const has = b.stems.find((s) => s.itemId === item.id);
        return {
          ...b,
          stems: has ? b.stems.map((s) => (s.itemId === item.id ? { ...s, qty: s.qty + 1 } : s)) : [...b.stems, { itemId: item.id, qty: 1 }],
        };
      }),
    }));
  }

  function stem(bouquetKey: string, itemId: string, delta: number) {
    update((c) => ({
      ...c,
      bouquets: c.bouquets.map((b) =>
        b.key !== bouquetKey ? b : { ...b, stems: b.stems.map((s) => (s.itemId === itemId ? { ...s, qty: s.qty + delta } : s)).filter((s) => s.qty > 0) }
      ),
    }));
  }

  function itemQty(itemId: string, delta: number) {
    update((c) => ({ ...c, items: c.items.map((l) => (l.itemId === itemId ? { ...l, qty: l.qty + delta } : l)).filter((l) => l.qty > 0) }));
  }

  function removeBouquet(key: string) {
    const removed = check.bouquets.find((b) => b.key === key);
    const before = check;
    update((c) => ({ ...c, bouquets: c.bouquets.filter((b) => b.key !== key) }));
    if (activeKey === key) setActiveKey(null);
    if (removed) toast({ tone: "ok", text: `${removed.title} убран из чека`, action: { label: "Вернуть", run: () => setCheck(before) } });
  }

  function newBouquetInCheck() {
    const b = newBouquet(check.bouquets.length + 1);
    update((c) => ({ ...c, bouquets: [...c.bouquets, b] }));
    setActiveKey(b.key);
  }

  /**
   * Отложенный чек записывается и на сервер — чтобы второй айпад и владелец
   * видели на плитках, что эти цветы уже обещаны. Без связи чек всё равно
   * откладывается на этом айпаде, но об этом говорится: на других плитках
   * его не будет.
   */
  function publishHeld(c: Check) {
    holdCheck({ id: c.id, title: checkTitle(c), total: due(c, index), items: heldItems(c) })
      .then((r) => {
        if (!r.success) toast({ tone: "error", text: `Чек отложен только на этом айпаде: ${r.error}` });
        else router.refresh();
      })
      .catch(() => toast({ tone: "error", text: "Сервер не принял отложенный чек — он отложен только на этом айпаде, другие кассы его не видят" }));
  }

  function unpublishHeld(id: string) {
    releaseHeld(id)
      .then((r) => {
        if (r.success) router.refresh();
      })
      // Не снялся — через сутки перестанет учитываться сам; кассу не останавливаем.
      .catch(() => undefined);
  }

  function park() {
    const parkedCheck = check;
    setParked((p) => [...p, parkedCheck]);
    setCheck(newCheck());
    setActiveKey(null);
    toast({ tone: "ok", text: "Чек отложен — он над новым чеком" });
    publishHeld(parkedCheck);
  }

  function unpark(i: number) {
    const target = parked[i];
    const current = check;
    setParked((p) => {
      const rest = p.filter((_, j) => j !== i);
      return isEmpty(current) ? rest : [...rest, current];
    });
    setCheck(target);
    setActiveKey(target.bouquets.at(-1)?.key ?? null);
    unpublishHeld(target.id);
    // Набранный чек ушёл в отложенные вместо открытого — он теперь тоже отложен.
    if (!isEmpty(current)) publishHeld(current);
  }

  function addRecipe(r: KassaRecipe) {
    const made = recipeBouquet(r);
    if (assembly) {
      const key = check.bouquets[0]?.key ?? made.line.key;
      update((c) => ({ ...c, bouquets: [{ ...made.line, key }] }));
      setActiveKey(key);
    } else {
      update((c) => ({ ...c, bouquets: [...c.bouquets, made.line] }));
      setActiveKey(made.line.key);
      toast({ tone: "ok", text: `«${r.title}» в чеке — состав и цена по рецепту` });
    }
    warnMissing(r, made.missing);
  }

  async function pay(payments: { method: string; amount: number }[], bonusUsed = 0) {
    setBusy(true);
    setError(null);
    // До ответа сервера может пройти минута — момент продажи запоминаем сразу.
    const paidAt = Date.now();
    const input = { ...toSaleInput(check, index, payments), bonusUsed };
    const amount = Math.max(0, due(check, index) - bonusUsed);
    const noComposition = check.bouquets.filter((b) => b.stems.length === 0).length;
    const noCompositionNote = noComposition
      ? `${noComposition === 1 ? "Букет без состава" : `${noComposition} букета без состава`} — цветы не списаны со склада.`
      : null;

    let result: Awaited<ReturnType<typeof recordSale>>;
    try {
      result = await recordSale(input);
    } catch (e) {
      // Ответа нет — связь пропала (или ответ потерялся по дороге). Чек
      // ложится на айпад и уйдёт сам: сервер проводит его по id один раз,
      // так что повтор ничего не задвоит. Покупатель уже заплатил — не
      // заставляем его ждать связи.
      setBusy(false);
      const why = classifyFailure(e);
      const saved = enqueueSale({
        id: input.id,
        input,
        amount,
        savedAt: paidAt,
        shiftId,
        seller: seller?.token ?? null,
        sellerName: seller?.name ?? null,
        title: checkContents(check, index),
      });
      if (!saved) {
        return setError("Сервер не ответил, и сохранить чек на айпаде не вышло. Запишите продажу на бумаге и проведите её, когда связь вернётся.");
      }
      if (why === "server") setPendingError(input.id, SERVER_FAILURE);
      setCheck(newCheck());
      setActiveKey(null);
      setDialog({
        kind: "done",
        text: `Сохранено: ${formatMoney(amount)}`,
        note:
          why === "stale"
            ? "Вышла новая версия учёта — обновите страницу, и продажа уйдёт сама. Чек не потеряется."
            : why === "server"
              ? "Сервер не принял продажу — она сохранена на айпаде. Обновите страницу (может, нужно войти заново) и нажмите «Повторить» в значке вверху."
              : `Связи нет — продажа сохранена на айпаде и уйдёт сама, когда связь вернётся. Деньги примите как обычно.${noCompositionNote ? ` ${noCompositionNote}` : ""}`,
      });
      return;
    }
    setBusy(false);
    if (!result.success) return setError(result.error);

    setCheck(newCheck());
    setActiveKey(null);
    const bonusNote = [
      result.data.bonusUsed > 0 ? `Бонусами оплачено ${formatMoney(result.data.bonusUsed)}.` : null,
      result.data.bonusEarned > 0 ? `Клиенту начислено ${formatMoney(result.data.bonusEarned)} бонусов.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    setDialog({
      kind: "done",
      text: `${result.data.saleNo}: оплачено ${formatMoney(amount)}`,
      note: [bonusNote, noCompositionNote].filter(Boolean).join(" ") || null,
    });
    router.refresh();
  }

  // Бонусы двигаются только в настоящем магазине, у выбранного клиента и
  // не за оплату заказа (это решение базы — 033). Предлагаем не больше
  // баланса и доли чека из «Настроек».
  const bonusesActive = settings.bonusesEnabled && !isTraining;
  const checkDue = due(check, index);
  const bonusOffer =
    bonusesActive && check.customer && check.customer.bonusBalance > 0
      ? { balance: check.customer.bonusBalance, max: Math.max(0, Math.min(Math.floor(check.customer.bonusBalance), Math.floor((checkDue * settings.bonusMaxPercent) / 100))) }
      : null;

  async function toVitrine(v: { title: string; price: number; photoUrls: string[] }) {
    const b = check.bouquets[0];
    if (!b) return;
    setBusy(true);
    setError(null);
    const result = await assembleBouquet({ id: b.key, title: v.title, price: v.price, items: b.stems, photoUrls: v.photoUrls, orderId: forOrder?.id ?? null }).catch(() => ({
      success: false as const,
      error: "Нет связи — букет не поставлен на витрину. Набранный состав сохранён: повторите, когда связь вернётся.",
    }));
    setBusy(false);
    if (!result.success) return setError(result.error);
    if (forOrder) {
      toast({ tone: "ok", text: `Букет к заказу ${forOrder.number} собран. Цветы списаны со склада` });
      router.push("/uchet/zakazy");
    } else {
      toast({ tone: "ok", text: `«${v.title || "Букет"}» на витрине. Цветы списаны со склада` });
      router.push("/uchet/vitrina");
    }
    router.refresh();
  }

  // Букет из чека, который ещё не ушёл на сервер, уже продан — второй раз не предлагаем.
  const takenVitrine = new Set([...check.vitrine.map((v) => v.bouquetId), ...pendingVitrineIds(outbox)]);
  const priceTarget = dialog?.kind === "price" ? check.bouquets.find((b) => b.key === dialog.bouquetKey) : null;
  const itemTarget = dialog?.kind === "itemPrice" ? check.items.find((i) => i.itemId === dialog.itemId) : null;
  const stemTarget =
    dialog?.kind === "stemPrice"
      ? (() => {
          const b = check.bouquets.find((x) => x.key === dialog.bouquetKey);
          const s = b?.stems.find((x) => x.itemId === dialog.itemId);
          return b && s ? { bouquet: b, stem: s } : null;
        })()
      : null;

  // Планшет и компьютер — две колонки, каждая прокручивается сама. Телефон —
  // одна страница: ассортимент, под ним чек.
  return (
    <div className="grid min-h-0 md:h-full md:grid-cols-[minmax(0,1fr)_380px] lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="min-h-0 p-4 md:overflow-y-auto">
        <Assortment
          assembly={assembly}
          items={items}
          groups={groups}
          frequent={frequent}
          vitrine={vitrine}
          query={query}
          onQuery={setQuery}
          group={group}
          onGroup={setGroup}
          onAdd={addItem}
          onOpenVitrine={() => setDialog({ kind: "vitrine" })}
          onPriceBouquet={settings.compositionRequired ? undefined : () => setDialog({ kind: "priceBouquet" })}
          recipes={recipes}
          onOpenRecipes={() => setDialog({ kind: "recipes" })}
        />
      </div>

      <CheckPanel
        assembly={assembly}
        check={check}
        index={index}
        activeKey={activeKey}
        parked={parked}
        shiftOpen={!!shiftId}
        onActivate={setActiveKey}
        onStem={stem}
        onStemPrice={(bouquetKey, itemId) => setDialog({ kind: "stemPrice", bouquetKey, itemId })}
        onBouquetPrice={(key) => setDialog({ kind: "price", bouquetKey: key })}
        onRemoveBouquet={removeBouquet}
        onRemoveVitrine={(key) => update((c) => ({ ...c, vitrine: c.vitrine.filter((v) => v.key !== key) }))}
        onItemQty={itemQty}
        onItemPrice={(itemId) => setDialog({ kind: "itemPrice", itemId })}
        onNewBouquet={newBouquetInCheck}
        onCustomer={() => setDialog({ kind: "customer" })}
        onDiscount={() => setDialog({ kind: "discount" })}
        onPark={park}
        onUnpark={unpark}
        onPay={() => {
          setError(null);
          setDialog({ kind: "pay" });
        }}
        onToVitrine={() => {
          setError(null);
          setDialog({ kind: "toVitrine" });
        }}
        onCancelAssembly={() => router.push(forOrder ? "/uchet/zakazy" : "/uchet/vitrina")}
        forOrder={forOrder}
      />

      {dialog?.kind === "pay" && (
        <PaySheet amount={due(check, index)} methods={methods} bonus={bonusOffer} busy={busy} error={error} onPay={pay} onClose={() => setDialog(null)} />
      )}

      {priceTarget && (
        <AmountDialog
          title="Цена букета"
          hint={priceTarget.stems.length ? `По составу ${formatMoney(bouquetPrice({ ...priceTarget, manualPrice: null }, index))}. Можно поставить свою.` : "Состав не указан — цена вручную."}
          initial={bouquetPrice(priceTarget, index)}
          confirm="Готово"
          onClose={() => setDialog(null)}
          onDone={(v) => {
            update((c) => ({ ...c, bouquets: c.bouquets.map((b) => (b.key === priceTarget.key ? { ...b, manualPrice: v } : b)) }));
            setDialog(null);
          }}
        />
      )}

      {itemTarget && (
        <AmountDialog
          title={`Цена за штуку: ${index.get(itemTarget.itemId)?.title ?? ""}`}
          hint={`По прайсу ${formatMoney(index.get(itemTarget.itemId)?.price ?? 0)}. Новая цена — только для этого чека, на складе не меняется.`}
          initial={itemTarget.price}
          confirm="Готово"
          resetLabel={index.get(itemTarget.itemId)?.price ? `Вернуть ${formatMoney(index.get(itemTarget.itemId)?.price ?? 0)}` : undefined}
          onReset={() => {
            const list = index.get(itemTarget.itemId)?.price ?? 0;
            update((c) => ({ ...c, items: c.items.map((i) => (i.itemId === itemTarget.itemId ? { ...i, price: list } : i)) }));
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
          onDone={(v) => {
            update((c) => ({ ...c, items: c.items.map((i) => (i.itemId === itemTarget.itemId ? { ...i, price: v } : i)) }));
            setDialog(null);
          }}
        />
      )}

      {stemTarget && (
        <AmountDialog
          title={`Цена за штуку: ${index.get(stemTarget.stem.itemId)?.title ?? ""}`}
          hint={`По прайсу ${formatMoney(index.get(stemTarget.stem.itemId)?.price ?? 0)}. Новая цена — только в этом букете, на складе не меняется. Цена букета пересчитается.${stemTarget.bouquet.manualPrice !== null ? " Сейчас у букета своя цена — она станет по составу." : ""}`}
          initial={stemTarget.stem.price ?? index.get(stemTarget.stem.itemId)?.price ?? null}
          confirm="Готово"
          resetLabel={stemTarget.stem.price != null ? "Вернуть цену по прайсу" : undefined}
          onReset={() => {
            update((c) => ({
              ...c,
              bouquets: c.bouquets.map((b) =>
                b.key !== stemTarget.bouquet.key ? b : { ...b, stems: b.stems.map((s) => (s.itemId === stemTarget.stem.itemId ? { ...s, price: null } : s)) }
              ),
            }));
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
          onDone={(v) => {
            // Своя цена стебля имеет смысл только для цены по составу — иначе её не видно в сумме.
            update((c) => ({
              ...c,
              bouquets: c.bouquets.map((b) =>
                b.key !== stemTarget.bouquet.key
                  ? b
                  : { ...b, manualPrice: null, stems: b.stems.map((s) => (s.itemId === stemTarget.stem.itemId ? { ...s, price: v } : s)) }
              ),
            }));
            setDialog(null);
          }}
        />
      )}

      {dialog?.kind === "recipes" && (
        <RecipePicker
          recipes={recipes}
          index={index}
          assembly={assembly}
          onClose={() => setDialog(null)}
          onPick={(r) => {
            addRecipe(r);
            setDialog(null);
          }}
        />
      )}

      {dialog?.kind === "priceBouquet" && (
        <AmountDialog
          title="Букет по цене"
          hint="Сумма, за которую продаёте. Состав можно добавить касаниями слева — тогда цветы спишутся со склада."
          initial={null}
          confirm="В чек"
          onClose={() => setDialog(null)}
          onDone={(v) => {
            const b: BouquetLine = { key: crypto.randomUUID(), title: `Букет за ${formatMoney(v)}`, manualPrice: v, stems: [] };
            update((c) => ({ ...c, bouquets: [...c.bouquets, b] }));
            setActiveKey(b.key);
            setDialog(null);
          }}
        />
      )}

      {dialog?.kind === "discount" && (
        <DiscountDialog
          current={check.discountPercent}
          limit={settings.discountLimitPercent}
          approvers={approvers}
          onClose={() => setDialog(null)}
          onDone={(percent, approval) => {
            update((c) => ({ ...c, discountPercent: percent, approval: approval?.token ?? null, approvedBy: approval?.by ?? null }));
            setDialog(null);
            if (approval) toast({ tone: "ok", text: `Скидка ${percent}% подтверждена: ${approval.by}` });
          }}
        />
      )}

      {dialog?.kind === "customer" && (
        <CustomerPanel
          current={check.customer}
          bonusNote={
            !settings.bonusesEnabled
              ? "Бонусы выключены: видно, сколько их, но касса их не начисляет и не списывает."
              : isTraining
                ? "В «Тренировке» бонусы не начисляются и не списываются."
                : `За покупку начислится ${settings.bonusPercent.toLocaleString("ru-RU")}%, оплатить ими можно в окне оплаты.`
          }
          onPick={(customer) => update((c) => ({ ...c, customer }))}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog?.kind === "vitrine" && (
        <VitrinePicker
          bouquets={vitrine}
          taken={takenVitrine}
          onClose={() => setDialog(null)}
          onPick={(b) => {
            update((c) => ({ ...c, vitrine: [...c.vitrine, vitrineLine(b)] }));
            setDialog(null);
            toast({ tone: "ok", text: `«${b.title}» в чеке — осталось оплатить` });
          }}
        />
      )}

      {dialog?.kind === "toVitrine" && check.bouquets[0] && (
        <ToVitrineDialog
          forOrder={forOrder?.number ?? null}
          initialTitle={check.bouquets[0].recipeId ? check.bouquets[0].title : ""}
          suggested={bouquetPrice(check.bouquets[0], index)}
          busy={busy}
          error={error}
          onClose={() => setDialog(null)}
          onDone={toVitrine}
        />
      )}

      {dialog?.kind === "done" && <DoneSheet text={dialog.text} note={dialog.note} onClose={() => setDialog(null)} />}
    </div>
  );
}
