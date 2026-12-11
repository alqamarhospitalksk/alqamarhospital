import type { Prisma } from "@prisma/client";

// Selling prices in the medical store are set per batch, when the stock is bought in (Purchase). Each batch
// keeps the price it came in at until it runs out, so older stock still sells at its old price after a new
// consignment arrives at a higher one. MedicineBatch.salePriceOverride holds that price per BASE unit.
//
// MedicineItem.salePrice is no longer typed in on the catalog. It is the price of the latest purchase,
// used to fill in the next purchase's price, and it is the price of stock bought in before prices were set
// per purchase (those batches have no salePriceOverride).

type Money = { toString(): string };

// What one base unit of a batch sells for.
export function batchSalePrice(batchPrice: Money | null | undefined, medicinePrice: Money): number {
  return batchPrice != null ? Number(batchPrice.toString()) : Number(medicinePrice.toString());
}

// How many base units one `levelName` holds (1 for the base unit itself), or null when the medicine has no such level.
export function unitsInLevel(levelName: string, baseUnit: string, levels: { name: string; cumulativeUnits: number }[]): number | null {
  if (levelName === baseUnit) return 1;
  return levels.find((level) => level.name === levelName)?.cumulativeUnits ?? null;
}

// A price typed for a whole pack -> the price of one base unit, in paisa (the column has 2 decimals).
export function perBaseUnit(price: number, units: number) {
  return Math.round((price / units) * 100) / 100;
}

// Makes `price` the medicine's latest price. Stock that still follows the medicine's price (bought in before
// prices were set per purchase) is first fixed at the price it sells at now, so it does not jump to the new one.
export async function setLatestSalePrice(tx: Prisma.TransactionClient, medicineItemId: number, price: number) {
  const medicine = await tx.medicineItem.findUnique({ where: { id: medicineItemId }, select: { salePrice: true } });
  if (!medicine) return;
  if (Number(medicine.salePrice) > 0) {
    await tx.medicineBatch.updateMany({ where: { medicineItemId, salePriceOverride: null }, data: { salePriceOverride: medicine.salePrice } });
  }
  await tx.medicineItem.update({ where: { id: medicineItemId }, data: { salePrice: price } });
}
