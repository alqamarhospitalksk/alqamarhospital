import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { adminWallet } from "../../../lib/admin-wallet";
import { INVENTORY_KINDS, INVENTORY_TYPES, fromHundredths, hasAtMostTwoDecimals, hundredths } from "../../../lib/inventory";
import { WalletShortError, assertWalletCovers, spendFromWallet } from "../../../lib/inventory-wallet";

const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const categories = INVENTORY_TYPES.map(([key]) => key);
const kinds = INVENTORY_KINDS.map(([key]) => key);

const serializeItem = (item: { quantity: { toString(): string }; lowStockAt: { toString(): string }; unitPrice: { toString(): string }; faultyQuantity: { toString(): string } } & Record<string, unknown>) => ({
  ...item,
  quantity: item.quantity.toString(),
  faultyQuantity: item.faultyQuantity.toString(),
  lowStockAt: item.lowStockAt.toString(),
  unitPrice: item.unitPrice.toString(),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const [items, wallet, activity] = await Promise.all([
    db.inventoryItem.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    adminWallet(),
    db.inventoryTransaction.findMany({ orderBy: { id: "desc" }, take: 50, include: { inventoryItem: { select: { name: true, unit: true } }, user: { select: { name: true, username: true } } } }),
  ]);
  return NextResponse.json({
    items: items.map(serializeItem),
    walletBalance: wallet.balance,
    activity: activity.map((row) => ({
      id: row.id,
      type: row.type,
      item: row.inventoryItem.name,
      unit: row.inventoryItem.unit,
      quantity: Number(row.quantity),
      amount: Number(row.amount),
      reason: row.reason,
      by: row.user.name || row.user.username,
      createdAt: row.createdAt,
    })),
  });
}

// Adding an item is buying it: the cost (quantity x unit price) comes out of the admin wallet.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const name = text(body?.name);
  const category = text(body?.category).toUpperCase();
  const unit = text(body?.unit);
  const kind = text(body?.kind).toUpperCase() || "NON_CONSUMABLE";
  const quantity = Number(body?.quantity ?? 0);
  const lowStockAt = Number(body?.lowStockAt ?? 0);
  const unitPrice = Number(body?.unitPrice ?? 0);
  if (!name || !categories.includes(category) || !kinds.includes(kind) || !unit || ![quantity, lowStockAt, unitPrice].every((value) => hasAtMostTwoDecimals(value) && value >= 0)) {
    return NextResponse.json({ error: "Enter valid inventory details." }, { status: 400 });
  }
  if (name.length > 150 || unit.length > 30) return NextResponse.json({ error: "The name can be at most 150 characters and the unit 30." }, { status: 400 });
  const costPaisa = Math.round(hundredths(quantity) * unitPrice);

  try {
    const item = await db.$transaction(async (transaction) => {
      await assertWalletCovers(transaction, costPaisa);
      const created = await transaction.inventoryItem.create({ data: { name, category, kind, unit, quantity, lowStockAt, unitPrice } });
      if (quantity > 0) {
        await transaction.inventoryTransaction.create({ data: { inventoryItemId: created.id, userId: user.id, type: "RESTOCK", quantity, amount: fromHundredths(costPaisa), reason: "Initial stock" } });
        await spendFromWallet(transaction, costPaisa, `Opening stock: ${name} — ${quantity} ${unit} @ PKR ${unitPrice}/${unit}`, user.id);
      }
      return created;
    });
    await db.auditLog.create({ data: { action: "CREATE", entity: "InventoryItem", entityId: String(item.id), userId: user.id, afterJson: JSON.stringify({ name, category, kind, quantity, cost: fromHundredths(costPaisa) }) } });
    return NextResponse.json({ item: serializeItem(item) }, { status: 201 });
  } catch (error) {
    if (error instanceof WalletShortError) return NextResponse.json({ error: error.message }, { status: 400 });
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "An inventory item with this name and type already exists." }, { status: 409 });
    throw error;
  }
}
