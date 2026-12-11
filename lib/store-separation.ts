// The medical store keeps its own books (its dashboard, reports and day closing), separate from the hospital's.
// So the hospital's collected / expenses / net figures leave out the store's money:
//  - payments for a medicine sale (`Payment.medicineSaleId`) and the refunds paid back to store customers;
//  - the expenses the store's own pages create: wastage, supplier payments and supplier refunds.
// Store profit is read on the store's Reports page.
export const STORE_EXPENSE_CATEGORIES = ["MEDICAL_STORE_WASTAGE", "SUPPLIER_REFUND", "SUPPLIER_PAYMENT"];
