import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { hasAtMostTwoDecimals } from "./inventory";

// The laboratory's own stock.
//  - The lab names its items (name, type, unit, low-stock alert, what it is used for). It never types a quantity.
//  - Management buys an item and sends it (a LabInventorySupply, paid from the admin wallet). Nothing is added to the
//    stock yet: it waits, PENDING, until the lab confirms what arrived.
//  - Each laboratory test in the catalog can list the items it uses. The first time a test's result is saved they come
//    off the stock; correcting that result later takes nothing more.
// Every change is a LabInventoryMovement, so an item's quantity is always the sum of its movements.
//
// Short stock never stops a result from being saved: the patient's report matters more, and the test was really done.
// The quantity then goes below 0, which shows that a delivery has not been confirmed, and is right again once it is.

export class LabStockError extends Error {}

export const testInventorySelect = { select: { itemId: true, quantity: true }, orderBy: { id: "asc" } } as const;

// Longest list of items one test may use.
const MAX_TEST_ITEMS = 50;

// Reads the "Inventory used" rows of the test form: [{ itemId, quantity }].
export async function parseTestInventory(input: unknown): Promise<{ rows: { itemId: number; quantity: number }[] } | { error: string }> {
  if (!Array.isArray(input) || input.length > MAX_TEST_ITEMS) return { error: "Enter a valid list of inventory items for this test." };
  const rows: { itemId: number; quantity: number }[] = [];
  for (const raw of input as { itemId?: unknown; quantity?: unknown }[]) {
    const itemId = Number(raw?.itemId);
    const quantity = Number(raw?.quantity);
    if (!Number.isInteger(itemId) || itemId <= 0) return { error: "Select the inventory item in every row, or remove the empty row." };
    if (!hasAtMostTwoDecimals(quantity) || quantity <= 0) return { error: "Enter how much of each inventory item one test uses (more than 0, at most 2 decimals)." };
    if (rows.some((row) => row.itemId === itemId)) return { error: "The same inventory item is listed twice for this test." };
    rows.push({ itemId, quantity });
  }
  const known = await db.labInventoryItem.count({ where: { id: { in: rows.map((row) => row.itemId) } } });
  if (known !== rows.length) return { error: "One of the inventory items no longer exists. Reload the page and try again." };
  return { rows };
}

// Takes what these tests use off the stock, inside the transaction that saves their results. Returns a line for every
// item that is now at or below its low-stock alert.
export async function takeTestInventory(transaction: Prisma.TransactionClient, receiptItemIds: number[], userId: number) {
  const ids = [...receiptItemIds].sort((a, b) => a - b);
  if (ids.length === 0) return [];
  // Locks the tests first, so two people saving the same result at once cannot both take the stock.
  const placeholders = ids.map(() => "?").join(", ");
  const locked = await transaction.$queryRawUnsafe<{ id: number; done: number | bigint }[]>(
    `SELECT id, (result_uploaded_at IS NOT NULL) AS done FROM diagnostic_receipt_items WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,
    ...ids,
  );
  // A test that already has a result used its items then.
  const fresh = locked.filter((row) => Number(row.done) === 0).map((row) => Number(row.id));
  if (fresh.length === 0) return [];

  const tests = await transaction.diagnosticReceiptItem.findMany({
    where: { id: { in: fresh } },
    select: { id: true, catalogItem: { select: { labInventory: { select: { itemId: true, quantity: true } } } } },
  });
  const movements = tests.flatMap((test) =>
    test.catalogItem.labInventory.map((row) => ({ itemId: row.itemId, type: "TEST", quantity: -Number(row.quantity), receiptItemId: test.id, userId })),
  );
  if (movements.length === 0) return [];

  const perItem = new Map<number, number>();
  for (const movement of movements) perItem.set(movement.itemId, (perItem.get(movement.itemId) ?? 0) - movement.quantity);
  // Always in the same order, so two saves touching the same items wait for each other instead of deadlocking.
  for (const [itemId, quantity] of [...perItem].sort((a, b) => a[0] - b[0])) {
    await transaction.labInventoryItem.update({ where: { id: itemId }, data: { quantity: { decrement: quantity.toFixed(2) } } });
  }
  await transaction.labInventoryMovement.createMany({ data: movements });

  const after = await transaction.labInventoryItem.findMany({ where: { id: { in: [...perItem.keys()] } }, orderBy: { name: "asc" } });
  return after
    .filter((item) => Number(item.quantity) <= Number(item.lowStockAt))
    .map((item) => (Number(item.quantity) < 0 ? `${item.name}: stock is short by ${-Number(item.quantity)} ${item.unit}` : `${item.name}: only ${Number(item.quantity)} ${item.unit} left`));
}

// Reads an item's form. Used for adding and for editing.
export function readLabItem(body: unknown, types: string[]) {
  const data = (body ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const name = text(data.name);
  const type = text(data.type).toUpperCase();
  const unit = text(data.unit);
  const usage = text(data.usage) || null;
  const lowStockAt = Number(data.lowStockAt || 0);
  if (!name || !unit || !types.includes(type)) return { error: "Enter the item's name, type and unit." } as const;
  if (name.length > 150 || unit.length > 30 || (usage ?? "").length > 255) return { error: "The name can be at most 150 characters, the unit 30 and the usage 255." } as const;
  if (!hasAtMostTwoDecimals(lowStockAt) || lowStockAt < 0) return { error: "Enter a valid low-stock alert (0 or more)." } as const;
  return { values: { name, type, unit, usage, lowStockAt } } as const;
}

const nameOf = (user: { name: string | null; username: string } | null) => (user ? user.name || user.username : null);

// Everything the lab's inventory page and management's "Lab inventory" card show.
export async function labInventoryOverview() {
  const who = { select: { name: true, username: true } };
  const [items, supplies, movements] = await Promise.all([
    db.labInventoryItem.findMany({
      orderBy: { name: "asc" },
      include: { supplies: { where: { status: "PENDING" }, select: { quantity: true } }, tests: { select: { quantity: true, catalogItem: { select: { name: true } } } } },
    }),
    // Every supply still waiting, then the latest finished ones.
    Promise.all([
      db.labInventorySupply.findMany({ where: { status: "PENDING" }, orderBy: { id: "desc" }, include: { item: true, sentBy: who, closedBy: who } }),
      db.labInventorySupply.findMany({ where: { status: { not: "PENDING" } }, orderBy: { id: "desc" }, take: 50, include: { item: true, sentBy: who, closedBy: who } }),
    ]).then(([waiting, closed]) => [...waiting, ...closed]),
    db.labInventoryMovement.findMany({
      orderBy: { id: "desc" },
      take: 200,
      include: { item: true, user: who, receiptItem: { select: { nameAtSale: true, receipt: { select: { receiptNumber: true } } } } },
    }),
  ]);
  return {
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      type: item.type,
      unit: item.unit,
      usage: item.usage,
      quantity: Number(item.quantity),
      lowStockAt: Number(item.lowStockAt),
      low: item.active && Number(item.quantity) <= Number(item.lowStockAt),
      active: item.active,
      pending: item.supplies.reduce((sum, supply) => sum + Number(supply.quantity), 0),
      tests: item.tests.map((test) => `${test.catalogItem.name} (${Number(test.quantity)})`),
    })),
    supplies: supplies.map((supply) => ({
      id: supply.id,
      itemId: supply.itemId,
      item: supply.item.name,
      unit: supply.item.unit,
      quantity: Number(supply.quantity),
      cost: Number(supply.cost),
      note: supply.note,
      status: supply.status,
      receivedQuantity: supply.receivedQuantity === null ? null : Number(supply.receivedQuantity),
      closeNote: supply.closeNote,
      sentBy: nameOf(supply.sentBy) ?? "",
      sentAt: supply.sentAt,
      closedBy: nameOf(supply.closedBy),
      closedAt: supply.closedAt,
    })),
    movements: movements.map((row) => ({
      id: row.id,
      type: row.type,
      item: row.item.name,
      unit: row.item.unit,
      quantity: Number(row.quantity),
      receiptNumber: row.receiptItem?.receipt.receiptNumber ?? null,
      test: row.receiptItem?.nameAtSale ?? null,
      note: row.note,
      by: nameOf(row.user) ?? "",
      createdAt: row.createdAt,
    })),
  };
}
