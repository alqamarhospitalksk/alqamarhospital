import { parseTestInventory, testInventorySelect } from "../../../lib/lab-inventory";
import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { db } from "../../../lib/db";
import { parseParameters } from "../../../lib/lab-results";
import { serializeCatalogItem } from "../../../lib/lab-catalog";

const modules = ["LABORATORY", "ECO", "X-RAY", "ECG", "ULTRASOUND"];
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "LAB") return NextResponse.json({ error: "Lab access is required." }, { status: 403 });
  const [items, labInventory] = await Promise.all([
    db.diagnosticCatalogItem.findMany({
      orderBy: [{ module: "asc" }, { name: "asc" }],
      include: { parameters: { orderBy: { sortOrder: "asc" } }, labInventory: testInventorySelect },
    }),
    // What a test can be set to use up: the lab's active items (an inactive one stays on tests that already have it).
    db.labInventoryItem.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, unit: true, active: true } }),
  ]);
  return NextResponse.json({ items: items.map(serializeCatalogItem), labInventory });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (user.role !== "LAB") return NextResponse.json({ error: "Lab access is required." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const serviceModule = text(body?.module).toUpperCase();
  const name = text(body?.name);
  const price = Number(body?.price);
  const defaultRemarks = text(body?.defaultRemarks).slice(0, 500) || null;
  if (!modules.includes(serviceModule) || !name || !Number.isFinite(price) || price < 0) return NextResponse.json({ error: "Enter a valid module, test name, and price." }, { status: 400 });
  const parsed = body?.parameters === undefined ? { rows: [] } : parseParameters(body.parameters);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  // Only laboratory tests use lab inventory: the lab enters their results, which is when the stock goes down.
  const used = serviceModule === "LABORATORY" && body?.inventory !== undefined ? await parseTestInventory(body.inventory) : { rows: [] };
  if ("error" in used) return NextResponse.json({ error: used.error }, { status: 400 });
  try {
    const item = await db.diagnosticCatalogItem.create({
      data: {
        module: serviceModule,
        name,
        price,
        defaultRemarks,
        parameters: { create: parsed.rows.map((row, index) => ({ ...row, sortOrder: index })) },
        labInventory: { create: used.rows },
      },
      include: { parameters: { orderBy: { sortOrder: "asc" } }, labInventory: testInventorySelect },
    });
    await db.auditLog.create({ data: { action: "CREATE", entity: "DiagnosticCatalogItem", entityId: String(item.id), userId: user.id, afterJson: JSON.stringify({ module: serviceModule, name, price, templateRows: parsed.rows.length, inventory: used.rows }) } });
    return NextResponse.json({ item: serializeCatalogItem(item) }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "A test with this name already exists in the selected module." }, { status: 409 });
  }
}
