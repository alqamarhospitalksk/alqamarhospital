import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";

// Management confirms it received the cash an operator handed over. The amount it actually received is
// recorded next to what the operator counted, and a difference needs a note.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const { id } = await context.params;
  const closingId = Number(id);
  if (!Number.isInteger(closingId)) return NextResponse.json({ error: "Valid handover ID is required." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const received = Math.round(Number(body?.receivedAmount) * 100) / 100;
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (body?.receivedAmount === "" || body?.receivedAmount === null || body?.receivedAmount === undefined || !Number.isFinite(received) || received < 0) {
    return NextResponse.json({ error: "Enter the cash you received (0 if none)." }, { status: 400 });
  }
  if (note.length > 500) return NextResponse.json({ error: "The note can be at most 500 characters." }, { status: 400 });

  const closing = await db.operatorDayClosing.findUnique({ where: { id: closingId } });
  if (!closing) return NextResponse.json({ error: "Handover not found." }, { status: 404 });
  // The operator counted countedCash but kept keptCash in the drawer, so management should receive the rest.
  const handedOver = Math.round((Number(closing.countedCash) - Number(closing.keptCash)) * 100) / 100;
  if (Math.abs(received - handedOver) > 0.005 && !note) {
    return NextResponse.json({ error: `The operator handed over PKR ${handedOver.toLocaleString("en-PK")}. Write a note explaining why you received a different amount.` }, { status: 400 });
  }

  // The status is part of the condition: two people cannot both confirm the same handover.
  const updated = await db.operatorDayClosing.updateMany({
    where: { id: closingId, status: "PENDING" },
    data: { status: "RECEIVED", receivedById: user.id, receivedAt: new Date(), receivedAmount: received, receivedNote: note || null },
  });
  if (updated.count !== 1) return NextResponse.json({ error: "This handover was already confirmed." }, { status: 409 });
  await db.auditLog.create({ data: { action: "UPDATE", entity: "OperatorDayClosing", entityId: String(closingId), userId: user.id, afterJson: JSON.stringify({ status: "RECEIVED", receivedAmount: received, handedOver }) } });

  return NextResponse.json({ success: true });
}
