import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { drawerSummary } from "../../../../lib/operator-drawer";
import { readHandoverForm } from "../../../../lib/drawer-closing";

// End of the operator's duty: cash in hand is handed to management, except what the operator keeps as change for
// the next shift (that becomes their opening cash). The hand-over is refused above the cash in hand. Money already
// recorded as income and doctor payouts is not touched; this only records who holds the cash (see lib/operator-drawer.ts).

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  // The figures are worked out here at the moment of closing, never trusted from the screen.
  const summary = await drawerSummary(user.id);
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
      doctorPayouts: summary.doctorPayouts,
      nonCashCollected: summary.nonCashCollected,
      expectedCash: summary.expectedCash,
      countedCash: counted,
      difference,
      keptCash,
      note: note || null,
    },
  });
  await db.auditLog.create({ data: { action: "CREATE", entity: "OperatorDayClosing", entityId: String(closing.id), userId: user.id, afterJson: JSON.stringify({ expectedCash: summary.expectedCash, countedCash: counted, handedOver, keptCash, difference }) } });

  return NextResponse.json({
    closing: {
      id: closing.id,
      operator: user.name || user.username,
      periodStart: closing.periodStart,
      closedAt: closing.closedAt,
      openingCash: summary.openingCash,
      cashCollected: summary.cashCollected,
      cashRefunds: summary.cashRefunds,
      doctorPayouts: summary.doctorPayouts,
      nonCashCollected: summary.nonCashCollected,
      expectedCash: summary.expectedCash,
      countedCash: counted,
      handedOver,
      keptCash,
      difference,
      note: closing.note,
      status: closing.status,
    },
  }, { status: 201 });
}
