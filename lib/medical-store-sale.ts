import type { Prisma } from "@prisma/client";
import { toDateColumnBoundary } from "./date-range";
import { batchSalePrice } from "./medicine-sale-price";

// Saving a medicine sale: first-expiry-first-out stock, per-batch prices, the discount limit, the
// numbering and the payment. Shared by the Sell page's new sale (POST /api/medical-store/sales) and by
// "Edit sale" (POST /api/medical-store/sales/[id]/edit), so both always follow the same rules.

export type SaleLineInput = { medicineItemId: number; quantity: number };

export type SaleInput = {
  patientId: number | null;
  customerName: string | null;
  discount: number;
  discountReason: string | null;
  paymentMethod: string;
  // Set for medicine issued on credit to an admitted / OT patient: no payment and no discount then.
  credit: { admissionId: number | null; otCaseId: number | null; purpose: string } | null;
  lines: SaleLineInput[];
  // Set when this sale replaces an edited one.
  editedFromSaleId?: number | null;
};

export const SALE_PAYMENT_METHODS = ["CASH", "CARD", "BANK_TRANSFER", "ONLINE"];

export function parseSaleLines(rawLines: unknown): SaleLineInput[] {
  const lines: SaleLineInput[] = [];
  for (const raw of Array.isArray(rawLines) ? rawLines : []) {
    const record = raw as Record<string, unknown>;
    const medicineItemId = Number(record?.medicineItemId);
    const quantity = Number(record?.quantity);
    if (Number.isInteger(medicineItemId) && Number.isFinite(quantity) && quantity > 0) lines.push({ medicineItemId, quantity });
  }
  return lines;
}

export async function recordSale(transaction: Prisma.TransactionClient, userId: number, input: SaleInput) {
  const { patientId, customerName, discount, discountReason, paymentMethod, credit, lines } = input;
  if (patientId) {
    const patient = await transaction.patient.findUnique({ where: { id: patientId } });
    if (!patient) throw new Error("Patient not found.");
  }

  // FEFO: for each requested medicine, draw from the earliest-expiring batch first,
  // splitting across batches if one alone doesn't cover the requested quantity.
  const saleItemsData: { medicineItemId: number; batchId: number; quantity: number; unitPrice: number; total: number; costPriceAtSale: number }[] = [];
  const stockTransactionsData: { medicineItemId: number; batchId: number; type: "SALE"; quantity: number; beforeQuantity: number; afterQuantity: number; createdById: number }[] = [];

  for (const line of lines) {
    const batches = await transaction.medicineBatch.findMany({
      where: { medicineItemId: line.medicineItemId, quantityRemaining: { gt: 0 }, expiryDate: { gte: new Date() } },
      // Same order as the Sell page's estimate (medicines API): earliest expiry, then oldest batch.
      orderBy: [{ expiryDate: "asc" }, { id: "asc" }],
      include: { medicineItem: true },
    });

    const available = batches.reduce((sum, b) => sum + Number(b.quantityRemaining), 0);
    if (available < line.quantity) {
      const name = batches[0]?.medicineItem.name ?? `medicine #${line.medicineItemId}`;
      throw new Error(`Not enough non-expired stock for ${name} — only ${available} available.`);
    }

    let remaining = line.quantity;
    for (const batch of batches) {
      if (remaining <= 0) break;
      const takeFromBatch = Math.min(remaining, Number(batch.quantityRemaining));
      // Each batch sells at the price it was bought in with (lib/medicine-sale-price.ts).
      const unitPrice = batchSalePrice(batch.salePriceOverride, batch.medicineItem.salePrice);
      if (!(unitPrice > 0)) {
        throw new Error(`${batch.medicineItem.name} has no sale price. Set it under Medicine Catalog > Sale Prices first.`);
      }
      const beforeQuantity = Number(batch.quantityRemaining);
      await transaction.medicineBatch.update({
        where: { id: batch.id },
        data: { quantityRemaining: { decrement: takeFromBatch } },
      });
      saleItemsData.push({
        medicineItemId: line.medicineItemId,
        batchId: batch.id,
        quantity: takeFromBatch,
        unitPrice,
        // Rounded to paisa so the printed line totals always add up to the sale total.
        total: Math.round(takeFromBatch * unitPrice * 100) / 100,
        costPriceAtSale: Number(batch.purchasePrice),
      });
      stockTransactionsData.push({
        medicineItemId: line.medicineItemId,
        batchId: batch.id,
        type: "SALE",
        quantity: takeFromBatch,
        beforeQuantity,
        afterQuantity: beforeQuantity - takeFromBatch,
        createdById: userId,
      });
      remaining -= takeFromBatch;
    }
  }

  const subtotal = Math.round(saleItemsData.reduce((sum, i) => sum + i.total, 0) * 100) / 100;
  if (discount > subtotal) throw new Error("Discount cannot exceed the subtotal.");
  // A discount may take away the profit but never more: the store does not sell below what it paid.
  const cost = saleItemsData.reduce((sum, i) => sum + i.quantity * i.costPriceAtSale, 0);
  if (discount > subtotal - cost + 0.005) throw new Error("The discount cannot be more than the profit on this sale.");
  const total = Math.round((subtotal - discount) * 100) / 100;

  const now = new Date();
  const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  // saleDate is a `@db.Date` column: local midnight would be stored as the previous day
  // (see lib/date-range.ts), so anchor it to UTC midnight of the same calendar date.
  const saleDate = toDateColumnBoundary(new Date(`${dateKey}T00:00:00`));
  const sequenceKey = `MEDSALE:${dateKey}`;
  const sequence = await transaction.dailySequence.upsert({ where: { sequenceKey }, create: { sequenceKey, nextValue: 2 }, update: { nextValue: { increment: 1 } } });
  const dailyToken = sequence.nextValue - 1;
  const saleNumber = `MED-${dateKey.replaceAll("-", "")}-${String(dailyToken).padStart(4, "0")}`;

  const sale = await transaction.medicineSale.create({
    data: {
      saleNumber,
      dailyToken,
      saleDate,
      patientId,
      customerName: patientId ? null : customerName,
      subtotal,
      discount,
      discountReason,
      total,
      ...(credit ? { admissionId: credit.admissionId, otCaseId: credit.otCaseId, purpose: credit.purpose, creditStatus: "UNSETTLED" } : {}),
      editedFromSaleId: input.editedFromSaleId ?? null,
      createdById: userId,
      items: { create: saleItemsData },
    },
    include: { patient: true, items: { include: { medicineItem: true } }, admission: { select: { admissionNumber: true } }, otCase: { select: { caseNumber: true } }, createdBy: { select: { name: true, username: true } } },
  });

  if (!credit) await transaction.payment.create({ data: { amount: total, method: paymentMethod as "CASH", medicineSaleId: sale.id, createdById: userId } });

  await transaction.medicineStockTransaction.createMany({
    data: stockTransactionsData.map((t) => ({ ...t, referenceType: "MedicineSale", referenceId: sale.id })),
  });

  return sale;
}

type SavedSale = Awaited<ReturnType<typeof recordSale>>;

// What the Sell page gets back after a sale (it prints the receipt from this).
export function serializeSavedSale(result: SavedSale, paymentMethod: string) {
  return {
    id: result.id,
    saleNumber: result.saleNumber,
    dailyToken: result.dailyToken,
    subtotal: result.subtotal.toString(),
    discount: result.discount.toString(),
    total: result.total.toString(),
    paymentMethod,
    purpose: result.purpose,
    billNumber: result.admission?.admissionNumber ?? result.otCase?.caseNumber ?? null,
    customerName: result.patient?.name ?? result.customerName ?? "Walk-in",
    mrNumber: result.patient?.mrNumber ?? null,
    fatherName: result.patient?.fatherName ?? null,
    guardianRelation: result.patient?.guardianRelation ?? null,
    // Who made the sale, printed as "Generated by" at the foot of the receipt.
    generatedBy: result.createdBy.name || result.createdBy.username,
    // costPriceAtSale rides along here for the on-screen post-sale preview's hover
    // reveal (staff-only) — the printed receipt is a separate hand-built HTML string
    // that only ever reads name/quantity/total, so this never reaches the customer.
    items: result.items.map((i) => ({ name: i.medicineItem.name, quantity: i.quantity.toString(), unitPrice: i.unitPrice.toString(), total: i.total.toString(), costPriceAtSale: i.costPriceAtSale?.toString() ?? null })),
  };
}
