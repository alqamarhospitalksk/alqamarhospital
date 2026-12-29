import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { handoverScope } from "../../../../lib/store-wallet";

// The cash handed over to the signed-in role, newest first: the front desk's to management, the medical store's to the
// Store Admin (or to management while there is no Store Admin; lib/store-wallet.ts handoverScope). `?status=PENDING` shows only
// what has not been confirmed yet.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "STORE_ADMIN"]);
  if (denied) return denied;

  const status = new URL(request.url).searchParams.get("status");
  const scope = await handoverScope(user.role);
  const rows = await db.operatorDayClosing.findMany({
    where: { AND: [scope, status === "PENDING" || status === "RECEIVED" ? { status } : {}] },
    orderBy: { id: "desc" },
    take: 300,
    include: { operator: { select: { name: true, username: true, role: true } }, receivedBy: { select: { name: true, username: true } } },
  });
  const pending = await db.operatorDayClosing.aggregate({ where: { AND: [scope, { status: "PENDING" }] }, _count: { _all: true }, _sum: { countedCash: true, keptCash: true } });

  return NextResponse.json({
    // STORE: the viewer only receives the store's cash. (Store cash always goes into the store wallet.)
    wallet: user.role === "STORE_ADMIN" ? "STORE" : "ADMIN",
    pendingCount: pending._count._all,
    // Cash still to come to management: what was counted, less what the operators kept in their drawers.
    pendingCash: Number(pending._sum.countedCash ?? 0) - Number(pending._sum.keptCash ?? 0),
    handovers: rows.map((row) => ({
      id: row.id,
      operator: row.operator.name || row.operator.username,
      // Which counter: the closer's role (a store login closes the store drawer, lib/store-drawer.ts).
      counter: row.operator.role === "MEDICAL_STORE" ? "STORE" : "FRONT_DESK",
      periodStart: row.periodStart,
      closedAt: row.closedAt,
      cashCollected: Number(row.cashCollected),
      cashRefunds: Number(row.cashRefunds),
      doctorPayouts: Number(row.doctorPayouts),
      supplierCashPaid: Number(row.supplierCashPaid),
      nonCashCollected: Number(row.nonCashCollected),
      expectedCash: Number(row.expectedCash),
      countedCash: Number(row.countedCash),
      keptCash: Number(row.keptCash),
      handedOver: Number(row.countedCash) - Number(row.keptCash),
      difference: Number(row.difference),
      note: row.note,
      status: row.status,
      receivedBy: row.receivedBy ? row.receivedBy.name || row.receivedBy.username : null,
      receivedAt: row.receivedAt,
      receivedAmount: row.receivedAmount === null ? null : Number(row.receivedAmount),
      receivedNote: row.receivedNote,
    })),
  });
}
