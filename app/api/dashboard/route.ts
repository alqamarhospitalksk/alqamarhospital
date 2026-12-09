import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { toDateColumnBoundary } from "../../../lib/date-range";
import { doctorBalancesLifetime, doctorShareForPeriod } from "../../../lib/doctor-share";
import { storeRefundsForPeriod } from "../../../lib/store-refunds";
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
// dashboard response grow with every patient, so the payments are added up per clinic day here.
function dailyTotals(rows: { createdAt: Date; amount: { toString(): string } }[]) {
  const byDay = new Map<string, number>();
  for (const row of rows) {
    const d = row.createdAt;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    byDay.set(key, (byDay.get(key) ?? 0) + serializeAmount(row.amount));
  }
  // Local midnight (no "Z"), so the browser files each total under the same calendar day.
  return [...byDay.entries()].map(([key, amount]) => ({ createdAt: `${key}T00:00:00`, amount }));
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

  const [doctorBalances, storeRefunds, doctorShares, payments, allExpenses, patientsSeen, opdReturned, opdDiscounted, sourceTotals, expenseGroups, patientCount, doctorCount, labTestCount, otCaseCount, revenueHistory, admittedNow] = await Promise.all([
    doctorBalancesLifetime(),
    storeRefundsForPeriod(start, end),
    doctorShareForPeriod(allTime ? null : start, allTime ? null : end),
    // All time: only the 8 newest payments are loaded (for the activity list); the totals come from sourceTotals.
    allTime
      ? db.payment.findMany({ where: { status: "PAID" }, orderBy: { createdAt: "desc" }, take: 8, include: paymentInclude }).then((rows) => rows.reverse())
      : db.payment.findMany({ where: { createdAt: { gte: start, lt: end }, status: "PAID" }, orderBy: { createdAt: "asc" }, include: paymentInclude }),
    allTime ? Promise.resolve([]) : db.expense.findMany({ where: { expenseDate: { gte: dateColStart, lt: dateColEnd } }, orderBy: { expenseDate: "asc" }, include: { doctor: true, employee: true } }),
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
            WHEN ms.id IS NOT NULL THEN 'MEDICAL_STORE'
            WHEN ad.id IS NOT NULL THEN 'ADMISSION'
            ELSE 'OTHER' END AS src, SUM(p.amount) AS total
          FROM payments p
            LEFT JOIN opd_visits o ON o.id = p.opd_visit_id
            LEFT JOIN diagnostic_receipts r ON r.id = p.receipt_id
            LEFT JOIN ot_cases ot ON ot.id = p.ot_case_id
            LEFT JOIN emergency_visits e ON e.id = p.emergency_visit_id
            LEFT JOIN medicine_sales ms ON ms.id = p.medicine_sale_id
            LEFT JOIN admissions ad ON ad.id = p.admission_id
          WHERE p.status = 'PAID' GROUP BY src`
      : Promise.resolve([]),
    allTime ? db.expense.groupBy({ by: ["category"], _sum: { amount: true } }) : Promise.resolve([]),
    db.patient.count(),
    db.doctor.count({ where: { active: true } }),
    // Lifetime totals (not date-range scoped), like patientCount/doctorCount above.
    db.diagnosticReceipt.count({ where: { module: "LABORATORY" } }),
    db.otCase.count(),
    db.payment.findMany({ where: { createdAt: { gte: yearAgo }, status: "PAID" }, select: { createdAt: true, amount: true } }),
    // Patients in a bed right now (admitted, or invoiced but not yet discharged).
    db.admission.count({ where: { status: { in: ["ADMITTED", "INVOICED"] } } }),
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
  // Medicine returns were paid back to customers, so they come off the medical-store income.
  totals.MEDICAL_STORE -= storeRefunds.total;
  const collected = Object.values(totals).reduce((sum, value) => sum + value, 0) - storeRefunds.total;
  // The doctor's part of every slip is collected by the hospital but belongs to the doctor, so it
  // comes off the gross as soon as it is earned. Paying the doctor later only clears what the
  // hospital owes them (the Payouts page balance) — it is not a hospital expense, so DOCTOR_PAYOUT
  // rows are kept out of expenses and net revenue, or the doctor's money would be taken off twice.
  const expenses = allExpenses.filter((expense) => expense.category !== "DOCTOR_PAYOUT");
  const doctorPayoutRows = allExpenses.filter((expense) => expense.category === "DOCTOR_PAYOUT");
  const doctorShare = doctorShares.total;
  const hospitalShare = collected - doctorShare;
  // All time reads the per-category sums the database added up; a period adds up the rows it loaded.
  const groupSum = (category: string) => serializeAmount(expenseGroups.find((group) => group.category === category)?._sum.amount ?? 0);
  const doctorPayouts = allTime ? groupSum("DOCTOR_PAYOUT") : doctorPayoutRows.reduce((sum, expense) => sum + serializeAmount(expense.amount), 0);
  const totalExpenses = allTime
    ? expenseGroups.filter((group) => group.category !== "DOCTOR_PAYOUT").reduce((sum, group) => sum + serializeAmount(group._sum.amount ?? 0), 0)
    : expenses.reduce((sum, expense) => sum + serializeAmount(expense.amount), 0);
  // MEDICAL_STORE_WASTAGE is a positive expense (cash cut for damaged/expired stock);
  // SUPPLIER_REFUND is stored as a negative expense (cash added back), so its magnitude here
  // is the abs value for display — both already net correctly into totalExpenses above.
  const medicineWastage = allTime ? groupSum("MEDICAL_STORE_WASTAGE") : expenses.filter((e) => e.category === "MEDICAL_STORE_WASTAGE").reduce((sum, e) => sum + serializeAmount(e.amount), 0);
  const supplierRefunds = allTime ? Math.abs(groupSum("SUPPLIER_REFUND")) : expenses.filter((e) => e.category === "SUPPLIER_REFUND").reduce((sum, e) => sum + Math.abs(serializeAmount(e.amount)), 0);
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
      db.$queryRaw<{ ym: string; total: unknown; n: bigint | number }[]>`SELECT DATE_FORMAT(DATE_ADD(created_at, INTERVAL 5 HOUR), '%Y-%m') AS ym, SUM(amount) AS total, COUNT(*) AS n FROM payments WHERE status = 'PAID' GROUP BY ym`,
      db.$queryRaw<{ ym: string; total: unknown }[]>`SELECT DATE_FORMAT(expense_date, '%Y-%m') AS ym, SUM(amount) AS total FROM expenses WHERE category <> 'DOCTOR_PAYOUT' GROUP BY ym`,
      db.$queryRaw<{ method: string; total: unknown; n: bigint | number }[]>`SELECT method, SUM(amount) AS total, COUNT(*) AS n FROM payments WHERE status = 'PAID' GROUP BY method`,
      db.$queryRaw<{ p: Date | null; e: Date | null }[]>`SELECT (SELECT MIN(created_at) FROM payments WHERE status = 'PAID') AS p, (SELECT MIN(expense_date) FROM expenses) AS e`,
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
      entry.collected += serializeAmount(payment.amount);
      entry.payments += 1;
      const method = methodTotals.get(payment.method) ?? { amount: 0, count: 0 };
      method.amount += serializeAmount(payment.amount);
      method.count += 1;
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
  for (const refund of storeRefunds.rows) bucket(keyOf(refund.createdAt)).collected -= refund.amount;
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
    ...storeRefunds.rows.map((r) => ({
      id: -r.id,
      patient: r.customer,
      mrNumber: r.mrNumber,
      doctor: "",
      detail: `${r.mrNumber} · ${r.returnNumber}`,
      type: "Medical store refund",
      amount: -r.amount,
      status: "REFUNDED",
      method: "CASH",
      createdAt: r.createdAt,
    })),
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
    storeRefunds: storeRefunds.total,
    totalExpenses,
    medicineWastage,
    supplierRefunds,
    netRevenue: hospitalShare - totalExpenses,
    patientsSeen: uniquePatients,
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
    revenueHistory: dailyTotals(revenueHistory),
    // Collected, expenses and payment count per hour (one-day range), day (up to 62 days) or month; and money by method.
    trend: { granularity, points: trendPoints },
    byMethod: [...methodTotals.entries()].map(([method, value]) => ({ method, ...value })).filter((row) => row.amount !== 0 || row.count > 0).sort((a, b) => b.amount - a.amount),
    // All time only: the date of the first payment or expense, so a download form can start there.
    firstActivity,
  });
}
