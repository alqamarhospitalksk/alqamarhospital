// The medical store keeps its own books (its dashboard, reports and day closing), separate from the hospital's.
// So the hospital's collected / expenses / net figures leave out the store's money:
//  - payments for a medicine sale (`Payment.medicineSaleId`) and the refunds paid back to store customers;
//  - the expenses the store's own pages create: wastage, supplier payments and supplier refunds.
// Store profit is read on the store's Reports page.
export const STORE_EXPENSE_CATEGORIES = ["MEDICAL_STORE_WASTAGE", "SUPPLIER_REFUND", "SUPPLIER_PAYMENT"];

// Inventory purchases and sales move money through the admin wallet and are listed on the Expenses page, but they are
// not part of the hospital's profit: buying stock does not lower it and selling stock does not raise it.
export const INVENTORY_EXPENSE_CATEGORIES = ["INVENTORY", "INVENTORY_SALE"];

// Every expense category the hospital profit figures (dashboard, Billing & reports) leave out.
export const PROFIT_EXCLUDED_EXPENSE_CATEGORIES = [...STORE_EXPENSE_CATEGORIES, ...INVENTORY_EXPENSE_CATEGORIES];
