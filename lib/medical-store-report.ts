import { db } from "./db";
import { toDateColumnBoundary } from "./date-range";

const round2 = (value: number) => Math.round(value * 100) / 100;

// Which sales and returns count as the store's in a period. In-patient medicine given on credit is not revenue
// until the store marks it paid: such a sale counts on its settledAt date, and its CREDIT returns (medicine handed
// back before payment) come off on that same date. Counter sales and cash refunds count on the day they happen.
// saleDate is a `@db.Date` column, so it needs the UTC-anchored boundaries of lib/date-range.ts.
function salesInRange(fromDate: Date, toDate: Date) {
  return {
    // An edited sale is cancelled and replaced by a new one: only the new one counts.
    status: { not: "CANCELLED" as const },
    OR: [
      { creditStatus: null, saleDate: { gte: toDateColumnBoundary(fromDate), lte: toDateColumnBoundary(toDate) } },
      { creditStatus: "SETTLED", settledAt: { gte: fromDate, lte: toDate } },
    ],
  };
}
function returnsInRange(fromDate: Date, toDate: Date) {
  return {
    OR: [
      { refundMode: "CASH", createdAt: { gte: fromDate, lte: toDate } },
      { refundMode: "CREDIT", sale: { creditStatus: "SETTLED", settledAt: { gte: fromDate, lte: toDate } } },
    ],
  };
}

type Num = { toString(): string };
type ProfitSale = { subtotal: Num; total: Num; items: { total: Num; quantity: Num; costPriceAtSale: Num | null }[] };
type ProfitReturn = { items: { total: Num; quantity: Num; saleItem: { costPriceAtSale: Num | null } }[] };

// A discount is given on the whole bill, so every line's revenue is what the customer really paid for it: its line
// total scaled by paid / list price of the bill (the same ratio a return refunds by). Bill total 12 on a list price
// of 20 means a 20 line is counted as 12. The figures then add up to what was collected.
const paidRatio = (sale: { subtotal: Num; total: Num }) => (Number(sale.subtotal) > 0 ? Number(sale.total) / Number(sale.subtotal) : 1);

// The store's profit for a set of sales and returns: what customers paid for medicines whose cost is known, less that
// cost (MedicineSaleItem.costPriceAtSale, saved when sold). Lines sold before the cost was recorded are left out of
// profit entirely (both revenue and cost) rather than counted as 100% margin. Returned items give back their revenue
// and their cost, whatever happened to the stock. Used by the store's Reports page and the management dashboard.
function profitTotals(sales: ProfitSale[], saleReturns: ProfitReturn[]) {
  let revenue = 0;
  let cost = 0;
  let linesWithoutCost = 0;
  let revenueWithoutCost = 0;
  for (const sale of sales) {
    const ratio = paidRatio(sale);
    for (const item of sale.items) {
      if (item.costPriceAtSale == null) {
        linesWithoutCost += 1;
        revenueWithoutCost += Number(item.total) * ratio;
        continue;
      }
      revenue += Number(item.total) * ratio;
      cost += Number(item.quantity) * Number(item.costPriceAtSale);
    }
  }
  for (const saleReturn of saleReturns) {
    for (const item of saleReturn.items) {
      if (item.saleItem.costPriceAtSale == null) continue;
      revenue -= Number(item.total);
      cost -= Number(item.quantity) * Number(item.saleItem.costPriceAtSale);
    }
  }
  // Revenue is already net of discounts (see paidRatio), so profit is simply what was collected less the cost.
  const grossProfit = revenue - cost;
  return {
    // What the customers actually paid for the medicines whose cost is known (after discounts and returns).
    // Profit is this minus the cost, and the margin is profit out of this.
    grossCollected: round2(revenue),
    costOfGoodsSold: cost,
    grossProfit: round2(grossProfit),
    profitMarginPercent: revenue > 0 ? (grossProfit / revenue) * 100 : 0,
    linesWithoutCost,
    revenueWithoutCost: round2(revenueWithoutCost),
  };
}

// The store's profit figures alone, for the management dashboard (the same numbers as the store's Reports page).
export async function storeProfitTotals(fromDate: Date, toDate: Date) {
  const [sales, saleReturns] = await Promise.all([
    db.medicineSale.findMany({
      where: salesInRange(fromDate, toDate),
      select: { subtotal: true, total: true, items: { select: { total: true, quantity: true, costPriceAtSale: true } } },
    }),
    db.medicineSaleReturn.findMany({
      where: returnsInRange(fromDate, toDate),
      select: { items: { select: { total: true, quantity: true, saleItem: { select: { costPriceAtSale: true } } } } },
    }),
  ]);
  return profitTotals(sales, saleReturns);
}

// Shared by the Medical Store Reports page (JSON) and its Excel export, so both always show the same numbers.
export async function buildMedicalStoreReport(fromDate: Date, toDate: Date) {
  // Which sales and returns count, and when: see salesInRange / returnsInRange above.
  const [sales, saleReturns, purchases, purchaseReturns, activeBatches] = await Promise.all([
    db.medicineSale.findMany({
      where: salesInRange(fromDate, toDate),
      include: { items: { include: { medicineItem: true } } },
    }),
    db.medicineSaleReturn.findMany({
      where: returnsInRange(fromDate, toDate),
      include: { items: { include: { saleItem: { include: { medicineItem: true } } } }, sale: { select: { settledAt: true } } },
    }),
    db.medicinePurchase.findMany({
      where: { createdAt: { gte: fromDate, lte: toDate } },
      include: { supplier: true },
    }),
    db.medicinePurchaseReturn.findMany({ where: { createdAt: { gte: fromDate, lte: toDate } } }),
    db.medicineBatch.findMany({ where: { quantityRemaining: { gt: 0 } } }),
  ]);

  const salesRevenue = sales.reduce((sum, s) => sum + Number(s.total), 0);
  const salesDiscount = sales.reduce((sum, s) => sum + Number(s.discount), 0);
  const saleReturnsRefund = saleReturns.reduce((sum, r) => sum + Number(r.totalRefund), 0);
  const purchasesCost = purchases.reduce((sum, p) => sum + Number(p.totalCost), 0);
  const purchaseReturnsAmount = purchaseReturns.reduce((sum, r) => sum + Number(r.totalAmount), 0);
  const stockValue = activeBatches.reduce((sum, b) => sum + Number(b.quantityRemaining) * Number(b.purchasePrice), 0);

  // Each medicine's revenue below is what the customer really paid for it (see paidRatio above).
  const medicineAgg = new Map<string, { quantitySold: number; revenue: number }>();
  const categoryAgg = new Map<string, { quantitySold: number; revenue: number }>();
  for (const sale of sales) {
    const ratio = paidRatio(sale);
    for (const item of sale.items) {
      const name = item.medicineItem.name;
      const category = item.medicineItem.category;
      const qty = Number(item.quantity);
      const total = Number(item.total) * ratio;

      const med = medicineAgg.get(name) ?? { quantitySold: 0, revenue: 0 };
      med.quantitySold += qty;
      med.revenue += total;
      medicineAgg.set(name, med);

      const cat = categoryAgg.get(category) ?? { quantitySold: 0, revenue: 0 };
      cat.quantitySold += qty;
      cat.revenue += total;
      categoryAgg.set(category, cat);
    }
  }

  // Profit per medicine, by the same rules as profitTotals() above (lines without a saved cost are left out).
  const profitAgg = new Map<string, { quantitySold: number; revenue: number; cost: number }>();
  for (const sale of sales) {
    const ratio = paidRatio(sale);
    for (const item of sale.items) {
      if (item.costPriceAtSale == null) continue;
      const entry = profitAgg.get(item.medicineItem.name) ?? { quantitySold: 0, revenue: 0, cost: 0 };
      entry.quantitySold += Number(item.quantity);
      entry.revenue += Number(item.total) * ratio;
      entry.cost += Number(item.quantity) * Number(item.costPriceAtSale);
      profitAgg.set(item.medicineItem.name, entry);
    }
  }
  // Returned items give back their revenue and their cost, whatever happened to the stock.
  for (const saleReturn of saleReturns) {
    for (const item of saleReturn.items) {
      if (item.saleItem.costPriceAtSale == null) continue;
      const entry = profitAgg.get(item.saleItem.medicineItem.name) ?? { quantitySold: 0, revenue: 0, cost: 0 };
      entry.quantitySold -= Number(item.quantity);
      entry.revenue -= Number(item.total);
      entry.cost -= Number(item.quantity) * Number(item.saleItem.costPriceAtSale);
      profitAgg.set(item.saleItem.medicineItem.name, entry);
    }
  }
  const profit = profitTotals(sales, saleReturns);
  const profitByMedicine = [...profitAgg.entries()]
    .map(([medicineName, e]) => ({
      medicineName,
      quantitySold: e.quantitySold,
      revenue: round2(e.revenue),
      cost: round2(e.cost),
      profit: round2(e.revenue - e.cost),
      marginPercent: e.revenue > 0 ? ((e.revenue - e.cost) / e.revenue) * 100 : 0,
    }))
    .filter((e) => e.quantitySold !== 0 || e.revenue !== 0)
    .sort((a, b) => b.profit - a.profit);

  const supplierAgg = new Map<string, { totalCost: number; purchaseCount: number }>();
  for (const purchase of purchases) {
    const name = purchase.supplier.name;
    const entry = supplierAgg.get(name) ?? { totalCost: 0, purchaseCount: 0 };
    entry.totalCost += Number(purchase.totalCost);
    entry.purchaseCount += 1;
    supplierAgg.set(name, entry);
  }

  const topMedicines = [...medicineAgg.entries()]
    .map(([medicineName, v]) => ({ medicineName, ...v, revenue: round2(v.revenue) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 15);

  const byCategory = [...categoryAgg.entries()]
    .map(([category, v]) => ({ category, ...v, revenue: round2(v.revenue) }))
    .sort((a, b) => b.revenue - a.revenue);

  const bySupplier = [...supplierAgg.entries()]
    .map(([supplierName, v]) => ({ supplierName, ...v }))
    .sort((a, b) => b.totalCost - a.totalCost);

  // Day-by-day and hour-by-hour totals for the report's charts, dated the same way as the totals above:
  // counter sales on their sale date, paid credit on settledAt, cash refunds when given, credit returns on
  // the day the sale was paid. Days are the clinic's calendar days (the server runs in Asia/Karachi).
  const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const dailyMap = new Map<string, { sales: number; refunds: number; purchases: number }>();
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, sales: 0, refunds: 0, purchases: 0 }));
  const addDay = (key: string, field: "sales" | "refunds" | "purchases", amount: number) => {
    const entry = dailyMap.get(key) ?? { sales: 0, refunds: 0, purchases: 0 };
    entry[field] += amount;
    dailyMap.set(key, entry);
  };
  for (const sale of sales) {
    // saleDate is a @db.Date column (UTC midnight), so its calendar day is read straight from the ISO text.
    const key = sale.creditStatus === "SETTLED" && sale.settledAt ? dayKey(sale.settledAt) : sale.saleDate.toISOString().slice(0, 10);
    addDay(key, "sales", Number(sale.total));
    hourly[(sale.creditStatus === "SETTLED" && sale.settledAt ? sale.settledAt : sale.createdAt).getHours()].sales += Number(sale.total);
  }
  for (const saleReturn of saleReturns) {
    const when = saleReturn.refundMode === "CREDIT" && saleReturn.sale.settledAt ? saleReturn.sale.settledAt : saleReturn.createdAt;
    addDay(dayKey(when), "refunds", Number(saleReturn.totalRefund));
    hourly[when.getHours()].refunds += Number(saleReturn.totalRefund);
  }
  for (const purchase of purchases) {
    addDay(dayKey(purchase.createdAt), "purchases", Number(purchase.totalCost));
    hourly[purchase.createdAt.getHours()].purchases += Number(purchase.totalCost);
  }
  const daily = [...dailyMap.entries()].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date));

  return {
    range: { from: fromDate.toISOString(), to: toDate.toISOString() },
    daily,
    hourly,
    totals: {
      salesRevenue,
      salesDiscount,
      salesCount: sales.length,
      saleReturnsRefund,
      purchasesCost,
      purchasesCount: purchases.length,
      purchaseReturnsAmount,
      netRevenue: salesRevenue - saleReturnsRefund,
      stockValue,
      ...profit,
    },
    profitByMedicine,
    topMedicines,
    byCategory,
    bySupplier,
  };
}

// Parses ?start=YYYY-MM-DD&end=YYYY-MM-DD into a local-time range (default: last 30 days). null = invalid.
export function parseReportRange(url: URL) {
  const now = new Date();
  const defaultFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const startParam = url.searchParams.get("start");
  const endParam = url.searchParams.get("end");

  const fromDate = startParam ? new Date(`${startParam}T00:00:00`) : new Date(defaultFrom.getFullYear(), defaultFrom.getMonth(), defaultFrom.getDate());
  const toDate = endParam ? new Date(`${endParam}T23:59:59.999`) : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate > toDate) return null;
  return { fromDate, toDate };
}
