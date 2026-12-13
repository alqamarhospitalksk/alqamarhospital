// Inventory: what the hospital buys, uses and sells on, kept apart from the fixed assets (the buildings and big
// equipment shared out among the shareholders). Pure helpers, shared by the pages and the API routes.

// [stored value, label] of the types a NEW item can have. Whether an item is used up is its own choice (INVENTORY_KINDS).
export const INVENTORY_TYPES: [string, string][] = [
  ["MEDICINE", "Medicine"],
  ["TOOL", "Tool / instrument"],
  ["EQUIPMENT", "Medical equipment"],
  ["LINEN", "Linen & bedding"],
  ["CLEANING", "Cleaning & housekeeping"],
  ["STATIONERY", "Stationery & office"],
  ["OTHER", "Other"],
];
// Types that older items still carry. They are no longer offered, but still show with their name.
const LEGACY_TYPES: [string, string][] = [["DISPOSABLE", "Disposable"], ["CONSUMABLE", "Consumable"]];
export const inventoryTypeLabel = (value: string) => [...INVENTORY_TYPES, ...LEGACY_TYPES].find(([key]) => key === value)?.[1] ?? value;

// Consumable items are used up (the Consume action); non-consumable ones can be declared faulty or sold.
export const INVENTORY_KINDS: [string, string][] = [
  ["NON_CONSUMABLE", "Non-consumable"],
  ["CONSUMABLE", "Consumable"],
];
export const isConsumableKind = (value: unknown) => value === "CONSUMABLE";

// Which stock an action works on: the usable units, or the ones declared faulty.
export type StockBucket = "GOOD" | "FAULTY";

// Quantities and money carry at most two decimals; compare them in hundredths so 0.1 + 0.2 never misleads.
export const hundredths = (value: unknown) => Math.round(Number(value) * 100);
export const fromHundredths = (value: number) => value / 100;
export const hasAtMostTwoDecimals = (value: number) => Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
