import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth";
import { db } from "../../../../../../lib/db";
import { runTransaction } from "../../../../../../lib/transaction";
import { toDateColumnBoundary } from "../../../../../../lib/date-range";
import { SALE_PAYMENT_METHODS, parseSaleLines, recordSale, serializeSavedSale } from "../../../../../../lib/medical-store-sale";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

// "Edit sale": fixes a counter sale made by mistake (wrong medicine, quantity, discount or payment method).
// In ONE transaction it puts the old sale's medicine back into the batches it came from, cancels the old
// sale and its payment (so neither the day's cash nor the revenue ever counted it), and saves the corrected
// sale as a new one, with a new number, through the same code as a normal sale. The old sale is kept for the
// record, marked as replaced. Only a counter sale made today, before the store's day was closed, and with
// no return against it: anything older or already returned would change money that was already counted.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "MEDICAL_STORE" && user.role !== "MANAGEMENT") return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });
  const saleId = Number((await context.params).id);
  if (!Number.isInteger(saleId)) return NextResponse.json({ error: "Invalid sale." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const patientId = body?.patientId ? Number(body.patientId) : null;
  const customerName = text(body?.customerName) || null;
  const discount = Number(body?.discount ?? 0);
  const discountReason = text(body?.discountReason) || null;
  // The Sell page has no separate field for it: the discount reason is used when there is one.
  const reason = text(body?.reason) || discountReason || "Sale corrected on the Sell page";
  const paymentMethod = text(body?.paymentMethod) || "CASH";
  const lines = parseSaleLines(body?.lines);

  if (reason.length > 300) return NextResponse.json({ error: "The reason can be at most 300 characters." }, { status: 400 });
  if (lines.length === 0) return NextResponse.json({ error: "Add at least one medicine to the sale." }, { status: 400 });
  if (!patientId && !customerName) return NextResponse.json({ error: "Select a patient or enter a walk-in customer name." }, { status: 400 });
  if (!SALE_PAYMENT_METHODS.includes(paymentMethod)) return NextResponse.json({ error: "Select a valid payment method." }, { status: 400 });
  if (!Number.isFinite(discount) || discount < 0 || (discount > 0 && !discountReason)) {
    return NextResponse.json({ error: "A valid discount amount and reason are required for a discount." }, { status: 400 });
  }

  try {
    const { sale, old } = await runTransaction(async (transaction) => {
      const old = await transaction.medicineSale.findUnique({
        where: { id: saleId },
        include: { items: true, payments: true, replacedBy: { select: { saleNumber: true }, take: 1 }, _count: { select: { returns: true } } },
      });
      if (!old) throw new Error("Sale not found.");
      if (old.admissionId || old.otCaseId || old.creditStatus) throw new Error("A sale charged to an in-patient bill cannot be edited here. Change it from the Ward patients page.");
      if (old.status !== "PAID") throw new Error(`${old.saleNumber} is ${old.status.toLowerCase()}, so it cannot be edited.`);
      if (old.replacedBy.length > 0) throw new Error(`${old.saleNumber} was already edited; its replacement is ${old.replacedBy[0].saleNumber}. Edit that one instead.`);
      if (old._count.returns > 0) throw new Error(`${old.saleNumber} already has a return against it, so it cannot be edited. Use Sale Returns instead.`);

      // Today's date as the clinic keeps it (a @db.Date column is compared as UTC midnight).
      const now = new Date();
      const today = toDateColumnBoundary(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
      if (old.saleDate.getTime() !== today.getTime()) throw new Error("Only a sale made today can be edited. For an older sale, use Sale Returns.");
      // No check for a closed shift: the store drawer (lib/store-drawer.ts) books an edit as the editor handing
      // back the old cash and taking the new, so a sale from a shift already handed over is still counted right.

      // 1. Put the medicine back into the exact batches it came from.
      for (const item of old.items) {
        const batch = await transaction.medicineBatch.findUnique({ where: { id: item.batchId } });
        if (!batch) throw new Error("A batch of this sale no longer exists, so it cannot be edited.");
        const beforeQuantity = Number(batch.quantityRemaining);
        await transaction.medicineBatch.update({ where: { id: item.batchId }, data: { quantityRemaining: { increment: Number(item.quantity) } } });
        await transaction.medicineStockTransaction.create({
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
            createdById: user.id,
          },
        });
      }
      // 2. The old sale never counts: cancelled, with its payment.
      await transaction.medicineSale.update({ where: { id: old.id }, data: { status: "CANCELLED" } });
      await transaction.payment.updateMany({ where: { medicineSaleId: old.id }, data: { status: "CANCELLED" } });
      // 3. The corrected sale, by the normal rules (FEFO stock, batch prices, discount limit).
      const sale = await recordSale(transaction, user.id, { patientId, customerName, discount, discountReason, paymentMethod, credit: null, lines, editedFromSaleId: old.id });
      return { sale, old };
    });

    await db.auditLog.create({
      data: {
        action: "UPDATE",
        entity: "MedicineSale",
        entityId: String(sale.id),
        userId: user.id,
        reason,
        afterJson: JSON.stringify({ edited: old.saleNumber, replacedBy: sale.saleNumber, oldTotal: old.total.toString(), newTotal: sale.total.toString(), discount }),
      },
    });
    return NextResponse.json({ sale: serializeSavedSale(sale, paymentMethod), replaced: old.saleNumber }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to edit the sale." }, { status: 409 });
  }
}
