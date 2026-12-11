import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { PaidDiscountError, assertCanDiscount, joinReasons, readPaidDiscount } from "../../../../../lib/paid-discount";

// Discount on an OPD slip that was already paid: hand part of the fee back with a reason (see lib/paid-discount.ts).
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const { id } = await context.params;
  const visitId = Number(id);
  if (!Number.isInteger(visitId)) return NextResponse.json({ error: "Valid OPD visit ID is required." }, { status: 400 });

  try {
    const { amount, reason } = readPaidDiscount(await request.json().catch(() => null));

    const result = await db.$transaction(async (tx) => {
      const existing = await tx.opdVisit.findUnique({
        where: { id: visitId },
        include: { payments: { where: { status: "PAID" }, orderBy: { id: "asc" } } },
      });
      if (!existing) throw new PaidDiscountError("OPD visit not found.", 404);
      if (existing.status !== "ACTIVE") throw new PaidDiscountError("This slip was returned, so it cannot be discounted.", 409);
      assertCanDiscount(user.role, existing.createdAt, "slips");

      const original = existing.payments.find((payment) => Number(payment.amount) > 0);
      if (!original || original.method === "FREE" || Number(existing.consultationFee) <= 0) {
        throw new PaidDiscountError("Nothing was paid on this slip, so there is nothing to give back.", 400);
      }
      const fee = Number(existing.consultationFee);
      if (amount > fee) throw new PaidDiscountError(`The discount cannot be more than what was paid (PKR ${existing.consultationFee.toString()}).`, 400);

      // The fee read above is part of the condition: two desks discounting the same slip cannot both pass.
      const updated = await tx.opdVisit.updateMany({
        where: { id: visitId, status: "ACTIVE", consultationFee: existing.consultationFee },
        data: {
          consultationFee: existing.consultationFee.sub(amount),
          discountAmount: existing.discountAmount.add(amount),
          discountReason: joinReasons(existing.discountReason, reason, 255),
        },
      });
      if (updated.count !== 1) throw new PaidDiscountError("This slip was changed by someone else. Refresh and try again.", 409);

      await tx.payment.create({
        data: { amount: -amount, method: original.method, status: "PAID", note: `Discount: ${reason}`, opdVisitId: visitId, createdById: user.id },
      });

      const newFee = existing.consultationFee.sub(amount).toString();
      await tx.auditLog.create({
        data: {
          action: "DISCOUNT",
          entity: "OpdVisit",
          entityId: String(visitId),
          userId: user.id,
          reason,
          beforeJson: JSON.stringify({ opdNumber: existing.opdNumber, consultationFee: existing.consultationFee.toString(), discountAmount: existing.discountAmount.toString() }),
          afterJson: JSON.stringify({ consultationFee: newFee, discountAmount: existing.discountAmount.add(amount).toString(), handedBack: amount, method: original.method }),
        },
      });
      return { opdNumber: existing.opdNumber, consultationFee: newFee, method: original.method };
    });

    return NextResponse.json({ success: true, opdNumber: result.opdNumber, consultationFee: result.consultationFee, refunded: amount, method: result.method });
  } catch (error) {
    if (error instanceof PaidDiscountError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Unable to discount OPD slip", error);
    return NextResponse.json({ error: "Unable to discount the OPD slip. Please try again." }, { status: 500 });
  }
}
