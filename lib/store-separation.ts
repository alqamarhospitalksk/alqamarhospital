// How the medical store's money enters the hospital's figures (management dashboard, Billing & reports, Excel export):
//  - its revenue and profit come in as single figures from lib/medical-store-report.ts (storeProfitTotals): the
//    revenue (sold for, less discounts and returns) is part of Gross collected, and the cost of the medicines sold
//    comes off with it, so only the store's profit is in Net revenue;
//  - so the payments for a medicine sale (`Payment.medicineSaleId`) and the refunds to store customers are left out
//    of the hospital's payment lists and totals (they would count the store twice, and wrongly date credit sales);
//  - the expenses the store's own pages create stay out of the hospital's expenses: wastage, supplier payments and
//    supplier refunds. Paying a supplier buys stock, and the stock's cost is already taken off as the medicine cost.
// The store's cash goes to management like the front desk's (lib/store-drawer.ts, the Cash received page).
export const STORE_EXPENSE_CATEGORIES = ["MEDICAL_STORE_WASTAGE", "SUPPLIER_REFUND", "SUPPLIER_PAYMENT"];
