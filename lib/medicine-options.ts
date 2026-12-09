import { db } from "./db";
import { MEDICINE_BASE_UNITS, MEDICINE_CATEGORIES } from "./medical-store-packaging";

export type MedicineOptionKind = "CATEGORY" | "UNIT";
export const OPTION_NAME_MAX = 30;

// "baby  milk " -> "BABY MILK": the stored form, same style as the built-in names (TABLET, SYRUP...).
export function normaliseOptionName(input: string) {
  return input.trim().replace(/\s+/g, " ").toUpperCase();
}

// Returns an error sentence for staff, or null when the name can be used.
export function optionNameError(kind: MedicineOptionKind, rawName: string, name: string, existing: string[]) {
  const label = kind === "CATEGORY" ? "category" : "unit";
  if (!rawName.trim()) return `Enter a ${label} name.`;
  if (!/^[A-Z0-9][A-Z0-9 &().,/-]*$/i.test(rawName.trim())) return "Use letters and numbers only (spaces, - & ( ) . , / are fine).";
  if (name.length > OPTION_NAME_MAX) return `The ${label} name can be at most ${OPTION_NAME_MAX} characters.`;
  const builtIn = kind === "CATEGORY" ? MEDICINE_CATEGORIES : MEDICINE_BASE_UNITS;
  if (builtIn.includes(name) || existing.includes(name)) return `This ${label} already exists.`;
  return null;
}

export async function customMedicineOptions() {
  const rows = await db.medicineOption.findMany({ orderBy: { name: "asc" }, select: { kind: true, name: true } });
  return {
    categories: rows.filter((row) => row.kind === "CATEGORY").map((row) => row.name),
    units: rows.filter((row) => row.kind === "UNIT").map((row) => row.name),
  };
}
