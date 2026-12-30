import type { Prisma } from "@prisma/client";
import { pkr, storeCashInHand } from "./store-drawer";

// Taking sold medicine back. A store operator's return is only a request until the Store Admin approves it
// (lib/store-sale-approvals.ts); a return management takes is saved at once. Both end up in recordSaleReturn, so
// the refund, the stock and the numbering always follow the same rules.

type Tx = Prisma.TransactionClient;
export type ReturnLineInput = { saleItemId: number; quantity: number };

export function parseReturnLines(rawItems: unknown): ReturnLineInput[] {
  // Two rows for the same sale line are added up, so together they can't pass the "still returnable" check.
  const quantities = new Map<number, number>();
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    const record = raw as Record<string, unknown>;
    const saleItemId = Number(record?.saleItemId);
    const quantity = Number(record?.quantity);
    if (Number.isInteger(saleItemId) && Number.isFinite(quantity) && quantity > 0) quantities.set(saleItemId, (quantities.get(saleItemId) ?? 0) + quantity);
  }
  return [...quantities].map(([saleItemId, quantity]) => ({ saleItemId, quantity }));
}

// Makes everyone changing this sale wait for each other. Call it first in the transaction: what is read after it
// then includes whatever the one before saved.
export async function lockSale(tx: Tx, saleId: number) {
  await tx.$queryRaw`SELECT id FROM medicine_sales WHERE id = ${saleId} FOR UPDATE`;
}

// A return or edit already waiting for the Store Admin holds the sale as it is: anything else would change what
// they are about to decide on. (An approved request is no longer PENDING when it is applied.)
export async function assertNoWaitingRequest(tx: Tx, saleId: number) {
  const open = await tx.approvalRequest.findFirst({ where: { entityType: "MedicineSale", entityId: saleId, status: "PENDING" }, select: { id: true } });
  if (open) throw new Error(`A return or edit of this sale is already waiting for the Store Admin (request #${open.id}).`);
}

// What a return would refund, checked against the sale as it is now. Writes nothing.
export async function planSaleReturn(tx: Tx, saleId: number, items: ReturnLineInput[]) {
  const sale = await tx.medicineSale.findUnique({
    where: { id: saleId },
    include: { items: { include: { medicineItem: { select: { name: true, unit: true } } } }, patient: { select: { name: true } }, payments: { take: 1 }, createdBy: { select: { name: true, username: true } } },
  });
  if (!sale) throw new Error("Sale not found.");
  // An edited sale's medicine and payment were already put back when it was replaced.
  if (sale.status === "CANCELLED") throw new Error(`${sale.saleNumber} was edited and replaced, so nothing can be returned on it. Return the new sale instead.`);

  const alreadyReturned = await tx.medicineSaleReturnItem.groupBy({ by: ["saleItemId"], where: { saleItem: { saleId } }, _sum: { quantity: true } });
  const returned = new Map(alreadyReturned.map((r) => [r.saleItemId, Number(r._sum.quantity ?? 0)]));

  const rows: { saleItemId: number; batchId: number; quantity: number; unitPrice: number; total: number }[] = [];
  let totalRefund = 0;
  // The customer paid sale.total, not the sum of list prices: if there was a discount, each
  // returned item is refunded its share of what was really paid (e.g. paid 900 on 1,000 -> 90%).
  const paidRatio = Number(sale.subtotal) > 0 ? Number(sale.total) / Number(sale.subtotal) : 1;
  const refundedBefore = (await tx.medicineSaleReturn.findMany({ where: { saleId }, select: { totalRefund: true } })).reduce((sum, r) => sum + Number(r.totalRefund), 0);

  for (const item of items) {
    const saleItem = sale.items.find((si) => si.id === item.saleItemId);
    if (!saleItem) throw new Error("One of the selected sale items does not belong to this sale.");
    const remainingReturnable = Number(saleItem.quantity) - (returned.get(item.saleItemId) ?? 0);
    if (item.quantity > remainingReturnable) {
      throw new Error(`Cannot return ${item.quantity} — only ${remainingReturnable} of this item is still returnable.`);
    }
    const total = Math.round(item.quantity * Number(saleItem.unitPrice) * paidRatio * 100) / 100;
    totalRefund += total;
    rows.push({ saleItemId: saleItem.id, batchId: saleItem.batchId, quantity: item.quantity, unitPrice: Number(saleItem.unitPrice), total });
  }
  // Rounding across several partial returns must never refund more than was paid in total.
  if (refundedBefore + totalRefund > Number(sale.total) + 0.005) {
    const allowed = Math.max(0, Math.round((Number(sale.total) - refundedBefore) * 100) / 100);
    const scale = totalRefund > 0 ? allowed / totalRefund : 0;
    totalRefund = allowed;
    for (const row of rows) row.total = Math.round(row.total * scale * 100) / 100;
  }
  totalRefund = Math.round(totalRefund * 100) / 100;

  // Medicine coming back on an in-patient credit sale that hasn't been paid yet only lowers what
  // the patient owes; no cash is handed back. After settlement it is a normal cash refund.
  const refundMode: "CREDIT" | "CASH" = sale.creditStatus === "UNSETTLED" ? "CREDIT" : "CASH";
  return { sale, returned, rows, totalRefund, refundMode };
}
export type SaleReturnPlan = Awaited<ReturnType<typeof planSaleReturn>>;

// A store login hands a refund back from its own drawer, so it can't give back more than it holds. When short,
// management takes the return and pays from the store's money (store wallet).
export async function assertDrawerCoversRefund(plan: SaleReturnPlan, operatorId: number, who = "you have") {
  if (plan.refundMode !== "CASH" || plan.totalRefund <= 0.005) return;
  const cashInHand = await storeCashInHand(operatorId);
  if (plan.totalRefund > cashInHand + 0.005) {
    throw new Error(`This return refunds ${pkr(plan.totalRefund)} but ${who} only ${pkr(cashInHand)} cash in hand. Send the customer to management, who can take the return and hand back the cash.`);
  }
}

// Saves a planned return: its number, the refund and the stock. `userId` is whose drawer the cash leaves.
export async function recordSaleReturn(tx: Tx, plan: SaleReturnPlan, options: { userId: number; reason: string; restock: boolean; note?: string }) {
  const { userId, reason, restock } = options;
  const now = new Date();
  const dateKey = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const sequenceKey = `SALERETURN:${dateKey}`;
  const sequence = await tx.dailySequence.upsert({ where: { sequenceKey }, create: { sequenceKey, nextValue: 2 }, update: { nextValue: { increment: 1 } } });
  const returnNumber = `SRET-${dateKey}-${String(sequence.nextValue - 1).padStart(4, "0")}`;

  const saleReturn = await tx.medicineSaleReturn.create({
    data: { returnNumber, saleId: plan.sale.id, reason, restock, totalRefund: plan.totalRefund, refundMode: plan.refundMode, createdById: userId, items: { create: plan.rows } },
  });

  for (const row of plan.rows) {
    const batch = await tx.medicineBatch.findUnique({ where: { id: row.batchId } });
    if (!batch) continue;
    const beforeQuantity = Number(batch.quantityRemaining);
    if (restock) await tx.medicineBatch.update({ where: { id: row.batchId }, data: { quantityRemaining: { increment: row.quantity } } });
    await tx.medicineStockTransaction.create({
      data: {
        medicineItemId: batch.medicineItemId,
        batchId: row.batchId,
        type: "SALE_RETURN",
        quantity: row.quantity,
        beforeQuantity,
        afterQuantity: restock ? beforeQuantity + row.quantity : beforeQuantity,
        referenceType: "MedicineSaleReturn",
        referenceId: saleReturn.id,
        notes: `${restock ? "Returned to sellable stock" : "Quarantined / not restocked"}${options.note ? ` (${options.note})` : ""}`,
        createdById: userId,
      },
    });
  }
  return saleReturn;
}
