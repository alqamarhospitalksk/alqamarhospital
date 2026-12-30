import { db } from "./db";
import { drawerOpening } from "./operator-drawer";
import { STORE_KINDS, counterCashEvents, sumOf, type CashEvent } from "./counter-cash";

// The medical store's cash drawer, per store login, the same way as the front desk's (lib/operator-drawer.ts):
// counted from the login's previous closing, starting with the cash they kept as change at that closing.
//
//   cash in hand = opening cash + cash taken for medicine - cash handed back to customers
//                  - cash paid to suppliers + cash suppliers handed back
//
// Cash taken: counter sales and in-patient medicine bills marked paid, both Payment rows with medicineSaleId.
// "Edit sale" cancels the old sale's payment and saves a new one, while at the counter only the difference
// changes hands. So the old payment still counts for whoever took it, and whoever made the edit hands its cash
// back and takes the new payment. That stays right when the edit is in a later shift. The two are shown as the one
// amount that really changed hands (saleCash below), not once in "collected" and once in "handed back".
//
// Money only changes hands here: the sales are already store revenue, so closing never creates income or expense.

const amount = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;

export type StoreDrawerSummary = {
  since: Date;
  until: Date;
  openingCash: number;
  cashCollected: number;
  // Cash sale returns, and what an edit really gave back from this drawer (a sale of an earlier shift made smaller).
  cashRefunds: number;
  supplierPaid: number;
  supplierCashBack: number;
  // What the closing stores: paid to suppliers less handed back by them.
  supplierCashPaid: number;
  nonCashCollected: number;
  expectedCash: number;
};

// Cash taken for sales, with every edited sale counted once: a sale and its edits are added up together, and only the
// result is cash collected (or, below zero, handed back). A 1,000 sale edited to 950 is 950 collected and nothing
// handed back; if the 1,000 was taken in an earlier shift or by someone else, it is 50 handed back.
// taken - givenBack is always the plain sum of the events, so cash in hand does not depend on this.
export function saleCash(events: CashEvent[]) {
  // The first sale of each chain of edits (sales are replaced in id order, so an older one is always resolved first).
  const first = new Map<number, number>();
  for (const e of events.filter((e) => e.kind === "STORE_EDIT").sort((a, b) => (a.saleId ?? 0) - (b.saleId ?? 0))) {
    if (e.saleId && e.oldSaleId) first.set(e.saleId, first.get(e.oldSaleId) ?? e.oldSaleId);
  }
  const chains = new Map<number | string, number>();
  for (const e of events) {
    if (e.kind !== "STORE_TAKEN" && e.kind !== "STORE_EDIT") continue;
    const key = e.saleId ? first.get(e.saleId) ?? e.saleId : e.id;
    chains.set(key, (chains.get(key) ?? 0) + e.paisa);
  }
  let taken = 0;
  let givenBack = 0;
  for (const paisa of chains.values()) {
    if (paisa >= 0) taken += paisa;
    else givenBack -= paisa;
  }
  return { taken: taken / 100, givenBack: givenBack / 100 };
}

export async function storeDrawerSummary(userId: number, until: Date = new Date()): Promise<StoreDrawerSummary> {
  const { since, openingCash } = await drawerOpening(userId, until);

  // The cash comes from the shared counter events (lib/counter-cash.ts), the same ones the admin wallet uses for
  // management's own store work.
  const [events, nonCash] = await Promise.all([
    counterCashEvents({ userIds: [userId], since, until, kinds: STORE_KINDS }),
    db.payment.aggregate({ where: { createdById: userId, medicineSaleId: { not: null }, status: "PAID", method: { notIn: ["CASH", "FREE"] }, createdAt: { gt: since, lte: until } }, _sum: { amount: true } }),
  ]);

  const sales = saleCash(events);
  const cashCollected = round2(sales.taken);
  const nonCashCollected = round2(amount(nonCash._sum.amount));
  const cashRefunds = round2(sales.givenBack - sumOf(events, ["STORE_RETURN"]));
  const supplierPaid = round2(-sumOf(events, ["SUPPLIER_PAID"]));
  const supplierCashBack = round2(sumOf(events, ["SUPPLIER_BACK"]));
  const supplierCashPaid = round2(supplierPaid - supplierCashBack);

  return {
    since,
    until,
    openingCash,
    cashCollected,
    cashRefunds,
    supplierPaid,
    supplierCashBack,
    supplierCashPaid,
    nonCashCollected,
    expectedCash: round2(openingCash + cashCollected - cashRefunds - supplierCashPaid),
  };
}

// The cash a store login can hand out right now (cash sale returns, cash supplier payments): never below 0.
// It reads committed rows, so call it just before the write; two payouts at the same second could still both
// pass, which the next closing then shows as a shortfall.
export async function storeCashInHand(userId: number) {
  const drawer = await storeDrawerSummary(userId);
  return Math.max(0, drawer.expectedCash);
}

// The whole store's money for a period, for the management dashboard's "Gross collected" and "Net balance" cards.
//
//   gross collected = every medicine payment taken, by any method, before anything is given back
//   net balance     = cash taken - cash given back for returned/edited sales - cash paid to suppliers
//                     + cash suppliers gave back for returned stock
//
// The net balance follows the drawer's own rules (storeDrawerSummary above) for all store logins together, so it is
// the cash they hold or have handed over. The sums come from the database instead of counterCashEvents, because
// "All time" would otherwise load every sale ever made; keep the two in step.
export type StoreCashTotals = {
  collected: number;
  nonCash: number;
  cashTaken: number;
  cashReturned: number;
  supplierPaid: number;
  supplierBack: number;
  netBalance: number;
  // Handed over at the closings made in the period (received or still to be confirmed).
  handedOver: number;
};

export async function storeCashTotals(from: Date, to: Date): Promise<StoreCashTotals> {
  const period = { gte: from, lt: to };
  // Everyone who works the store counter, also logins switched off since. Management's own counter work goes into the
  // admin wallet, not into a drawer.
  const users = await db.user.findMany({ where: { role: "MEDICAL_STORE" }, select: { id: true } });
  const by = { in: users.map((user) => user.id) };

  const [paid, taken, returned, edited, supplierPaid, supplierBack, closings] = await Promise.all([
    db.payment.groupBy({ by: ["method"], where: { medicineSaleId: { not: null }, createdAt: period, status: "PAID" }, _sum: { amount: true } }),
    // As in the drawer: the payment of a sale edited later was still taken, and its cash is handed back by the edit.
    db.payment.aggregate({ where: { medicineSaleId: { not: null }, createdById: by, createdAt: period, method: "CASH", status: { in: ["PAID", "CANCELLED"] } }, _sum: { amount: true } }),
    db.medicineSaleReturn.aggregate({ where: { createdById: by, createdAt: period, refundMode: "CASH" }, _sum: { totalRefund: true } }),
    db.payment.aggregate({ where: { method: "CASH", medicineSale: { is: { replacedBy: { some: { createdById: by, createdAt: period } } } } }, _sum: { amount: true } }),
    db.supplierPayment.aggregate({ where: { createdById: by, createdAt: period, method: "CASH" }, _sum: { amount: true } }),
    db.medicinePurchaseReturn.aggregate({ where: { createdById: by, createdAt: period, refundMode: "CASH" }, _sum: { totalAmount: true } }),
    db.operatorDayClosing.aggregate({ where: { operatorId: by, closedAt: period, status: { not: "CANCELLED" } }, _sum: { countedCash: true, keptCash: true } }),
  ]);

  const collected = round2(paid.reduce((sum, row) => sum + amount(row._sum.amount), 0));
  const nonCash = round2(paid.filter((row) => row.method !== "CASH").reduce((sum, row) => sum + amount(row._sum.amount), 0));
  const editedBack = amount(edited._sum.amount);
  // An edit puts the old amount in both, so it is left out of both: only real money taken and given back is shown.
  const cashTaken = round2(amount(taken._sum.amount) - editedBack);
  const cashReturned = round2(amount(returned._sum.totalRefund));
  const paidOut = round2(amount(supplierPaid._sum.amount));
  const cameBack = round2(amount(supplierBack._sum.totalAmount));
  return {
    collected,
    nonCash,
    cashTaken,
    cashReturned,
    supplierPaid: paidOut,
    supplierBack: cameBack,
    netBalance: round2(cashTaken - cashReturned - paidOut + cameBack),
    handedOver: round2(amount(closings._sum.countedCash) - amount(closings._sum.keptCash)),
  };
}

export const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
