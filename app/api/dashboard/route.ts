import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { toDateColumnBoundary } from "../../../lib/date-range";
import { doctorBalancesLifetime, doctorShareByDay, doctorShareForPeriod } from "../../../lib/doctor-share";
import { STORE_EXPENSE_CATEGORIES } from "../../../lib/store-separation";
import { drawerSummary } from "../../../lib/operator-drawer";
import { storeCashTotals, storeDrawerSummary } from "../../../lib/store-drawer";
import { handoverScope } from "../../../lib/store-wallet";
import { adminWallet } from "../../../lib/admin-wallet";
import { storeProfitTotals } from "../../../lib/medical-store-report";
import { describePaymentParty, paymentInclude, paymentSource, serviceKeys, serviceLabels } from "../../../lib/payment-source";


function dateOnly(value: string | null, fallback: Date) {
  if (!value) return fallback;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

function serializeAmount(value: { toString(): string }) {
  return Number(value.toString());
}

// The trend chart only needs one figure per day. Sending every payment of the past year made the
// dashboard response grow with every patient, so the payments are added up per clinic day here, next to
// that day's expenses (doctor payouts left out, as in the cards) and the doctors' share, so the chart can
// draw gross, expenses and net (gross - doctor share - expenses, the same sum as the Net revenue card).
function dailyTotals(
  rows: { createdAt: Date; amount: { toString(): string } }[],
  expenseDays: { expenseDate: Date; _sum: { amount: { toString(): string } | null } }[],
  doctorShares: Map<string, number>
) {
  const byDay = new Map<string, { amount: number; expenses: number; doctorShare: number }>();
  const entry = (key: string) => {
    let value = byDay.get(key);
    if (!value) byDay.set(key, (value = { amount: 0, expenses: 0, doctorShare: 0 }));
    return value;
  };
  for (const row of rows) {
    const d = row.createdAt;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    entry(key).amount += serializeAmount(row.amount);
  }
  // expenseDate is a @db.Date column: UTC midnight of the local date, so the UTC date is the clinic day.
  for (const row of expenseDays) entry(row.expenseDate.toISOString().slice(0, 10)).expenses += serializeAmount(row._sum.amount ?? 0);
  for (const [key, share] of doctorShares) entry(key).doctorShare += share;
  // Local midnight (no "Z"), so the browser files each total under the same calendar day.
  return [...byDay.entries()].map(([key, value]) => ({
    createdAt: `${key}T00:00:00`,
    amount: value.amount,
    expenses: value.expenses,
    net: value.amount - value.doctorShare - value.expenses,
  }));
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const today = new Date();
  // "All time" (?all=1): from before the hospital opened to the end of today. It is answered with database
  // totals instead of loading every payment, visit and expense ever recorded, so it stays quick as the
  // history grows. The long lists (transactions, expense and payout detail) are left out: they would grow
  // without limit, and the reports page's download form lists them for a date range instead.
  const allTime = params.get("all") === "1";
  const start = allTime ? new Date(2000, 0, 1) : dateOnly(params.get("start"), new Date(today.getFullYear(), today.getMonth(), today.getDate()));
  const end = allTime ? new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1) : dateOnly(params.get("end"), new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  if (!allTime) end.setDate(end.getDate() + (params.get("end") ? 1 : 0));
  // Bounded to a year so the Yearly chart view has full coverage without pulling the
  // hospital's entire payment history on every dashboard load.
  const yearAgo = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
  // expenseDate and visitDate are `@db.Date` columns — see lib/date-range.ts for why they
  // need UTC-anchored boundaries instead of the plain local-midnight `start`/`end` used for
  // the DateTime (createdAt) queries below.
  const dateColStart = toDateColumnBoundary(start);
  const dateColEnd = toDateColumnBoundary(end);

  const [doctorBalances, doctorShares, payments, allExpenses, patientsSeen, opdReturned, opdDiscounted, sourceTotals, expenseGroups, patientCount, doctorCount, labTestCount, otCaseCount, revenueHistory, admittedNow] = await Promise.all([
    doctorBalancesLifetime(),
    doctorShareForPeriod(allTime ? null : start, allTime ? null : end),
    // All time: only the 8 newest payments are loaded (for the activity list); the totals come from sourceTotals.
    allTime
      ? db.payment.findMany({ where: { status: "PAID", medicineSaleId: null }, orderBy: { createdAt: "desc" }, take: 8, include: paymentInclude }).then((rows) => rows.reverse())
      : db.payment.findMany({ where: { createdAt: { gte: start, lt: end }, status: "PAID", medicineSaleId: null }, orderBy: { createdAt: "asc" }, include: paymentInclude }),
    allTime ? Promise.resolve([]) : db.expense.findMany({ where: { expenseDate: { gte: dateColStart, lt: dateColEnd }, category: { notIn: STORE_EXPENSE_CATEGORIES } }, orderBy: { expenseDate: "asc" }, include: { doctor: true, employee: true } }),
    // Returned slips were refunded, so they are not patients seen (their payment is REFUNDED, so they are also out of collected).
    allTime
      ? db.$queryRaw<{ c: bigint | number }[]>`SELECT COUNT(DISTINCT patient_id) AS c FROM opd_visits WHERE status = 'ACTIVE'`.then((rows) => Number(rows[0]?.c ?? 0))
      : db.opdVisit.findMany({ where: { status: "ACTIVE", visitDate: { gte: dateColStart, lt: dateColEnd } }, select: { patientId: true } }).then((rows) => new Set(rows.map((visit) => visit.patientId)).size),
    // Slips taken back in the period (by the day they were returned), so management sees how much was handed back.
    db.opdVisit.aggregate({ where: { status: "RETURNED", returnedAt: { gte: start, lt: end } }, _count: { _all: true }, _sum: { consultationFee: true } }),
    // Discounts the desk gave in the period (the whole fee waived counts too).
    db.opdVisit.aggregate({ where: { status: "ACTIVE", discountAmount: { gt: 0 }, visitDate: { gte: dateColStart, lt: dateColEnd } }, _count: { _all: true }, _sum: { discountAmount: true } }),
    // Same split as paymentSource() in lib/payment-source.ts (first match wins), added up by the database.
    // Each source is joined, not just checked for an id, because a payment whose visit/sale row no longer
    // exists counts as "Other / unlinked" there.
    allTime
      ? db.$queryRaw<{ src: string; total: unknown }[]>`
          SELECT CASE
            WHEN o.id IS NOT NULL THEN 'OPD'
            WHEN r.id IS NOT NULL THEN r.module
            WHEN ot.id IS NOT NULL THEN 'OT'
            WHEN e.id IS NOT NULL THEN 'EMERGENCY'
            WHEN ad.id IS NOT NULL THEN 'ADMISSION'
            ELSE 'OTHER' END AS src, SUM(p.amount) AS total
          FROM payments p
            LEFT JOIN opd_visits o ON o.id = p.opd_visit_id
            LEFT JOIN diagnostic_receipts r ON r.id = p.receipt_id
            LEFT JOIN ot_cases ot ON ot.id = p.ot_case_id
            LEFT JOIN emergency_visits e ON e.id = p.emergency_visit_id
            LEFT JOIN admissions ad ON ad.id = p.admission_id
          WHERE p.status = 'PAID' AND p.medicine_sale_id IS NULL GROUP BY src`
      : Promise.resolve([]),
    allTime ? db.expense.groupBy({ by: ["category"], where: { category: { notIn: STORE_EXPENSE_CATEGORIES } }, _sum: { amount: true } }) : Promise.resolve([]),
    db.patient.count(),
    db.doctor.count({ where: { active: true } }),
    // Lifetime totals (not date-range scoped), like patientCount/doctorCount above.
    db.diagnosticReceipt.count({ where: { module: "LABORATORY" } }),
    db.otCase.count(),
    db.payment.findMany({ where: { createdAt: { gte: yearAgo }, status: "PAID", medicineSaleId: null }, select: { createdAt: true, amount: true } }),
    // Patients in a bed right now (admitted, or invoiced but not yet discharged).
    db.admission.count({ where: { status: { in: ["ADMITTED", "INVOICED"] } } }),
  ]);

  // The store's handovers go to the Store Admin when there is one, so only those for management are counted below.
  const handoversToUs = await handoverScope("MANAGEMENT");
  const [expenseDays, shareByDay, nicuNow, otCasesInPeriod, emergencyVisits, operatorCash, store, pendingHandovers, wallet, storeCash] = await Promise.all([
    db.expense.groupBy({ by: ["expenseDate"], where: { expenseDate: { gte: toDateColumnBoundary(yearAgo) }, category: { notIn: ["DOCTOR_PAYOUT", ...STORE_EXPENSE_CATEGORIES] } }, _sum: { amount: true } }),
    doctorShareByDay(yearAgo),
    // NICU babies in a bed right now (same statuses as admittedNow).
    db.admission.count({ where: { category: "NICU", status: { in: ["ADMITTED", "INVOICED"] } } }),
    // OT cases opened in the period (cancelled ones left out).
    db.otCase.count({ where: { status: { not: "CANCELLED" }, ...(allTime ? {} : { createdAt: { gte: start, lt: end } }) } }),
    // Minor emergency visits in the period (visitDate is a @db.Date column, hence the date-column boundaries).
    db.emergencyVisit.count({ where: allTime ? {} : { visitDate: { gte: dateColStart, lt: dateColEnd } } }),
    // Cash each front-desk operator and store login is holding right now (since their last "Close my day"), the
    // same figure as their own "Cash in hand" card. Live, not tied to the period picker.
    db.user
      .findMany({ where: { role: { in: ["OPERATOR", "MEDICAL_STORE"] }, active: true }, select: { id: true, name: true, username: true, role: true }, orderBy: { username: "asc" } })
      .then((operators) =>
        Promise.all(
          operators.map(async (op) => ({
            store: op.role === "MEDICAL_STORE",
            operator: `${op.name || op.username}${op.role === "MEDICAL_STORE" ? " (store)" : ""}`,
            cash: op.role === "MEDICAL_STORE" ? (await storeDrawerSummary(op.id, today)).expectedCash : (await drawerSummary(op.id, today)).expectedCash,
          }))
        )
      ),
    // The medical store's sales and profit in the period, by the same rules as the store's Reports page. Its
    // revenue is part of the gross collected and its profit part of the net revenue below.
    storeProfitTotals(start, new Date(end.getTime() - 1)),
    // Cash a counter has handed over that management has not confirmed yet: it is no longer in their drawer
    // and only goes into the admin wallet once received on the Cash received page.
    db.operatorDayClosing.aggregate({ where: { AND: [handoversToUs, { status: "PENDING" }] }, _count: { _all: true }, _sum: { countedCash: true, keptCash: true } }),
    adminWallet(),
    // What the store collected in the period and the cash left of it (Net balance).
    storeCashTotals(start, end),
  ]);

  const totals: Record<string, number> = Object.fromEntries(serviceKeys.map((key) => [key, 0]));
  if (allTime) {
    for (const row of sourceTotals) totals[row.src] = (totals[row.src] ?? 0) + Number(String(row.total ?? 0));
  } else {
    for (const payment of payments) {
      const source = paymentSource(payment);
      totals[source] = (totals[source] ?? 0) + serializeAmount(payment.amount);
    }
  }
  // The store's payments are left out of the loop above (they are not its revenue: credit sales count when paid,
  // and returns come off), so its revenue comes from the store's own figures instead (lib/store-separation.ts).
  totals.MEDICAL_STORE = store.grossCollected;
  const collected = Object.values(totals).reduce((sum, value) => sum + value, 0);
  // The doctor's part of every slip is collected by the hospital but belongs to the doctor, so it
  // comes off the gross as soon as it is earned. Paying the doctor later only clears what the
  // hospital owes them (the Payouts page balance) — it is not a hospital expense, so DOCTOR_PAYOUT
  // rows are kept out of expenses and net revenue, or the doctor's money would be taken off twice.
  const expenses = allExpenses.filter((expense) => expense.category !== "DOCTOR_PAYOUT");
  const doctorPayoutRows = allExpenses.filter((expense) => expense.category === "DOCTOR_PAYOUT");
  const doctorShare = doctorShares.total;
  const hospitalShare = collected - doctorShare;
  // What the medicines sold cost the store: taken off with the store's revenue, so only its profit is in the net.
  const medicineCost = store.costOfGoodsSold;
  // All time reads the per-category sums the database added up; a period adds up the rows it loaded.
  const groupSum = (category: string) => serializeAmount(expenseGroups.find((group) => group.category === category)?._sum.amount ?? 0);
  const doctorPayouts = allTime ? groupSum("DOCTOR_PAYOUT") : doctorPayoutRows.reduce((sum, expense) => sum + serializeAmount(expense.amount), 0);
  const totalExpenses = allTime
    ? expenseGroups.filter((group) => group.category !== "DOCTOR_PAYOUT").reduce((sum, group) => sum + serializeAmount(group._sum.amount ?? 0), 0)
    : expenses.reduce((sum, expense) => sum + serializeAmount(expense.amount), 0);
  const uniquePatients = patientsSeen;

  // ---- Chart data: collected / expenses / payment count per hour, day or month, and money by payment method ----
  const pad = (value: number) => String(value).padStart(2, "0");
  const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // The clinic keeps Pakistan time (UTC+5, no daylight saving); the raw all-time queries below shift by that.
  const spanDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  const granularity: "hour" | "day" | "month" = allTime ? "month" : spanDays <= 1 ? "hour" : spanDays <= 62 ? "day" : "month";
  const keyOf = (d: Date) => (granularity === "hour" ? pad(d.getHours()) : granularity === "day" ? localDay(d) : localDay(d).slice(0, 7));
  const buckets = new Map<string, { key: string; collected: number; expenses: number; payments: number }>();
  const bucket = (key: string) => {
    let entry = buckets.get(key);
    if (!entry) {
      entry = { key, collected: 0, expenses: 0, payments: 0 };
      buckets.set(key, entry);
    }
    return entry;
  };
  const methodTotals = new Map<string, { amount: number; count: number }>();
  let firstActivity: string | null = null;
  if (allTime) {
    const [paymentMonths, expenseMonths, methods, firsts] = await Promise.all([
      db.$queryRaw<{ ym: string; total: unknown; n: bigint | number }[]>`SELECT DATE_FORMAT(DATE_ADD(created_at, INTERVAL 5 HOUR), '%Y-%m') AS ym, SUM(amount) AS total, SUM(amount > 0) AS n FROM payments WHERE status = 'PAID' AND medicine_sale_id IS NULL GROUP BY ym`,
      db.$queryRaw<{ ym: string; total: unknown }[]>`SELECT DATE_FORMAT(expense_date, '%Y-%m') AS ym, SUM(amount) AS total FROM expenses WHERE category NOT IN ('DOCTOR_PAYOUT', 'MEDICAL_STORE_WASTAGE', 'SUPPLIER_REFUND', 'SUPPLIER_PAYMENT') GROUP BY ym`,
      db.$queryRaw<{ method: string; total: unknown; n: bigint | number }[]>`SELECT method, SUM(amount) AS total, SUM(amount > 0) AS n FROM payments WHERE status = 'PAID' AND medicine_sale_id IS NULL GROUP BY method`,
      db.$queryRaw<{ p: Date | null; e: Date | null }[]>`SELECT (SELECT MIN(created_at) FROM payments WHERE status = 'PAID' AND medicine_sale_id IS NULL) AS p, (SELECT MIN(expense_date) FROM expenses WHERE category NOT IN ('MEDICAL_STORE_WASTAGE', 'SUPPLIER_REFUND', 'SUPPLIER_PAYMENT')) AS e`,
    ]);
    for (const row of paymentMonths) {
      const entry = bucket(row.ym);
      entry.collected += Number(String(row.total ?? 0));
      entry.payments += Number(row.n);
    }
    for (const row of expenseMonths) bucket(row.ym).expenses += Number(String(row.total ?? 0));
    for (const row of methods) methodTotals.set(row.method, { amount: Number(String(row.total ?? 0)), count: Number(row.n) });
    const first = [firsts[0]?.p, firsts[0]?.e].filter((value): value is Date => value instanceof Date).sort((a, b) => a.getTime() - b.getTime())[0];
    firstActivity = first ? localDay(first) : localDay(today);
  } else {
    for (const payment of payments) {
      const entry = bucket(keyOf(payment.createdAt));
      // A negative row is money handed back (a discount after payment, an excess advance): it lowers the
      // amount but is not another payment.
      const counted = serializeAmount(payment.amount) > 0 ? 1 : 0;
      entry.collected += serializeAmount(payment.amount);
      entry.payments += counted;
      const method = methodTotals.get(payment.method) ?? { amount: 0, count: 0 };
      method.amount += serializeAmount(payment.amount);
      method.count += counted;
      methodTotals.set(payment.method, method);
    }
    // A hourly view has no expenses: they are filed by date, not by time.
    if (granularity !== "hour") {
      for (const expense of expenses) {
        const day = expense.expenseDate.toISOString().slice(0, 10); // a @db.Date value is UTC midnight
        bucket(granularity === "day" ? day : day.slice(0, 7)).expenses += serializeAmount(expense.amount);
      }
    }
  }
  // Every hour / day / month of the range, so a quiet one shows as an empty bar instead of vanishing.
  const trendKeys: string[] = [];
  if (granularity === "hour") {
    for (let hour = 0; hour < 24; hour++) trendKeys.push(pad(hour));
  } else if (granularity === "day") {
    for (let day = new Date(start); day < end; day.setDate(day.getDate() + 1)) trendKeys.push(localDay(day));
  } else {
    const first = allTime ? [...buckets.keys()].sort()[0] ?? localDay(today).slice(0, 7) : localDay(start).slice(0, 7);
    const last = localDay(new Date(end.getTime() - 86400000)).slice(0, 7);
    let [year, month] = first.split("-").map(Number);
    while (`${year}-${pad(month)}` <= last) {
      trendKeys.push(`${year}-${pad(month)}`);
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }
  const trendPoints = trendKeys.map((key) => buckets.get(key) ?? { key, collected: 0, expenses: 0, payments: 0 });

  function describePayment(payment: (typeof payments)[number]) {
    const party = describePaymentParty(payment);
    const source = paymentSource(payment);
    return {
      id: payment.id,
      patient: party.patientName,
      mrNumber: party.mrNumber,
      doctor: party.doctorName,
      detail: `${party.mrNumber} · ${party.doctorName}`,
      type: source === "OPD" ? "Consultation" : serviceLabels[source] ?? source,
      amount: serializeAmount(payment.amount),
      status: payment.status,
      method: payment.method,
      createdAt: payment.createdAt,
    };
  }
  // The 8 most recent, from the payments already loaded for the totals (sorted oldest first).
  const activity = payments.slice(-8).reverse().map(describePayment);
  // Unlike `activity` (capped to 8, for the on-screen chart), this covers every paid
  // transaction in the selected range — what the PDF/Excel exports need for a complete report.
  const transactions = allTime ? [] : [
    ...payments.map(describePayment),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const expenseDetail = expenses.map((expense) => ({
    id: expense.id,
    category: expense.category,
    linkedTo: expense.doctor?.name ?? expense.employee?.name ?? "General clinic",
    amount: serializeAmount(expense.amount),
    method: expense.method,
    note: expense.note ?? "",
    expenseDate: expense.expenseDate,
  }));
  const doctorPayoutDetail = doctorPayoutRows.map((expense) => ({
    id: expense.id,
    doctor: expense.doctor?.name ?? "",
    amount: serializeAmount(expense.amount),
    method: expense.method,
    note: expense.note ?? "",
    expenseDate: expense.expenseDate,
  }));
  const doctorShareDetail = doctorShares.byDoctor
    .filter((d) => d.doctorShare > 0)
    .map((d) => ({ doctor: d.name, amount: d.doctorShare }))
    .sort((a, b) => b.amount - a.amount);

  return NextResponse.json({
    start: start.toISOString(),
    end: end.toISOString(),
    totals,
    collected,
    doctorShare,
    hospitalShare,
    doctorPayouts,
    // All-time, not tied to the period picker: what doctors have earned, been paid and are still owed.
    doctorRemaining: doctorBalances.totalRemaining,
    doctorEarnedTotal: doctorBalances.totalEarned,
    doctorPaidTotal: doctorBalances.totalPaid,
    totalExpenses,
    medicineCost,
    // Gross collected = net + doctor share + expenses + medicine cost.
    netRevenue: hospitalShare - totalExpenses - medicineCost,
    // The store's own figures for the period (the cards the store dashboard used to show).
    store: {
      grossCollected: store.grossCollected,
      costOfGoodsSold: store.costOfGoodsSold,
      grossProfit: store.grossProfit,
      profitMarginPercent: store.profitMarginPercent,
      linesWithoutCost: store.linesWithoutCost,
      cash: {
        ...storeCash,
        // In the store's drawers right now; null when the period is over, as the net balance is then of an earlier time.
        inHand: end > today ? operatorCash.filter((row) => row.store).reduce((sum, row) => sum + row.cash, 0) : null,
      },
    },
    patientsSeen: uniquePatients,
    nicuNow,
    emergencyVisits,
    operatorCash,
    // Cash management holds right now (confirmed handovers less owner payouts); not tied to the period picker.
    adminWalletBalance: wallet.balance,
    // Handed over by the counters, waiting for management to confirm it (then it joins the wallet).
    pendingHandover: {
      count: pendingHandovers._count._all,
      amount: Number(pendingHandovers._sum.countedCash ?? 0) - Number(pendingHandovers._sum.keptCash ?? 0),
    },
    otCasesInPeriod,
    opdReturns: { count: opdReturned._count._all, amount: serializeAmount(opdReturned._sum.consultationFee ?? 0) },
    opdDiscounts: { count: opdDiscounted._count._all, amount: serializeAmount(opdDiscounted._sum.discountAmount ?? 0) },
    allTime,
    patientCount,
    doctorCount,
    labTestCount,
    otCaseCount,
    admittedNow,
    activity,
    transactions,
    expenseDetail,
    doctorShareDetail,
    doctorPayoutDetail,
    revenueHistory: dailyTotals(revenueHistory, expenseDays, shareByDay),
    // Collected, expenses and payment count per hour (one-day range), day (up to 62 days) or month; and money by method.
    trend: { granularity, points: trendPoints },
    byMethod: [...methodTotals.entries()].map(([method, value]) => ({ method, ...value })).filter((row) => row.amount !== 0 || row.count > 0).sort((a, b) => b.amount - a.amount),
    // All time only: the date of the first payment or expense, so a download form can start there.
    firstActivity,
  });
}
