import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { StockError, readStockAction, takeFromStock } from "../../../../../lib/inventory-stock";

// Disposes units: they are written off the stock (from the usable or the faulty units). No money moves, because the
// purchase was already booked as an expense when the item was bought.
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const itemId = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  const parsed = readStockAction(body);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (!Number.isInteger(itemId)) return NextResponse.json({ error: "Valid inventory item is required." }, { status: 400 });
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (!reason) return NextResponse.json({ error: "Write why the item is being disposed." }, { status: 400 });
  if (reason.length > 400) return NextResponse.json({ error: "The reason can be at most 400 characters." }, { status: 400 });

  try {
    const item = await db.$transaction(async (transaction) => {
      const taken = await takeFromStock(transaction, itemId, parsed.bucket, parsed.quantity);
      await transaction.inventoryTransaction.create({ data: { inventoryItemId: itemId, userId: user.id, type: "DISPOSE", quantity: parsed.quantity, reason: `${parsed.bucket === "FAULTY" ? "Faulty" : "Good"} stock: ${reason}` } });
      return transaction.inventoryItem.findUniqueOrThrow({ where: { id: taken.id } });
    });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "InventoryItem", entityId: String(itemId), userId: user.id, reason, afterJson: JSON.stringify({ disposed: parsed.quantity, from: parsed.bucket }) } });
    return NextResponse.json({ item: { id: item.id, name: item.name, unit: item.unit, quantity: item.quantity.toString(), faultyQuantity: item.faultyQuantity.toString() } });
  } catch (error) {
    if (error instanceof StockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
