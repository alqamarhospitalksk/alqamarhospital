import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { reorderRows } from "../../../../lib/medicine-reorder";

function canAccess(role: string) {
  return role === "MEDICAL_STORE" || role === "MANAGEMENT";
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccess(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const rows = await reorderRows();

  return NextResponse.json({ items: rows });
}
