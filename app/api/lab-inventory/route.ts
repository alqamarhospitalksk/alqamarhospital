import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { adminWallet } from "../../../lib/admin-wallet";
import { labInventoryOverview, readLabItem } from "../../../lib/lab-inventory";
import { LAB_INVENTORY_TYPES } from "../../../lib/lab-inventory-types";

const types = LAB_INVENTORY_TYPES.map(([key]) => key);

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB", "MANAGEMENT"]);
  if (denied) return denied;
  const isLab = user.role === "LAB";
  const [overview, wallet] = await Promise.all([labInventoryOverview(), isLab ? null : adminWallet()]);
  // What management paid, and the wallet, are not the lab's business.
  const supplies = isLab ? overview.supplies.map((supply) => ({ ...supply, cost: 0 })) : overview.supplies;
  return NextResponse.json({ ...overview, supplies, walletBalance: wallet?.balance ?? null });
}

// The lab adds an item it needs. It starts at 0: the quantity comes from what management sends and the lab confirms.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB"]);
  if (denied) return denied;
  const parsed = readLabItem(await request.json().catch(() => null), types);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const item = await db.labInventoryItem.create({ data: { ...parsed.values, createdById: user.id } });
    await db.auditLog.create({ data: { action: "CREATE", entity: "LabInventoryItem", entityId: String(item.id), userId: user.id, afterJson: JSON.stringify(parsed.values) } });
    return NextResponse.json({ item: { id: item.id, name: item.name } }, { status: 201 });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "A lab inventory item with this name already exists." }, { status: 409 });
    throw error;
  }
}
