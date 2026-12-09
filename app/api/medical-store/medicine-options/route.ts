import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { customMedicineOptions, normaliseOptionName, optionNameError, type MedicineOptionKind } from "../../../../lib/medicine-options";

function canAccess(role: string) {
  return role === "MEDICAL_STORE" || role === "MANAGEMENT";
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccess(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  return NextResponse.json(await customMedicineOptions());
}

// "Add new category" / "Add new unit" in the Medicine Catalog: saves it for everyone and returns the stored name.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canAccess(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const body = await request.json().catch(() => null);
  const kind: MedicineOptionKind | null = body?.kind === "CATEGORY" || body?.kind === "UNIT" ? body.kind : null;
  if (!kind) return NextResponse.json({ error: "Choose whether to add a category or a unit." }, { status: 400 });
  const rawName = typeof body?.name === "string" ? body.name : "";
  const name = normaliseOptionName(rawName);

  const existing = await customMedicineOptions();
  const problem = optionNameError(kind, rawName, name, kind === "CATEGORY" ? existing.categories : existing.units);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  // The unique index settles two people adding the same name at once.
  const created = await db.medicineOption.create({ data: { kind, name, createdById: user.id } }).catch(() => null);
  if (!created) return NextResponse.json({ error: `This ${kind === "CATEGORY" ? "category" : "unit"} already exists.` }, { status: 400 });

  await db.auditLog.create({ data: { action: "CREATE", entity: "MedicineOption", entityId: String(created.id), userId: user.id, afterJson: JSON.stringify({ kind, name }) } });
  return NextResponse.json({ kind, name }, { status: 201 });
}
