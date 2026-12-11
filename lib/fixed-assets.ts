// Money in the fixed-asset register is handled in whole paisa (integers) so shares always add up exactly.

export const toPaisa = (value: unknown) => Math.round(Number(value) * 100);
export const fromPaisa = (paisa: number) => paisa / 100;

// A share's percentage of a total, to two decimals (0 when there is nothing to divide).
export const percentOf = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 10000) / 100 : 0);

// True for a number with at most two decimals (sign and size are checked by the caller).
export const isMoneyAmount = (value: unknown) => typeof value === "number" ? Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 : false;

export type PayoutShare = { shareholderId: number; name: string; percent: number; amount: number };

// Divides a payout among the shareholders in proportion to what they hold. Works in whole paisa and hands the
// leftover paisa to the largest remainders, so the shares always add up to exactly the payout.
export function splitPayout(amountPaisa: number, holders: { id: number; name: string; paisa: number }[], totalPaisa: number): PayoutShare[] {
  const active = holders.filter((holder) => holder.paisa > 0);
  if (totalPaisa <= 0 || active.length === 0) return [];
  const raw = active.map((holder) => ({ holder, exact: (amountPaisa * holder.paisa) / totalPaisa }));
  const given = raw.map((row) => Math.floor(row.exact + 1e-9));
  let leftover = amountPaisa - given.reduce((sum, value) => sum + value, 0);
  const order = raw.map((row, index) => ({ index, fraction: row.exact - given[index] })).sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order) {
    if (leftover <= 0) break;
    given[index] += 1;
    leftover -= 1;
  }
  return raw.map((row, index) => ({ shareholderId: row.holder.id, name: row.holder.name, percent: percentOf(row.holder.paisa, totalPaisa), amount: fromPaisa(given[index]) }));
}
