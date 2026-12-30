import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { formatDate, formatTime } from "./format-date";
import { assertDrawerCoversRefund, assertNoWaitingRequest, lockSale, planSaleReturn, recordSaleReturn, type ReturnLineInput, type SaleReturnPlan } from "./medical-store-return";
import { replaceSale, type ReplacedSale, type SaleEditInput } from "./medical-store-sale-edit";
import { ApprovalError, type ChangeRow } from "./store-approvals";
import { pkr } from "./store-drawer";

// Sale returns and sale edits that wait for the STORE ADMIN (Approvals page, "Returns & sale edits" tab), so an
// operator short of cash cannot make the drawer agree with a return or a smaller bill nobody checked.
//  - SALE_RETURN: every return a store operator makes.
//  - SALE_EDIT: an operator's edit that lowers the bill or takes cash out of the drawer (cash -> card). Any other
//    edit is saved at once.
// Management is not asked and cannot decide these; what management itself does at the counter needs no approval.
//
// Nothing is written but the request until it is approved: no MedicineSaleReturn row, no stock movement, no money,
// so every report and drawer simply does not know about it yet. Approval then saves the return or edit in the
// OPERATOR's name at that moment: the cash leaves the drawer of the one who hands it to the customer. The request
// is worked out again at approval, and refused if the refund or the new bill would differ from what was shown.

type Tx = Prisma.TransactionClient;
export const STORE_SALES_SECTION = "STORE_SALES";
export const STORE_SALE_KINDS = { SALE_RETURN: { label: "Sale return" }, SALE_EDIT: { label: "Sale edit" } } as const;
export type StoreSaleKind = keyof typeof STORE_SALE_KINDS;
export const isStoreSaleKind = (value: unknown): value is StoreSaleKind => typeof value === "string" && value in STORE_SALE_KINDS;

type SaleSnapshot = {
  saleNumber: string;
  customerName: string;
  soldBy: string;
  soldAt: string;
  paymentMethod: string;
  discount: number;
  total: number;
  items: { saleItemId: number; medicineItemId: number; name: string; unit: string; quantity: number; returned: number }[];
};
type SaleReturnChanges = { restock: boolean; items: { saleItemId: number; quantity: number; total: number }[]; totalRefund: number; refundMode: "CASH" | "CREDIT" };
type SaleEditChanges = {
  input: SaleEditInput;
  result: { customerName: string; paymentMethod: string; discount: number; total: number; items: { medicineItemId: number; name: string; unit: string; quantity: number }[] };
};

const same = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

type SnapshotSale = Pick<SaleReturnPlan["sale"], "saleNumber" | "customerName" | "patient" | "createdBy" | "createdAt" | "discount" | "total" | "items" | "creditStatus"> & { payments: { method: string }[] };
function snapshotOf(sale: SnapshotSale, returned?: Map<number, number>): SaleSnapshot {
  return {
    saleNumber: sale.saleNumber,
    customerName: sale.patient?.name ?? sale.customerName ?? "Walk-in",
    soldBy: sale.createdBy.name || sale.createdBy.username,
    soldAt: sale.createdAt.toISOString(),
    paymentMethod: sale.creditStatus === "UNSETTLED" ? "CREDIT" : sale.payments[0]?.method ?? "CASH",
    discount: Number(sale.discount),
    total: Number(sale.total),
    items: sale.items.map((i) => ({ saleItemId: i.id, medicineItemId: i.medicineItemId, name: i.medicineItem.name, unit: i.medicineItem.unit, quantity: Number(i.quantity), returned: returned?.get(i.id) ?? 0 })),
  };
}

// Without a Store Admin login nobody could ever approve it, so the operator hears that now.
async function assertStoreAdminExists(client: Tx | typeof db) {
  const admin = await client.user.findFirst({ where: { role: "STORE_ADMIN", active: true }, select: { id: true } });
  if (!admin) throw new Error("This needs the Store Admin's approval, but there is no active Store Admin login. Ask management to create one on the User access page.");
}

async function createRequest(tx: Tx, data: { kind: StoreSaleKind; saleId: number; saleNumber: string; userId: number; reason: string; before: SaleSnapshot; changes: SaleReturnChanges | SaleEditChanges }) {
  await assertStoreAdminExists(tx);
  return tx.approvalRequest.create({
    data: {
      section: STORE_SALES_SECTION,
      kind: data.kind,
      entityType: "MedicineSale",
      entityId: data.saleId,
      entityLabel: data.saleNumber,
      reason: data.reason.slice(0, 500),
      beforeJson: JSON.stringify(data.before),
      changesJson: JSON.stringify(data.changes),
      requestedById: data.userId,
    },
  });
}

export async function requestSaleReturn(tx: Tx, input: { saleId: number; items: ReturnLineInput[]; restock: boolean; reason: string; userId: number }) {
  await lockSale(tx, input.saleId);
  await assertNoWaitingRequest(tx, input.saleId);
  const plan = await planSaleReturn(tx, input.saleId, input.items);
  await assertDrawerCoversRefund(plan, input.userId);
  return createRequest(tx, {
    kind: "SALE_RETURN",
    saleId: input.saleId,
    saleNumber: plan.sale.saleNumber,
    userId: input.userId,
    reason: input.reason,
    before: snapshotOf(plan.sale, plan.returned),
    changes: { restock: input.restock, items: plan.rows.map((r) => ({ saleItemId: r.saleItemId, quantity: r.quantity, total: r.total })), totalRefund: plan.totalRefund, refundMode: plan.refundMode },
  });
}

const cashOf = (method: string, total: number) => (method === "CASH" ? total : 0);

// Whether an edit could hide missing cash: a smaller bill, or less cash in the drawer.
export function editNeedsApproval({ old, sale }: ReplacedSale, paymentMethod: string) {
  const oldCash = old.payments.filter((p) => p.method === "CASH").reduce((sum, p) => sum + Number(p.amount), 0);
  return Number(sale.total) < Number(old.total) - 0.005 || cashOf(paymentMethod, Number(sale.total)) < oldCash - 0.005;
}

// `replaced` is what the edit would give, worked out in a transaction that was rolled back.
export async function requestSaleEdit(tx: Tx, replaced: ReplacedSale, input: SaleEditInput, reason: string, userId: number) {
  const { old, sale } = replaced;
  await lockSale(tx, old.id);
  await assertNoWaitingRequest(tx, old.id);
  return createRequest(tx, {
    kind: "SALE_EDIT",
    saleId: old.id,
    saleNumber: old.saleNumber,
    userId,
    reason,
    before: snapshotOf(old),
    changes: {
      input,
      result: {
        customerName: sale.patient?.name ?? sale.customerName ?? "Walk-in",
        paymentMethod: input.paymentMethod,
        discount: Number(sale.discount),
        total: Number(sale.total),
        items: sale.items.map((i) => ({ medicineItemId: i.medicineItemId, name: i.medicineItem.name, unit: i.medicineItem.unit, quantity: Number(i.quantity) })),
      },
    },
  });
}

// Applies an approved request inside the approval's transaction.
export async function applySaleRequest(tx: Tx, request: { id: number; kind: string; entityId: number; reason: string; changesJson: string; requestedById: number }) {
  try {
    if (request.kind === "SALE_RETURN") {
      const changes = JSON.parse(request.changesJson) as SaleReturnChanges;
      const plan = await planSaleReturn(tx, request.entityId, changes.items);
      if (!same(plan.totalRefund, changes.totalRefund) || plan.refundMode !== changes.refundMode) {
        throw new ApprovalError("The sale has changed since this was asked, so the refund is no longer the one shown. Reject this request and ask the operator to send it again.");
      }
      const operator = await tx.user.findUniqueOrThrow({ where: { id: request.requestedById }, select: { name: true, username: true } });
      await assertDrawerCoversRefund(plan, request.requestedById, `${operator.name || operator.username} has`);
      const saved = await recordSaleReturn(tx, plan, { userId: request.requestedById, reason: request.reason, restock: changes.restock, note: `approved, request #${request.id}` });
      return { returnNumber: saved.returnNumber, totalRefund: plan.totalRefund, refundMode: plan.refundMode };
    }
    if (request.kind === "SALE_EDIT") {
      const changes = JSON.parse(request.changesJson) as SaleEditChanges;
      const { sale } = await replaceSale(tx, request.entityId, request.requestedById, changes.input);
      if (!same(Number(sale.total), changes.result.total)) {
        throw new ApprovalError(`Prices or stock have changed since this was asked: the new bill would be ${pkr(Number(sale.total))}, not ${pkr(changes.result.total)}. Reject this request and ask the operator to send it again.`);
      }
      return { newSaleNumber: sale.saleNumber, total: Number(sale.total) };
    }
  } catch (error) {
    // The rules above speak in plain sentences for staff. Database errors go up as they are: a deadlock is retried.
    if (error instanceof ApprovalError || !(error instanceof Error) || "code" in error || error.name.startsWith("Prisma")) throw error;
    throw new ApprovalError(error.message);
  }
  throw new ApprovalError("This kind of request can't be approved here.");
}

// ---------------------------------------------------------------------------------------------------------
// For the screens.

const methodLabel = (method: string) => (method === "CREDIT" ? "on the patient's bill" : method.toLowerCase().replaceAll("_", " "));
const qty = (value: number) => value.toLocaleString("en-PK", { maximumFractionDigits: 2 });

// One line about the sale itself, to check the request against.
export function describeSale(beforeJson: string) {
  try {
    const sale = JSON.parse(beforeJson) as SaleSnapshot;
    return `Sold to ${sale.customerName} by ${sale.soldBy} on ${formatDate(sale.soldAt)} ${formatTime(sale.soldAt)}. Bill ${pkr(sale.total)}, ${methodLabel(sale.paymentMethod)}.`;
  } catch {
    return null;
  }
}

export function describeSaleRequest(kind: string, beforeJson: string, changesJson: string): ChangeRow[] {
  try {
    const before = JSON.parse(beforeJson) as SaleSnapshot;
    if (kind === "SALE_RETURN") {
      const changes = JSON.parse(changesJson) as SaleReturnChanges;
      const rows: ChangeRow[] = changes.items.map((item) => {
        const line = before.items.find((i) => i.saleItemId === item.saleItemId);
        const unit = line?.unit.toLowerCase() ?? "";
        return {
          what: line?.name ?? "Medicine",
          from: `${qty(line?.quantity ?? 0)} ${unit}${line?.returned ? ` (${qty(line.returned)} returned before)` : ""}`,
          to: `${qty(item.quantity)} ${unit}, ${pkr(item.total)}`,
        };
      });
      rows.push({ what: changes.refundMode === "CASH" ? "Cash to give back" : "Taken off the patient's bill", from: pkr(before.total), to: pkr(changes.totalRefund) });
      rows.push({ what: "Returned medicine", from: "", to: changes.restock ? "Back into sellable stock" : "Quarantine / damaged, not sold again" });
      return rows;
    }
    const { result } = JSON.parse(changesJson) as SaleEditChanges;
    // One medicine can be on several lines (batches), so quantities are compared per medicine.
    const medicines = new Map<number, { name: string; unit: string; from: number; to: number }>();
    const entry = (i: { medicineItemId: number; name: string; unit: string }) => {
      const found = medicines.get(i.medicineItemId) ?? { name: i.name, unit: i.unit.toLowerCase(), from: 0, to: 0 };
      medicines.set(i.medicineItemId, found);
      return found;
    };
    for (const i of before.items) entry(i).from += i.quantity;
    for (const i of result.items) entry(i).to += i.quantity;
    const rows: ChangeRow[] = [];
    for (const m of medicines.values()) {
      if (!same(m.from, m.to)) rows.push({ what: m.name, from: m.from ? `${qty(m.from)} ${m.unit}` : "not on the bill", to: m.to ? `${qty(m.to)} ${m.unit}` : "removed" });
    }
    if (!same(before.discount, result.discount)) rows.push({ what: "Discount", from: pkr(before.discount), to: pkr(result.discount) });
    if (!same(before.total, result.total)) rows.push({ what: "Bill total", from: pkr(before.total), to: pkr(result.total) });
    if (before.paymentMethod !== result.paymentMethod) rows.push({ what: "Paid by", from: methodLabel(before.paymentMethod), to: methodLabel(result.paymentMethod) });
    if (before.customerName !== result.customerName) rows.push({ what: "Customer", from: before.customerName, to: result.customerName });
    return rows;
  } catch {
    // A request written by a newer or older version of the app: show it without the detail rows.
    return [];
  }
}
