import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { fromHundredths, hasAtMostTwoDecimals, hundredths } from "../../../../lib/inventory";
import { WalletShortError, assertWalletCovers, spendFromWallet } from "../../../../lib/inventory-wallet";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

// Edits an item and/or restocks it. A restock is a purchase: its cost comes out of the admin wallet.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const itemId = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  const restock = Number(body?.restock ?? 0);
  const name = body?.name === undefined ? undefined : text(body.name);
  const unit = body?.unit === undefined ? undefined : text(body.unit);
  const lowStockAt = body?.lowStockAt === undefined ? undefined : Number(body.lowStockAt);
  const unitPrice = body?.unitPrice === undefined ? undefined : Number(body.unitPrice);
  const costPaid = body?.costPaid === undefined || body?.costPaid === "" ? undefined : Number(body.costPaid);
  if (!Number.isInteger(itemId) || !hasAtMostTwoDecimals(restock) || restock < 0 || (name !== undefined && !name) || (unit !== undefined && !unit) || [lowStockAt, unitPrice, costPaid].some((value) => value !== undefined && (!hasAtMostTwoDecimals(value) || value < 0))) {
    return NextResponse.json({ error: "Enter valid inventory details." }, { status: 400 });
  }

  try {
    const item = await db.$transaction(async (transaction) => {
      const current = await transaction.inventoryItem.findUnique({ where: { id: itemId } });
      if (!current) throw new RangeError("Inventory item not found.");
      const referencePrice = unitPrice ?? Number(current.unitPrice);
      const costPaisa = restock > 0 ? (costPaid !== undefined ? hundredths(costPaid) : Math.round(hundredths(restock) * referencePrice)) : 0;
      await assertWalletCovers(transaction, costPaisa);
      const updated = await transaction.inventoryItem.update({ where: { id: itemId }, data: { ...(name === undefined ? {} : { name }), ...(unit === undefined ? {} : { unit }), ...(lowStockAt === undefined ? {} : { lowStockAt }), ...(unitPrice === undefined ? {} : { unitPrice }), ...(restock > 0 ? { quantity: { increment: restock } } : {}) } });
      if (restock > 0) {
        const reason = text(body?.reason) || "Manual restock";
        await transaction.inventoryTransaction.create({ data: { inventoryItemId: itemId, userId: user.id, type: "RESTOCK", quantity: restock, amount: fromHundredths(costPaisa), reason } });
        await spendFromWallet(transaction, costPaisa, `Restock: ${updated.name} — ${restock} ${updated.unit}. ${reason}`, user.id);
      }
      return updated;
    });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "InventoryItem", entityId: String(item.id), userId: user.id, reason: text(body?.reason) || null, afterJson: JSON.stringify({ quantity: item.quantity.toString(), restock }) } });
    return NextResponse.json({ item: { ...item, quantity: item.quantity.toString(), faultyQuantity: item.faultyQuantity.toString(), lowStockAt: item.lowStockAt.toString(), unitPrice: item.unitPrice.toString() } });
  } catch (error) {
    if (error instanceof WalletShortError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof RangeError) return NextResponse.json({ error: error.message }, { status: 404 });
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "An inventory item with this name and type already exists." }, { status: 409 });
    throw error;
  }
}
