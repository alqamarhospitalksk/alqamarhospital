import { db } from "./db";
import { fromHundredths, hundredths, type StockBucket } from "./inventory";

// Moves stock out of one bucket (usable or faulty) inside the caller's transaction. The quantity check is part of the
// UPDATE, so two people acting on the same item at once can never take more than is there.

type Transaction = Parameters<Parameters<typeof db.$transaction>[0]>[0];

export class StockError extends Error {}

export async function takeFromStock(transaction: Transaction, itemId: number, bucket: StockBucket, quantity: number) {
  const item = await transaction.inventoryItem.findUnique({ where: { id: itemId } });
  if (!item || !item.active) throw new StockError("Inventory item not found.");
  const field = bucket === "FAULTY" ? "faultyQuantity" : "quantity";
  const have = Number(item[field]);
  const updated = await transaction.inventoryItem.updateMany({ where: { id: itemId, [field]: { gte: quantity } }, data: { [field]: { decrement: quantity } } });
  if (updated.count !== 1) throw new StockError(`Only ${fromHundredths(hundredths(have))} ${item.unit} of ${item.name} ${bucket === "FAULTY" ? "faulty" : "in good condition"} left.`);
  return item;
}

// Parses the quantity and the stock bucket every action takes. Returns an error sentence or the values.
export function readStockAction(body: unknown): { quantity: number; bucket: StockBucket } | { error: string } {
  const data = (body ?? {}) as Record<string, unknown>;
  const quantity = Number(data.quantity);
  const bucket = data.from === "FAULTY" ? "FAULTY" : "GOOD";
  if (!Number.isFinite(quantity) || quantity <= 0 || Math.abs(quantity * 100 - Math.round(quantity * 100)) > 1e-6) return { error: "Enter the quantity (more than 0, at most 2 decimals)." };
  return { quantity, bucket };
}
