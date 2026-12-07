import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";

// Returning an OPD slip: the patient took the slip but did not see the doctor (doctor absent or late,
// patient could not wait, ...). The visit keeps its row and token number so cash can still be traced,
// but its payment becomes REFUNDED, so every dashboard that only counts PAID payments drops it, and the
// doctor-share and patient counts skip visits that are not ACTIVE (lib/doctor-share.ts and friends).
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const { id } = await context.params;
  const visitId = Number(id);
  if (!Number.isInteger(visitId)) return NextResponse.json({ error: "Valid OPD visit ID is required." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!reason) return NextResponse.json({ error: "A reason is required to return an OPD slip." }, { status: 400 });
  if (reason.length > 500) return NextResponse.json({ error: "The reason can be at most 500 characters." }, { status: 400 });
  const slipsReturned = {
    mainDoctorSlip: Boolean(body?.returnedMainSlip),
    doctorReceipt: Boolean(body?.returnedDoctorReceipt),
    patientReceipt: Boolean(body?.returnedPatientReceipt),
  };

  try {
    const result = await db.$transaction(async (tx) => {
      const existing = await tx.opdVisit.findUnique({
        where: { id: visitId },
        include: {
          receipts: { select: { receiptNumber: true, status: true } },
          payments: { select: { id: true, amount: true, method: true, status: true } },
        },
      });
      if (!existing) throw new ReturnError("OPD visit not found.", 404);
      if (existing.status === "RETURNED") throw new ReturnError("This slip has already been returned.", 409);

      // The front desk can only take back today's slips: returning an older one would change a day whose
      // cash has already been counted. Management can correct any date.
      if (user.role !== "MANAGEMENT") {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (existing.createdAt < startOfToday) {
          throw new ReturnError("Only today's slips can be returned from the front desk. Ask management to return an older slip.", 403);
        }
      }

      // Tests billed under this visit are paid and may already be reported: sort those out first.
      const liveReceipts = existing.receipts.filter((receipt) => receipt.status !== "CANCELLED" && receipt.status !== "REFUNDED");
      if (liveReceipts.length > 0) {
        throw new ReturnError(`Cannot return this slip because diagnostic receipts (${liveReceipts.map((r) => r.receiptNumber).join(", ")}) were issued under it. Cancel or refund those first.`, 400);
      }

      // updateMany with the status in the condition: two desks returning the same slip cannot both succeed.
      const updated = await tx.opdVisit.updateMany({
        where: { id: visitId, status: "ACTIVE" },
        data: { status: "RETURNED", returnedAt: new Date(), returnReason: reason, returnedById: user.id },
      });
      if (updated.count !== 1) throw new ReturnError("This slip has already been returned.", 409);

      await tx.payment.updateMany({ where: { opdVisitId: visitId, status: "PAID" }, data: { status: "REFUNDED" } });

      const refunded = existing.payments.filter((payment) => payment.status === "PAID").reduce((sum, payment) => sum + Number(payment.amount), 0);
      await tx.auditLog.create({
        data: {
          action: "REFUND",
          entity: "OpdVisit",
          entityId: String(visitId),
          userId: user.id,
          reason,
          beforeJson: JSON.stringify({
            opdNumber: existing.opdNumber,
            dailyToken: existing.dailyToken,
            consultationFee: existing.consultationFee.toString(),
            discountAmount: existing.discountAmount.toString(),
            patientId: existing.patientId,
            doctorId: existing.doctorId,
          }),
          afterJson: JSON.stringify({ status: "RETURNED", refunded, slipsReturned }),
        },
      });
      return { opdNumber: existing.opdNumber, refunded };
    });

    return NextResponse.json({ success: true, opdNumber: result.opdNumber, refunded: result.refunded });
  } catch (error) {
    if (error instanceof ReturnError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Unable to return OPD slip", error);
    return NextResponse.json({ error: "Unable to return the OPD slip. Please try again." }, { status: 500 });
  }
}

class ReturnError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}
