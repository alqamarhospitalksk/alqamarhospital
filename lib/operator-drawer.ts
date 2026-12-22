import { db } from "./db";
import { FRONT_DESK_KINDS, counterCashEvents, sumOf } from "./counter-cash";

// The front desk's cash drawer: the cash an operator is holding right now. It is counted from the operator's
// previous closing (not from midnight), so a forgotten closing or a night shift loses nothing.
//
//   cash in hand = opening cash + cash payments taken - cash handed back - cash paid to doctors
//
// "Taken" counts every cash payment this operator took, even one refunded later; "handed back" counts every slip
// return and test refund/cancel this operator did, whoever took the money. So a return by a colleague, or of an
// earlier shift's money, leaves each drawer right.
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

// Where a login's current drawer period starts (their last closing, or today's midnight when they never closed)
// and the cash they kept at that closing. Shared by the front desk and the medical store (lib/store-drawer.ts).
//
// A closing management cancelled (status CANCELLED, app/api/operator/handovers/[id]/cancel) is skipped: the period
// goes on from where that closing's own period began, so the cash it handed over is back in the drawer. Only a
// login's latest closing can be cancelled, so that start is the previous closing's closedAt; with no earlier
// closing it is the cancelled closing's periodStart.
export async function drawerOpening(userId: number, until: Date) {
  const [last, firstCancelled] = await Promise.all([
    db.operatorDayClosing.findFirst({ where: { operatorId: userId, status: { not: "CANCELLED" } }, orderBy: { closedAt: "desc" }, select: { closedAt: true, keptCash: true } }),
    db.operatorDayClosing.findFirst({ where: { operatorId: userId, status: "CANCELLED" }, orderBy: { periodStart: "asc" }, select: { periodStart: true } }),
  ]);
  if (last) return { since: last.closedAt, openingCash: round2(amount(last.keptCash)) };
  return { since: firstCancelled?.periodStart ?? new Date(until.getFullYear(), until.getMonth(), until.getDate()), openingCash: 0 };
}

// Where the operator's current period starts: their last closing, or today's midnight when they never closed.
export async function drawerStart(userId: number, now: Date) {
  return (await drawerOpening(userId, now)).since;
}

export async function drawerSummary(userId: number, until: Date = new Date()): Promise<DrawerSummary> {
  const { since, openingCash } = await drawerOpening(userId, until);

  // The cash itself comes from the shared counter events (lib/counter-cash.ts): a payment counts for whoever took
  // it, a returned slip or refunded/cancelled test for whoever handed the money back, each when it happened.
  const [events, nonCash] = await Promise.all([
    counterCashEvents({ userIds: [userId], since, until, kinds: FRONT_DESK_KINDS }),
    // Card, bank and online money taken at the desk (not in the drawer; shown for the record).
    db.payment.aggregate({ where: { createdById: userId, status: "PAID", method: { notIn: ["CASH", "FREE"] }, medicineSaleId: null, createdAt: { gt: since, lte: until } }, _sum: { amount: true } }),
  ]);

  const cashCollected = round2(sumOf(events, ["TAKEN"]));
  const nonCashCollected = round2(amount(nonCash._sum.amount));
  const cashRefunds = round2(-sumOf(events, ["OPD_RETURN", "RECEIPT_REFUND"]));
  const doctorPayouts = round2(-sumOf(events, ["DOCTOR_PAYOUT"]));

  return { since, until, openingCash, cashCollected, cashRefunds, doctorPayouts, nonCashCollected, expectedCash: round2(openingCash + cashCollected - cashRefunds - doctorPayouts) };
}
