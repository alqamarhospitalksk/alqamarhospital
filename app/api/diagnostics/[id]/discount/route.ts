import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { PaidDiscountError, assertCanDiscount, joinReasons, readPaidDiscount } from "../../../../../lib/paid-discount";

// Discount on a test receipt that was already paid at the counter: hand part of it back with a reason
// (see lib/paid-discount.ts). Lowering `total` also lowers the referring doctor's share.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const { id } = await context.params;
  const receiptId = Number(id);
  if (!Number.isInteger(receiptId)) return NextResponse.json({ error: "Valid receipt ID is required." }, { status: 400 });

  try {
    const { amount, reason } = readPaidDiscount(await request.json().catch(() => null));

    const result = await db.$transaction(async (tx) => {
      const existing = await tx.diagnosticReceipt.findUnique({
        where: { id: receiptId },
        include: { payments: { where: { status: "PAID" }, orderBy: { id: "asc" } } },
      });
      if (!existing) throw new PaidDiscountError("Diagnostic receipt not found.", 404);
      // An in-patient's tests are on the admission bill and were never paid here.
      if (existing.admissionId) throw new PaidDiscountError("This test is billed on an admission. Change it on the admission's bill instead.", 400);
      if (existing.status !== "PAID") throw new PaidDiscountError(`This receipt is ${existing.status.toLowerCase()}, so it cannot be discounted.`, 409);
      assertCanDiscount(user.role, existing.createdAt, "receipts");

      const original = existing.payments.find((payment) => Number(payment.amount) > 0);
      if (!original || original.method === "FREE" || Number(existing.total) <= 0) {
        throw new PaidDiscountError("Nothing was paid on this receipt, so there is nothing to give back.", 400);
      }
      if (amount > Number(existing.total)) throw new PaidDiscountError(`The discount cannot be more than what was paid (PKR ${existing.total.toString()}).`, 400);

      // The total read above is part of the condition: two desks discounting the same receipt cannot both pass.
      const updated = await tx.diagnosticReceipt.updateMany({
        where: { id: receiptId, status: "PAID", total: existing.total },
        data: {
          total: existing.total.sub(amount),
          discount: existing.discount.add(amount),
          discountReason: joinReasons(existing.discountReason, reason, 500),
        },
      });
      if (updated.count !== 1) throw new PaidDiscountError("This receipt was changed by someone else. Refresh and try again.", 409);

      await tx.payment.create({
        data: { amount: -amount, method: original.method, status: "PAID", note: `Discount: ${reason}`, receiptId, createdById: user.id },
      });

      const newTotal = existing.total.sub(amount).toString();
      await tx.auditLog.create({
        data: {
          action: "DISCOUNT",
          entity: "DiagnosticReceipt",
          entityId: String(receiptId),
          userId: user.id,
          reason,
          beforeJson: JSON.stringify({ receiptNumber: existing.receiptNumber, total: existing.total.toString(), discount: existing.discount.toString() }),
          afterJson: JSON.stringify({ total: newTotal, discount: existing.discount.add(amount).toString(), handedBack: amount, method: original.method }),
        },
      });
      return { receiptNumber: existing.receiptNumber, total: newTotal, method: original.method };
    });

    return NextResponse.json({ success: true, receiptNumber: result.receiptNumber, total: result.total, refunded: amount, method: result.method });
  } catch (error) {
    if (error instanceof PaidDiscountError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Unable to discount test receipt", error);
    return NextResponse.json({ error: "Unable to discount the receipt. Please try again." }, { status: 500 });
  }
}
