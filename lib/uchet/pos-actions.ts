"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { getSupabaseAdmin } from "@/lib/supabase";
import { requireStaffAction } from "@/lib/auth/server";
import { IMAGE_TYPE_ERROR, imageExtension } from "@/lib/image-upload";
import { canUseUchetWork, isOwnerRole } from "@/lib/auth/roles";
import { actorFor, checkApproval, checkSeller, issueApproval, verifyApprover, type Seller } from "@/lib/uchet/employee";
import { listApprovers, type PickableEmployee } from "@/lib/uchet/people";
import { getDefaultLocation } from "@/lib/uchet/queries";
import { getOpenShift, getPosSettings, type CustomerHit } from "@/lib/uchet/pos-queries";

// ================================================================
// Действия торгового зала: смена, наличные, витрина, продажа.
//
// Вся арифметика — в базе (pos_* функции, миграция 028): там она атомарна
// и одна на планшет, админку и будущую работу без сети. Здесь — права,
// «кто делает» и понятные сообщения.
//
// Место — всегда основное (getDefaultLocation): пока учёт не запущен, это
// «Тренировка», и пробные продажи не попадают в настоящий журнал.
// ================================================================

type Result<T = undefined> = { success: true; data: T } | { success: false; error: string };

function dbMessage(error: { message?: string } | null | undefined, fallback: string): string {
  const message = error?.message?.trim();
  return message ? message : fallback;
}

async function who() {
  return actorFor(await requireStaffAction(canUseUchetWork));
}

function refresh() {
  revalidatePath("/uchet", "layout");
}

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

// ---------------------------------------------------------------
// Смена
// ---------------------------------------------------------------

export async function openShift(input: { id: string; cash: number }): Promise<Result<{ id: string }>> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!isUuid(input.id)) return { success: false, error: "Нет идентификатора смены" };
  if (!Number.isFinite(input.cash) || input.cash < 0) return { success: false, error: "Сколько наличных в кассе — число, можно ноль" };

  const location = await getDefaultLocation();
  const { data, error } = await getSupabaseAdmin().rpc("pos_open_shift", {
    p_id: input.id,
    p_location: location.id,
    p_cash: input.cash,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
    p_device: null,
  });
  if (error || !data) return { success: false, error: dbMessage(error, "Не удалось открыть смену") };
  refresh();
  return { success: true, data: { id: data as string } };
}

export type CloseShiftResult = { expected: number; counted: number; diff: number };

export async function closeShift(input: { shiftId: string; counted: number; comment?: string }): Promise<Result<CloseShiftResult>> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!Number.isFinite(input.counted) || input.counted < 0) return { success: false, error: "Сколько насчитали — число, можно ноль" };

  const { data, error } = await getSupabaseAdmin().rpc("pos_close_shift", {
    p_shift: input.shiftId,
    p_counted: input.counted,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
    p_comment: input.comment?.trim() || null,
  });
  if (error || !data) return { success: false, error: dbMessage(error, "Не удалось закрыть смену") };
  refresh();
  const r = data as { expected: number; counted: number; diff: number };
  return { success: true, data: { expected: Number(r.expected), counted: Number(r.counted), diff: Number(r.diff) } };
}

export type CashMoveInput = {
  id: string;
  shiftId: string;
  reasonId: string;
  amount: number;
  paidEmployeeId?: string | null;
  comment?: string;
};

/**
 * Внесение или изъятие. Закупка цветов из кассы сразу заводит черновик
 * прихода с оплатой «наличными из кассы» и связывает его с изъятием: деньги
 * ушли — осталось вписать, какие цветы пришли. Так склад не уходит в минус.
 */
export async function cashMove(input: CashMoveInput): Promise<Result<{ id: string; receiptDocId: string | null }>> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!isUuid(input.id)) return { success: false, error: "Нет идентификатора движения" };
  if (!Number.isFinite(input.amount) || input.amount <= 0) return { success: false, error: "Укажите сумму" };

  const admin = getSupabaseAdmin();
  const { data, error } = await admin.rpc("pos_cash_move", {
    p_id: input.id,
    p_shift: input.shiftId,
    p_reason: input.reasonId,
    p_amount: input.amount,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
    p_paid_employee: input.paidEmployeeId || null,
    p_comment: input.comment?.trim() || null,
    p_device: null,
  });
  if (error || !data) return { success: false, error: dbMessage(error, "Не удалось записать движение наличных") };

  const { data: reason } = await admin.from("pos_cash_reasons").select("kind").eq("id", input.reasonId).maybeSingle();
  let receiptDocId: string | null = null;

  if (reason?.kind === "purchase") {
    const { data: existing } = await admin.from("pos_cash_movements").select("receipt_doc_id").eq("id", input.id).maybeSingle();
    receiptDocId = existing?.receipt_doc_id ?? null;
    if (!receiptDocId) {
      const amount = Math.round(input.amount).toLocaleString("ru-RU");
      const { data: doc, error: docError } = await admin.rpc("inv_save_draft", {
        p_doc: {
          doc_type: "receipt",
          payment_method: "cash",
          comment: `Закупка из кассы на ${amount} ₽${input.comment?.trim() ? ` · ${input.comment.trim()}` : ""}`,
        },
        p_lines: [],
        p_staff: w.actor.staff.id,
      });
      if (!docError && doc) {
        receiptDocId = doc as string;
        await admin.from("pos_cash_movements").update({ receipt_doc_id: receiptDocId }).eq("id", input.id);
        if (w.actor.employee) await admin.from("inv_documents").update({ employee_id: w.actor.employee.id }).eq("id", receiptDocId);
      }
    }
  }

  refresh();
  return { success: true, data: { id: data as string, receiptDocId } };
}

// ---------------------------------------------------------------
// Витрина
// ---------------------------------------------------------------

export type CompositionLine = { itemId: string; qty: number };

function validComposition(items: CompositionLine[]): string | null {
  for (const [i, l] of items.entries()) {
    if (!isUuid(l.itemId)) return `Строка ${i + 1}: позиция не выбрана`;
    if (!Number.isFinite(l.qty) || l.qty <= 0) return `Строка ${i + 1}: количество больше нуля`;
  }
  return null;
}

export async function assembleBouquet(input: {
  id: string;
  title: string;
  price: number;
  items: CompositionLine[];
  photoUrls: string[];
  /** Собрать к заказу магазина, а не на витрину. */
  orderId?: string | null;
}): Promise<Result<{ id: string }>> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!isUuid(input.id)) return { success: false, error: "Нет идентификатора букета" };
  if (!Number.isFinite(input.price) || input.price <= 0) return { success: false, error: "Укажите цену букета" };
  if (input.items.length === 0) return { success: false, error: "Добавьте в букет цветы" };
  const bad = validComposition(input.items);
  if (bad) return { success: false, error: bad };

  const location = await getDefaultLocation();
  const { data, error } = await getSupabaseAdmin().rpc("pos_assemble_bouquet", {
    p_bouquet: {
      id: input.id,
      title: input.title.trim() || null,
      price: input.price,
      photo_urls: input.photoUrls.slice(0, 10),
      order_id: input.orderId || null,
    },
    p_items: input.items.map((l) => ({ item_id: l.itemId, qty: l.qty })),
    p_location: location.id,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
  });
  if (error || !data) return { success: false, error: dbMessage(error, "Не удалось поставить букет на витрину") };
  refresh();
  return { success: true, data: { id: data as string } };
}

export async function disassembleBouquet(id: string): Promise<Result> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  const { error } = await getSupabaseAdmin().rpc("pos_disassemble_bouquet", {
    p_bouquet: id,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
  });
  if (error) return { success: false, error: dbMessage(error, "Не удалось разобрать букет") };
  refresh();
  return { success: true, data: undefined };
}

export async function writeoffBouquet(id: string, reason: string): Promise<Result> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  const { error } = await getSupabaseAdmin().rpc("pos_writeoff_bouquet", {
    p_bouquet: id,
    p_staff: w.actor.staff.id,
    p_employee: w.actor.employee?.id ?? null,
    p_reason: reason.trim() || null,
  });
  if (error) return { success: false, error: dbMessage(error, "Не удалось списать букет") };
  refresh();
  return { success: true, data: undefined };
}

export async function updateVitrineBouquet(id: string, patch: { title?: string; price?: number; photoUrls?: string[] }): Promise<Result> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    if (!patch.title.trim()) return { success: false, error: "Название не может быть пустым" };
    row.title = patch.title.trim();
  }
  if (patch.price !== undefined) {
    if (!Number.isFinite(patch.price) || patch.price <= 0) return { success: false, error: "Цена — больше нуля" };
    row.price = Math.round(patch.price * 100) / 100;
  }
  if (patch.photoUrls !== undefined) row.photo_urls = patch.photoUrls.slice(0, 10);
  if (Object.keys(row).length === 0) return { success: true, data: undefined };

  const { error } = await getSupabaseAdmin().from("pos_bouquets").update(row).eq("id", id);
  if (error) return { success: false, error: dbMessage(error, "Не удалось сохранить") };
  refresh();
  return { success: true, data: undefined };
}

const PHOTO_BUCKET = "product-images";
const MAX_PHOTO_SIZE = 8 * 1024 * 1024;

/** Фото букета. Файл уже ужат в браузере (lib/prepare-image.ts). */
export async function uploadBouquetPhoto(formData: FormData): Promise<Result<{ url: string }>> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { success: false, error: "Файл не выбран" };
  const ext = imageExtension(file.type);
  if (!ext) return { success: false, error: IMAGE_TYPE_ERROR };
  if (file.size > MAX_PHOTO_SIZE) return { success: false, error: "Фото больше 8 МБ" };

  const path = `vitrine/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`;
  const admin = getSupabaseAdmin();
  const { error } = await admin.storage.from(PHOTO_BUCKET).upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });
  if (error) return { success: false, error: "Не удалось загрузить фото" };
  const { data } = admin.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return { success: true, data: { url: data.publicUrl } };
}

// ---------------------------------------------------------------
// Продажа
// ---------------------------------------------------------------

export type SaleLineInput =
  | { kind: "bouquet"; id: string; title: string; price: number; items: CompositionLine[] }
  | { kind: "vitrine"; bouquetId: string }
  | { kind: "item"; itemId: string; qty: number; price: number }
  /** Оплата заказа магазина: предоплата, доплата или остаток — отдельным чеком. */
  | { kind: "order"; orderId: string; amount: number };

export type SaleInput = {
  id: string;
  customerId: string | null;
  discountPercent: number;
  approval: string | null;
  comment: string | null;
  lines: SaleLineInput[];
  payments: { method: string; amount: number }[];
  /** Сколько оплатить бонусами клиента (целые рубли). База проверит баланс и долю чека. */
  bonusUsed?: number;
  /** Чек лежал на айпаде без связи: кто, когда и в какой смене его пробил. */
  offline?: OfflineMark;
};

export type OfflineMark = {
  /** Сколько прошло с нажатия «Оплата». Не время: часы айпада могут врать, а разница — нет. */
  ageMs: number;
  shiftId: string | null;
  /** Подписанная отметка продавца (issueSeller). */
  seller: string | null;
};

/** Момент продажи по часам сервера. */
function soldAt(mark: OfflineMark): Date {
  const age = Number.isFinite(mark.ageMs) ? Math.max(0, mark.ageMs) : 0;
  return new Date(Date.now() - age);
}

export async function recordSale(input: SaleInput): Promise<Result<{ saleNo: string; repeated: boolean; bonusUsed: number; bonusEarned: number }>> {
  const staff = await requireStaffAction(canUseUchetWork);
  const { offline } = input;
  // Чек без связи записываем на того, кто его пробил, а не на того, кто
  // стоит за айпадом сейчас. Отметки нет — как обычно, на текущего.
  let seller: Seller | null = offline ? checkSeller(offline.seller) : null;
  if (!seller) {
    const w = await actorFor(staff);
    if (!w.ok) return { success: false, error: w.error };
    seller = { employeeId: w.actor.employee?.id ?? null, staffId: staff.id };
  }
  if (!isUuid(input.id)) return { success: false, error: "Нет идентификатора чека" };
  if (input.lines.length === 0) return { success: false, error: "Чек пуст" };

  const location = await getDefaultLocation();
  // Смену для чека без связи находит база: той, что видел айпад, может уже не быть.
  const shift = offline ? null : await getOpenShift(location.id);
  if (!offline && !shift) return { success: false, error: "Смена не открыта — откройте смену, потом продавайте" };
  const at = offline ? soldAt(offline) : null;

  for (const l of input.lines) {
    if (l.kind === "bouquet") {
      if (!Number.isFinite(l.price) || l.price < 0) return { success: false, error: "У букета нет цены" };
      const bad = validComposition(l.items);
      if (bad) return { success: false, error: bad };
    } else if (l.kind === "item") {
      if (!isUuid(l.itemId) || !Number.isFinite(l.qty) || l.qty <= 0) return { success: false, error: "Неверная строка чека" };
    } else if (l.kind === "order") {
      if (!isUuid(l.orderId) || !Number.isFinite(l.amount) || l.amount <= 0) return { success: false, error: "Укажите сумму оплаты заказа" };
    } else if (!isUuid(l.bouquetId)) {
      return { success: false, error: "Неверный букет витрины" };
    }
  }

  // Скидка сверх лимита — только по допуску того, кому можно. Допуск
  // проверяем здесь: база верит approved_by, значит, подделать его нельзя
  // давать браузеру.
  const settings = await getPosSettings();
  let approvedBy: string | null = null;
  if (input.discountPercent > settings.discountLimitPercent) {
    approvedBy = checkApproval(input.approval, input.discountPercent, seller.staffId, at?.getTime());
    if (!approvedBy) return { success: false, error: `Скидка больше ${settings.discountLimitPercent}% — нужно подтверждение администратора` };
  }

  const { data, error } = await getSupabaseAdmin().rpc("pos_record_sale", {
    p_sale: {
      id: input.id,
      shift_id: shift?.id ?? (isUuid(offline?.shiftId) ? offline.shiftId : null),
      location_id: location.id,
      sold_at: at?.toISOString() ?? null,
      customer_id: input.customerId || null,
      discount_percent: input.discountPercent || 0,
      approved_by: approvedBy,
      comment: input.comment?.trim() || null,
      bonus_used: Math.max(0, Math.floor(Number(input.bonusUsed) || 0)),
    },
    p_lines: input.lines.map((l) =>
      l.kind === "bouquet"
        ? { kind: "bouquet", id: l.id, title: l.title, price: l.price, items: l.items.map((i) => ({ item_id: i.itemId, qty: i.qty })) }
        : l.kind === "vitrine"
          ? { kind: "vitrine", bouquet_id: l.bouquetId }
          : l.kind === "order"
            ? { kind: "order", order_id: l.orderId, amount: l.amount }
            : { kind: "item", item_id: l.itemId, qty: l.qty, price: l.price }
    ),
    p_payments: input.payments.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: p.amount })),
    p_staff: seller.staffId,
    p_employee: seller.employeeId,
  });
  if (error || !data) return { success: false, error: dbMessage(error, "Не удалось провести продажу") };

  // Чек мог быть отложен (pos_held_checks) — оплачен, значит, больше не отложен.
  // Сбой здесь продажу не отменяет: забытая строка через сутки перестаёт учитываться сама.
  const held = await getSupabaseAdmin().from("pos_held_checks").delete().eq("id", input.id);
  if (held.error) console.error("[recordSale] снять отложенный чек", held.error.message);

  refresh();
  const r = data as { sale_no: string; repeated: boolean; bonus_used?: number | string; bonus_earned?: number | string };
  return { success: true, data: { saleNo: r.sale_no, repeated: r.repeated, bonusUsed: Number(r.bonus_used) || 0, bonusEarned: Number(r.bonus_earned) || 0 } };
}

// ---------------------------------------------------------------
// Чек, который сервер не принимает (048)
// ---------------------------------------------------------------

/** Кто может убрать такой чек. self — владелец под своим входом, PIN ему не нужен. */
export async function stuckSaleApprovers(): Promise<{ self: boolean; approvers: PickableEmployee[] }> {
  const staff = await requireStaffAction(canUseUchetWork);
  if (isOwnerRole(staff.role)) return { self: true, approvers: [] };
  return { self: false, approvers: await listApprovers() };
}

/**
 * Убрать с айпада чек, который не проходит (букет уже продан, способ оплаты
 * выключен). Чек не пропадает: он остаётся в pos_stuck_sales, и владелец
 * видит его в «Деньгах». recorded — оказалось, что чек уже проведён.
 */
export async function writeOffStuckSale(input: {
  sale: SaleInput;
  amount: number;
  title: string;
  reason: string;
  approverId: string | null;
  pin: string;
}): Promise<Result<{ recorded: boolean }>> {
  const staff = await requireStaffAction(canUseUchetWork);
  const { sale } = input;
  if (!isUuid(sale.id)) return { success: false, error: "Нет идентификатора чека" };
  if (!Number.isFinite(input.amount) || input.amount < 0) return { success: false, error: "У чека нет суммы" };

  let approver: string | null = null;
  if (!isOwnerRole(staff.role)) {
    if (!isUuid(input.approverId)) return { success: false, error: "Выберите, кто подтверждает" };
    const checked = await verifyApprover(input.approverId, input.pin);
    if (!checked.ok) return { success: false, error: checked.error };
    approver = input.approverId;
  }

  const admin = getSupabaseAdmin();
  const location = await getDefaultLocation();
  const methods = await admin.from("pos_payment_methods").select("code").eq("is_cash", true);
  if (methods.error) return { success: false, error: dbMessage(methods.error, "Не удалось убрать чек") };
  const cash = new Set((methods.data ?? []).map((m) => m.code));

  const { data, error } = await admin.rpc("pos_write_off_stuck", {
    p_sale: {
      id: sale.id,
      location_id: location.id,
      shift_id: isUuid(sale.offline?.shiftId) ? sale.offline.shiftId : null,
      sold_at: sale.offline ? soldAt(sale.offline).toISOString() : null,
      employee_id: checkSeller(sale.offline?.seller)?.employeeId ?? null,
      amount: input.amount,
      cash: sale.payments.filter((p) => cash.has(p.method)).reduce((sum, p) => sum + p.amount, 0),
      title: input.title.trim().slice(0, 300),
      reason: input.reason.trim().slice(0, 300),
      payload: { lines: sale.lines, payments: sale.payments, customerId: sale.customerId, discountPercent: sale.discountPercent, bonusUsed: sale.bonusUsed ?? 0 },
    },
    p_approver: approver,
    p_staff: staff.id,
  });
  if (error) return { success: false, error: dbMessage(error, "Не удалось убрать чек") };
  refresh();
  return { success: true, data: { recorded: data === true } };
}

// ---------------------------------------------------------------
// Отложенные чеки (039): чтобы второй айпад и владелец видели, что
// цветы уже обещаны. Сам чек живёт на айпаде, здесь — что в нём отложено.
// ---------------------------------------------------------------

/** Через столько отложенный чек считается забытым и перестаёт учитываться. */
const HELD_TTL_MS = 24 * 60 * 60 * 1000;

export async function holdCheck(input: { id: string; title: string; total: number; items: CompositionLine[] }): Promise<Result> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!isUuid(input.id)) return { success: false, error: "Нет идентификатора чека" };
  const bad = validComposition(input.items);
  if (bad) return { success: false, error: bad };

  const location = await getDefaultLocation();
  const admin = getSupabaseAdmin();
  const { error } = await admin.from("pos_held_checks").upsert({
    id: input.id,
    location_id: location.id,
    title: input.title.trim().slice(0, 120) || "Чек",
    total: Math.max(0, Math.round((Number(input.total) || 0) * 100) / 100),
    items: input.items.map((l) => ({ item_id: l.itemId, qty: l.qty })),
    employee_id: w.actor.employee?.id ?? null,
    staff_id: w.actor.staff.id,
  });
  if (error) return { success: false, error: dbMessage(error, "Не удалось отложить чек") };

  // Заодно убрать забытые: их уже не считают, а строки копятся.
  await admin.from("pos_held_checks").delete().lt("updated_at", new Date(Date.now() - HELD_TTL_MS).toISOString());
  refresh();
  return { success: true, data: undefined };
}

/** Чек вернули в работу или убрали — он больше не отложен. */
export async function releaseHeld(id: string): Promise<Result> {
  const w = await who();
  if (!w.ok) return { success: false, error: w.error };
  if (!isUuid(id)) return { success: false, error: "Нет идентификатора чека" };
  const { error } = await getSupabaseAdmin().from("pos_held_checks").delete().eq("id", id);
  if (error) return { success: false, error: dbMessage(error, "Не удалось снять отложенный чек") };
  refresh();
  return { success: true, data: undefined };
}

/** Проверить PIN того, кто разрешает скидку, и выдать допуск до оплаты. */
export async function approveDiscount(employeeId: string, pin: string, percent: number): Promise<Result<{ approval: string }>> {
  const staff = await requireStaffAction(canUseUchetWork);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return { success: false, error: "Скидка — от 1 до 100%" };
  const checked = await verifyApprover(employeeId, pin);
  if (!checked.ok) return { success: false, error: checked.error };
  return { success: true, data: { approval: issueApproval(employeeId, percent, staff.id) } };
}

/** Клиент по части телефона — для бонусов и истории. */
export async function searchCustomers(query: string): Promise<CustomerHit[]> {
  await requireStaffAction(canUseUchetWork);
  const digits = query.replace(/\D/g, "").replace(/^8(?=\d{10}$)/, "7");
  if (digits.length < 4) return [];

  const { data } = await getSupabaseAdmin()
    .from("customers")
    .select("id, full_name, phone, bonus_balance, orders(created_at)")
    .like("phone", `%${digits.slice(-10)}%`)
    .order("created_at", { referencedTable: "orders", ascending: false })
    .limit(1, { referencedTable: "orders" })
    .limit(8);

  type Row = { id: string; full_name: string | null; phone: string; bonus_balance: number | string | null; orders: { created_at: string }[] | null };
  return ((data ?? []) as Row[]).map((c) => ({
    id: c.id,
    name: c.full_name,
    phone: c.phone,
    bonusBalance: Number(c.bonus_balance) || 0,
    lastOrderAt: c.orders?.[0]?.created_at ?? null,
  }));
}
