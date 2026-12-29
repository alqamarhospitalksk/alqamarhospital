import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth";
import { canUseStore } from "../../../../../../lib/roles";
import { db } from "../../../../../../lib/db";
import { withCumulativeFactors } from "../../../../../../lib/medical-store-packaging";
import { batchSalePrice, perBaseUnit, setLatestSalePrice, unitsInLevel } from "../../../../../../lib/medicine-sale-price";

// Changes what one batch on the shelf sells for (Medicine Catalog > Sale Prices): a price typed wrongly at
// Purchase, or stock bought in before prices were set per purchase. Sales already made keep their price.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canUseStore(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const batchId = Number((await context.params).id);
  if (!Number.isInteger(batchId)) return NextResponse.json({ error: "Invalid batch." }, { status: 400 });

  const body = await request.json().catch(() => null);
  const typed = Number(body?.price);
  const level = typeof body?.level === "string" ? body.level.trim().toUpperCase() : "";
  if (!Number.isFinite(typed) || typed <= 0) return NextResponse.json({ error: "Enter a sale price greater than 0." }, { status: 400 });

  const batch = await db.medicineBatch.findUnique({ where: { id: batchId }, include: { medicineItem: { include: { packagingLevels: true } } } });
  if (!batch) return NextResponse.json({ error: "Batch not found." }, { status: 404 });
  const medicine = batch.medicineItem;
  const levels = withCumulativeFactors(medicine.packagingLevels.map((l) => ({ level: l.level, name: l.name, unitsInLevel: Number(l.unitsInLevel) })));
  const units = unitsInLevel(level || medicine.unit, medicine.unit, levels);
  if (!units) return NextResponse.json({ error: `"${level}" is not a packaging level of ${medicine.name}.` }, { status: 400 });
  const price = perBaseUnit(typed, units);
  if (price <= 0) return NextResponse.json({ error: "The sale price is too small: one unit would sell for less than 1 paisa." }, { status: 400 });

  const before = batchSalePrice(batch.salePriceOverride, medicine.salePrice);
  await db.$transaction(async (tx) => {
    // The newest batch's price is also the medicine's latest price (it fills in the next purchase).
    const newest = await tx.medicineBatch.findFirst({ where: { medicineItemId: medicine.id }, orderBy: { id: "desc" }, select: { id: true } });
    if (newest?.id === batch.id) await setLatestSalePrice(tx, medicine.id, price);
    await tx.medicineBatch.update({ where: { id: batch.id }, data: { salePriceOverride: price } });
    await tx.auditLog.create({
      data: {
        action: "UPDATE",
        entity: "MedicineBatch",
        entityId: String(batch.id),
        userId: user.id,
        reason: "Sale price changed",
        beforeJson: JSON.stringify({ medicine: medicine.name, batchNumber: batch.batchNumber, salePrice: before }),
        afterJson: JSON.stringify({ salePrice: price, typed, level: level || medicine.unit }),
      },
    });
  });

  return NextResponse.json({ batch: { id: batch.id, unitPrice: price } });
}
