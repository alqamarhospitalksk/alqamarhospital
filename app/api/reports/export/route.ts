export const runtime = "nodejs";

import { formatDate } from "../../../../lib/format-date";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { toDateColumnBoundary } from "../../../../lib/date-range";
import { doctorShareForPeriod } from "../../../../lib/doctor-share";
import { STORE_EXPENSE_CATEGORIES } from "../../../../lib/store-separation";
import { storeProfitTotals } from "../../../../lib/medical-store-report";
import { describePaymentParty, paymentInclude, paymentSource, serviceLabels } from "../../../../lib/payment-source";

const BRAND = "FF123D3B";
const BRAND_LIGHT = "FFEAF1EF";
const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE1E9E6" } },
  left: { style: "thin", color: { argb: "FFE1E9E6" } },
  bottom: { style: "thin", color: { argb: "FFE1E9E6" } },
  right: { style: "thin", color: { argb: "FFE1E9E6" } },
};
const MONEY_FMT = "#,##0.00";

function dateOnly(value: string | null, fallback: Date) {
  if (!value) return fallback;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// "2026-12-01" -> "Tue 01/12/2026" (calendar maths on the text, so no timezone shift).
function dayHeading(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}  ${formatDate(key)}`;
}

// yyyy-mm-dd of a Date on the server's (clinic) calendar. formatDate() on a Date would read its UTC date and show a day early.
function localDateKey(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
    cell.border = BORDER;
    cell.alignment = { vertical: "middle" };
  });
  row.height = 20;
}

function styleDataRows(sheet: ExcelJS.Worksheet, startRow: number, endRow: number) {
  for (let r = startRow; r <= endRow; r++) {
    const row = sheet.getRow(r);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.border = BORDER;
    });
    if ((r - startRow) % 2 === 1) {
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFAFCFB" } };
      });
    }
  }
}

function addTotalRow(sheet: ExcelJS.Worksheet, label: string, amountColLetter: string, dataStartRow: number, dataEndRow: number, labelColSpan: number) {
  const totalRow = sheet.addRow([]);
  totalRow.getCell(1).value = label;
  sheet.mergeCells(totalRow.number, 1, totalRow.number, labelColSpan);
  const amountCell = totalRow.getCell(labelColSpan + 1);
  amountCell.value = dataEndRow >= dataStartRow ? { formula: `SUM(${amountColLetter}${dataStartRow}:${amountColLetter}${dataEndRow})` } : 0;
  amountCell.numFmt = MONEY_FMT;
  totalRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, color: { argb: "FF123D3B" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } };
    cell.border = { ...BORDER, top: { style: "medium", color: { argb: "FF123D3B" } } };
  });
  return totalRow;
}

function addTitleBlock(sheet: ExcelJS.Worksheet, hospitalName: string, subtitle: string, lastCol: number) {
  const titleRow = sheet.addRow([hospitalName]);
  sheet.mergeCells(titleRow.number, 1, titleRow.number, lastCol);
  titleRow.getCell(1).font = { bold: true, size: 16, color: { argb: "FF123D3B" } };
  titleRow.height = 26;

  const subRow = sheet.addRow([subtitle]);
  sheet.mergeCells(subRow.number, 1, subRow.number, lastCol);
  subRow.getCell(1).font = { italic: true, size: 11, color: { argb: "FF607D76" } };

  sheet.addRow([]);
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role !== "MANAGEMENT") return NextResponse.json({ error: "Management access is required." }, { status: 403 });

  const params = new URL(request.url).searchParams;
  const today = new Date();
  const start = dateOnly(params.get("start"), new Date(today.getFullYear(), today.getMonth(), today.getDate()));
  const end = dateOnly(params.get("end"), new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  end.setDate(end.getDate() + (params.get("end") ? 1 : 0));
  const reportEndInclusive = new Date(end.getTime() - 86400000);
  // expenseDate is a `@db.Date` column — see lib/date-range.ts for why it needs a
  // UTC-anchored boundary instead of the plain local-midnight start/end used for the
  // DateTime (createdAt) payments query below.
  const dateColStart = toDateColumnBoundary(start);
  const dateColEnd = toDateColumnBoundary(end);

  const [payments, allExpenses, hospitalSettings, doctorShares, store] = await Promise.all([
    db.payment.findMany({ where: { createdAt: { gte: start, lt: end }, status: "PAID", medicineSaleId: null }, orderBy: { createdAt: "asc" }, include: paymentInclude }),
    db.expense.findMany({ where: { expenseDate: { gte: dateColStart, lt: dateColEnd }, category: { notIn: STORE_EXPENSE_CATEGORIES } }, orderBy: { expenseDate: "asc" }, include: { doctor: true, employee: true } }),
    db.hospitalSettings.findUnique({ where: { id: 1 } }),
    doctorShareForPeriod(start, end),
    // The medical store's revenue and profit, the same figures as the dashboard and the store's Reports page.
    storeProfitTotals(start, new Date(end.getTime() - 1)),
  ]);

  // Doctor payouts settle money owed to doctors (their share is already taken off the gross below),
  // so they are not hospital expenses — same rule as the dashboard.
  const expenses = allExpenses.filter((expense) => expense.category !== "DOCTOR_PAYOUT");
  const doctorPayouts = allExpenses.filter((expense) => expense.category === "DOCTOR_PAYOUT").reduce((sum, expense) => sum + Number(expense.amount), 0);

  const hospitalName = hospitalSettings?.name || "Al Qamar General Hospital";
  // The store's payments, refunds and expenses are not in the lists (lib/store-separation.ts); its revenue (after
  // discounts and returns) and the cost of what it sold are added as single figures, as on the dashboard.
  const hospitalCollected = payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
  const collected = hospitalCollected + store.grossCollected;
  const doctorShare = doctorShares.total;
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const periodLabel = `Period: ${formatDate(localDateKey(start))} to ${formatDate(localDateKey(reportEndInclusive))}  ·  Generated: ${new Date().toLocaleString("en-GB", { hour12: true })}`;

  const serviceTotals: Record<string, number> = {};
  for (const payment of payments) {
    const source = paymentSource(payment);
    serviceTotals[source] = (serviceTotals[source] ?? 0) + Number(payment.amount);
  }
  serviceTotals.MEDICAL_STORE = store.grossCollected;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Al Qamar General Hospital";
  workbook.created = new Date();

  // Everything goes on ONE sheet, section after section (management asked for no separate tabs and no tab per
  // day): summary, income by service, a line per day, then every day's payments and expenses.
  // Ten columns; the two-column sections put their label across A:F and their figures in G (and H).
  const sheet = workbook.addWorksheet("Report", { views: [{ showGridLines: false }] });
  sheet.columns = [{ width: 14 }, { width: 12 }, { width: 26 }, { width: 16 }, { width: 24 }, { width: 24 }, { width: 16 }, { width: 16 }, { width: 14 }, { width: 30 }];
  addTitleBlock(sheet, hospitalName, periodLabel, 10);

  function sectionBanner(title: string) {
    const banner = sheet.addRow([title.toUpperCase()]);
    sheet.mergeCells(banner.number, 1, banner.number, 10);
    banner.getCell(1).font = { bold: true, size: 13, color: { argb: "FFFFFFFF" } };
    banner.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F8F7F" } };
    banner.height = 24;
  }
  // A row with its label merged across A:F and its values from G on.
  function labelRow(label: string, ...values: ExcelJS.CellValue[]) {
    const row = sheet.addRow([label, null, null, null, null, null, ...values]);
    sheet.mergeCells(row.number, 1, row.number, 6);
    return row;
  }

  // ---- Summary ----
  sectionBanner("Summary");
  styleHeaderRow(labelRow("Metric", "Amount (PKR)"));
  const summaryDataStart = sheet.rowCount + 1;
  labelRow("Report start", formatDate(localDateKey(start)));
  labelRow("Report end", formatDate(localDateKey(reportEndInclusive)));
  const hospitalRowNum = labelRow("Collected by the hospital", hospitalCollected).number;
  const storeRowNum = labelRow("Collected by the medical store (after discounts and returns)", store.grossCollected).number;
  const collectedRowNum = labelRow("Total collected", { formula: `G${hospitalRowNum}+G${storeRowNum}` }).number;
  const doctorShareRowNum = labelRow("Doctor share (owed to doctors)", doctorShare).number;
  const hospitalShareRowNum = labelRow("Hospital share", { formula: `G${collectedRowNum}-G${doctorShareRowNum}` }).number;
  const expensesRowNum = labelRow("Total expenses", totalExpenses).number;
  const medicineRowNum = labelRow("Cost of medicines sold (medical store)", store.costOfGoodsSold).number;
  const netRowNum = labelRow("Net revenue (hospital share - expenses - medicine cost)", { formula: `G${hospitalShareRowNum}-G${expensesRowNum}-G${medicineRowNum}` }).number;
  const payoutsRowNum = labelRow("Doctor payouts made (paid from doctor share)", doctorPayouts).number;
  for (const rowNum of [hospitalRowNum, storeRowNum, collectedRowNum, doctorShareRowNum, hospitalShareRowNum, expensesRowNum, medicineRowNum, netRowNum, payoutsRowNum]) {
    sheet.getCell(`G${rowNum}`).numFmt = MONEY_FMT;
  }
  styleDataRows(sheet, summaryDataStart, sheet.rowCount);
  sheet.getRow(netRowNum).font = { bold: true, color: { argb: "FF123D3B" } };
  sheet.getRow(netRowNum).eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } }; });
  sheet.addRow([]);

  // ---- Income by service ----
  sectionBanner("Income by service");
  styleHeaderRow(labelRow("Service", "Collected (PKR)", "Share"));
  const serviceDataStart = sheet.rowCount + 1;
  const sortedServices = Object.keys(serviceLabels)
    .map((key) => ({ label: serviceLabels[key], amount: serviceTotals[key] ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  for (const row of sortedServices) {
    const excelRow = labelRow(row.label, row.amount, collected > 0 ? row.amount / collected : 0);
    excelRow.getCell(7).numFmt = MONEY_FMT;
    excelRow.getCell(8).numFmt = "0.0%";
  }
  const serviceDataEnd = sheet.rowCount;
  styleDataRows(sheet, serviceDataStart, serviceDataEnd);
  addTotalRow(sheet, "Total", "G", serviceDataStart, serviceDataEnd, 6);
  sheet.addRow([]);

  // ---- Day by day ----
  // One block per calendar day of the range (the server runs on clinic time). Payments and refunds are DateTime
  // columns, so they are grouped by their local date; expenseDate is a UTC-anchored @db.Date, so it uses its UTC date.
  const localKey = localDateKey;
  const utcKey = (value: Date) => value.toISOString().slice(0, 10);
  type DayRow = { when: Date | null; type: string; name: string; mr: string; doctor: string; what: string; income: number; expense: number; method: string; note: string };
  const dayRows = new Map<string, DayRow[]>();
  const dayList: string[] = [];
  // Days after today have nothing yet, so "this month" stops at today instead of listing empty future days.
  const lastDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  for (let cursor = new Date(start); cursor < end && cursor < lastDay; cursor.setDate(cursor.getDate() + 1)) {
    const key = localKey(cursor);
    dayList.push(key);
    dayRows.set(key, []);
  }
  for (const payment of payments) {
    const party = describePaymentParty(payment);
    dayRows.get(localKey(payment.createdAt))?.push({
      when: payment.createdAt,
      type: "Income",
      name: party.patientName,
      mr: party.mrNumber,
      doctor: party.doctorName,
      what: serviceLabels[paymentSource(payment)] ?? "Other",
      income: Number(payment.amount),
      expense: 0,
      method: payment.method.replaceAll("_", " "),
      note: "",
    });
  }
  for (const expense of expenses) {
    dayRows.get(utcKey(expense.expenseDate))?.push({
      when: null,
      type: "Expense",
      name: expense.doctor?.name ?? expense.employee?.name ?? "General clinic",
      mr: "",
      doctor: "",
      what: expense.category.replaceAll("_", " "),
      income: 0,
      expense: Number(expense.amount),
      method: expense.method.replaceAll("_", " "),
      note: expense.note ?? "",
    });
  }
  const payoutsByDay = new Map<string, number>();
  for (const expense of allExpenses) {
    if (expense.category !== "DOCTOR_PAYOUT") continue;
    const key = utcKey(expense.expenseDate);
    payoutsByDay.set(key, (payoutsByDay.get(key) ?? 0) + Number(expense.amount));
  }

  // ---- One line per day ----
  // The days list the hospital's own payments; the store's sales are one figure in the summary above.
  sectionBanner("Daily summary (hospital payments)");
  const dailyHeader = sheet.addRow(["Date", "Payments", "Collected (PKR)", "Expenses (PKR)", "Paid to doctors (PKR)", "Collected - expenses (PKR)"]);
  styleHeaderRow(dailyHeader);
  const dailyStart = sheet.rowCount + 1;
  for (const key of dayList) {
    const rows = dayRows.get(key) ?? [];
    const dayCollected = rows.reduce((sum, row) => sum + row.income, 0);
    const dayExpenses = rows.reduce((sum, row) => sum + row.expense, 0);
    const row = sheet.addRow([formatDate(key), rows.filter((item) => item.type === "Income").length, dayCollected, dayExpenses, payoutsByDay.get(key) ?? 0, dayCollected - dayExpenses]);
    for (const col of [3, 4, 5, 6]) row.getCell(col).numFmt = MONEY_FMT;
  }
  const dailyEnd = sheet.rowCount;
  styleDataRows(sheet, dailyStart, dailyEnd);
  const dailyTotal = sheet.addRow(["Total", { formula: `SUM(B${dailyStart}:B${dailyEnd})` }, ...["C", "D", "E", "F"].map((col) => ({ formula: `SUM(${col}${dailyStart}:${col}${dailyEnd})` }))]);
  for (const col of [3, 4, 5, 6]) dailyTotal.getCell(col).numFmt = MONEY_FMT;
  dailyTotal.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, color: { argb: "FF123D3B" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } };
    cell.border = { ...BORDER, top: { style: "medium", color: { argb: "FF123D3B" } } };
  });
  sheet.addRow([]);

  const sortDay = (key: string) => (dayRows.get(key) ?? []).sort((a, b) => (a.when?.getTime() ?? Infinity) - (b.when?.getTime() ?? Infinity));

  // One day's banner, its payments/refunds/expenses and its total, written at the bottom of the given sheet.
  function writeDay(key: string) {
    const rows = sortDay(key);
    const banner = sheet.addRow([dayHeading(key)]);
    sheet.mergeCells(banner.number, 1, banner.number, 10);
    banner.getCell(1).font = { bold: true, size: 12, color: { argb: "FFFFFFFF" } };
    banner.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } };
    banner.height = 22;
    if (rows.length === 0) {
      const empty = sheet.addRow(["No payments or expenses on this day."]);
      sheet.mergeCells(empty.number, 1, empty.number, 10);
      empty.getCell(1).font = { italic: true, color: { argb: "FF77908B" } };
      sheet.addRow([]);
      return;
    }
    styleHeaderRow(sheet.addRow(["Time", "Type", "Patient / linked to", "MR Number", "Doctor", "Service / category", "Income (PKR)", "Expense (PKR)", "Method", "Note"]));
    const first = sheet.rowCount + 1;
    for (const item of rows) {
      const time = item.when ? item.when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true }) : "";
      const excelRow = sheet.addRow([time, item.type, item.name, item.mr, item.doctor, item.what, item.income || null, item.expense || null, item.method, item.note]);
      excelRow.getCell(7).numFmt = MONEY_FMT;
      excelRow.getCell(8).numFmt = MONEY_FMT;
    }
    const last = sheet.rowCount;
    styleDataRows(sheet, first, last);
    const total = sheet.addRow(["Day total"]);
    sheet.mergeCells(total.number, 1, total.number, 6);
    total.getCell(7).value = { formula: `SUM(G${first}:G${last})` };
    total.getCell(8).value = { formula: `SUM(H${first}:H${last})` };
    total.getCell(7).numFmt = MONEY_FMT;
    total.getCell(8).numFmt = MONEY_FMT;
    total.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { bold: true, color: { argb: "FF123D3B" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } };
      cell.border = { ...BORDER, top: { style: "medium", color: { argb: "FF123D3B" } } };
    });
    sheet.addRow([]);
  }

  // ---- Every day's payments, refunds and expenses, one block per day ----
  sectionBanner("Day by day detail");
  for (const key of dayList) writeDay(key);

  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="careledger-report-${start.toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
