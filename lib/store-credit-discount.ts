import { creditNet } from "./admission";

// The medical store's invoice for an in-patient (admission, or an OT case outside any admission): one line per
// medicine issued on credit, with a discount the store can give on it until the store marks the bill paid.
//
// The discount lives on the credit sale's own columns (MedicineSale.discount / total, as on a counter sale), so
// everything that reads the sale stays right without knowing about it: what is owed (creditNet), the Payment
// "Mark paid" creates, store revenue and profit (paidRatio in lib/medical-store-report.ts), later returns (they
// refund by total / subtotal) and the admission and OT pages' medicine figures.
//
// A line's amount is the list price of the medicine the patient kept (CREDIT returns taken off at list price).
// Medicine returned after an earlier discount was refunded at the discounted ratio, so the discount still on the
// line is read back as amount - net, and a new discount moves sale.discount by the difference: the line then owes
// exactly amount - discount, in whole paisa.

type Num = { toString(): string };
export type CreditSaleForInvoice = {
  subtotal: Num;
  discount: Num;
  total: Num;
  creditStatus: string | null;
  items: { id: number; quantity: Num; costPriceAtSale: Num | null }[];
  returns: { totalRefund: Num; refundMode: string; items: { saleItemId: number; quantity: Num; unitPrice: Num }[] }[];
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export const STORE_LINE_PREFIX = "SALE:";
export const storeLineKey = (saleId: number) => `${STORE_LINE_PREFIX}${saleId}`;

export function creditSaleLine(sale: CreditSaleForInvoice) {
  const creditReturns = sale.returns.filter((r) => r.refundMode === "CREDIT");
  const returnedQty = new Map<number, number>();
  let returnedList = 0;
  for (const r of creditReturns) {
    for (const item of r.items) {
      returnedQty.set(item.saleItemId, (returnedQty.get(item.saleItemId) ?? 0) + Number(item.quantity));
      returnedList += round2(Number(item.quantity) * Number(item.unitPrice));
    }
  }
  const refunded = round2(creditReturns.reduce((sum, r) => sum + Number(r.totalRefund), 0));
  const amount = round2(Number(sale.subtotal) - returnedList);
  const net = creditNet(sale);
  const discount = round2(Math.max(0, amount - net));
  // The store's rule for every sale: a discount may take away the profit but never sell below cost.
  // Lines sold before costs were recorded count as cost 0 here.
  const keptCost = sale.items.reduce((sum, i) => sum + Math.max(0, Number(i.quantity) - (returnedQty.get(i.id) ?? 0)) * Number(i.costPriceAtSale ?? 0), 0);
  const maxDiscount = round2(Math.max(0, Math.min(amount, amount - keptCost)));
  return { amount, discount, net, maxDiscount, refunded, editable: sale.creditStatus === "UNSETTLED" };
}

// The sale's new discount and total for a discount of `wanted` on its invoice line. Throws a sentence for staff.
export function discountedSale(sale: CreditSaleForInvoice, wanted: number, label: string) {
  const line = creditSaleLine(sale);
  if (!line.editable) throw new Error(`${label} has already been paid; its discount can no longer change.`);
  if (wanted > line.amount + 0.005) throw new Error(`The discount on ${label} is more than the medicine itself (PKR ${line.amount}).`);
  if (wanted > line.maxDiscount + 0.005) throw new Error(`The discount on ${label} cannot be more than the store's profit on it (PKR ${line.maxDiscount}).`);
  const subtotal = Number(sale.subtotal);
  const discount = round2(Number(sale.discount) + wanted - line.discount);
  // Never below nothing, and never so much that the medicine already handed back would be owed back.
  if (discount < -0.005 || discount > round2(subtotal - line.refunded) + 0.005) throw new Error(`The discount on ${label} does not fit this sale. Reload the invoice and try again.`);
  const clamped = Math.max(0, discount);
  return { discount: clamped, total: round2(subtotal - clamped), before: line.discount, after: wanted };
}
