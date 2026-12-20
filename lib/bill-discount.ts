import type { Prisma } from "@prisma/client";

// Discounts on the lines of an OT or admission invoice (table bill_discounts). The operator types a
// discount against any line of the bill; the bill shrinks by it and nothing else is booked: income is
// what the patient actually pays, and doctors' earnings (which read the fee columns) do not change, so
// the hospital gives the discount. A discount is never more than its line.
//
// OT: `OtCase.total` is always the bill after its discounts, so everything that reads it (balance,
// payments, discharge, the admission bill, moveOperationPayments) stays right. Recompute it with
// refreshOtTotal() whenever the lines or discounts change.

type Money = { toString(): string } | number;
export type BillLine = { key: string; label: string; amount: number; discount: number };
export type DiscountInput = { lineKey: string; amount: number };

const round2 = (value: number) => Math.round(value * 100) / 100;
const num = (value: Money | null | undefined) => (value === null || value === undefined ? 0 : Number(value.toString()));

// The fixed fee lines of an OT case, in invoice order. The two medicine lines only exist on old cases.
const OT_FEE_LINES = [
  { key: "THEATER", field: "theaterFee", label: "OT Charge", always: true },
  { key: "DOCTOR", field: "doctorFee", label: "Doctor Fee", always: true },
  { key: "ANESTHESIA", field: "anesthesiaFee", label: "Anesthesia Fee", always: true },
  { key: "ROOM", field: "roomFee", label: "Room Charge", always: true },
  { key: "HOME_MEDICINE", field: "homeMedicineFee", label: "Home Medicine", always: false },
  { key: "OT_MEDICINE", field: "otMedicineFee", label: "OT Medicine", always: false },
  { key: "HOSPITAL", field: "hospitalFee", label: "Hospital Fee", always: true },
] as const;

// An operation done during an admission is discounted as a whole on the admission's invoice.
export const OPERATION_DISCOUNT_KEY = "OPERATION";

type OtFees = Record<(typeof OT_FEE_LINES)[number]["field"], Money>;
export type OtForBill = OtFees & {
  homeMedicineNote?: string | null;
  otMedicineNote?: string | null;
  lineItems: { id: number; description: string; quantity: Money; total: Money }[];
  discounts: { lineKey: string; amount: Money }[];
};

// Stored discounts by line, added up (a line normally has one row).
function discountsByKey(discounts: { lineKey: string; amount: Money }[]) {
  const map = new Map<string, number>();
  for (const d of discounts) map.set(d.lineKey, round2((map.get(d.lineKey) ?? 0) + num(d.amount)));
  return map;
}

// The OT invoice: each line with its discount, the bill before and after discounts.
export function otBill(otCase: OtForBill) {
  const stored = discountsByKey(otCase.discounts);
  const notes: Record<string, string | null | undefined> = { HOME_MEDICINE: otCase.homeMedicineNote, OT_MEDICINE: otCase.otMedicineNote };
  const rows = [
    ...OT_FEE_LINES.filter((line) => line.always || num(otCase[line.field]) > 0).map((line) => ({
      key: line.key,
      label: notes[line.key] ? `${line.label} (${notes[line.key]})` : line.label,
      amount: round2(num(otCase[line.field])),
    })),
    ...otCase.lineItems.map((item) => ({ key: `ITEM:${item.id}`, label: `${item.description} (${num(item.quantity)} qty)`, amount: round2(num(item.total)) })),
  ];
  // A line whose charge went down keeps at most its own amount off.
  const lines: BillLine[] = rows.map((row) => ({ ...row, discount: Math.min(stored.get(row.key) ?? 0, row.amount) }));
  const gross = round2(lines.reduce((sum, l) => sum + l.amount, 0));
  const lineDiscount = round2(lines.reduce((sum, l) => sum + l.discount, 0));
  const operationDiscount = round2(Math.min(stored.get(OPERATION_DISCOUNT_KEY) ?? 0, gross - lineDiscount));
  const discount = round2(lineDiscount + operationDiscount);
  return { lines, gross, operationDiscount, discount, total: round2(gross - discount) };
}

export const otBillInclude = { lineItems: { orderBy: { createdAt: "asc" } }, discounts: true } satisfies Prisma.OtCaseInclude;

// Saves the OT case's total as its bill after discounts. Call after a line or a discount changes.
export async function refreshOtTotal(client: Prisma.TransactionClient, otCaseId: number, extra: Prisma.OtCaseUpdateInput = {}) {
  const otCase = await client.otCase.findUniqueOrThrow({ where: { id: otCaseId }, include: otBillInclude });
  const bill = otBill(otCase);
  const updated = await client.otCase.update({ where: { id: otCaseId }, data: { ...extra, total: bill.total } });
  return { otCase: updated, bill };
}

// Reads the discounts a page sent: [{ lineKey, amount }]. Throws a sentence for staff on bad input.
export function parseDiscounts(value: unknown): DiscountInput[] {
  if (!Array.isArray(value)) throw new Error("Send the discount for each line.");
  return value.map((entry) => {
    const lineKey = typeof entry?.lineKey === "string" ? entry.lineKey.trim() : "";
    const raw = entry?.amount;
    const amount = raw === "" || raw === null || raw === undefined ? 0 : round2(Number(raw));
    if (!lineKey) throw new Error("A discount is missing its line.");
    if (!Number.isFinite(amount) || amount < 0) throw new Error("A discount must be zero or more.");
    return { lineKey, amount };
  });
}

// Checks each discount against the bill's lines and returns the rows to store (zero discounts dropped).
export function checkDiscounts(inputs: DiscountInput[], lines: { key: string; label: string; amount: number }[]) {
  const byKey = new Map(lines.map((line) => [line.key, line]));
  const seen = new Set<string>();
  const rows: { lineKey: string; label: string; amount: number }[] = [];
  for (const input of inputs) {
    const line = byKey.get(input.lineKey);
    if (!line) throw new Error("A line of this bill has changed. Reload the invoice and enter the discount again.");
    if (seen.has(input.lineKey)) throw new Error(`${line.label} has two discounts.`);
    seen.add(input.lineKey);
    if (input.amount > line.amount + 0.005) throw new Error(`The discount on ${line.label} is more than the line itself (PKR ${line.amount}).`);
    if (input.amount > 0) rows.push({ lineKey: input.lineKey, label: line.label.slice(0, 200), amount: input.amount });
  }
  return rows;
}
