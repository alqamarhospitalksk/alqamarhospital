import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";
import { FRONT_DESK_KINDS, STORE_KINDS, counterCashEvents, type CashKind } from "./counter-cash";

// The admin wallet: the money management holds. Every movement that goes through management's hands is in it,
// and its balance is simply the sum of these movements (walletEvents), so the Admin wallet page and every check
// that the wallet can cover a payment always agree.
//
// In (credit):
//  - cash an operator or the store handed over at their day close, once management confirms it (the amount
//    actually received on the Cash received page);
//  - cash management itself takes at a counter (OPD, tests, OT, emergency, admissions, the store's sales and
//    "Mark paid"), and cash a supplier hands management back for returned stock (lib/counter-cash.ts);
//  - inventory sold (a negative INVENTORY_SALE expense), and money back when an expense is corrected down.
// Out (debit):
//  - every expense management records, whatever the method: the Expenses page, doctor and salary payouts
//    (Payouts, Employees), inventory purchases; and an expense corrected up;
//  - payments management makes to suppliers, cash management hands back at a counter (slip returns, test
//    refunds/cancels, medicine returns, sale edits, excess advances), and owner payouts.
// Not in it: what the front desk or the store pay from their own drawers (doctor payouts at the desk, supplier
// payments by the store), which already makes the cash they hand over smaller; card/bank/online money taken at
// a counter, which never reaches management's hand; and stock write-offs (no money moves).
//
// The wallet starts when the counters started handing cash over (the first day closing's period start). Expenses
// and counter cash of management from before then are not in it: the cash of that time never came into the
// wallet either. A correction made later to such an older expense still moves the wallet by the difference.
// Expenses flagged `fromAdminWallet` (inventory, and everything recorded on the Expenses/Payouts pages since the
// wallet existed) always count. Nothing here is income or expense by itself.

// Expense rows the store's work writes (and their corrections by approvals): the store's drawer, or no money.
const STORE_EXPENSE_CATEGORIES = ["SUPPLIER_PAYMENT", "SUPPLIER_REFUND", "MEDICAL_STORE_WASTAGE"];
// Management's own counter work. Its doctor payouts are expenses (below), so the desk-drawer payout kind is left out.
const MANAGEMENT_COUNTER_KINDS: CashKind[] = [...FRONT_DESK_KINDS.filter((k) => k !== "DOCTOR_PAYOUT"), ...STORE_KINDS];

type Client = Prisma.TransactionClient | typeof db;

export type WalletKind =
  | "HANDOVER" | "COUNTER_CASH" | "COUNTER_REFUND" | "SUPPLIER_PAYMENT" | "SUPPLIER_REFUND"
  | "OWNER_PAYOUT" | "EXPENSE" | "DOCTOR_PAYOUT" | "SALARY" | "INVENTORY" | "INVENTORY_SALE" | "CORRECTION";
type Event = { id: string; at: Date; kind: WalletKind; description: string; paisa: number; by: string | null };

// When the wallet started: the period start of the first day closing (null while no counter has closed yet).
export async function walletStart(client: Client = db) {
  const first = await client.operatorDayClosing.findFirst({ orderBy: { periodStart: "asc" }, select: { periodStart: true } });
  return first?.periodStart ?? null;
}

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

const categoryLabel = (category: string) => (category === "X-RAY" ? "X-Ray" : category.charAt(0) + category.slice(1).toLowerCase().replaceAll("_", " "));
const money = (paisa: number) => `PKR ${fromPaisa(paisa).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const nameOf = (user: { name: string | null; username: string } | null | undefined) => (user ? user.name || user.username : null);

// Every movement of the wallet up to `until` (all of them when left out), oldest first.
async function walletEvents(client: Client, until?: Date): Promise<Event[]> {
  const before = until ? { lt: until } : undefined;
  const start = await walletStart(client);
  const managers = await client.user.findMany({ where: { role: "MANAGEMENT" }, select: { id: true, name: true, username: true } });
  const managerIds = managers.map((m) => m.id);
  const managerName = new Map(managers.map((m) => [m.id, m.name || m.username]));

  const [closings, ownerPayouts, expenses, olderExpenses, audits, counter, supplierOther] = await Promise.all([
    client.operatorDayClosing.findMany({
      where: { status: "RECEIVED", ...(before ? { receivedAt: before } : {}) },
      select: { id: true, receivedAt: true, closedAt: true, receivedAmount: true, operator: { select: { name: true, username: true, role: true } }, receivedBy: { select: { name: true, username: true } } },
    }),
    client.ownerPayout.findMany({ where: before ? { createdAt: before } : {}, select: { id: true, amount: true, note: true, createdAt: true, createdById: true } }),
    // The wallet's expenses: flagged ones, and management's own (not the store's) since the wallet started.
    client.expense.findMany({
      where: {
        ...(before ? { createdAt: before } : {}),
        OR: [
          { fromAdminWallet: true },
          ...(start ? [{ createdById: { in: managerIds }, category: { notIn: STORE_EXPENSE_CATEGORIES }, createdAt: { gte: start } }] : []),
        ],
      },
      select: { id: true, category: true, amount: true, note: true, createdAt: true, doctor: { select: { name: true } }, employee: { select: { name: true } }, createdBy: { select: { name: true, username: true } } },
    }),
    // Management's expenses from before the wallet: only their later corrections move it.
    start
      ? client.expense.findMany({ where: { createdById: { in: managerIds }, category: { notIn: STORE_EXPENSE_CATEGORIES }, createdAt: { lt: start }, fromAdminWallet: false }, select: { id: true, category: true, note: true } })
      : Promise.resolve([]),
    // Corrections on the Expenses page: each is an UPDATE audit row written in the same transaction as the change.
    client.auditLog.findMany({ where: { entity: "Expense", action: "UPDATE", ...(before ? { createdAt: before } : {}) }, select: { id: true, entityId: true, beforeJson: true, afterJson: true, reason: true, createdAt: true, userId: true }, orderBy: { id: "asc" } }),
    // Management's own counter cash since the wallet started.
    start ? counterCashEvents({ client, userIds: managerIds, since: new Date(start.getTime() - 1), until: until ? new Date(until.getTime() - 1) : null, kinds: MANAGEMENT_COUNTER_KINDS, describe: true }) : Promise.resolve([]),
    // Supplier payments management makes by card/bank/online also leave the wallet (cash ones are counter events).
    start
      ? client.supplierPayment.findMany({ where: { createdById: { in: managerIds }, method: { not: "CASH" }, createdAt: { gte: start, ...(before ?? {}) } }, select: { id: true, amount: true, method: true, createdAt: true, createdById: true, supplier: { select: { name: true } } } })
      : Promise.resolve([]),
  ]);

  const corrections = audits
    .map((row) => ({ ...row, expenseId: Number(row.entityId), from: amountIn(row.beforeJson), to: amountIn(row.afterJson) }))
    .filter((row): row is typeof row & { from: number; to: number } => Number.isInteger(row.expenseId) && row.from !== null && row.to !== null && toPaisa(row.from) !== toPaisa(row.to));
  const walletExpenses = new Map(expenses.map((e) => [e.id, e]));
  const older = new Map(olderExpenses.map((e) => [e.id, e]));
  // Changes made to each wallet expense after it was recorded, to show it at the amount it was first recorded with.
  const changedBy = new Map<number, number>();
  for (const c of corrections) if (walletExpenses.has(c.expenseId)) changedBy.set(c.expenseId, (changedBy.get(c.expenseId) ?? 0) + toPaisa(c.to) - toPaisa(c.from));
  const ownerIds = ownerPayouts.map((p) => p.createdById).filter((id): id is number => id !== null && !managerName.has(id));
  const otherUsers = ownerIds.length ? await client.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, username: true } }) : [];
  for (const u of otherUsers) managerName.set(u.id, u.name || u.username);

  const events: Event[] = [];
  for (const c of closings) {
    const counterName = c.operator.role === "MEDICAL_STORE" ? "medical store" : "front desk";
    events.push({ id: `H${c.id}`, at: c.receivedAt ?? c.closedAt, kind: "HANDOVER", description: `Cash received from ${nameOf(c.operator)} (${counterName}), closing #${c.id}`, paisa: toPaisa(c.receivedAmount ?? 0), by: nameOf(c.receivedBy) });
  }
  for (const e of counter) {
    const kind: WalletKind = e.kind === "SUPPLIER_PAID" ? "SUPPLIER_PAYMENT" : e.kind === "SUPPLIER_BACK" ? "SUPPLIER_REFUND" : e.paisa >= 0 ? "COUNTER_CASH" : "COUNTER_REFUND";
    events.push({ id: `K${e.kind}${e.id}`, at: e.at, kind, description: `${e.label} (cash, by management at the counter)`, paisa: e.paisa, by: managerName.get(e.userId) ?? null });
  }
  for (const s of supplierOther) {
    events.push({ id: `SPX${s.id}`, at: s.createdAt, kind: "SUPPLIER_PAYMENT", description: `Paid to supplier ${s.supplier.name} (${s.method.toLowerCase().replaceAll("_", " ")})`, paisa: -toPaisa(s.amount), by: managerName.get(s.createdById) ?? null });
  }
  for (const p of ownerPayouts) {
    events.push({ id: `O${p.id}`, at: p.createdAt, kind: "OWNER_PAYOUT", description: `Paid to owner${p.note ? `: ${p.note}` : ""}`, paisa: -toPaisa(p.amount), by: p.createdById ? managerName.get(p.createdById) ?? null : null });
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
    events.push({ id: `E${e.id}`, at: e.createdAt, kind, description: `${description} #${e.id}`, paisa: -original, by: nameOf(e.createdBy) });
  }
  for (const c of corrections) {
    // A wallet expense's corrections always count; an older expense's only from the wallet's start.
    const expense = walletExpenses.get(c.expenseId) ?? (start && c.createdAt >= start ? older.get(c.expenseId) : undefined);
    if (!expense) continue;
    const back = toPaisa(c.from) - toPaisa(c.to);
    events.push({
      id: `C${c.id}`,
      at: c.createdAt,
      kind: "CORRECTION",
      description: `Expense #${c.expenseId} (${categoryLabel(expense.category)}${expense.note ? `: ${expense.note}` : ""}) corrected ${money(toPaisa(c.from))} → ${money(toPaisa(c.to))}${back > 0 ? ", money returned" : ", extra paid"}${c.reason ? ` (${c.reason})` : ""}`,
      paisa: back,
      by: managerName.get(c.userId) ?? null,
    });
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

const sumKinds = (events: Event[], kinds: WalletKind[]) => events.filter((e) => kinds.includes(e.kind)).reduce((sum, e) => sum + e.paisa, 0);

export async function adminWallet(client: Client = db) {
  const events = await walletEvents(client);
  return {
    // Cash handed over by the counters and received.
    received: fromPaisa(sumKinds(events, ["HANDOVER"])),
    // Management's own counter cash, less what it handed back or paid suppliers.
    counterNet: fromPaisa(sumKinds(events, ["COUNTER_CASH", "COUNTER_REFUND", "SUPPLIER_PAYMENT", "SUPPLIER_REFUND"])),
    paidToOwner: fromPaisa(-sumKinds(events, ["OWNER_PAYOUT"])),
    // Inventory bought less inventory sold.
    inventoryNet: fromPaisa(-sumKinds(events, ["INVENTORY", "INVENTORY_SALE"])),
    // Expenses and doctor/salary payouts, after corrections.
    expensesPaid: fromPaisa(-sumKinds(events, ["EXPENSE", "DOCTOR_PAYOUT", "SALARY", "CORRECTION"])),
    balance: fromPaisa(events.reduce((sum, e) => sum + e.paisa, 0)),
  };
}

// The wallet's transactions between `since` and `until` (until exclusive) with the balance after each one, the
// balance before the first, and the totals in and out.
export async function walletLedger(since: Date, until: Date) {
  const [events, wallet] = await Promise.all([walletEvents(db, until), adminWallet()]);
  let running = 0;
  let opening = 0;
  let creditPaisa = 0;
  let debitPaisa = 0;
  const rows: { id: string; at: Date; kind: WalletKind; description: string; credit: number; debit: number; balance: number; by: string | null }[] = [];
  for (const event of events) {
    running += event.paisa;
    if (event.at < since) {
      opening = running;
      continue;
    }
    if (event.paisa === 0) continue;
    if (event.paisa > 0) creditPaisa += event.paisa;
    else debitPaisa -= event.paisa;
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
