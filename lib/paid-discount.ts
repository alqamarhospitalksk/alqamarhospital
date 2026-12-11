// A discount given AFTER the patient has already paid (OPD slip or test receipt): part of the money is handed
// back with a reason. Shared by app/api/opd/[id]/discount and app/api/diagnostics/[id]/discount.
//
// The charged amount (OpdVisit.consultationFee / DiagnosticReceipt.total) goes down and the stored discount
// goes up, so doctor and referral shares follow. The cash handed back is a NEGATIVE Payment dated now, on the
// same visit or receipt and with the same method as the original payment, like an admission's excess advance
// handed back. That way the operator's drawer and today's income drop by it, and a day that was already
// closed is never rewritten. A later full return or refund flips every PAID row (this one too) to REFUNDED,
// so the patient then gets back only what they still had paid.

export class PaidDiscountError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Reads { amount, reason } from the request body; amount must be a positive PKR value with at most 2 decimals.
export function readPaidDiscount(body: unknown): { amount: number; reason: string } {
  const input = (body ?? {}) as { amount?: unknown; reason?: unknown };
  const amount = Number(input.amount);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!Number.isFinite(amount) || amount <= 0) throw new PaidDiscountError("Enter a discount amount greater than 0.", 400);
  if (Math.round(amount * 100) !== amount * 100) throw new PaidDiscountError("The discount can have at most 2 decimal places.", 400);
  if (!reason) throw new PaidDiscountError("A reason is required for the discount.", 400);
  if (reason.length > 200) throw new PaidDiscountError("The reason can be at most 200 characters.", 400);
  return { amount, reason };
}

// Same rule as returning a slip: the front desk only changes today's records, management any date.
export function assertCanDiscount(role: string, createdAt: Date, what: string) {
  if (role === "MANAGEMENT") return;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (createdAt < startOfToday) {
    throw new PaidDiscountError(`Only today's ${what} can be discounted from the front desk. Ask management to discount an older one.`, 403);
  }
}

// Keeps the earlier reason (a discount given at billing, or an earlier one) and adds the new one, within the column size.
export function joinReasons(previous: string | null, added: string, max: number) {
  const joined = previous?.trim() ? `${previous.trim()}; ${added}` : added;
  return joined.length > max ? joined.slice(0, max) : joined;
}
