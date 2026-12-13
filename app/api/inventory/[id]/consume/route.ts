import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { isConsumableKind } from "../../../../../lib/inventory";
import { StockError, readStockAction } from "../../../../../lib/inventory-stock";

// Consumes units of a consumable item (used up in the hospital): they leave the usable stock. No money moves, because
// the purchase was already booked as an expense when the item was bought.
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
  if (reason.length > 400) return NextResponse.json({ error: "The reason can be at most 400 characters." }, { status: 400 });

  try {
    const item = await db.$transaction(async (transaction) => {
      const current = await transaction.inventoryItem.findUnique({ where: { id: itemId } });
      if (!current || !current.active) throw new StockError("Inventory item not found.");
      if (!isConsumableKind(current.kind)) throw new StockError(`${current.name} is not a consumable item. Use Faulty, Sell or Dispose for it.`);
      // The quantity check is part of the UPDATE, so two people consuming at once can never take more than is there.
      const used = await transaction.inventoryItem.updateMany({ where: { id: itemId, quantity: { gte: parsed.quantity } }, data: { quantity: { decrement: parsed.quantity } } });
      if (used.count !== 1) throw new StockError(`Only ${Number(current.quantity)} ${current.unit} of ${current.name} left.`);
      await transaction.inventoryTransaction.create({ data: { inventoryItemId: itemId, userId: user.id, type: "CONSUME", quantity: parsed.quantity, reason: reason || "Consumed" } });
      return transaction.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
    });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "InventoryItem", entityId: String(itemId), userId: user.id, reason: reason || null, afterJson: JSON.stringify({ consumed: parsed.quantity }) } });
    return NextResponse.json({ item: { id: item.id, name: item.name, unit: item.unit, quantity: item.quantity.toString(), faultyQuantity: item.faultyQuantity.toString() } });
  } catch (error) {
    if (error instanceof StockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
