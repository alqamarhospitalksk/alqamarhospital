import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { round2 } from "../../../../../lib/admission";
import { parseDiscounts } from "../../../../../lib/bill-discount";
import { STORE_LINE_PREFIX, creditSaleLine, discountedSale } from "../../../../../lib/store-credit-discount";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// "View invoice" on the store's In-patients page: the discounts typed against the patient's medicine bill, one per
// credit sale (lineKey SALE:<id>). Only unpaid sales can change. The discount is written onto the sale itself
// (discount / total), so what is owed, the Payment "Mark paid" creates and the store's income all shrink by it;
// nothing else is booked. See lib/store-credit-discount.ts.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE", "MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const admissionId = body?.admissionId ? Number(body.admissionId) : null;
  const otCaseId = !admissionId && body?.otCaseId ? Number(body.otCaseId) : null;
  if (!Number.isInteger(admissionId ?? otCaseId)) return NextResponse.json({ error: "Select the patient's admission or OT case." }, { status: 400 });
  const reason = text(body?.reason).slice(0, 400);
  let inputs;
  try {
    inputs = parseDiscounts(body?.discounts);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Send the discount for each medicine." }, { status: 400 });
  }

  try {
    const result = await db.$transaction(async (transaction) => {
      const reference = admissionId
        ? (await transaction.admission.findUnique({ where: { id: admissionId }, select: { admissionNumber: true } }))?.admissionNumber
        : (await transaction.otCase.findUnique({ where: { id: otCaseId! }, select: { caseNumber: true } }))?.caseNumber;
      if (!reference) throw new Error("Patient bill not found.");
      const sales = await transaction.medicineSale.findMany({
        where: admissionId ? { admissionId } : { otCaseId },
        include: { items: true, returns: { select: { totalRefund: true, refundMode: true, items: { select: { saleItemId: true, quantity: true, unitPrice: true } } } } },
      });
      const byKey = new Map(sales.map((s) => [`${STORE_LINE_PREFIX}${s.id}`, s]));
      const seen = new Set<string>();
      const changes: { sale: string; before: number; after: number }[] = [];
      for (const input of inputs) {
        const sale = byKey.get(input.lineKey);
        if (!sale) throw new Error("A medicine on this bill has changed. Reload the invoice and enter the discount again.");
        if (seen.has(input.lineKey)) throw new Error(`${sale.saleNumber} has two discounts.`);
        seen.add(input.lineKey);
        // A paid sale is sent back as it is; only a real change is checked and saved.
        if (sale.creditStatus !== "UNSETTLED") {
          if (Math.abs(input.amount - creditSaleLine(sale).discount) > 0.005) throw new Error(`${sale.saleNumber} has already been paid; its discount can no longer change.`);
          continue;
        }
        const next = discountedSale(sale, input.amount, sale.saleNumber);
        if (Math.abs(next.after - next.before) <= 0.005) continue;
        const note = `Invoice discount ${reference}${reason ? `: ${reason}` : ""}`.slice(0, 500);
        // Still unpaid and unchanged since it was read: "Mark paid" or another discount at the same moment loses
        // the race instead of being overwritten.
        const updated = await transaction.medicineSale.updateMany({
          where: { id: sale.id, creditStatus: "UNSETTLED", total: sale.total },
          data: { discount: next.discount, total: next.total, discountReason: next.discount > 0 ? note : null },
        });
        if (updated.count !== 1) throw new Error(`${sale.saleNumber} changed while you were editing. Reload the invoice and try again.`);
        changes.push({ sale: sale.saleNumber, before: next.before, after: next.after });
      }
      return { reference, changes };
    });

    if (result.changes.length > 0) {
      await db.auditLog.create({
        data: {
          action: "UPDATE",
          entity: admissionId ? "Admission" : "OtCase",
          entityId: String(admissionId ?? otCaseId),
          userId: user.id,
          reason: reason || null,
          afterJson: JSON.stringify({ action: "STORE_DISCOUNT", reference: result.reference, discounts: result.changes }),
        },
      });
    }
    const change = round2(result.changes.reduce((sum, c) => sum + c.after - c.before, 0));
    return NextResponse.json({ saved: { number: result.reference, changed: result.changes.length, change } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save the discount." }, { status: 409 });
  }
}
