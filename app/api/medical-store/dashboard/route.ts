import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { canUseStore } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { creditOwed, round2 } from "../../../../lib/admission";
import { storeDrawerSummary } from "../../../../lib/store-drawer";
import { storeOperatorBalances, storeWalletBalance } from "../../../../lib/store-wallet";
import { resolveCounterPeriod } from "../../../../lib/dashboard-period";

// The four money cards at the top are the store login's own, for the chosen period (?period=shift|today|yesterday|
// week|custom&from=&to=, as on the front desk): what they collected, paid to suppliers and gave as discount, and the
// cash in their drawer right now (lib/store-drawer.ts). The Store Admin and management see the whole store.
async function counterFigures(user: { id: number; role: string }, params: URLSearchParams, now: Date) {
  const ownOnly = user.role === "MEDICAL_STORE";
  const drawers = ownOnly
    ? [await storeDrawerSummary(user.id, now)]
    : await db.user
        .findMany({ where: { role: "MEDICAL_STORE", active: true }, select: { id: true } })
        .then((users) => Promise.all(users.map((u) => storeDrawerSummary(u.id, now))));
  // The Store Admin and management have no drawer of their own, so their "this shift" is today.
  const shiftStart = ownOnly ? drawers[0].since : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const period = resolveCounterPeriod(params, now, shiftStart);
  if ("error" in period) return period;
  const byMe = ownOnly ? { createdById: user.id } : {};

  const [collected, supplierPaid, discounts] = await Promise.all([
    // Every medicine payment taken (counter sales and in-patient bills marked paid), by any method, before refunds.
    db.payment.aggregate({ where: { ...byMe, medicineSaleId: { not: null }, status: "PAID", createdAt: period.createdIn }, _sum: { amount: true }, _count: { _all: true } }),
    db.supplierPayment.aggregate({ where: { ...byMe, createdAt: period.createdIn }, _sum: { amount: true }, _count: { _all: true } }),
    db.medicineSale.aggregate({ where: { ...byMe, status: { not: "CANCELLED" }, discount: { gt: 0 }, createdAt: period.createdIn }, _sum: { discount: true }, _count: { _all: true } }),
  ]);
  return {
    key: period.key,
    from: period.from.toISOString(),
    until: period.until.toISOString(),
    ownOnly,
    collected: Number(collected._sum.amount ?? 0),
    payments: collected._count._all,
    supplierPaid: Number(supplierPaid._sum.amount ?? 0),
    supplierPayments: supplierPaid._count._all,
    discount: Number(discounts._sum.discount ?? 0),
    discountedSales: discounts._count._all,
    // Live, not tied to the period: since the login's last closing.
    cashInHand: round2(drawers.reduce((sum, drawer) => sum + drawer.expectedCash, 0)),
    drawerSince: ownOnly ? drawers[0].since.toISOString() : null,
  };
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!canUseStore(user.role)) return NextResponse.json({ error: "Medical store access is required." }, { status: 403 });

  const now = new Date();
  const counter = await counterFigures(user, new URL(request.url).searchParams, now);
  if ("error" in counter) return NextResponse.json({ error: counter.error }, { status: 400 });
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // A real calendar month, not a fixed 30-day window — 31-day months would otherwise
  // fall a day short, and February would run two days long.
  const soon = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
  // Bounded to a year so the Yearly chart view has full coverage without pulling the
  // store's entire sales history on every dashboard load.
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());

  const [items, todaySales, salesRows, refundRows, creditSales] = await Promise.all([
    db.medicineItem.findMany({
      where: { active: true },
      include: { batches: { where: { quantityRemaining: { gt: 0 } } }, _count: { select: { batches: true } } },
    }),
    db.medicineSale.findMany({
      where: { status: "PAID", OR: [{ creditStatus: null, createdAt: { gte: startOfToday } }, { creditStatus: "SETTLED", settledAt: { gte: startOfToday } }] },
      select: { total: true },
    }),
    // In-patient medicine on credit only becomes revenue when the store marks it paid, so those
    // sales are dated by settledAt (and left out until then). Counter sales are dated when sold.
    db.medicineSale.findMany({
      where: { status: "PAID", OR: [{ creditStatus: null, createdAt: { gte: yearAgo } }, { creditStatus: "SETTLED", settledAt: { gte: yearAgo } }] },
      select: { createdAt: true, settledAt: true, total: true, creditStatus: true },
    }),
    // Money handed back to customers — it has to come off the revenue figures. A CREDIT return
    // (before payment) only lowered what was paid, so it comes off on the day the sale was paid.
    db.medicineSaleReturn.findMany({
      where: { OR: [{ refundMode: "CASH", createdAt: { gte: yearAgo } }, { refundMode: "CREDIT", sale: { creditStatus: "SETTLED", settledAt: { gte: yearAgo } } }] },
      select: { createdAt: true, totalRefund: true, refundMode: true, sale: { select: { settledAt: true } } },
    }),
    // Medicine issued to in-patients (ward admissions and OT cases) that the store has not yet marked paid.
    db.medicineSale.findMany({
      where: { creditStatus: "UNSETTLED", OR: [{ admissionId: { not: null } }, { otCaseId: { not: null } }] },
      select: {
        total: true,
        creditStatus: true,
        admissionId: true,
        otCaseId: true,
        returns: { select: { totalRefund: true, refundMode: true } },
        admission: { select: { admissionNumber: true, patient: { select: { name: true, mrNumber: true } } } },
        otCase: { select: { caseNumber: true, patient: { select: { name: true, mrNumber: true } } } },
      },
    }),
  ]);
  // What in-patients still owe the store (CREDIT returns already taken off), in total and per patient.
  const inPatientPending = round2(creditSales.reduce((sum, sale) => sum + creditOwed(sale), 0));
  const owedByPatient = new Map<string, { key: string; name: string; mrNumber: string; reference: string; amount: number }>();
  for (const sale of creditSales) {
    const source = sale.admission ?? sale.otCase;
    if (!source) continue;
    const key = sale.admissionId ? `a${sale.admissionId}` : `o${sale.otCaseId}`;
    const entry = owedByPatient.get(key) ?? {
      key,
      name: source.patient.name,
      mrNumber: source.patient.mrNumber,
      reference: sale.admission ? sale.admission.admissionNumber : sale.otCase!.caseNumber,
      amount: 0,
    };
    entry.amount = round2(entry.amount + creditOwed(sale));
    owedByPatient.set(key, entry);
  }
  const inPatientPendingList = [...owedByPatient.values()].filter((p) => p.amount > 0).sort((a, b) => b.amount - a.amount);
  const salesHistory = salesRows
    // credit = in-patient medicine paid at "Mark paid"; the dashboard splits revenue by source with it.
    .map((s) => ({ createdAt: s.settledAt ?? s.createdAt, total: Number(s.total), credit: s.creditStatus === "SETTLED" }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const refundsHistory = refundRows
    .map((r) => ({ createdAt: r.refundMode === "CREDIT" && r.sale.settledAt ? r.sale.settledAt : r.createdAt, totalRefund: Number(r.totalRefund) }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  // Never-purchased medicines (just added to the catalog) have no stock to be "low" on, so
  // they're left out of the Low Stock card, the stock pie and the Low Stock chart.
  const rows = items.filter((item) => item._count.batches > 0).map((item) => {
    const totalQuantity = item.batches.reduce((sum, b) => sum + Number(b.quantityRemaining), 0);
    const nearestExpiry = item.batches.map((b) => b.expiryDate).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    // Only the batches already past their expiry date: what is lost, in units and at purchase cost.
    const expiredBatches = item.batches.filter((b) => b.expiryDate < now);
    const expiredQuantity = expiredBatches.reduce((sum, b) => sum + Number(b.quantityRemaining), 0);
    const expiredValue = expiredBatches.reduce((sum, b) => sum + Number(b.quantityRemaining) * Number(b.purchasePrice), 0);
    return {
      id: item.id,
      name: item.name,
      unit: item.unit,
      totalQuantity,
      reorderLevel: Number(item.reorderLevel),
      nearestExpiry,
      expiredQuantity,
      expiredValue,
      lowStock: totalQuantity <= Number(item.reorderLevel),
      expired: nearestExpiry != null && nearestExpiry < now,
      expiringSoon: nearestExpiry != null && nearestExpiry >= now && nearestExpiry <= soon,
    };
  });

  const todayRefunds = refundsHistory.filter((r) => r.createdAt >= startOfToday).reduce((sum, r) => sum + Number(r.totalRefund), 0);
  const todayRevenue = todaySales.reduce((sum, s) => sum + Number(s.total), 0) - todayRefunds;

  // Each medicine counted in exactly one bucket — worst status wins — so the pie
  // chart on the dashboard adds up to the full catalog instead of double-counting
  // an item that's e.g. both low stock and expiring soon.
  const stockStatusCounts = rows.reduce(
    (acc, r) => {
      if (r.expired) acc.expired += 1;
      else if (r.expiringSoon) acc.expiringSoon += 1;
      else if (r.lowStock) acc.lowStock += 1;
      else acc.ok += 1;
      return acc;
    },
    { ok: 0, lowStock: 0, expiringSoon: 0, expired: 0 }
  );

  // The Store Admin also sees the wallet and the cash each operator holds.
  const storeAdmin = user.role === "STORE_ADMIN"
    ? await Promise.all([storeWalletBalance(), storeOperatorBalances()]).then(([walletBalance, operators]) => ({ walletBalance, operators }))
    : null;

  return NextResponse.json({
    storeAdmin,
    counter,
    todayRevenue,
    todayRefunds,
    todaySalesCount: todaySales.length,
    inPatientPending,
    inPatientPendingList,
    lowStock: rows.filter((r) => r.lowStock),
    expiringSoon: rows.filter((r) => r.expiringSoon),
    expired: rows.filter((r) => r.expired),
    stockStatusCounts,
    salesHistory,
    refundsHistory: refundsHistory.map((r) => ({ createdAt: r.createdAt, total: r.totalRefund })),
  });
}
