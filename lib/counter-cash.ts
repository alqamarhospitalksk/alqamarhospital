import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { describePaymentParty, paymentInclude, paymentSource, serviceLabels } from "./payment-source";

// The cash that physically passes through someone's hands at a counter, one event per movement, signed (+ in,
// - out). The front desk's drawer (lib/operator-drawer.ts), the store's drawer (lib/store-drawer.ts) and, for
// management, the admin wallet (lib/admin-wallet.ts) all add up these same events, so the three can never
// disagree about who holds which rupee.
//
// Each movement counts for the person who made it, when they made it:
//  - TAKEN / STORE_TAKEN: cash taken for a payment. It stays counted for whoever took it even after the payment
//    is refunded or cancelled (or, at the store, replaced by "Edit sale"): the cash did change hands then.
//    Negative rows are money handed back (an excess advance, an OT excess, a discount after payment).
//  - OPD_RETURN / RECEIPT_REFUND: cash handed back when a slip is returned or a test receipt is refunded or
//    cancelled, counted for whoever did it at that moment, whoever took the money and whenever.
//    (A take and a return by the same person in the same shift net to zero by themselves.)
//  - DOCTOR_PAYOUT: a doctor paid from the front desk's drawer.
//  - STORE_RETURN / STORE_EDIT: cash given back for returned medicine, and the old amount of an edited sale.
//  - SUPPLIER_PAID / SUPPLIER_BACK: cash paid to a supplier, and cash a supplier paid back for returned stock.
// Only cash: card, bank and online money never sits in a drawer.

export type CashKind = "TAKEN" | "OPD_RETURN" | "RECEIPT_REFUND" | "DOCTOR_PAYOUT" | "STORE_TAKEN" | "STORE_RETURN" | "STORE_EDIT" | "SUPPLIER_PAID" | "SUPPLIER_BACK";
export const FRONT_DESK_KINDS: CashKind[] = ["TAKEN", "OPD_RETURN", "RECEIPT_REFUND", "DOCTOR_PAYOUT"];
export const STORE_KINDS: CashKind[] = ["STORE_TAKEN", "STORE_RETURN", "STORE_EDIT", "SUPPLIER_PAID", "SUPPLIER_BACK"];

// `saleId` (store events) is the sale the cash was for, and `oldSaleId` the sale an edit replaced, so the drawer can
// show an edited sale once (lib/store-drawer.ts).
export type CashEvent = { kind: CashKind; id: string; at: Date; paisa: number; userId: number; label: string; saleId?: number | null; oldSaleId?: number | null };

type Client = Prisma.TransactionClient | typeof db;
const paisa = (value: { toString(): string } | null | undefined) => Math.round(Number(value?.toString() ?? 0) * 100);

// The events of `userIds` in (since, until]. `since` null = from the beginning, `until` null = up to now.
export async function counterCashEvents(options: { userIds: number[]; since: Date | null; until: Date | null; kinds: CashKind[]; client?: Client; describe?: boolean }) {
  const { userIds, since, until, kinds } = options;
  const client = options.client ?? db;
  if (userIds.length === 0 || kinds.length === 0) return [] as CashEvent[];
  const want = (kind: CashKind) => kinds.includes(kind);
  const period = { ...(since ? { gt: since } : {}), ...(until ? { lte: until } : {}) };
  const by = { in: userIds };
  // Labels are only needed for the wallet's transaction list.
  const include = options.describe ? paymentInclude : undefined;
  const label = (payment: object) => {
    if (!options.describe) return "";
    const p = payment as Parameters<typeof paymentSource>[0];
    const party = describePaymentParty(p);
    return `${serviceLabels[paymentSource(p)] ?? "Payment"}: ${party.patientName}`;
  };

  const [taken, storeTaken, returnedVisits, receiptActions, payouts, storeReturns, storeEdits, supplierPaid, supplierBack] = await Promise.all([
    want("TAKEN")
      ? client.payment.findMany({ where: { createdById: by, createdAt: period, method: "CASH", medicineSaleId: null, status: { in: ["PAID", "REFUNDED", "CANCELLED"] } }, include })
      : [],
    // CANCELLED here is only ever a sale replaced by "Edit sale": its cash was taken all the same.
    want("STORE_TAKEN")
      ? client.payment.findMany({ where: { createdById: by, createdAt: period, method: "CASH", medicineSaleId: { not: null }, status: { in: ["PAID", "CANCELLED"] } }, include })
      : [],
    want("OPD_RETURN")
      ? client.opdVisit.findMany({
          where: { status: "RETURNED", returnedById: by, returnedAt: period },
          select: { id: true, opdNumber: true, returnedAt: true, returnedById: true, patient: { select: { name: true } }, payments: { where: { method: "CASH", status: "REFUNDED" }, select: { amount: true } } },
        })
      : [],
    // A test receipt refunded or cancelled: the audit row says who did it and when (written in the same transaction).
    want("RECEIPT_REFUND")
      ? client.auditLog.findMany({ where: { entity: "DiagnosticReceipt", action: { in: ["REFUND", "CANCEL"] }, userId: by, createdAt: period }, select: { id: true, entityId: true, userId: true, createdAt: true } })
      : [],
    want("DOCTOR_PAYOUT")
      ? client.expense.findMany({ where: { category: "DOCTOR_PAYOUT", method: "CASH", createdById: by, createdAt: period }, select: { id: true, amount: true, createdAt: true, createdById: true, doctor: { select: { name: true } } } })
      : [],
    // A CREDIT return only lowers what an in-patient owes; no cash leaves the drawer.
    want("STORE_RETURN")
      ? client.medicineSaleReturn.findMany({ where: { createdById: by, refundMode: "CASH", createdAt: period }, select: { id: true, returnNumber: true, totalRefund: true, createdAt: true, createdById: true } })
      : [],
    want("STORE_EDIT")
      ? client.medicineSale.findMany({
          where: { createdById: by, editedFromSaleId: { not: null }, createdAt: period },
          select: { id: true, saleNumber: true, createdAt: true, createdById: true, editedFromSaleId: true, editedFrom: { select: { saleNumber: true, payments: { where: { method: "CASH" }, select: { amount: true } } } } },
        })
      : [],
    want("SUPPLIER_PAID")
      ? client.supplierPayment.findMany({ where: { createdById: by, method: "CASH", createdAt: period }, select: { id: true, amount: true, createdAt: true, createdById: true, supplier: { select: { name: true } } } })
      : [],
    want("SUPPLIER_BACK")
      ? client.medicinePurchaseReturn.findMany({ where: { createdById: by, refundMode: "CASH", createdAt: period }, select: { id: true, returnNumber: true, totalAmount: true, createdAt: true, createdById: true, supplier: { select: { name: true } } } })
      : [],
  ]);

  const receiptIds = [...new Set(receiptActions.map((row) => Number(row.entityId)).filter(Number.isInteger))];
  const receipts = receiptIds.length
    ? await client.diagnosticReceipt.findMany({
        where: { id: { in: receiptIds } },
        select: { id: true, receiptNumber: true, payments: { where: { method: "CASH", status: { in: ["REFUNDED", "CANCELLED"] } }, select: { amount: true } } },
      })
    : [];
  const receiptById = new Map(receipts.map((r) => [r.id, r]));

  const events: CashEvent[] = [];
  for (const p of taken) events.push({ kind: "TAKEN", id: `P${p.id}`, at: p.createdAt, paisa: paisa(p.amount), userId: p.createdById, label: label(p) });
  for (const p of storeTaken) events.push({ kind: "STORE_TAKEN", id: `P${p.id}`, at: p.createdAt, paisa: paisa(p.amount), userId: p.createdById, label: label(p), saleId: p.medicineSaleId });
  for (const v of returnedVisits) {
    const out = v.payments.reduce((sum, p) => sum + paisa(p.amount), 0);
    if (out && v.returnedAt && v.returnedById) events.push({ kind: "OPD_RETURN", id: `V${v.id}`, at: v.returnedAt, paisa: -out, userId: v.returnedById, label: `OPD slip ${v.opdNumber} returned: ${v.patient.name}` });
  }
  // A receipt is refunded or cancelled once (the route refuses a second time), so each pays back once.
  const seenReceipts = new Set<number>();
  for (const a of receiptActions) {
    const receipt = receiptById.get(Number(a.entityId));
    if (!receipt || seenReceipts.has(receipt.id)) continue;
    seenReceipts.add(receipt.id);
    const out = receipt.payments.reduce((sum, p) => sum + paisa(p.amount), 0);
    if (out) events.push({ kind: "RECEIPT_REFUND", id: `R${a.id}`, at: a.createdAt, paisa: -out, userId: a.userId, label: `Test receipt ${receipt.receiptNumber} refunded/cancelled` });
  }
  for (const e of payouts) events.push({ kind: "DOCTOR_PAYOUT", id: `D${e.id}`, at: e.createdAt, paisa: -paisa(e.amount), userId: e.createdById, label: `Doctor payout: ${e.doctor?.name ?? "doctor"}` });
  for (const r of storeReturns) events.push({ kind: "STORE_RETURN", id: `SR${r.id}`, at: r.createdAt, paisa: -paisa(r.totalRefund), userId: r.createdById, label: `Medicine returned ${r.returnNumber}` });
  for (const s of storeEdits) {
    const out = (s.editedFrom?.payments ?? []).reduce((sum, p) => sum + paisa(p.amount), 0);
    if (out) events.push({ kind: "STORE_EDIT", id: `SE${s.id}`, at: s.createdAt, paisa: -out, userId: s.createdById, label: `Sale ${s.editedFrom?.saleNumber ?? ""} edited (old amount handed back)`, saleId: s.id, oldSaleId: s.editedFromSaleId });
  }
  for (const s of supplierPaid) events.push({ kind: "SUPPLIER_PAID", id: `SP${s.id}`, at: s.createdAt, paisa: -paisa(s.amount), userId: s.createdById, label: `Paid to supplier ${s.supplier.name}` });
  for (const r of supplierBack) events.push({ kind: "SUPPLIER_BACK", id: `PR${r.id}`, at: r.createdAt, paisa: paisa(r.totalAmount), userId: r.createdById, label: `Cash back from supplier ${r.supplier.name} (return ${r.returnNumber})` });
  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

// Sum of the events of some kinds, in PKR.
export const sumOf = (events: CashEvent[], kinds: CashKind[]) => events.filter((e) => kinds.includes(e.kind)).reduce((sum, e) => sum + e.paisa, 0) / 100;
