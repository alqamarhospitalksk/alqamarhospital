import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { drawerSummary } from "../../../../lib/operator-drawer";

// End of the operator's duty: the cash counted in the drawer is handed to management. Money already recorded
// as income and doctor payouts is not touched; this only records who holds the cash (see lib/operator-drawer.ts).

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const counted = Math.round(Number(body?.countedCash) * 100) / 100;
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (body?.countedCash === "" || body?.countedCash === null || body?.countedCash === undefined || !Number.isFinite(counted) || counted < 0) {
    return NextResponse.json({ error: "Enter the cash you counted in the drawer (0 if there is none)." }, { status: 400 });
  }
  if (note.length > 500) return NextResponse.json({ error: "The note can be at most 500 characters." }, { status: 400 });

  // The figures are worked out here at the moment of closing, never trusted from the screen.
  const summary = await drawerSummary(user.id);
  const difference = Math.round((counted - summary.expectedCash) * 100) / 100;
  if (Math.abs(difference) > 0.005 && !note) {
    return NextResponse.json({ error: `The counted cash differs from the expected PKR ${summary.expectedCash.toLocaleString("en-PK")} by PKR ${difference.toLocaleString("en-PK")}. Write a note explaining the difference.` }, { status: 400 });
  }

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
      note: note || null,
    },
  });
  await db.auditLog.create({ data: { action: "CREATE", entity: "OperatorDayClosing", entityId: String(closing.id), userId: user.id, afterJson: JSON.stringify({ expectedCash: summary.expectedCash, countedCash: counted, difference }) } });

  return NextResponse.json({
    closing: {
      id: closing.id,
      operator: user.name || user.username,
      periodStart: closing.periodStart,
      closedAt: closing.closedAt,
      cashCollected: summary.cashCollected,
      cashRefunds: summary.cashRefunds,
      doctorPayouts: summary.doctorPayouts,
      nonCashCollected: summary.nonCashCollected,
      expectedCash: summary.expectedCash,
      countedCash: counted,
      difference,
      note: closing.note,
      status: closing.status,
    },
  }, { status: 201 });
}
