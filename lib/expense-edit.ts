// Expenses the Expenses page lets management edit: the ones typed in by hand. The others (inventory,
// supplier payments and refunds, medical-store wastage) are written by those modules together with
// their own balances, and salary/doctor payouts belong to the Payouts page, so they are changed there.
export const EDITABLE_EXPENSE_CATEGORIES: string[] = ["GENERAL", "LABORATORY", "ECO", "ECG", "X-RAY", "ULTRASOUND", "OT"];
export const EXPENSE_METHODS: string[] = ["CASH", "CARD", "BANK_TRANSFER", "ONLINE"];
