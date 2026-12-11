import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";

// Adds a shareholder to the fixed-asset register. Their value comes from the assets they share in.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return NextResponse.json({ error: "Enter the shareholder's name." }, { status: 400 });
  if (name.length > 120) return NextResponse.json({ error: "The name can be at most 120 characters." }, { status: 400 });

  try {
    const holder = await db.shareholder.create({ data: { name, createdById: user.id } });
    await db.auditLog.create({ data: { action: "CREATE", entity: "Shareholder", entityId: String(holder.id), userId: user.id, afterJson: JSON.stringify({ name }) } });
    return NextResponse.json({ shareholder: { id: holder.id, name: holder.name } }, { status: 201 });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return NextResponse.json({ error: "A shareholder with this name already exists." }, { status: 409 });
    throw error;
  }
}
