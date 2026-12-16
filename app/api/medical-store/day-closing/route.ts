import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { storeDrawerSummary } from "../../../../lib/store-drawer";
import { readClosingForm } from "../../../../lib/drawer-closing";

// The store counter's end of duty, the same as the front desk's: each store login counts the cash in their drawer
// (since their own last closing) and hands it to management, keeping some as change if they like. Management
// confirms it on the Cash received page (/handovers), and only then does it go into the admin wallet. The closing
// is an OperatorDayClosing row like the front desk's, with the suppliers paid in supplierCashPaid.
// Nothing here is income or expense: the sales and supplier payments are already recorded.

const n = (value: { toString(): string } | null) => (value === null ? null : Number(value.toString()));

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE"]);
  if (denied) return denied;

  const drawer = await storeDrawerSummary(user.id);
  const [closings, supplierPayments, legacy] = await Promise.all([
    db.operatorDayClosing.findMany({ where: { operatorId: user.id }, orderBy: { closedAt: "desc" }, take: 30 }),
    // Every supplier this login paid in the current period; only the cash ones came out of the drawer.
    db.supplierPayment.findMany({
      where: { createdById: user.id, createdAt: { gt: drawer.since, lte: drawer.until } },
      orderBy: { id: "asc" },
      include: { supplier: { select: { name: true } } },
    }),
    // Day closings from before the store handed cash to management (read only, for the record).
    db.medicineDayClosing.findMany({ orderBy: { closingDate: "desc" }, take: 30, include: { closedBy: { select: { username: true } } } }),
  ]);

  return NextResponse.json({
    drawer,
    supplierPayments: supplierPayments.map((p) => ({ id: p.id, supplierName: p.supplier.name, amount: Number(p.amount), method: p.method, note: p.note, createdAt: p.createdAt })),
    closings: closings.map((row) => ({
      id: row.id,
      periodStart: row.periodStart,
      closedAt: row.closedAt,
      expectedCash: Number(row.expectedCash),
      countedCash: Number(row.countedCash),
      handedOver: Number(row.countedCash) - Number(row.keptCash),
      keptCash: Number(row.keptCash),
      difference: Number(row.difference),
      status: row.status,
      receivedAt: row.receivedAt,
      receivedAmount: n(row.receivedAmount),
    })),
    legacy: legacy.map((c) => ({
      closingDate: c.closingDate,
      expectedCash: Number(c.expectedCash),
      countedCash: Number(c.countedCash),
      difference: Number(c.difference),
      note: c.note,
      closedBy: c.closedBy.username,
    })),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  // Worked out here at the moment of closing, never trusted from the screen.
  const summary = await storeDrawerSummary(user.id);
  const form = readClosingForm(body, summary.expectedCash);
  if ("error" in form) return NextResponse.json({ error: form.error }, { status: 400 });
  const { counted, handedOver, keptCash, difference, note } = form;

  const closing = await db.operatorDayClosing.create({
    data: {
      operatorId: user.id,
      periodStart: summary.since,
      closedAt: summary.until,
      cashCollected: summary.cashCollected,
      cashRefunds: summary.cashRefunds,
      doctorPayouts: 0,
      supplierCashPaid: summary.supplierCashPaid,
      nonCashCollected: summary.nonCashCollected,
      expectedCash: summary.expectedCash,
      countedCash: counted,
      difference,
      keptCash,
      note: note || null,
    },
  });
  await db.auditLog.create({
    data: {
      action: "CREATE",
      entity: "OperatorDayClosing",
      entityId: String(closing.id),
      userId: user.id,
      afterJson: JSON.stringify({ counter: "MEDICAL_STORE", expectedCash: summary.expectedCash, supplierCashPaid: summary.supplierCashPaid, countedCash: counted, handedOver, keptCash, difference }),
    },
  });

  return NextResponse.json({
    closing: {
      id: closing.id,
      operator: user.name || user.username,
      periodStart: closing.periodStart,
      closedAt: closing.closedAt,
      openingCash: summary.openingCash,
      cashCollected: summary.cashCollected,
      cashRefunds: summary.cashRefunds,
      supplierPaid: summary.supplierPaid,
      supplierCashBack: summary.supplierCashBack,
      nonCashCollected: summary.nonCashCollected,
      expectedCash: summary.expectedCash,
      countedCash: counted,
      handedOver,
      keptCash,
      difference,
      note: closing.note,
    },
  }, { status: 201 });
}
