import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { readStockAction } from "../../../../../lib/inventory-stock";
import { LabStockError } from "../../../../../lib/lab-inventory";

// Takes stock off by hand: broken, expired, or used outside a test (a repeat, a machine calibration).
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB"]);
  if (denied) return denied;
  const id = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  const parsed = readStockAction(body);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Valid inventory item is required." }, { status: 400 });
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (!note || note.length > 255) return NextResponse.json({ error: "Enter the reason (at most 255 characters)." }, { status: 400 });

  try {
    const item = await db.$transaction(async (transaction) => {
      const current = await transaction.labInventoryItem.findUnique({ where: { id } });
      if (!current) throw new LabStockError("Inventory item not found.");
      // The check is part of the UPDATE, so two people can never take more than is there.
      const used = await transaction.labInventoryItem.updateMany({ where: { id, quantity: { gte: parsed.quantity } }, data: { quantity: { decrement: parsed.quantity } } });
      if (used.count !== 1) throw new LabStockError(`Only ${Math.max(0, Number(current.quantity))} ${current.unit} of ${current.name} in stock.`);
      await transaction.labInventoryMovement.create({ data: { itemId: id, type: "USED", quantity: -parsed.quantity, note, userId: user.id } });
      await transaction.auditLog.create({ data: { action: "UPDATE", entity: "LabInventoryItem", entityId: String(id), userId: user.id, reason: note, afterJson: JSON.stringify({ used: parsed.quantity }) } });
      return transaction.labInventoryItem.findUniqueOrThrow({ where: { id } });
    });
    return NextResponse.json({ item: { id: item.id, name: item.name, unit: item.unit, quantity: Number(item.quantity) } });
  } catch (error) {
    if (error instanceof LabStockError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
