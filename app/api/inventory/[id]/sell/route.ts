import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { fromHundredths, hasAtMostTwoDecimals, hundredths, isConsumableKind } from "../../../../../lib/inventory";
import { StockError, readStockAction, takeFromStock } from "../../../../../lib/inventory-stock";
import { receiveIntoWallet } from "../../../../../lib/inventory-wallet";

// Sells units (usable or faulty). The proceeds go into the admin wallet and, as a negative INVENTORY_SALE expense,
// back into the hospital's net profit (lib/inventory-wallet.ts).
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const itemId = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  const parsed = readStockAction(body);
  const amount = Number(body?.amount);
  const buyer = typeof body?.buyer === "string" ? body.buyer.trim() : "";
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!Number.isInteger(itemId)) return NextResponse.json({ error: "Valid inventory item is required." }, { status: 400 });
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (!hasAtMostTwoDecimals(amount) || amount <= 0) return NextResponse.json({ error: "Enter the amount received for the sale (more than 0). To give an item away, dispose it instead." }, { status: 400 });
  if (buyer.length > 120 || note.length > 300) return NextResponse.json({ error: "The buyer can be at most 120 characters and the note 300." }, { status: 400 });

  try {
    const result = await db.$transaction(async (transaction) => {
      const item = await transaction.inventoryItem.findUnique({ where: { id: itemId } });
      if (item && isConsumableKind(item.kind)) throw new StockError(`${item.name} is a consumable item. Use Consume for it.`);
      const taken = await takeFromStock(transaction, itemId, parsed.bucket, parsed.quantity);
      const detail = `${parsed.quantity} ${taken.unit} (${parsed.bucket === "FAULTY" ? "faulty" : "good"})${buyer ? ` to ${buyer}` : ""}${note ? `. ${note}` : ""}`;
      await transaction.inventoryTransaction.create({ data: { inventoryItemId: itemId, userId: user.id, type: "SELL", quantity: parsed.quantity, amount, reason: detail } });
      await receiveIntoWallet(transaction, hundredths(amount), `Sold ${taken.name}: ${detail}`, user.id);
      return transaction.inventoryItem.findUniqueOrThrow({ where: { id: taken.id } });
    });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "InventoryItem", entityId: String(itemId), userId: user.id, reason: note || null, afterJson: JSON.stringify({ sold: parsed.quantity, from: parsed.bucket, amount: fromHundredths(hundredths(amount)), buyer }) } });
    return NextResponse.json({ item: { id: result.id, name: result.name, unit: result.unit, quantity: result.quantity.toString(), faultyQuantity: result.faultyQuantity.toString() }, amount });
  } catch (error) {
    if (error instanceof StockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
