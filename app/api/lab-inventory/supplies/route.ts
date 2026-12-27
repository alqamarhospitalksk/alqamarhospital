import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { fromHundredths, hasAtMostTwoDecimals, hundredths } from "../../../../lib/inventory";
import { WalletShortError, assertWalletCovers, spendFromWallet } from "../../../../lib/inventory-wallet";
import { LabStockError } from "../../../../lib/lab-inventory";

// Management buys an item for the lab: the cost leaves the admin wallet now (an INVENTORY expense, like the hospital's
// own inventory). The stock itself waits until the lab confirms it received it. Cost 0 = stock the lab already had.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const itemId = Number(body?.itemId);
  const quantity = Number(body?.quantity);
  const cost = Number(body?.cost || 0);
  const note = typeof body?.note === "string" ? body.note.trim() || null : null;
  if (!Number.isInteger(itemId)) return NextResponse.json({ error: "Select the lab inventory item." }, { status: 400 });
  if (!hasAtMostTwoDecimals(quantity) || quantity <= 0) return NextResponse.json({ error: "Enter the quantity bought (more than 0, at most 2 decimals)." }, { status: 400 });
  if (!hasAtMostTwoDecimals(cost) || cost < 0) return NextResponse.json({ error: "Enter the total cost paid (0 or more)." }, { status: 400 });
  if ((note ?? "").length > 255) return NextResponse.json({ error: "The note can be at most 255 characters." }, { status: 400 });
  const costPaisa = hundredths(cost);

  try {
    const supply = await db.$transaction(async (transaction) => {
      const item = await transaction.labInventoryItem.findUnique({ where: { id: itemId } });
      if (!item || !item.active) throw new LabStockError("That lab inventory item is not available.");
      await assertWalletCovers(transaction, costPaisa);
      const created = await transaction.labInventorySupply.create({ data: { itemId, quantity, cost: fromHundredths(costPaisa), note, sentById: user.id } });
      await spendFromWallet(transaction, costPaisa, `Lab inventory: ${item.name}, ${quantity} ${item.unit}${note ? `. ${note}` : ""} (lab supply #${created.id})`, user.id);
      await transaction.auditLog.create({ data: { action: "CREATE", entity: "LabInventorySupply", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ item: item.name, quantity, cost }) } });
      return created;
    });
    return NextResponse.json({ supply: { id: supply.id } }, { status: 201 });
  } catch (error) {
    if (error instanceof WalletShortError || error instanceof LabStockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
