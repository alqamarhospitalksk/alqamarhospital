import type { Prisma } from "@prisma/client";
import { toDateColumnBoundary } from "./date-range";
import { recordSale, type SaleInput } from "./medical-store-sale";

// "Edit sale": fixes a counter sale made by mistake (wrong medicine, quantity, discount or payment method).
// In ONE transaction it puts the old sale's medicine back into the batches it came from, cancels the old
// sale and its payment (so neither the day's cash nor the revenue ever counted it), and saves the corrected
// sale as a new one, with a new number, through the same code as a normal sale. The old sale is kept for the
// record, marked as replaced. Only a counter sale made today and with no return against it: anything older or
// already returned would change money that was already counted.

export type SaleEditInput = Omit<SaleInput, "credit" | "editedFromSaleId">;

export async function replaceSale(tx: Prisma.TransactionClient, saleId: number, userId: number, input: SaleEditInput) {
  const old = await tx.medicineSale.findUnique({
    where: { id: saleId },
    include: {
      items: { include: { medicineItem: { select: { name: true, unit: true } } } },
      payments: true,
      patient: { select: { name: true } },
      createdBy: { select: { name: true, username: true } },
      replacedBy: { select: { saleNumber: true }, take: 1 },
      _count: { select: { returns: true } },
    },
  });
  if (!old) throw new Error("Sale not found.");
  if (old.admissionId || old.otCaseId || old.creditStatus) throw new Error("A sale charged to an in-patient bill cannot be edited here. Change it from the Ward patients page.");
  if (old.replacedBy.length > 0) throw new Error(`${old.saleNumber} was already edited; its replacement is ${old.replacedBy[0].saleNumber}. Edit that one instead.`);
  if (old.status !== "PAID") throw new Error(`${old.saleNumber} is ${old.status.toLowerCase()}, so it cannot be edited.`);
  if (old._count.returns > 0) throw new Error(`${old.saleNumber} already has a return against it, so it cannot be edited. Use Sale Returns instead.`);

  // Today's date as the clinic keeps it (a @db.Date column is compared as UTC midnight).
  const now = new Date();
  const today = toDateColumnBoundary(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  if (old.saleDate.getTime() !== today.getTime()) throw new Error("Only a sale made today can be edited. For an older sale, use Sale Returns.");
  // No check for a closed shift: the store drawer (lib/store-drawer.ts) books an edit as the editor handing
  // back the old cash and taking the new, so a sale from a shift already handed over is still counted right.

  // 1. Put the medicine back into the exact batches it came from.
  for (const item of old.items) {
    const batch = await tx.medicineBatch.findUnique({ where: { id: item.batchId } });
    if (!batch) throw new Error("A batch of this sale no longer exists, so it cannot be edited.");
    const beforeQuantity = Number(batch.quantityRemaining);
    await tx.medicineBatch.update({ where: { id: item.batchId }, data: { quantityRemaining: { increment: Number(item.quantity) } } });
    await tx.medicineStockTransaction.create({
      data: {
        medicineItemId: batch.medicineItemId,
        batchId: item.batchId,
        type: "SALE_RETURN",
        quantity: Number(item.quantity),
        beforeQuantity,
        afterQuantity: beforeQuantity + Number(item.quantity),
        referenceType: "MedicineSale",
        referenceId: old.id,
        notes: `Sale ${old.saleNumber} edited — stock put back`,
        createdById: userId,
      },
    });
  }
  // 2. The old sale never counts: cancelled, with its payment.
  await tx.medicineSale.update({ where: { id: old.id }, data: { status: "CANCELLED" } });
  await tx.payment.updateMany({ where: { medicineSaleId: old.id }, data: { status: "CANCELLED" } });
  // 3. The corrected sale, by the normal rules (FEFO stock, batch prices, discount limit).
  const sale = await recordSale(tx, userId, { ...input, credit: null, editedFromSaleId: old.id });
  return { sale, old };
}
export type ReplacedSale = Awaited<ReturnType<typeof replaceSale>>;
