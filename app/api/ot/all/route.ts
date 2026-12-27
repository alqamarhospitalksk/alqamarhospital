import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { creditNet, creditOwed, operationPaidByAdmission, round2 } from "../../../../lib/admission";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const cases = await db.otCase.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      patient: true,
      doctor: true,
      roomBed: true,
      payments: { where: { status: "PAID" }, orderBy: { createdAt: "desc" } },
      admission: { select: { id: true, admissionNumber: true, status: true } },
      medicineSales: { select: { total: true, creditStatus: true, returns: { select: { totalRefund: true, refundMode: true } } } },
    },
  });

  return NextResponse.json({
    cases: cases
      .filter((c) => c.patient != null && c.doctor != null)
      .map((c) => {
        // An operation of an already discharged admission was cleared with that admission's bill.
        const byAdmission = operationPaidByAdmission(c);
        const paid = c.payments.reduce((sum, p) => sum + Number(p.amount), 0) + byAdmission;
        return {
        id: c.id,
        caseNumber: c.caseNumber,
        status: c.status,
        admissionDate: c.admissionDate,
        patient: { name: c.patient.name, mrNumber: c.patient.mrNumber, fatherName: c.patient.fatherName, guardianRelation: c.patient.guardianRelation },
        doctor: { name: c.doctor.name },
        roomBed: { name: c.roomLabel ?? c.roomBed?.name ?? "—" },
        total: c.total.toString(),
        paymentMethod: c.payments[0]?.method ?? null,
        // Paid so far vs. the bill: items added after admission can leave a balance.
        paid,
        balance: Math.max(0, Math.round((Number(c.total) - paid) * 100) / 100),
        // Paid more than the bill (e.g. a discount after paying): handed back at discharge.
        excess: Math.max(0, Math.round((paid - Number(c.total)) * 100) / 100),
        // Set when the operation is billed through an admission (paid and discharged there).
        admission: c.admission ? { id: c.admission.id, admissionNumber: c.admission.admissionNumber } : null,
        // Medicine the store issued to this patient, and what the store is still owed for it.
        storeTotal: round2(c.medicineSales.reduce((sum, s) => sum + creditNet(s), 0)),
        storeOwed: round2(c.medicineSales.reduce((sum, s) => sum + creditOwed(s), 0)),
        };
      }),
  });
}
