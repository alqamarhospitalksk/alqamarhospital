import { db } from "./db";

// The front desk's cash drawer: the cash an operator is holding right now. It is counted from the operator's
// previous closing (not from midnight), so a forgotten closing or a night shift loses nothing.
//
//   cash in hand = opening cash + cash payments taken - cash handed back - cash paid to doctors
//
// Opening cash is what the operator kept in the drawer at that closing (change for the next shift); it was
// counted but not handed to management, so it is still theirs to account for.
//
// Money only changes hands here. The payments are already hospital income and the doctor payouts are already
// expenses, so closing the drawer never creates income or expense.

const amount = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;

export type DrawerSummary = {
  since: Date;
  until: Date;
  openingCash: number;
  cashCollected: number;
  cashRefunds: number;
  doctorPayouts: number;
  nonCashCollected: number;
  expectedCash: number;
};

// The operator's last closing, if any: the current period starts there with the cash they kept.
function lastClosing(userId: number) {
  return db.operatorDayClosing.findFirst({ where: { operatorId: userId }, orderBy: { closedAt: "desc" }, select: { closedAt: true, keptCash: true } });
}

// Where a login's current drawer period starts (their last closing, or today's midnight when they never closed)
// and the cash they kept at that closing. Shared by the front desk and the medical store (lib/store-drawer.ts).
export async function drawerOpening(userId: number, until: Date) {
  const last = await lastClosing(userId);
  return { since: last?.closedAt ?? new Date(until.getFullYear(), until.getMonth(), until.getDate()), openingCash: round2(amount(last?.keptCash)) };
}

// Where the operator's current period starts: their last closing, or today's midnight when they never closed.
export async function drawerStart(userId: number, now: Date) {
  return (await drawerOpening(userId, now)).since;
}

export async function drawerSummary(userId: number, until: Date = new Date()): Promise<DrawerSummary> {
  const { since, openingCash } = await drawerOpening(userId, until);
  const inPeriod = { gt: since, lte: until };

  const [takenRows, returnedVisits, receiptActions, payouts] = await Promise.all([
    // Everything paid at the desk. Medicine is paid at the store's own counter, so it is not here.
    // A negative row is an excess advance handed back to an in-patient, so it nets off by itself.
    db.payment.groupBy({
      by: ["method"],
      where: { createdById: userId, status: "PAID", method: { not: "FREE" }, medicineSaleId: null, createdAt: inPeriod },
      _sum: { amount: true },
    }),
    // A slip returned in this period whose money was taken in an EARLIER period: that cash leaves the drawer
    // now. A slip taken and returned inside the same period never counted (its payment is REFUNDED).
    db.opdVisit.findMany({
      where: { status: "RETURNED", returnedById: userId, returnedAt: inPeriod },
      select: { payments: { where: { status: "REFUNDED", method: "CASH", createdAt: { lte: since } }, select: { amount: true } } },
    }),
    // Same for a test receipt refunded in this period.
    db.auditLog.findMany({ where: { entity: "DiagnosticReceipt", action: "REFUND", userId, createdAt: inPeriod }, select: { entityId: true } }),
    db.expense.aggregate({ where: { category: "DOCTOR_PAYOUT", method: "CASH", createdById: userId, createdAt: inPeriod }, _sum: { amount: true } }),
  ]);

  const receiptIds = receiptActions.map((row) => Number(row.entityId)).filter((id) => Number.isInteger(id));
  const refundedReceiptPayments = receiptIds.length
    ? await db.payment.aggregate({ where: { receiptId: { in: receiptIds }, status: "REFUNDED", method: "CASH", createdAt: { lte: since } }, _sum: { amount: true } })
    : null;

  const cashCollected = round2(amount(takenRows.find((row) => row.method === "CASH")?._sum.amount));
  const nonCashCollected = round2(takenRows.filter((row) => row.method !== "CASH").reduce((sum, row) => sum + amount(row._sum.amount), 0));
  const cashRefunds = round2(returnedVisits.reduce((sum, visit) => sum + visit.payments.reduce((inner, payment) => inner + amount(payment.amount), 0), 0) + amount(refundedReceiptPayments?._sum.amount));
  const doctorPayouts = round2(amount(payouts._sum.amount));

  return { since, until, openingCash, cashCollected, cashRefunds, doctorPayouts, nonCashCollected, expectedCash: round2(openingCash + cashCollected - cashRefunds - doctorPayouts) };
}
