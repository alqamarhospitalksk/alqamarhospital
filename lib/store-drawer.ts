import { db } from "./db";
import { drawerOpening } from "./operator-drawer";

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
  const inPeriod = { gt: since, lte: until };

  const [taken, edits, saleReturns, supplierPayments, purchaseReturns] = await Promise.all([
    db.payment.groupBy({
      by: ["method", "status"],
      // CANCELLED here is only ever a sale replaced by "Edit sale": its cash was taken all the same.
      where: { createdById: userId, medicineSaleId: { not: null }, status: { in: ["PAID", "CANCELLED"] }, method: { not: "FREE" }, createdAt: inPeriod },
      _sum: { amount: true },
    }),
    db.medicineSale.findMany({
      where: { createdById: userId, editedFromSaleId: { not: null }, createdAt: inPeriod },
      select: { editedFrom: { select: { payments: { where: { method: "CASH" }, select: { amount: true } } } } },
    }),
    // A CREDIT return only lowers what an in-patient owes; no cash leaves the drawer.
    db.medicineSaleReturn.aggregate({ where: { createdById: userId, refundMode: "CASH", createdAt: inPeriod }, _sum: { totalRefund: true } }),
    db.supplierPayment.aggregate({ where: { createdById: userId, method: "CASH", createdAt: inPeriod }, _sum: { amount: true } }),
    // Stock returned to a supplier who paid it back in cash.
    db.medicinePurchaseReturn.aggregate({ where: { createdById: userId, refundMode: "CASH", createdAt: inPeriod }, _sum: { totalAmount: true } }),
  ]);

  const cashCollected = round2(taken.filter((row) => row.method === "CASH").reduce((sum, row) => sum + amount(row._sum.amount), 0));
  const nonCashCollected = round2(taken.filter((row) => row.method !== "CASH" && row.status === "PAID").reduce((sum, row) => sum + amount(row._sum.amount), 0));
  const editedOut = edits.reduce((sum, sale) => sum + (sale.editedFrom?.payments ?? []).reduce((inner, payment) => inner + amount(payment.amount), 0), 0);
  const cashRefunds = round2(amount(saleReturns._sum.totalRefund) + editedOut);
  const supplierPaid = round2(amount(supplierPayments._sum.amount));
  const supplierCashBack = round2(amount(purchaseReturns._sum.totalAmount));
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
