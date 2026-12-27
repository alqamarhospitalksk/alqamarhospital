import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { readLabItem } from "../../../../lib/lab-inventory";
import { LAB_INVENTORY_TYPES } from "../../../../lib/lab-inventory-types";

const types = LAB_INVENTORY_TYPES.map(([key]) => key);

// Edits an item's details, or switches it off and on ({ active }). The quantity is never set here.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB"]);
  if (denied) return denied;
  const id = Number((await context.params).id);
  const body = await request.json().catch(() => null);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Valid inventory item is required." }, { status: 400 });

  let data: Partial<{ name: string; type: string; unit: string; usage: string | null; lowStockAt: number; active: boolean }>;
  if (typeof body?.active === "boolean") {
    data = { active: body.active };
  } else {
    const parsed = readLabItem(body, types);
    if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
    data = parsed.values;
  }
  const existing = await db.labInventoryItem.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Inventory item not found." }, { status: 404 });
  try {
    const item = await db.labInventoryItem.update({ where: { id }, data });
    await db.auditLog.create({
      data: {
        action: "UPDATE",
        entity: "LabInventoryItem",
        entityId: String(id),
        userId: user.id,
        beforeJson: JSON.stringify({ name: existing.name, type: existing.type, unit: existing.unit, usage: existing.usage, lowStockAt: existing.lowStockAt.toString(), active: existing.active }),
        afterJson: JSON.stringify(data),
      },
    });
    return NextResponse.json({ item: { id: item.id, name: item.name, active: item.active } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "A lab inventory item with this name already exists." }, { status: 409 });
    throw error;
  }
}
