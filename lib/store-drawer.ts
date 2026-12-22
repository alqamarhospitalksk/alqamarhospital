import { db } from "./db";
import { drawerOpening } from "./operator-drawer";
import { STORE_KINDS, counterCashEvents, sumOf } from "./counter-cash";

// The medical store's cash drawer, per store login, the same way as the front desk's (lib/operator-drawer.ts):
// counted from the login's previous closing, starting with the cash they kept as change at that closing.
//
//   cash in hand = opening cash + cash taken for medicine - cash handed back to customers
//                  - cash paid to suppliers + cash suppliers handed back
//
// Cash taken: counter sales and in-patient medicine bills marked paid, both Payment rows with medicineSaleId.
// "Edit sale" cancels the old sale's payment and saves a new one, while at the counter only the difference
// changes hands. So the old payment still counts for whoever took it, and whoever made the edit hands its cash
// back (it is in cashRefunds) and takes the new payment. That stays right when the edit is in a later shift.
//
// Money only changes hands here: the sales are already store revenue, so closing never creates income or expense.

const amount = (value: { toString(): string } | null | undefined) => Number(value?.toString() ?? 0);
const round2 = (value: number) => Math.round(value * 100) / 100;

export type StoreDrawerSummary = {
  since: Date;
  until: Date;
  openingCash: number;
  cashCollected: number;
  // Cash sale returns, plus the old amount of sales edited by this login.
  cashRefunds: number;
  supplierPaid: number;
  supplierCashBack: number;
  // What the closing stores: paid to suppliers less handed back by them.
  supplierCashPaid: number;
  nonCashCollected: number;
  expectedCash: number;
};

export async function storeDrawerSummary(userId: number, until: Date = new Date()): Promise<StoreDrawerSummary> {
  const { since, openingCash } = await drawerOpening(userId, until);

  // The cash comes from the shared counter events (lib/counter-cash.ts), the same ones the admin wallet uses for
  // management's own store work.
  const [events, nonCash] = await Promise.all([
    counterCashEvents({ userIds: [userId], since, until, kinds: STORE_KINDS }),
    db.payment.aggregate({ where: { createdById: userId, medicineSaleId: { not: null }, status: "PAID", method: { notIn: ["CASH", "FREE"] }, createdAt: { gt: since, lte: until } }, _sum: { amount: true } }),
  ]);

  const cashCollected = round2(sumOf(events, ["STORE_TAKEN"]));
  const nonCashCollected = round2(amount(nonCash._sum.amount));
  const cashRefunds = round2(-sumOf(events, ["STORE_RETURN", "STORE_EDIT"]));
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

export const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
