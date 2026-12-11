import { db } from "./db";

// Categories typed in by hand on the Expenses page. The other expense categories (inventory, supplier payments,
// store wastage, salary, doctor payouts) are written by their own pages, so they are never offered here
// and a custom category may not reuse their names.
export const BUILT_IN_EXPENSE_CATEGORIES = ["GENERAL", "LABORATORY", "ECO", "ECG", "X-RAY", "ULTRASOUND", "OT"];
const RESERVED_NAMES = [...BUILT_IN_EXPENSE_CATEGORIES, "INVENTORY", "INVENTORY_SALE", "MEDICAL_STORE_WASTAGE", "SUPPLIER_REFUND", "SUPPLIER_PAYMENT", "SALARY", "DOCTOR_PAYOUT"];

export const CATEGORY_NAME_MAX = 40;

// "Electricity bill " -> "ELECTRICITY_BILL": the stored form, which the pages show with spaces again.
export function normaliseCategoryName(input: string) {
  return input.trim().replace(/\s+/g, " ").toUpperCase().replaceAll(" ", "_");
}

// Returns an error sentence for staff, or null when the name can be used.
export function categoryNameError(rawName: string, key: string, existing: string[]) {
  if (!rawName.trim()) return "Enter a category name.";
  if (!/^[A-Z0-9][A-Z0-9 _&().,-]*$/i.test(rawName.trim())) return "Use letters and numbers only (spaces, - & ( ) . , are fine).";
  if (key.length > CATEGORY_NAME_MAX) return `The category name can be at most ${CATEGORY_NAME_MAX} characters.`;
  if (RESERVED_NAMES.includes(key) || existing.includes(key)) return "This category already exists.";
  return null;
}

export async function customExpenseCategories() {
  const rows = await db.expenseCategory.findMany({ orderBy: { name: "asc" }, select: { name: true } });
  return rows.map((row) => row.name);
}

// Every category a hand-entered expense may use: the built-in ones plus the ones management added.
export async function recordableExpenseCategories() {
  return [...BUILT_IN_EXPENSE_CATEGORIES, ...(await customExpenseCategories())];
}
