import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { hasAtMostTwoDecimals, hundredths } from "../../../../../lib/inventory";
import { returnToWallet } from "../../../../../lib/inventory-wallet";
import { LabStockError } from "../../../../../lib/lab-inventory";

// Finishes a supply that is waiting:
//  - RECEIVE (lab): confirms the quantity that arrived, which joins the lab's stock. Fewer than were sent needs a note.
//  - CANCEL (management): it was a mistake or never delivered. Nothing joins the stock and the cost goes back to the wallet.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const action = body?.action === "CANCEL" ? "CANCEL" : body?.action === "RECEIVE" ? "RECEIVE" : null;
  if (!action) return NextResponse.json({ error: "Choose to receive or cancel this supply." }, { status: 400 });
  const denied = roleError(user, action === "RECEIVE" ? ["LAB"] : ["MANAGEMENT"]);
  if (denied) return denied;
  const id = Number((await context.params).id);
  const note = typeof body?.note === "string" ? body.note.trim() || null : null;
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Valid supply is required." }, { status: 400 });
  if ((note ?? "").length > 255) return NextResponse.json({ error: "The note can be at most 255 characters." }, { status: 400 });
  if (action === "CANCEL" && !note) return NextResponse.json({ error: "Enter why this supply is cancelled." }, { status: 400 });

  try {
    const result = await db.$transaction(async (transaction) => {
      const supply = await transaction.labInventorySupply.findUnique({ where: { id }, include: { item: true } });
      if (!supply) throw new LabStockError("Supply not found.");
      const sent = Number(supply.quantity);
      const received = body?.quantity === undefined || body.quantity === "" ? sent : Number(body.quantity);
      if (action === "RECEIVE") {
        if (!hasAtMostTwoDecimals(received) || received <= 0) throw new LabStockError("Enter the quantity you received (more than 0).");
        if (received > sent) throw new LabStockError(`Only ${sent} ${supply.item.unit} were sent. If more arrived, ask management to send the rest as another supply.`);
        if (received < sent && !note) throw new LabStockError("You received less than was sent. Write a note saying why.");
      }
      // Only a waiting supply can be finished, and only once, even if two people press at the same moment.
      const closed = await transaction.labInventorySupply.updateMany({
        where: { id, status: "PENDING" },
        data: { status: action === "RECEIVE" ? "RECEIVED" : "CANCELLED", receivedQuantity: action === "RECEIVE" ? received : null, closeNote: note, closedById: user.id, closedAt: new Date() },
      });
      if (closed.count !== 1) throw new LabStockError("This supply was already received or cancelled. Refresh the page.");
      if (action === "RECEIVE") {
        await transaction.labInventoryItem.update({ where: { id: supply.itemId }, data: { quantity: { increment: received } } });
        await transaction.labInventoryMovement.create({ data: { itemId: supply.itemId, type: "RECEIVED", quantity: received, note: note ?? `Supply #${id}`, userId: user.id } });
      } else {
        await returnToWallet(transaction, hundredths(supply.cost), `Lab supply #${id} cancelled: ${supply.item.name}. ${note}`, user.id);
      }
      await transaction.auditLog.create({
        data: { action: action === "RECEIVE" ? "UPDATE" : "CANCEL", entity: "LabInventorySupply", entityId: String(id), userId: user.id, reason: note, afterJson: JSON.stringify({ status: action === "RECEIVE" ? "RECEIVED" : "CANCELLED", item: supply.item.name, sent, ...(action === "RECEIVE" ? { received } : {}) }) },
      });
      return { item: supply.item.name, unit: supply.item.unit, received };
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof LabStockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
