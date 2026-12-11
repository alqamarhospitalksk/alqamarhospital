import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { drawerSummary } from "../../../../lib/operator-drawer";

// End of the operator's duty: the cash in the drawer is counted and handed to management, except what the operator
// keeps as change for the next shift (that becomes their opening cash). Money already recorded as income and
// doctor payouts is not touched; this only records who holds the cash (see lib/operator-drawer.ts).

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
  // Without an amount, everything counted is handed over (as before).
  const handedOver = body?.handedOver === undefined || body?.handedOver === "" || body?.handedOver === null ? counted : Math.round(Number(body.handedOver) * 100) / 100;
  if (!Number.isFinite(handedOver) || handedOver < 0) return NextResponse.json({ error: "Enter the cash you are handing over (0 if none)." }, { status: 400 });
  if (handedOver > counted + 0.005) return NextResponse.json({ error: "You cannot hand over more cash than you counted." }, { status: 400 });
  const keptCash = Math.round((counted - handedOver) * 100) / 100;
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
