import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth";
import { roleError } from "../../../../../../lib/roles";
import { db } from "../../../../../../lib/db";
import { canReceiveHandover } from "../../../../../../lib/store-wallet";

// Management (or the Store Admin, for the store's) cancels a handover it has not received (front desk or medical store). The closing stays on record as
// CANCELLED and the drawer skips it (lib/operator-drawer.ts drawerOpening), so the closer's period goes on from
// where it began and all the cash that closing handed over and kept is in their hand again.
// Only the closer's latest closing can be cancelled: a later closing already started its period from this one, so
// cancelling an earlier one would not bring the money back.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "STORE_ADMIN"]);
  if (denied) return denied;

  const { id } = await context.params;
  const closingId = Number(id);
  if (!Number.isInteger(closingId)) return NextResponse.json({ error: "Valid handover ID is required." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!reason) return NextResponse.json({ error: "Write the reason for cancelling this handover." }, { status: 400 });
  if (reason.length > 500) return NextResponse.json({ error: "The reason can be at most 500 characters." }, { status: 400 });

  const closing = await db.operatorDayClosing.findUnique({ where: { id: closingId }, include: { operator: { select: { name: true, username: true, role: true } } } });
  if (!closing) return NextResponse.json({ error: "Handover not found." }, { status: 404 });
  if (!(await canReceiveHandover(user.role, closing.operator.role))) {
    return NextResponse.json({ error: closing.operator.role === "MEDICAL_STORE" ? "This store handover is received by the store admin." : "This handover is received by management." }, { status: 403 });
  }
  if (closing.status !== "PENDING") return NextResponse.json({ error: "Only a handover that has not been received can be cancelled." }, { status: 409 });

  const later = await db.operatorDayClosing.findFirst({
    where: { operatorId: closing.operatorId, status: { not: "CANCELLED" }, closedAt: { gt: closing.closedAt } },
    orderBy: { closedAt: "asc" },
    select: { id: true },
  });
  if (later) {
    const who = closing.operator.name || closing.operator.username;
    return NextResponse.json({ error: `${who} closed again after this (handover #${later.id}). Only their latest handover can be cancelled; cancel #${later.id} first.` }, { status: 409 });
  }

  // The status is part of the condition: it cannot be cancelled while someone else is receiving it.
  const updated = await db.operatorDayClosing.updateMany({
    where: { id: closingId, status: "PENDING" },
    data: { status: "CANCELLED", receivedById: user.id, receivedAt: new Date(), receivedAmount: null, receivedNote: reason },
  });
  if (updated.count !== 1) return NextResponse.json({ error: "This handover was already received or cancelled." }, { status: 409 });

  const handedOver = Math.round((Number(closing.countedCash) - Number(closing.keptCash)) * 100) / 100;
  await db.auditLog.create({
    data: {
      action: "UPDATE",
      entity: "OperatorDayClosing",
      entityId: String(closingId),
      userId: user.id,
      beforeJson: JSON.stringify({ status: "PENDING" }),
      afterJson: JSON.stringify({ status: "CANCELLED", handedOver, keptCash: Number(closing.keptCash) }),
      reason,
    },
  });

  return NextResponse.json({ success: true, returnedToDrawer: Math.round(Number(closing.countedCash) * 100) / 100 });
}
