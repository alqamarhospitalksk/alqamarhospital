// Reads a "Close my day" form, shared by the front desk (app/api/operator/day-close) and the medical store
// (app/api/medical-store/day-closing). The cash counted is split into what is handed to management and what the
// closer keeps in the drawer as change (their next period's opening cash). Returns an error sentence for staff,
// or the figures to save. `expectedCash` is the drawer figure worked out on the server at this moment.

const round2 = (value: number) => Math.round(value * 100) / 100;
const blank = (value: unknown) => value === undefined || value === null || value === "";

export function readClosingForm(body: unknown, expectedCash: number) {
  const form = (body ?? {}) as { countedCash?: unknown; handedOver?: unknown; note?: unknown };
  const counted = round2(Number(form.countedCash));
  const note = typeof form.note === "string" ? form.note.trim() : "";
  if (blank(form.countedCash) || !Number.isFinite(counted) || counted < 0) return { error: "Enter the cash you counted in the drawer (0 if there is none)." } as const;
  // Without an amount, everything counted is handed over.
  const handedOver = blank(form.handedOver) ? counted : round2(Number(form.handedOver));
  if (!Number.isFinite(handedOver) || handedOver < 0) return { error: "Enter the cash you are handing over (0 if none)." } as const;
  if (handedOver > counted + 0.005) return { error: "You cannot hand over more cash than you counted." } as const;
  if (note.length > 500) return { error: "The note can be at most 500 characters." } as const;
  const difference = round2(counted - expectedCash);
  if (Math.abs(difference) > 0.005 && !note) {
    return { error: `The counted cash differs from the expected PKR ${expectedCash.toLocaleString("en-PK")} by PKR ${difference.toLocaleString("en-PK")}. Write a note explaining the difference.` } as const;
  }
  return { counted, handedOver, keptCash: round2(counted - handedOver), difference, note } as const;
}
