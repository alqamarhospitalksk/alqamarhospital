import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { fromPaisa, toPaisa } from "./fixed-assets";
import { walletStart } from "./admin-wallet";
import { counterCashEvents } from "./counter-cash";
import { storeDrawerSummary } from "./store-drawer";
import { buildLedger, type WalletEvent } from "./wallet-ledger";

// The store wallet: the medical store's money, held by the Store Admin. There is one wallet for the role (all Store
// Admin logins share it), and like the admin wallet its balance is the sum of its movements, so the Store wallet page
// and every check that it can cover a payment always agree.
//
// ALL the store's money is in it, whoever received or paid it: also what management handled for the store before there
// was a Store Admin (from the admin wallet's start, walletStart). So nothing had to be copied when this wallet was
// introduced: those transactions are simply read here instead of in the admin wallet.
//
// In:  cash store operators hand over at "Close my day", once received (by a Store Admin or by management);
//      money added from the owner, and from the admin wallet once management approves it (StoreWalletFund);
//      cash a supplier hands them back for returned stock; cash management takes at the store counter.
// Out: every supplier payment a Store Admin or management makes, whatever the method; cash management hands back at
//      the store counter;
//      spare money handed to management (it enters the admin wallet once management confirms receiving it).
// Not in it: what store operators take and pay in their own drawers, until they hand it over. Nothing here is income or expense by itself.

type Client = Prisma.TransactionClient | typeof db;
export type StoreWalletKind = "HANDOVER" | "OWNER_FUND" | "ADMIN_FUND" | "TO_ADMIN" | "SUPPLIER_PAYMENT" | "SUPPLIER_REFUND" | "COUNTER_CASH" | "COUNTER_REFUND";

const nameOf = (user: { name: string | null; username: string } | null | undefined) => (user ? user.name || user.username : null);
const who = { select: { name: true, username: true } } as const;

async function storeWalletEvents(client: Client, until?: Date): Promise<WalletEvent<StoreWalletKind>[]> {
  const before = until ? { lt: until } : undefined;
  const start = await walletStart(client);
  const managers = start ? await client.user.findMany({ where: { role: "MANAGEMENT" }, select: { id: true, name: true, username: true } }) : [];
  const managerName = new Map(managers.map((m) => [m.id, nameOf(m)]));
  const payers = {
    OR: [
      { createdBy: { is: { role: "STORE_ADMIN" as const } } },
      ...(start ? [{ createdBy: { is: { role: "MANAGEMENT" as const } }, createdAt: { gte: start } }] : []),
    ],
  };
  const [closings, funds, payments, returns, counter] = await Promise.all([
    client.operatorDayClosing.findMany({
      where: { status: "RECEIVED", operator: { is: { role: "MEDICAL_STORE" } }, ...(before ? { receivedAt: before } : {}) },
      select: { id: true, receivedAt: true, closedAt: true, receivedAmount: true, operator: who, receivedBy: who },
    }),
    client.storeWalletFund.findMany({
      where: {
        OR: [
          { source: { not: "TO_ADMIN" }, status: "APPROVED", ...(before ? { approvedAt: before } : {}) },
          // Already out of the Store Admin's hands while management has not confirmed it yet.
          { source: "TO_ADMIN", status: { in: ["PENDING", "APPROVED"] }, ...(before ? { requestedAt: before } : {}) },
        ],
      },
      select: { id: true, source: true, status: true, amount: true, note: true, requestedAt: true, approvedAt: true, requestedBy: who, reviewedBy: who },
    }),
    client.supplierPayment.findMany({
      where: { ...payers, ...(before ? { createdAt: before } : {}) },
      select: { id: true, amount: true, method: true, note: true, createdAt: true, supplier: { select: { name: true } }, createdBy: who },
    }),
    client.medicinePurchaseReturn.findMany({
      where: { ...payers, refundMode: "CASH", ...(before ? { createdAt: before } : {}) },
      select: { id: true, returnNumber: true, totalAmount: true, createdAt: true, supplier: { select: { name: true } }, createdBy: who },
    }),
    // Medicine management itself sold or took back at the store counter.
    start
      ? counterCashEvents({ client, userIds: managers.map((m) => m.id), since: new Date(start.getTime() - 1), until: until ? new Date(until.getTime() - 1) : null, kinds: ["STORE_TAKEN", "STORE_RETURN", "STORE_EDIT"], describe: true })
      : Promise.resolve([]),
  ]);

  const events: WalletEvent<StoreWalletKind>[] = [];
  for (const c of closings) {
    events.push({ id: `H${c.id}`, at: c.receivedAt ?? c.closedAt, kind: "HANDOVER", description: `Cash received from ${nameOf(c.operator)}, closing #${c.id}`, paisa: toPaisa(c.receivedAmount ?? 0), by: nameOf(c.receivedBy) });
  }
  for (const f of funds) {
    const note = f.note ? `: ${f.note}` : "";
    if (f.source === "TO_ADMIN") {
      events.push({ id: `F${f.id}`, at: f.requestedAt, kind: "TO_ADMIN", description: `Given to admin (#${f.id})${f.status === "PENDING" ? ", waiting for admin to confirm" : ""}${note}`, paisa: -toPaisa(f.amount), by: nameOf(f.requestedBy) });
      continue;
    }
    const admin = f.source === "ADMIN";
    events.push({
      id: `F${f.id}`,
      at: f.approvedAt ?? f.requestedAt,
      kind: admin ? "ADMIN_FUND" : "OWNER_FUND",
      description: admin ? `From the admin wallet, given by ${nameOf(f.reviewedBy) ?? "management"} (#${f.id})${note}` : `From the owner (#${f.id})${note}`,
      paisa: toPaisa(f.amount),
      by: nameOf(f.requestedBy),
    });
  }
  for (const p of payments) {
    events.push({ id: `S${p.id}`, at: p.createdAt, kind: "SUPPLIER_PAYMENT", description: `Paid to supplier ${p.supplier.name} (${p.method.toLowerCase().replaceAll("_", " ")})${p.note ? `: ${p.note}` : ""}`, paisa: -toPaisa(p.amount), by: nameOf(p.createdBy) });
  }
  for (const r of returns) {
    events.push({ id: `R${r.id}`, at: r.createdAt, kind: "SUPPLIER_REFUND", description: `Cash back from supplier ${r.supplier.name} (return ${r.returnNumber})`, paisa: toPaisa(r.totalAmount), by: nameOf(r.createdBy) });
  }
  for (const e of counter) {
    events.push({ id: `K${e.kind}${e.id}`, at: e.at, kind: e.paisa >= 0 ? "COUNTER_CASH" : "COUNTER_REFUND", description: `${e.label} (cash, by management at the counter)`, paisa: e.paisa, by: managerName.get(e.userId) ?? null });
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
}

export async function storeWalletBalance(client: Client = db) {
  const events = await storeWalletEvents(client);
  return fromPaisa(events.reduce((sum, e) => sum + e.paisa, 0));
}

export async function storeWalletLedger(since: Date, until: Date) {
  const [events, balance] = await Promise.all([storeWalletEvents(db, until), storeWalletBalance()]);
  return buildLedger(events, since, balance);
}

// ---------------------------------------------------------------------------------------------------------
// Who receives a store operator's handover: the Store Admin while an active Store Admin login exists, otherwise
// management (so deactivating the only Store Admin lets management confirm the cash). Either way it goes into the store wallet.
// The front desk always hands over to management.

export async function storeHandoverReceiver(client: Client = db): Promise<"STORE_ADMIN" | "MANAGEMENT"> {
  const admin = await client.user.findFirst({ where: { role: "STORE_ADMIN", active: true }, select: { id: true } });
  return admin ? "STORE_ADMIN" : "MANAGEMENT";
}

export async function canReceiveHandover(viewerRole: string, closerRole: string) {
  const receiver = closerRole === "MEDICAL_STORE" ? await storeHandoverReceiver() : "MANAGEMENT";
  return viewerRole === receiver;
}

// The handovers a role works with on "Cash received": those waiting for it, and those it decided itself.
export async function handoverScope(viewerRole: string): Promise<Prisma.OperatorDayClosingWhereInput> {
  const fromStore: Prisma.OperatorDayClosingWhereInput = { operator: { is: { role: "MEDICAL_STORE" } } };
  const waitingFor = await storeHandoverReceiver();
  if (viewerRole === "STORE_ADMIN") return { AND: [fromStore, { OR: [{ status: "PENDING" }, { receivedBy: { is: { role: "STORE_ADMIN" } } }] }] };
  return {
    OR: [
      { operator: { is: { role: { not: "MEDICAL_STORE" } } } },
      { receivedBy: { is: { role: "MANAGEMENT" } } },
      ...(waitingFor === "MANAGEMENT" ? [{ AND: [fromStore, { status: "PENDING" }] }] : []),
    ],
  };
}

// The cash each store operator holds right now, and what they handed over that nobody has received yet.
export async function storeOperatorBalances() {
  const operators = await db.user.findMany({ where: { role: "MEDICAL_STORE", active: true }, select: { id: true, name: true, username: true }, orderBy: { username: "asc" } });
  return Promise.all(
    operators.map(async (operator) => {
      const [drawer, pending] = await Promise.all([
        storeDrawerSummary(operator.id),
        db.operatorDayClosing.aggregate({ where: { operatorId: operator.id, status: "PENDING" }, _sum: { countedCash: true, keptCash: true } }),
      ]);
      return {
        id: operator.id,
        name: operator.name || operator.username,
        cashInHand: drawer.expectedCash,
        collected: drawer.cashCollected,
        since: drawer.since,
        waiting: fromPaisa(toPaisa(pending._sum.countedCash ?? 0) - toPaisa(pending._sum.keptCash ?? 0)),
      };
    })
  );
}
