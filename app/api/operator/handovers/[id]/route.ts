import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { canReceiveHandover } from "../../../../../lib/store-wallet";

// Management (or the Store Admin, for the store's handovers) confirms it received the cash an operator handed over. The amount is fixed: what was handed over
// (countedCash - keptCash) is recorded as received, whatever the screen sends, so the admin wallet can never be
// credited more or less than left the closer's drawer. If the cash does not match, management cancels the
// handover instead (./cancel), which puts the amount back in the closer's drawer.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "STORE_ADMIN"]);
  if (denied) return denied;

  const { id } = await context.params;
  const closingId = Number(id);
  if (!Number.isInteger(closingId)) return NextResponse.json({ error: "Valid handover ID is required." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (note.length > 500) return NextResponse.json({ error: "The note can be at most 500 characters." }, { status: 400 });

  const closing = await db.operatorDayClosing.findUnique({ where: { id: closingId }, include: { operator: { select: { role: true } } } });
  if (!closing) return NextResponse.json({ error: "Handover not found." }, { status: 404 });
  if (!(await canReceiveHandover(user.role, closing.operator.role))) {
    return NextResponse.json({ error: closing.operator.role === "MEDICAL_STORE" ? "This store handover is received by the store admin." : "This handover is received by management." }, { status: 403 });
  }
  // The operator counted countedCash but kept keptCash in the drawer, so management should receive the rest.
  const handedOver = Math.round((Number(closing.countedCash) - Number(closing.keptCash)) * 100) / 100;
  const received = handedOver;

  // The status is part of the condition: two people cannot both confirm the same handover.
  const updated = await db.operatorDayClosing.updateMany({
    where: { id: closingId, status: "PENDING" },
    data: { status: "RECEIVED", receivedById: user.id, receivedAt: new Date(), receivedAmount: received, receivedNote: note || null },
  });
  if (updated.count !== 1) return NextResponse.json({ error: "This handover was already received or cancelled." }, { status: 409 });
  await db.auditLog.create({ data: { action: "UPDATE", entity: "OperatorDayClosing", entityId: String(closingId), userId: user.id, afterJson: JSON.stringify({ status: "RECEIVED", receivedAmount: received, handedOver }) } });

  return NextResponse.json({ success: true });
}
