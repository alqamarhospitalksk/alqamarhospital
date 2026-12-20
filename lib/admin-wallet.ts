import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";

// The admin wallet: the cash management holds. Every money movement that goes through management passes through it:
//  - in (credit): cash an operator or the store handed over, once management confirms it (the amount actually
//    received on the Cash received page); inventory sold; money that came back when an expense was corrected down;
//  - out (debit): every expense management records (the Expenses page, inventory purchases, and, from the wallet
//    ledger on, doctor and salary payouts on the Payouts and Employees pages), owner payouts, and an expense
//    corrected up.
// Expenses flagged `fromAdminWallet` are taken from it (inventory sales are stored negative). Expenses recorded before
// a category was paid from the wallet are not flagged and stay outside it, but correcting one on the Expenses page
// still moves the wallet by the difference: that money comes back to (or goes out of) management's hand now.
// The front desk's doctor payouts are not in it: they are paid from the operator's drawer, so the cash handed over
// is already that much smaller. Store expenses are paid from the store's drawer the same way.
// Nothing here is income or expense by itself.

const INVENTORY_CATEGORIES = ["INVENTORY", "INVENTORY_SALE"];

type Client = Pick<typeof db, "operatorDayClosing" | "ownerPayout" | "expense" | "auditLog">;

// The amount in an audit row's before/after JSON (the Expenses page's edit writes { amount, ... }).
function amountIn(json: string | null) {
  if (!json) return null;
  try {
    const value = Number((JSON.parse(json) as { amount?: unknown })?.amount);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

// Corrections made on the Expenses page (lib/expense-edit.ts writes each one as an UPDATE audit row in the same
// transaction as the change, so these rows are the expense's amount history). Only rows that changed the amount.
async function expenseCorrections(client: Client) {
  const rows = await client.auditLog.findMany({
    where: { entity: "Expense", action: "UPDATE" },
    select: { id: true, entityId: true, beforeJson: true, afterJson: true, reason: true, createdAt: true, userId: true },
    orderBy: { id: "asc" },
  });
  return rows
    .map((row) => ({ ...row, expenseId: Number(row.entityId), before: amountIn(row.beforeJson), after: amountIn(row.afterJson) }))
    .filter((row): row is typeof row & { before: number; after: number } => Number.isInteger(row.expenseId) && row.before !== null && row.after !== null && toPaisa(row.before) !== toPaisa(row.after));
}

// Corrections of expenses that were not taken from the wallet, in paisa: what came back (+) or went out (-).
async function unflaggedCorrectionsPaisa(client: Client) {
  const corrections = await expenseCorrections(client);
  if (corrections.length === 0) return 0;
  const flagged = await client.expense.findMany({ where: { id: { in: [...new Set(corrections.map((c) => c.expenseId))] }, fromAdminWallet: true }, select: { id: true } });
  const flaggedIds = new Set(flagged.map((e) => e.id));
  return corrections.filter((c) => !flaggedIds.has(c.expenseId)).reduce((sum, c) => sum + toPaisa(c.before) - toPaisa(c.after), 0);
}

export async function adminWallet(client: Client = db) {
  const [received, paid, inventory, expenses, correctedPaisa] = await Promise.all([
    client.operatorDayClosing.aggregate({ where: { status: "RECEIVED" }, _sum: { receivedAmount: true } }),
    client.ownerPayout.aggregate({ _sum: { amount: true } }),
    client.expense.aggregate({ where: { fromAdminWallet: true, category: { in: INVENTORY_CATEGORIES } }, _sum: { amount: true } }),
    client.expense.aggregate({ where: { fromAdminWallet: true, category: { notIn: INVENTORY_CATEGORIES } }, _sum: { amount: true } }),
    unflaggedCorrectionsPaisa(client),
  ]);
  const receivedPaisa = toPaisa(received._sum.receivedAmount ?? 0);
  const paidPaisa = toPaisa(paid._sum.amount ?? 0);
  const inventoryPaisa = toPaisa(inventory._sum.amount ?? 0);
  const expensesPaisa = toPaisa(expenses._sum.amount ?? 0);
  return {
    received: fromPaisa(receivedPaisa),
    paidToOwner: fromPaisa(paidPaisa),
    // Inventory bought less inventory sold, since the wallet pays for purchases and takes the sale money.
    inventoryNet: fromPaisa(inventoryPaisa),
    // Expenses and payouts management paid from the wallet.
    expensesPaid: fromPaisa(expensesPaisa),
    // Money back (+) or extra paid (-) on corrected expenses that were recorded before they came from the wallet.
    expenseCorrections: fromPaisa(correctedPaisa),
    balance: fromPaisa(receivedPaisa - paidPaisa - inventoryPaisa - expensesPaisa + correctedPaisa),
  };
}

// ---- The wallet's transactions (the Admin wallet page) ----

export type WalletKind = "HANDOVER" | "OWNER_PAYOUT" | "EXPENSE" | "DOCTOR_PAYOUT" | "SALARY" | "INVENTORY" | "INVENTORY_SALE" | "CORRECTION";
type Event = { id: string; at: Date; kind: WalletKind; description: string; paisa: number; by: string | null };

const categoryLabel = (category: string) =>
  category === "X-RAY" ? "X-Ray" : category.charAt(0) + category.slice(1).toLowerCase().replaceAll("_", " ");
const money = (paisa: number) => `PKR ${fromPaisa(paisa).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

// Every movement of the wallet, oldest first. Their sum is adminWallet().balance: a flagged expense is shown at
// the amount it was first recorded with, and each later correction as its own line on the day it was made.
async function walletEvents(until: Date): Promise<Event[]> {
  const [closings, ownerPayouts, expenses, corrections] = await Promise.all([
    db.operatorDayClosing.findMany({
      where: { status: "RECEIVED", receivedAt: { lt: until } },
      select: { id: true, receivedAt: true, closedAt: true, receivedAmount: true, operator: { select: { name: true, username: true, role: true } }, receivedBy: { select: { name: true, username: true } } },
    }),
    db.ownerPayout.findMany({ where: { createdAt: { lt: until } }, select: { id: true, amount: true, note: true, createdAt: true, createdById: true } }),
    db.expense.findMany({
      where: { fromAdminWallet: true, createdAt: { lt: until } },
      select: {
        id: true, category: true, amount: true, note: true, createdAt: true,
        doctor: { select: { name: true } }, employee: { select: { name: true } }, createdBy: { select: { name: true, username: true } },
      },
    }),
    expenseCorrections(db),
  ]);
  const correctionsBefore = corrections.filter((c) => c.createdAt < until);

  // Names for owner payouts and corrections, which keep only a user id.
  const userIds = [...new Set([...ownerPayouts.map((p) => p.createdById), ...correctionsBefore.map((c) => c.userId)].filter((id): id is number => id !== null))];
  const users = new Map((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, username: true } })).map((u) => [u.id, u.name || u.username]));
  // Corrections tell which expense they belong to; the expense rows give its category and whether it is a wallet one.
  const correctedIds = [...new Set(correctionsBefore.map((c) => c.expenseId))];
  const corrected = new Map((await db.expense.findMany({ where: { id: { in: correctedIds } }, select: { id: true, category: true, note: true, fromAdminWallet: true } })).map((e) => [e.id, e]));
  // Later changes per expense, to work out the amount a wallet expense was first recorded with.
  const changedBy = new Map<number, number>();
  for (const c of corrections) changedBy.set(c.expenseId, (changedBy.get(c.expenseId) ?? 0) + toPaisa(c.after) - toPaisa(c.before));

  const events: Event[] = [];
  for (const c of closings) {
    const counter = c.operator.role === "MEDICAL_STORE" ? "medical store" : "front desk";
    events.push({
      id: `H${c.id}`,
      at: c.receivedAt ?? c.closedAt,
      kind: "HANDOVER",
      description: `Cash received from ${c.operator.name || c.operator.username} (${counter}), closing #${c.id}`,
      paisa: toPaisa(c.receivedAmount ?? 0),
      by: c.receivedBy ? c.receivedBy.name || c.receivedBy.username : null,
    });
  }
  for (const p of ownerPayouts) {
    events.push({ id: `O${p.id}`, at: p.createdAt, kind: "OWNER_PAYOUT", description: `Paid to owner${p.note ? `: ${p.note}` : ""}`, paisa: -toPaisa(p.amount), by: p.createdById ? users.get(p.createdById) ?? null : null });
  }
  for (const e of expenses) {
    const original = toPaisa(e.amount) - (changedBy.get(e.id) ?? 0);
    const note = e.note ? `: ${e.note}` : "";
    const [kind, description]: [WalletKind, string] =
      e.category === "INVENTORY" ? ["INVENTORY", `Inventory purchase${note}`]
        : e.category === "INVENTORY_SALE" ? ["INVENTORY_SALE", `Inventory sold${note}`]
          : e.category === "DOCTOR_PAYOUT" ? ["DOCTOR_PAYOUT", `Doctor payout: ${e.doctor?.name ?? "doctor"}${note}`]
            : e.category === "SALARY" ? ["SALARY", `Salary: ${e.employee?.name ?? "employee"}${note}`]
              : ["EXPENSE", `Expense (${categoryLabel(e.category)})${note}`];
    events.push({ id: `E${e.id}`, at: e.createdAt, kind, description: `${description} #${e.id}`, paisa: -original, by: e.createdBy.name || e.createdBy.username });
  }
  for (const c of correctionsBefore) {
    const expense = corrected.get(c.expenseId);
    if (!expense) continue;
    const back = toPaisa(c.before) - toPaisa(c.after);
    events.push({
      id: `C${c.id}`,
      at: c.createdAt,
      kind: "CORRECTION",
      description: `Expense #${c.expenseId} (${categoryLabel(expense.category)}${expense.note ? `: ${expense.note}` : ""}) corrected ${money(toPaisa(c.before))} → ${money(toPaisa(c.after))}${back > 0 ? ", money returned" : ", extra paid"}${c.reason ? ` (${c.reason})` : ""}`,
      paisa: back,
      by: users.get(c.userId) ?? null,
    });
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

// The wallet's transactions between `since` and `until` (until exclusive) with the balance after each one, the
// balance before the first, and the totals in and out.
export async function walletLedger(since: Date, until: Date) {
  const [events, wallet] = await Promise.all([walletEvents(until), adminWallet()]);
  let running = 0;
  let opening = 0;
  const rows: { id: string; at: Date; kind: WalletKind; description: string; credit: number; debit: number; balance: number; by: string | null }[] = [];
  for (const event of events) {
    running += event.paisa;
    if (event.at < since) {
      opening = running;
      continue;
    }
    if (event.paisa === 0) continue;
    rows.push({
      id: event.id,
      at: event.at,
      kind: event.kind,
      description: event.description,
      credit: event.paisa > 0 ? fromPaisa(event.paisa) : 0,
      debit: event.paisa < 0 ? fromPaisa(-event.paisa) : 0,
      balance: fromPaisa(running),
      by: event.by,
    });
  }
  const creditPaisa = events.filter((e) => e.at >= since && e.paisa > 0).reduce((sum, e) => sum + e.paisa, 0);
  const debitPaisa = events.filter((e) => e.at >= since && e.paisa < 0).reduce((sum, e) => sum - e.paisa, 0);
  return {
    opening: fromPaisa(opening),
    totalCredit: fromPaisa(creditPaisa),
    totalDebit: fromPaisa(debitPaisa),
    closing: fromPaisa(running),
    // The wallet right now (the same figure as the dashboard card), whatever range is shown.
    currentBalance: wallet.balance,
    rows,
  };
}
