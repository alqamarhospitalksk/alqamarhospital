// Money in the fixed-asset register is handled in whole paisa (integers) so shares always add up exactly.

export const toPaisa = (value: unknown) => Math.round(Number(value) * 100);
export const fromPaisa = (paisa: number) => paisa / 100;

// A share's percentage of a total, to two decimals (0 when there is nothing to divide).
export const percentOf = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 10000) / 100 : 0);

// True for a number with at most two decimals (sign and size are checked by the caller).
export const isMoneyAmount = (value: unknown) => typeof value === "number" ? Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6 : false;
