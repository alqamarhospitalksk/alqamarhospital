import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";
import { buildLedger, type WalletEvent } from "./wallet-ledger";
import { FRONT_DESK_KINDS, counterCashEvents, type CashKind } from "./counter-cash";

// The admin wallet: the money management holds. Every movement that goes through management's hands is in it,
// and its balance is simply the sum of these movements (walletEvents), so the Admin wallet page and every check
// that the wallet can cover a payment always agree.
//
// In (credit):
//  - cash the front desk handed over at their day close, once management confirms it (the amount actually
//    received on the Cash received page);
//  - cash management itself takes at a counter (OPD, tests, OT, emergency, admissions;
//    lib/counter-cash.ts);
//  - spare money the Store Admin hands over, once management confirms it (lib/store-wallet.ts);
//  - inventory sold (a negative INVENTORY_SALE expense), and money back when an expense is corrected down.
// Out (debit):
//  - every expense management records, whatever the method: the Expenses page, doctor and salary payouts
//    (Payouts, Employees), inventory purchases; and an expense corrected up;
//  - cash management hands back at a counter (slip returns, test refunds/cancels, excess advances), and owner
//    payouts;
//  - money given to the store wallet, by management itself or when it approves the Store Admin's request.
// Not in it: all the medical store's money, also what management itself received or paid for the store before there
// was a Store Admin. It belongs to the store wallet (lib/store-wallet.ts). Nor what the front desk or the store pay from their own drawers (doctor payouts at the desk, supplier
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
// Management's own front desk work (its store work is in the store wallet). Its doctor payouts are expenses (below), so the desk-drawer payout kind is left out.
const MANAGEMENT_COUNTER_KINDS: CashKind[] = FRONT_DESK_KINDS.filter((k) => k !== "DOCTOR_PAYOUT");

type Client = Prisma.TransactionClient | typeof db;

export type WalletKind =
  | "HANDOVER" | "COUNTER_CASH" | "COUNTER_REFUND"
  | "STORE_FUND" | "FROM_STORE" | "OWNER_PAYOUT" | "EXPENSE" | "DOCTOR_PAYOUT" | "SALARY" | "INVENTORY" | "INVENTORY_SALE" | "CORRECTION";
type Event = WalletEvent<WalletKind>;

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

  const [closings, ownerPayouts, expenses, olderExpenses, audits, counter, storeFunds] = await Promise.all([
    client.operatorDayClosing.findMany({
      where: { status: "RECEIVED", operator: { is: { role: { not: "MEDICAL_STORE" } } }, ...(before ? { receivedAt: before } : {}) },
      select: { id: true, receivedAt: true, closedAt: true, receivedAmount: true, operator: { select: { name: true, username: true } }, receivedBy: { select: { name: true, username: true } } },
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
    client.storeWalletFund.findMany({ where: { source: { in: ["ADMIN", "TO_ADMIN"] }, status: "APPROVED", ...(before ? { approvedAt: before } : {}) }, select: { id: true, source: true, amount: true, note: true, requestedAt: true, approvedAt: true, requestedBy: { select: { name: true, username: true } }, reviewedBy: { select: { name: true, username: true } } } }),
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
    events.push({ id: `H${c.id}`, at: c.receivedAt ?? c.closedAt, kind: "HANDOVER", description: `Cash received from ${nameOf(c.operator)} (front desk), closing #${c.id}`, paisa: toPaisa(c.receivedAmount ?? 0), by: nameOf(c.receivedBy) });
  }
  for (const e of counter) {
    const kind: WalletKind = e.paisa >= 0 ? "COUNTER_CASH" : "COUNTER_REFUND";
    events.push({ id: `K${e.kind}${e.id}`, at: e.at, kind, description: `${e.label} (cash, by management at the counter)`, paisa: e.paisa, by: managerName.get(e.userId) ?? null });
  }
  for (const f of storeFunds) {
    if (f.source === "TO_ADMIN") {
      events.push({ id: `SF${f.id}`, at: f.approvedAt ?? f.requestedAt, kind: "FROM_STORE", description: `Received from the store wallet, given by ${nameOf(f.requestedBy)} (#${f.id})${f.note ? `: ${f.note}` : ""}`, paisa: toPaisa(f.amount), by: nameOf(f.reviewedBy) });
      continue;
    }
    events.push({ id: `SF${f.id}`, at: f.approvedAt ?? f.requestedAt, kind: "STORE_FUND", description: `Given to the store wallet (#${f.id})${f.note ? `: ${f.note}` : ""}`, paisa: -toPaisa(f.amount), by: nameOf(f.reviewedBy) });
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
    // Management's own counter cash, less what it handed back.
    counterNet: fromPaisa(sumKinds(events, ["COUNTER_CASH", "COUNTER_REFUND"])),
    // Given to the store wallet, less what the Store Admin gave back.
    givenToStore: fromPaisa(-sumKinds(events, ["STORE_FUND", "FROM_STORE"])),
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
  return buildLedger(events, since, wallet.balance);
}
