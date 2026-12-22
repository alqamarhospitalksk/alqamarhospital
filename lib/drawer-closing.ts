// Reads a "Close my day" form, shared by the front desk (app/api/operator/day-close) and the medical store
// (app/api/medical-store/day-closing). There is no cash count: the closer only says how much of their cash in hand
// goes to management, and that can never be more than the cash in hand worked out on the server at this moment
// (`expectedCash`, never taken from the screen). The rest stays in the drawer as next period's opening cash.
// Returns an error sentence for staff, or the figures to save.
//
// The record still carries countedCash/difference (handovers, admin wallet and older rows read them): the drawer is
// taken to hold exactly the cash in hand, or 0 when that figure has gone negative (more handed back or paid out than
// taken), and the shortfall is kept as the difference.

const round2 = (value: number) => Math.round(value * 100) / 100;
const blank = (value: unknown) => value === undefined || value === null || value === "";

export function readHandoverForm(body: unknown, expectedCash: number) {
  const form = (body ?? {}) as { handedOver?: unknown; note?: unknown };
  const note = typeof form.note === "string" ? form.note.trim() : "";
  const counted = Math.max(0, round2(expectedCash));
  // Without an amount, all the cash in hand is handed over.
  const handedOver = blank(form.handedOver) ? counted : round2(Number(form.handedOver));
  if (!Number.isFinite(handedOver) || handedOver < 0) return { error: "Enter the cash you are handing over (0 if none)." } as const;
  if (handedOver > counted + 0.005) {
    return { error: `You cannot hand over more than the PKR ${counted.toLocaleString("en-PK")} cash in your hand.` } as const;
  }
  if (note.length > 500) return { error: "The note can be at most 500 characters." } as const;
  return { counted, handedOver, keptCash: round2(counted - handedOver), difference: round2(counted - expectedCash), note } as const;
}

type Money = { toString(): string };
type ClosingRecord = {
  id: number;
  periodStart: Date;
  closedAt: Date;
  cashCollected: Money;
  cashRefunds: Money;
  doctorPayouts: Money;
  supplierCashPaid: Money;
  nonCashCollected: Money;
  expectedCash: Money;
  countedCash: Money;
  keptCash: Money;
  difference: Money;
  note: string | null;
  status: string;
  receivedAt: Date | null;
  receivedAmount: Money | null;
  receivedNote: string | null;
  receivedBy?: { name: string | null; username: string } | null;
};

const num = (value: Money) => Number(value.toString());

// One row of a closer's handover history ("My handovers"), with everything the handover slip prints so a lost
// slip can be printed again (app/cash-slip.ts printHandoverSlip). The opening cash is not stored, but it follows
// from the saved figures: cash in hand = opening + collected - handed back - paid to doctors - paid to suppliers.
export function closingHistoryRow(row: ClosingRecord) {
  const cashCollected = num(row.cashCollected);
  const cashRefunds = num(row.cashRefunds);
  const doctorPayouts = num(row.doctorPayouts);
  const supplierCashPaid = num(row.supplierCashPaid);
  const expectedCash = num(row.expectedCash);
  return {
    id: row.id,
    periodStart: row.periodStart,
    closedAt: row.closedAt,
    openingCash: Math.max(0, round2(expectedCash - cashCollected + cashRefunds + doctorPayouts + supplierCashPaid)),
    cashCollected,
    cashRefunds,
    doctorPayouts,
    supplierCashPaid,
    nonCashCollected: num(row.nonCashCollected),
    expectedCash,
    countedCash: num(row.countedCash),
    handedOver: round2(num(row.countedCash) - num(row.keptCash)),
    keptCash: num(row.keptCash),
    difference: num(row.difference),
    note: row.note,
    status: row.status,
    receivedAt: row.receivedAt,
    receivedAmount: row.receivedAmount === null ? null : num(row.receivedAmount),
    receivedNote: row.receivedNote,
    receivedBy: row.receivedBy ? row.receivedBy.name || row.receivedBy.username : null,
  };
}
