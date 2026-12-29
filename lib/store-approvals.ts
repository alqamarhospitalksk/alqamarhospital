import type { Prisma } from "@prisma/client";
import { toDateColumnBoundary } from "./date-range";
import { setLatestSalePrice } from "./medicine-sale-price";
import { storeWalletBalance } from "./store-wallet";

// Corrections to the medical store's own records that only take effect once management approves them
// (Approvals page, "Store" tab). The store operator asks for the change on the Purchase, Purchase returns or
// Supplier payments page; nothing moves until approval. Then the record itself is changed (not a new record),
// stock follows the corrected quantities, and the request keeps the record as it was (beforeJson) next to
// the values asked for (changesJson), so the change can be checked later.
//
// A request is checked twice: when it is made (so staff hear about a mistake at once) and again when it is
// approved, against the record as it is then. If the record's edited values changed in between, approval is
// refused and the request has to be made again.

type Tx = Prisma.TransactionClient;

export const STORE_SECTION = "STORE";

export const STORE_EDIT_KINDS = {
  PURCHASE_EDIT: { entityType: "MedicinePurchase", label: "Purchase (stock in)" },
  PURCHASE_RETURN_EDIT: { entityType: "MedicinePurchaseReturn", label: "Purchase return" },
  SUPPLIER_PAYMENT_EDIT: { entityType: "SupplierPayment", label: "Supplier payment" },
} as const;
export type StoreEditKind = keyof typeof STORE_EDIT_KINDS;

export function isStoreEditKind(value: unknown): value is StoreEditKind {
  return typeof value === "string" && value in STORE_EDIT_KINDS;
}

// Thrown for anything staff can fix (wrong value, stale record): the route returns its message as a 400/409.
export class ApprovalError extends Error {}

export const SUPPLIER_PAYMENT_METHODS = ["CASH", "CARD", "BANK_TRANSFER", "ONLINE"];

const round2 = (value: number) => Math.round(value * 100) / 100;
const round4 = (value: number) => Math.round(value * 10000) / 10000;
const num = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);
// Money and quantities are compared in hundredths, so 0.1 + 0.2 never counts as a change.
const same = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);
const ymd = (value: Date) => value.toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------------------
// Snapshots: the editable values of a record, as stored in beforeJson and compared again at approval.

export type PurchaseSnapshot = {
  purchaseNumber: string;
  supplierName: string;
  totalCost: number;
  lines: {
    batchId: number;
    medicineItemId: number;
    medicineName: string;
    batchNumber: string | null;
    unit: string;
    levelName: string;
    unitsPerPack: number;
    packs: number;
    quantityReceived: number;
    // Units already gone from the batch (sold, returned, adjusted): the quantity can't go below this.
    quantityUsed: number;
    lineTotal: number;
    salePrice: number;
    // yyyy-mm-dd. Missing in requests made before the expiry date could be edited.
    expiryDate?: string;
  }[];
};

export type PurchaseReturnSnapshot = {
  returnNumber: string;
  supplierName: string;
  refundMode: string;
  totalAmount: number;
  items: {
    itemId: number;
    batchId: number;
    medicineName: string;
    batchNumber: string | null;
    unit: string;
    quantity: number;
    unitCost: number;
    total: number;
    // Units of the batch still in stock, which a larger return could take back to the supplier.
    batchRemaining: number;
  }[];
};

export type SupplierPaymentSnapshot = {
  supplierName: string;
  amount: number;
  method: string;
  paidOn: string;
  note: string | null;
};

export type PurchaseChanges = { lines: { batchId: number; packs: number; lineTotal: number; salePrice: number; expiryDate?: string }[] };
export type PurchaseReturnChanges = { items: { itemId: number; quantity: number; unitCost: number }[] };
export type SupplierPaymentChanges = { amount: number; method: string; paidOn: string };

export async function purchaseSnapshot(tx: Tx, purchaseId: number): Promise<PurchaseSnapshot | null> {
  const purchase = await tx.medicinePurchase.findUnique({
    where: { id: purchaseId },
    include: { supplier: { select: { name: true } }, batches: { orderBy: { id: "asc" }, include: { medicineItem: { select: { name: true, unit: true, salePrice: true } } } } },
  });
  if (!purchase) return null;
  const single = purchase.batches.length === 1;
  return {
    purchaseNumber: purchase.purchaseNumber,
    supplierName: purchase.supplier.name,
    totalCost: num(purchase.totalCost),
    lines: purchase.batches.map((b) => {
      const quantityReceived = num(b.quantityReceived);
      const unitsPerPack = num(b.unitsPerPack) || 1;
      return {
        batchId: b.id,
        medicineItemId: b.medicineItemId,
        medicineName: b.medicineItem.name,
        batchNumber: b.batchNumber,
        unit: b.medicineItem.unit,
        levelName: b.receivedLevelName ?? b.medicineItem.unit,
        unitsPerPack,
        packs: b.packsReceived != null ? num(b.packsReceived) : round2(quantityReceived / unitsPerPack),
        quantityReceived,
        quantityUsed: round2(quantityReceived - num(b.quantityRemaining)),
        // Line totals are not stored: a one-line purchase's is the purchase total; otherwise cost per unit x units.
        lineTotal: single ? num(purchase.totalCost) : round2(num(b.purchasePrice) * quantityReceived),
        salePrice: b.salePriceOverride != null ? num(b.salePriceOverride) : num(b.medicineItem.salePrice),
        expiryDate: ymd(b.expiryDate),
      };
    }),
  };
}

export async function purchaseReturnSnapshot(tx: Tx, returnId: number): Promise<PurchaseReturnSnapshot | null> {
  const purchaseReturn = await tx.medicinePurchaseReturn.findUnique({
    where: { id: returnId },
    include: { supplier: { select: { name: true } }, items: { orderBy: { id: "asc" }, include: { batch: { include: { medicineItem: { select: { name: true, unit: true } } } } } } },
  });
  if (!purchaseReturn) return null;
  return {
    returnNumber: purchaseReturn.returnNumber,
    supplierName: purchaseReturn.supplier.name,
    refundMode: purchaseReturn.refundMode,
    totalAmount: num(purchaseReturn.totalAmount),
    items: purchaseReturn.items.map((i) => ({
      itemId: i.id,
      batchId: i.batchId,
      medicineName: i.batch.medicineItem.name,
      batchNumber: i.batch.batchNumber,
      unit: i.batch.medicineItem.unit,
      quantity: num(i.quantity),
      unitCost: num(i.unitCost),
      total: num(i.total),
      batchRemaining: num(i.batch.quantityRemaining),
    })),
  };
}

export async function supplierPaymentSnapshot(tx: Tx, paymentId: number): Promise<SupplierPaymentSnapshot | null> {
  const payment = await tx.supplierPayment.findUnique({ where: { id: paymentId }, include: { supplier: { select: { name: true } } } });
  if (!payment) return null;
  return { supplierName: payment.supplier.name, amount: num(payment.amount), method: payment.method, paidOn: ymd(payment.paidOn), note: payment.note };
}

export async function snapshotFor(tx: Tx, kind: StoreEditKind, entityId: number) {
  if (kind === "PURCHASE_EDIT") return purchaseSnapshot(tx, entityId);
  if (kind === "PURCHASE_RETURN_EDIT") return purchaseReturnSnapshot(tx, entityId);
  return supplierPaymentSnapshot(tx, entityId);
}

export function entityLabelOf(kind: StoreEditKind, snapshot: PurchaseSnapshot | PurchaseReturnSnapshot | SupplierPaymentSnapshot, entityId: number) {
  if (kind === "PURCHASE_EDIT") return (snapshot as PurchaseSnapshot).purchaseNumber;
  if (kind === "PURCHASE_RETURN_EDIT") return (snapshot as PurchaseReturnSnapshot).returnNumber;
  const payment = snapshot as SupplierPaymentSnapshot;
  return `Payment #${entityId} to ${payment.supplierName}`.slice(0, 80);
}

// ---------------------------------------------------------------------------------------------------------
// Reading and checking what was asked for. Only values that differ from the record are kept.

function readNumber(value: unknown) {
  const parsed = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

// "yyyy-mm-dd" and a real calendar day (31 February is refused, not rolled over into March).
function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && ymd(date) === value;
}

export function readPurchaseChanges(raw: unknown, before: PurchaseSnapshot): PurchaseChanges {
  const rows = Array.isArray((raw as { lines?: unknown })?.lines) ? (raw as { lines: Record<string, unknown>[] }).lines : [];
  const lines: PurchaseChanges["lines"] = [];
  for (const row of rows) {
    const line = before.lines.find((l) => l.batchId === Number(row?.batchId));
    if (!line) throw new ApprovalError("A medicine line in this request is not part of the purchase.");
    const packs = readNumber(row?.packs);
    const lineTotal = readNumber(row?.lineTotal);
    const salePrice = readNumber(row?.salePrice);
    if (!(packs > 0)) throw new ApprovalError(`${line.medicineName}: enter a quantity greater than zero.`);
    if (!(lineTotal >= 0)) throw new ApprovalError(`${line.medicineName}: enter a valid total cost.`);
    if (!(salePrice >= 0.01)) throw new ApprovalError(`${line.medicineName}: enter a sale price of at least PKR 0.01 per ${line.unit.toLowerCase()}.`);
    // A date already past is allowed: the correct expiry of a wrongly typed batch may be one. A tab opened before
    // this field existed sends none, which leaves the expiry as it is.
    const expiryDate = row?.expiryDate === undefined ? line.expiryDate : typeof row.expiryDate === "string" ? row.expiryDate.trim() : "";
    if (expiryDate !== undefined && !isCalendarDate(expiryDate)) throw new ApprovalError(`${line.medicineName}: enter a valid expiry date.`);
    const next = { batchId: line.batchId, packs: round2(packs), lineTotal: round2(lineTotal), salePrice: round2(salePrice), expiryDate };
    if (same(next.packs, line.packs) && same(next.lineTotal, line.lineTotal) && same(next.salePrice, line.salePrice) && next.expiryDate === line.expiryDate) continue;
    checkPurchaseLine(line, next.packs);
    lines.push(next);
  }
  if (lines.length === 0) throw new ApprovalError("Nothing was changed. Change a quantity, cost, sale price or expiry date first.");
  return { lines };
}

function checkPurchaseLine(line: PurchaseSnapshot["lines"][number], packs: number) {
  const quantity = round2(packs * line.unitsPerPack);
  if (quantity < line.quantityUsed) {
    throw new ApprovalError(
      `${line.medicineName}: ${line.quantityUsed} ${line.unit.toLowerCase()} of this batch have already been sold, returned or adjusted, so the quantity received can't be less than that.`,
    );
  }
}

export function readPurchaseReturnChanges(raw: unknown, before: PurchaseReturnSnapshot): PurchaseReturnChanges {
  const rows = Array.isArray((raw as { items?: unknown })?.items) ? (raw as { items: Record<string, unknown>[] }).items : [];
  const items: PurchaseReturnChanges["items"] = [];
  for (const row of rows) {
    const item = before.items.find((i) => i.itemId === Number(row?.itemId));
    if (!item) throw new ApprovalError("A medicine line in this request is not part of the return.");
    const quantity = readNumber(row?.quantity);
    const unitCost = readNumber(row?.unitCost);
    if (!(quantity >= 0)) throw new ApprovalError(`${item.medicineName}: enter a valid quantity (0 or more).`);
    if (!(unitCost >= 0)) throw new ApprovalError(`${item.medicineName}: enter a valid price per ${item.unit.toLowerCase()}.`);
    const next = { itemId: item.itemId, quantity: round2(quantity), unitCost: round4(unitCost) };
    if (same(next.quantity, item.quantity) && Math.round(next.unitCost * 10000) === Math.round(item.unitCost * 10000)) continue;
    checkReturnItem(item, next.quantity);
    items.push(next);
  }
  if (items.length === 0) throw new ApprovalError("Nothing was changed. Change a quantity or price first.");
  return { items };
}

function checkReturnItem(item: PurchaseReturnSnapshot["items"][number], quantity: number) {
  const more = round2(quantity - item.quantity);
  if (more > item.batchRemaining) {
    throw new ApprovalError(`${item.medicineName}: only ${item.batchRemaining} ${item.unit.toLowerCase()} of this batch are left in stock, so the return can grow by at most that.`);
  }
}

export function readSupplierPaymentChanges(raw: unknown, before: SupplierPaymentSnapshot): SupplierPaymentChanges {
  const record = (raw ?? {}) as Record<string, unknown>;
  const amount = readNumber(record.amount);
  const method = typeof record.method === "string" ? record.method.trim().toUpperCase() : "";
  const paidOn = typeof record.paidOn === "string" ? record.paidOn.trim() : "";
  if (!(amount > 0)) throw new ApprovalError("Enter an amount greater than zero.");
  if (!SUPPLIER_PAYMENT_METHODS.includes(method)) throw new ApprovalError("Select a valid payment method.");
  const paidOnLocal = new Date(`${paidOn}T00:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(paidOnLocal.getTime())) throw new ApprovalError("Enter a valid payment date.");
  if (paidOnLocal > new Date()) throw new ApprovalError("The payment date can't be in the future.");
  const next = { amount: round2(amount), method, paidOn };
  if (same(next.amount, before.amount) && next.method === before.method && next.paidOn === before.paidOn) {
    throw new ApprovalError("Nothing was changed. Change the amount, method or date first.");
  }
  return next;
}

export function readChanges(kind: StoreEditKind, raw: unknown, before: PurchaseSnapshot | PurchaseReturnSnapshot | SupplierPaymentSnapshot) {
  if (kind === "PURCHASE_EDIT") return readPurchaseChanges(raw, before as PurchaseSnapshot);
  if (kind === "PURCHASE_RETURN_EDIT") return readPurchaseReturnChanges(raw, before as PurchaseReturnSnapshot);
  return readSupplierPaymentChanges(raw, before as SupplierPaymentSnapshot);
}

// ---------------------------------------------------------------------------------------------------------
// The record's edited values must still be what they were when the request was made.

function purchaseUnchanged(before: PurchaseSnapshot, now: PurchaseSnapshot, changes: PurchaseChanges) {
  if (!same(before.totalCost, now.totalCost)) return false;
  return changes.lines.every((change) => {
    const a = before.lines.find((l) => l.batchId === change.batchId);
    const b = now.lines.find((l) => l.batchId === change.batchId);
    if (!a || !b || (a.expiryDate !== undefined && a.expiryDate !== b.expiryDate)) return false;
    return same(a.packs, b.packs) && same(a.lineTotal, b.lineTotal) && same(a.salePrice, b.salePrice);
  });
}

function returnUnchanged(before: PurchaseReturnSnapshot, now: PurchaseReturnSnapshot, changes: PurchaseReturnChanges) {
  if (!same(before.totalAmount, now.totalAmount) || before.refundMode !== now.refundMode) return false;
  return changes.items.every((change) => {
    const a = before.items.find((i) => i.itemId === change.itemId);
    const b = now.items.find((i) => i.itemId === change.itemId);
    return a && b && same(a.quantity, b.quantity) && Math.round(a.unitCost * 10000) === Math.round(b.unitCost * 10000);
  });
}

function paymentUnchanged(before: SupplierPaymentSnapshot, now: SupplierPaymentSnapshot) {
  return same(before.amount, now.amount) && before.method === now.method && before.paidOn === now.paidOn;
}

const STALE = "This record has been changed since the request was made. Reject this request and ask the store to send a new one.";

// ---------------------------------------------------------------------------------------------------------
// Applying an approved request, inside the approval's transaction.

export async function applyStoreEdit(
  tx: Tx,
  request: { id: number; kind: string; entityId: number; entityLabel: string; beforeJson: string; changesJson: string },
  reviewerId: number,
) {
  if (!isStoreEditKind(request.kind)) throw new ApprovalError("This kind of request can't be approved here.");
  const note = `Correction approved (request #${request.id})`;
  if (request.kind === "PURCHASE_EDIT") {
    return applyPurchaseEdit(tx, request.entityId, JSON.parse(request.beforeJson), JSON.parse(request.changesJson), reviewerId, note);
  }
  if (request.kind === "PURCHASE_RETURN_EDIT") {
    return applyPurchaseReturnEdit(tx, request.entityId, JSON.parse(request.beforeJson), JSON.parse(request.changesJson), reviewerId, note);
  }
  return applySupplierPaymentEdit(tx, request.entityId, JSON.parse(request.beforeJson), JSON.parse(request.changesJson), reviewerId, note);
}

async function applyPurchaseEdit(tx: Tx, purchaseId: number, before: PurchaseSnapshot, changes: PurchaseChanges, userId: number, note: string) {
  const now = await purchaseSnapshot(tx, purchaseId);
  if (!now) throw new ApprovalError("The purchase no longer exists.");
  if (!purchaseUnchanged(before, now, changes)) throw new ApprovalError(STALE);

  let totalCost = now.totalCost;
  const repriced = new Set<number>();
  for (const change of changes.lines) {
    const line = now.lines.find((l) => l.batchId === change.batchId)!;
    // Checked against the batch as it is now: stock may have been sold since the request.
    checkPurchaseLine(line, change.packs);
    const batch = await tx.medicineBatch.findUniqueOrThrow({ where: { id: line.batchId } });
    const quantityReceived = round2(change.packs * line.unitsPerPack);
    const delta = round2(quantityReceived - line.quantityReceived);
    const remaining = num(batch.quantityRemaining);
    totalCost = round2(totalCost + change.lineTotal - line.lineTotal);

    await tx.medicineBatch.update({
      where: { id: line.batchId },
      data: {
        packsReceived: change.packs,
        quantityReceived,
        quantityRemaining: round2(remaining + delta),
        // The batch's cost per unit follows the corrected total; sales already made keep the cost they were sold at.
        purchasePrice: quantityReceived > 0 ? change.lineTotal / quantityReceived : 0,
        salePriceOverride: change.salePrice,
        ...(change.expiryDate ? { expiryDate: new Date(change.expiryDate) } : {}),
      },
    });
    if (delta !== 0) {
      await tx.medicineStockTransaction.create({
        data: {
          medicineItemId: line.medicineItemId,
          batchId: line.batchId,
          type: delta > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT",
          quantity: Math.abs(delta),
          beforeQuantity: remaining,
          afterQuantity: round2(remaining + delta),
          referenceType: "MedicinePurchase",
          referenceId: purchaseId,
          notes: `${note}: quantity received ${line.quantityReceived} -> ${quantityReceived}`,
          createdById: userId,
        },
      });
    }
    if (!same(change.salePrice, line.salePrice)) repriced.add(line.medicineItemId);
  }

  // The medicine's latest price (used to fill in the next purchase) follows when this is its newest batch.
  for (const medicineItemId of repriced) {
    const newest = await tx.medicineBatch.findFirst({ where: { medicineItemId }, orderBy: { id: "desc" }, select: { id: true, purchaseId: true, salePriceOverride: true } });
    if (newest?.purchaseId === purchaseId && newest.salePriceOverride != null) await setLatestSalePrice(tx, medicineItemId, num(newest.salePriceOverride));
  }

  await tx.medicinePurchase.update({ where: { id: purchaseId }, data: { totalCost } });
  return { totalCost };
}

async function applyPurchaseReturnEdit(tx: Tx, returnId: number, before: PurchaseReturnSnapshot, changes: PurchaseReturnChanges, userId: number, note: string) {
  const now = await purchaseReturnSnapshot(tx, returnId);
  if (!now) throw new ApprovalError("The purchase return no longer exists.");
  if (!returnUnchanged(before, now, changes)) throw new ApprovalError(STALE);
  const purchaseReturn = await tx.medicinePurchaseReturn.findUniqueOrThrow({ where: { id: returnId } });

  for (const change of changes.items) {
    const item = now.items.find((i) => i.itemId === change.itemId)!;
    checkReturnItem(item, change.quantity);
    const delta = round2(change.quantity - item.quantity);
    await tx.medicinePurchaseReturnItem.update({
      where: { id: item.itemId },
      data: { quantity: change.quantity, unitCost: change.unitCost, total: round2(change.quantity * change.unitCost) },
    });
    if (delta !== 0) {
      // More returned takes more out of the batch; less returned puts it back into stock.
      const batch = await tx.medicineBatch.findUniqueOrThrow({ where: { id: item.batchId } });
      const remaining = num(batch.quantityRemaining);
      await tx.medicineBatch.update({ where: { id: item.batchId }, data: { quantityRemaining: round2(remaining - delta) } });
      await tx.medicineStockTransaction.create({
        data: {
          medicineItemId: batch.medicineItemId,
          batchId: item.batchId,
          type: delta > 0 ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN",
          quantity: Math.abs(delta),
          beforeQuantity: remaining,
          afterQuantity: round2(remaining - delta),
          referenceType: "MedicinePurchaseReturn",
          referenceId: returnId,
          notes: `${note}: quantity returned ${item.quantity} -> ${change.quantity}`,
          createdById: userId,
        },
      });
    }
  }

  const items = await tx.medicinePurchaseReturnItem.findMany({ where: { returnId }, select: { total: true } });
  const totalAmount = round2(items.reduce((sum, i) => sum + num(i.total), 0));
  await tx.medicinePurchaseReturn.update({ where: { id: returnId }, data: { totalAmount } });

  // A cash refund was booked as a negative SUPPLIER_REFUND expense. The difference is booked the same way, on the
  // return's own date, so the expense list keeps both the original and the correction.
  const difference = round2(totalAmount - now.totalAmount);
  if (purchaseReturn.refundMode === "CASH" && difference !== 0) {
    await tx.expense.create({
      data: {
        category: "SUPPLIER_REFUND",
        amount: -difference,
        method: "CASH",
        note: `${note}: purchase return ${now.returnNumber} to ${now.supplierName}, refund PKR ${now.totalAmount} -> ${totalAmount}`,
        expenseDate: purchaseReturn.createdAt,
        createdById: userId,
      },
    });
  }
  return { totalAmount };
}

async function applySupplierPaymentEdit(tx: Tx, paymentId: number, before: SupplierPaymentSnapshot, changes: SupplierPaymentChanges, userId: number, note: string) {
  const now = await supplierPaymentSnapshot(tx, paymentId);
  if (!now) throw new ApprovalError("The supplier payment no longer exists.");
  if (!paymentUnchanged(before, now)) throw new ApprovalError(STALE);
  // A payment the Store Admin or management made came out of the store wallet, so a higher amount must still be covered by it.
  const payer = await tx.supplierPayment.findUnique({ where: { id: paymentId }, select: { createdBy: { select: { role: true } } } });
  if (payer && payer.createdBy.role !== "MEDICAL_STORE" && changes.amount - now.amount > (await storeWalletBalance(tx)) + 0.005) {
    throw new ApprovalError("The store wallet does not have enough money for the higher amount.");
  }

  // Same date handling as recording a payment (app/api/medical-store/supplier-payments).
  const paidOn = toDateColumnBoundary(new Date(`${changes.paidOn}T00:00:00`));
  await tx.supplierPayment.update({ where: { id: paymentId }, data: { amount: changes.amount, method: changes.method as "CASH", paidOn } });

  // The payment was booked as a SUPPLIER_PAYMENT expense on the day it was paid. Book the correction next to it:
  // only the difference when the day and method are the same, otherwise take the old one back and book the new one.
  const oldDate = toDateColumnBoundary(new Date(`${now.paidOn}T00:00:00`));
  const label = `${note}: payment to ${now.supplierName}`;
  if (now.paidOn === changes.paidOn && now.method === changes.method) {
    await tx.expense.create({
      data: { category: "SUPPLIER_PAYMENT", amount: round2(changes.amount - now.amount), method: changes.method as "CASH", expenseDate: paidOn, note: `${label}, PKR ${now.amount} -> ${changes.amount}`, createdById: userId },
    });
  } else {
    await tx.expense.create({
      data: { category: "SUPPLIER_PAYMENT", amount: -now.amount, method: now.method as "CASH", expenseDate: oldDate, note: `${label}, old entry taken back (PKR ${now.amount} ${now.method}, ${now.paidOn})`, createdById: userId },
    });
    await tx.expense.create({
      data: { category: "SUPPLIER_PAYMENT", amount: changes.amount, method: changes.method as "CASH", expenseDate: paidOn, note: `${label}, corrected entry (PKR ${changes.amount} ${changes.method}, ${changes.paidOn})`, createdById: userId },
    });
  }
  return { amount: changes.amount };
}

// ---------------------------------------------------------------------------------------------------------
// What changed, as rows for the screens: [what, from, to].

export type ChangeRow = { what: string; from: string; to: string };

const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const dmy = (value: string) => value.split("-").reverse().join("/");
const qty = (value: number) => value.toLocaleString("en-PK", { maximumFractionDigits: 2 });

export function describeChanges(kind: string, beforeJson: string, changesJson: string): ChangeRow[] {
  try {
    const rows: ChangeRow[] = [];
    if (kind === "PURCHASE_EDIT") {
      const before = JSON.parse(beforeJson) as PurchaseSnapshot;
      const changes = JSON.parse(changesJson) as PurchaseChanges;
      let total = before.totalCost;
      for (const change of changes.lines) {
        const line = before.lines.find((l) => l.batchId === change.batchId);
        if (!line) continue;
        const name = `${line.medicineName}${line.batchNumber ? ` (batch ${line.batchNumber})` : ""}`;
        const unit = line.unit.toLowerCase();
        const level = line.levelName.toLowerCase();
        if (!same(change.packs, line.packs)) {
          rows.push({
            what: `${name}: quantity`,
            from: `${qty(line.packs)} ${level} = ${qty(line.quantityReceived)} ${unit}`,
            to: `${qty(change.packs)} ${level} = ${qty(round2(change.packs * line.unitsPerPack))} ${unit}`,
          });
        }
        if (!same(change.lineTotal, line.lineTotal)) rows.push({ what: `${name}: total cost`, from: pkr(line.lineTotal), to: pkr(change.lineTotal) });
        if (!same(change.salePrice, line.salePrice)) rows.push({ what: `${name}: sale price per ${unit}`, from: pkr(line.salePrice), to: pkr(change.salePrice) });
        if (change.expiryDate && line.expiryDate && change.expiryDate !== line.expiryDate) rows.push({ what: `${name}: expiry date`, from: dmy(line.expiryDate), to: dmy(change.expiryDate) });
        total = round2(total + change.lineTotal - line.lineTotal);
      }
      if (!same(total, before.totalCost)) rows.push({ what: "Purchase total", from: pkr(before.totalCost), to: pkr(total) });
      return rows;
    }
    if (kind === "PURCHASE_RETURN_EDIT") {
      const before = JSON.parse(beforeJson) as PurchaseReturnSnapshot;
      const changes = JSON.parse(changesJson) as PurchaseReturnChanges;
      let total = before.totalAmount;
      for (const change of changes.items) {
        const item = before.items.find((i) => i.itemId === change.itemId);
        if (!item) continue;
        const name = `${item.medicineName}${item.batchNumber ? ` (batch ${item.batchNumber})` : ""}`;
        const unit = item.unit.toLowerCase();
        if (!same(change.quantity, item.quantity)) rows.push({ what: `${name}: quantity returned`, from: `${qty(item.quantity)} ${unit}`, to: `${qty(change.quantity)} ${unit}` });
        if (Math.round(change.unitCost * 10000) !== Math.round(item.unitCost * 10000)) rows.push({ what: `${name}: price per ${unit}`, from: pkr(item.unitCost), to: pkr(change.unitCost) });
        total = round2(total - item.total + round2(change.quantity * change.unitCost));
      }
      if (!same(total, before.totalAmount)) {
        rows.push({ what: before.refundMode === "CASH" ? "Return total (cash refund)" : "Return total (deducted from balance)", from: pkr(before.totalAmount), to: pkr(total) });
      }
      return rows;
    }
    if (kind === "SUPPLIER_PAYMENT_EDIT") {
      const before = JSON.parse(beforeJson) as SupplierPaymentSnapshot;
      const changes = JSON.parse(changesJson) as SupplierPaymentChanges;
      if (!same(before.amount, changes.amount)) rows.push({ what: "Amount", from: pkr(before.amount), to: pkr(changes.amount) });
      if (before.method !== changes.method) rows.push({ what: "Method", from: before.method.replaceAll("_", " "), to: changes.method.replaceAll("_", " ") });
      if (before.paidOn !== changes.paidOn) rows.push({ what: "Date paid", from: dmy(before.paidOn), to: dmy(changes.paidOn) });
      return rows;
    }
  } catch {
    // A request written by a newer or older version of the app: show it without the detail rows.
  }
  return [];
}
