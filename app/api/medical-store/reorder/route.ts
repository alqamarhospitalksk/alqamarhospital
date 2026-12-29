import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { canUseStore } from "../../../../lib/roles";
import { reorderRows } from "../../../../lib/medicine-reorder";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canUseStore(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const rows = await reorderRows();

  return NextResponse.json({ items: rows });
}
