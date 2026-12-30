import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { storeDrawerSummary } from "../../../../lib/store-drawer";
import { storeHandoverReceiver } from "../../../../lib/store-wallet";
import { STORE_SALES_SECTION } from "../../../../lib/store-sale-approvals";
import { closingHistoryRow, readHandoverForm } from "../../../../lib/drawer-closing";

// The store counter's end of duty, the same as the front desk's: each store login hands the cash in their drawer
// (since their own last closing) to the Store Admin (management while there is none), keeping some as change if they like, never more than their cash
// in hand. The receiver confirms it on the Cash received page (/handovers), and only then does it go into the store
// wallet, whoever received it. The closing
// is an OperatorDayClosing row like the front desk's, with the suppliers paid in supplierCashPaid.
// Nothing here is income or expense: the sales and supplier payments are already recorded.

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE"]);
  if (denied) return denied;

  const drawer = await storeDrawerSummary(user.id);
  const [closings, supplierPayments, legacy, handoverTo] = await Promise.all([
    db.operatorDayClosing.findMany({ where: { operatorId: user.id }, orderBy: { closedAt: "desc" }, take: 30, include: { receivedBy: { select: { name: true, username: true, role: true } } } }),
    // Every supplier this login paid in the current period; only the cash ones came out of the drawer.
    db.supplierPayment.findMany({
      where: { createdById: user.id, createdAt: { gt: drawer.since, lte: drawer.until } },
      orderBy: { id: "asc" },
      include: { supplier: { select: { name: true } } },
    }),
    // Day closings from before the store handed cash to management (read only, for the record).
    db.medicineDayClosing.findMany({ orderBy: { closingDate: "desc" }, take: 30, include: { closedBy: { select: { username: true } } } }),
    storeHandoverReceiver(),
  ]);

  return NextResponse.json({
    drawer,
    handoverTo,
    supplierPayments: supplierPayments.map((p) => ({ id: p.id, supplierName: p.supplier.name, amount: Number(p.amount), method: p.method, note: p.note, createdAt: p.createdAt })),
    // With every figure of the slip, so a lost handover slip can be printed again.
    closings: closings.map((row) => ({ ...closingHistoryRow(row), operator: user.name || user.username, handoverTo: row.receivedBy ? (row.receivedBy.role === "STORE_ADMIN" ? "STORE_ADMIN" : "MANAGEMENT") : handoverTo })),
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

  // A return or edit still waiting would take its cash out of the next period, after this cash was handed over.
  const waiting = await db.approvalRequest.findMany({ where: { section: STORE_SALES_SECTION, status: "PENDING", requestedById: user.id }, select: { entityLabel: true }, take: 5 });
  if (waiting.length > 0) {
    return NextResponse.json({ error: `You have returns or edits waiting for the Store Admin (${waiting.map((w) => w.entityLabel).join(", ")}). Close your day after they are decided, or withdraw them.` }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  // Worked out here at the moment of closing, never trusted from the screen.
  const summary = await storeDrawerSummary(user.id);
  const form = readHandoverForm(body, summary.expectedCash);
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
      handoverTo: await storeHandoverReceiver(),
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
