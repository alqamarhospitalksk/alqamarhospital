import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { EDITABLE_EXPENSE_CATEGORIES, EXPENSE_METHODS } from "../../../../../lib/expense-edit";
import { customExpenseCategories } from "../../../../../lib/expense-categories";
import { WalletShortError, assertWalletCovers } from "../../../../../lib/inventory-wallet";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// Management corrects a manually entered expense: cash was handed over, less (or more) was spent, or
// nothing was bought and the money came back. The row stays on the ledger with its history in the audit log.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const { id } = await context.params;
  const expenseId = Number(id);
  if (!Number.isInteger(expenseId)) return NextResponse.json({ error: "Valid expense ID is required." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const reason = text(body?.reason);
  if (!reason) return NextResponse.json({ error: "Enter a reason for changing this expense." }, { status: 400 });
  if (reason.length > 500) return NextResponse.json({ error: "The reason can be at most 500 characters." }, { status: 400 });

  const editableCategories = [...EDITABLE_EXPENSE_CATEGORIES, ...(await customExpenseCategories())];
  const existing = await db.expense.findUnique({ where: { id: expenseId } });
  if (!existing) return NextResponse.json({ error: "Expense not found." }, { status: 404 });
  if (!editableCategories.includes(existing.category)) {
    return NextResponse.json({ error: "This expense was created by another page (inventory, supplier payments, stock or payouts) and must be changed there, or its balances would go out of step." }, { status: 400 });
  }

  const category = text(body?.category).toUpperCase() || existing.category;
  const method = text(body?.method) || existing.method;
  const amount = body?.amount === undefined ? Number(existing.amount) : Number(body.amount);
  const noteText = body?.note === undefined ? existing.note ?? "" : text(body.note);
  const expenseDateText = text(body?.expenseDate);

  // 0 is allowed here (and only here): nothing was bought and the money came back.
  if (!editableCategories.includes(category)) return NextResponse.json({ error: "Select a valid expense category." }, { status: 400 });
  if (!EXPENSE_METHODS.includes(method)) return NextResponse.json({ error: "Select a valid payment method." }, { status: 400 });
  if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "Enter a valid amount (0 if nothing was spent)." }, { status: 400 });
  if (noteText.length > 500) return NextResponse.json({ error: "The note can be at most 500 characters." }, { status: 400 });
  if (expenseDateText && Number.isNaN(Date.parse(expenseDateText))) return NextResponse.json({ error: "Enter a valid date." }, { status: 400 });

  const newAmount = Math.round(amount * 100) / 100;
  // expenseDate is a @db.Date column: a "yyyy-mm-dd" string parses as UTC midnight, which is the right day.
  const newDate = expenseDateText ? new Date(expenseDateText.slice(0, 10)) : existing.expenseDate;
  const newNote = noteText || null;

  const snapshot = (value: { category: string; amount: number; method: string; expenseDate: Date; note: string | null }) => ({
    category: value.category,
    amount: value.amount,
    method: value.method,
    expenseDate: value.expenseDate.toISOString().slice(0, 10),
    note: value.note,
  });
  const before = snapshot({ category: existing.category, amount: Number(existing.amount), method: existing.method, expenseDate: existing.expenseDate, note: existing.note });
  const after = snapshot({ category, amount: newAmount, method, expenseDate: newDate, note: newNote });
  // Saving the same values is allowed: management confirms the recorded amount is right and the reason goes
  // into the audit log, so the ledger shows it was checked.
  const unchanged = JSON.stringify(before) === JSON.stringify(after);

  // The wallet moves with the correction (lib/admin-wallet.ts): a lower amount puts the difference back into it, a
  // higher one takes the difference out, so that must be covered. This holds for older expenses recorded before
  // they came from the wallet too: the money is in (or leaves) management's hand now.
  let updated;
  try {
    updated = await db.$transaction(async (tx) => {
      const extraPaisa = Math.round(newAmount * 100) - Math.round(Number(existing.amount) * 100);
      if (extraPaisa > 0) await assertWalletCovers(tx, extraPaisa);
      const row = await tx.expense.update({
        where: { id: expenseId },
        data: { category, amount: newAmount, method: method as "CASH", expenseDate: newDate, note: newNote },
      });
      await tx.auditLog.create({
        data: { action: "UPDATE", entity: "Expense", entityId: String(expenseId), userId: user.id, reason, beforeJson: JSON.stringify(before), afterJson: JSON.stringify(after) },
      });
      return row;
    });
  } catch (error) {
    if (error instanceof WalletShortError) return NextResponse.json({ error: `The new amount is higher, and the difference has to come from the admin wallet. ${error.message.replace("This costs", "The difference is")}` }, { status: 400 });
    throw error;
  }

  return NextResponse.json({ unchanged, expense: { ...updated, amount: updated.amount.toString(), expenseDate: updated.expenseDate.toISOString() } });
}
