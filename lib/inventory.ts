// Inventory: what the hospital buys, uses and sells on, kept apart from the fixed assets (the buildings and big
// equipment shared out among the shareholders). Pure helpers, shared by the pages and the API routes.

// [stored value, label]. MEDICINE, TOOL and CONSUMABLE are the original three; older items keep them.
export const INVENTORY_TYPES: [string, string][] = [
  ["DISPOSABLE", "Disposable"],
  ["CONSUMABLE", "Consumable"],
  ["MEDICINE", "Medicine"],
  ["TOOL", "Tool / instrument"],
  ["EQUIPMENT", "Medical equipment"],
  ["LINEN", "Linen & bedding"],
  ["CLEANING", "Cleaning & housekeeping"],
  ["STATIONERY", "Stationery & office"],
  ["OTHER", "Other"],
];
export const inventoryTypeLabel = (value: string) => INVENTORY_TYPES.find(([key]) => key === value)?.[1] ?? value;

// Which stock an action works on: the usable units, or the ones declared faulty.
export type StockBucket = "GOOD" | "FAULTY";

// Quantities and money carry at most two decimals; compare them in hundredths so 0.1 + 0.2 never misleads.
export const hundredths = (value: unknown) => Math.round(Number(value) * 100);
export const fromHundredths = (value: number) => value / 100;
export const hasAtMostTwoDecimals = (value: number) => Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
