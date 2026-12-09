export const runtime = "nodejs";

import { formatDate } from "../../../../lib/format-date";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { toDateColumnBoundary } from "../../../../lib/date-range";
import { doctorShareForPeriod } from "../../../../lib/doctor-share";
import { storeRefundsForPeriod } from "../../../../lib/store-refunds";
import { describePaymentParty, paymentInclude, paymentSource, serviceLabels } from "../../../../lib/payment-source";

const BRAND = "FF123D3B";
const BRAND_LIGHT = "FFEAF1EF";
const BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFE1E9E6" } },
  left: { style: "thin", color: { argb: "FFE1E9E6" } },
  bottom: { style: "thin", color: { argb: "FFE1E9E6" } },
  right: { style: "thin", color: { argb: "FFE1E9E6" } },
};
const DATE_FMT = "dd-mmm-yyyy hh:mm AM/PM";
const MONEY_FMT = "#,##0.00";

function dateOnly(value: string | null, fallback: Date) {
  if (!value) return fallback;
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

const DAY_SHEET_MAX_DAYS = 62;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// "2026-12-01" -> "Tue 01/12/2026" (calendar maths on the text, so no timezone shift).
function dayHeading(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}  ${formatDate(key)}`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// A week gets "Monday 07 Dec", "Tuesday 08 Dec"; a longer range gets "01 Dec Tue", "02 Dec Wed" so the days read 1, 2, 3...
// (Excel tab names may not contain "/", and the date is kept so two months in one file never clash.)
function sheetNameForDay(key: string, short: boolean) {
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dayMonth = `${String(d).padStart(2, "0")} ${MONTHS[m - 1]}`;
  return short ? `${dayMonth} ${WEEKDAYS[weekday]}` : `${WEEKDAY_NAMES[weekday]} ${dayMonth}`;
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

  const [payments, allExpenses, hospitalSettings, doctorShares, storeRefunds] = await Promise.all([
    db.payment.findMany({ where: { createdAt: { gte: start, lt: end }, status: "PAID" }, orderBy: { createdAt: "asc" }, include: paymentInclude }),
    db.expense.findMany({ where: { expenseDate: { gte: dateColStart, lt: dateColEnd } }, orderBy: { expenseDate: "asc" }, include: { doctor: true, employee: true } }),
    db.hospitalSettings.findUnique({ where: { id: 1 } }),
    doctorShareForPeriod(start, end),
    storeRefundsForPeriod(start, end),
  ]);

  // Doctor payouts settle money owed to doctors (their share is already taken off the gross below),
  // so they are not hospital expenses — same rule as the dashboard.
  const expenses = allExpenses.filter((expense) => expense.category !== "DOCTOR_PAYOUT");
  const doctorPayouts = allExpenses.filter((expense) => expense.category === "DOCTOR_PAYOUT").reduce((sum, expense) => sum + Number(expense.amount), 0);

  const hospitalName = hospitalSettings?.name || "Al Qamar General Hospital";
  // Medicine returns were paid back to customers, so they come off the gross (and the medical-store line).
  const collected = payments.reduce((sum, payment) => sum + Number(payment.amount), 0) - storeRefunds.total;
  const doctorShare = doctorShares.total;
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const periodLabel = `Period: ${formatDate(localDateKey(start))} to ${formatDate(localDateKey(reportEndInclusive))}  ·  Generated: ${new Date().toLocaleString("en-GB", { hour12: true })}`;

  const serviceTotals: Record<string, number> = {};
  for (const payment of payments) {
    const source = paymentSource(payment);
    serviceTotals[source] = (serviceTotals[source] ?? 0) + Number(payment.amount);
  }
  serviceTotals.MEDICAL_STORE = (serviceTotals.MEDICAL_STORE ?? 0) - storeRefunds.total;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Al Qamar General Hospital";
  workbook.created = new Date();

  // ---- Summary sheet ----
  const summary = workbook.addWorksheet("Summary", { views: [{ showGridLines: false }] });
  summary.columns = [{ key: "metric", width: 42 }, { key: "amount", width: 22 }];
  addTitleBlock(summary, hospitalName, periodLabel, 2);
  const summaryHeaderRow = summary.addRow(["Metric", "Amount (PKR)"]);
  styleHeaderRow(summaryHeaderRow);
  const summaryDataStart = summary.rowCount + 1;
  summary.addRow(["Report start", formatDate(localDateKey(start))]);
  summary.addRow(["Report end", formatDate(localDateKey(reportEndInclusive))]);
  const collectedRowNum = summary.rowCount + 1;
  summary.addRow(["Total collected", collected]);
  const doctorShareRowNum = summary.rowCount + 1;
  summary.addRow(["Doctor share (owed to doctors)", doctorShare]);
  const hospitalShareRowNum = summary.rowCount + 1;
  summary.addRow(["Hospital share", { formula: `B${collectedRowNum}-B${doctorShareRowNum}` }]);
  const expensesRowNum = summary.rowCount + 1;
  summary.addRow(["Total expenses", totalExpenses]);
  const netRowNum = summary.rowCount + 1;
  summary.addRow(["Net revenue (hospital share - expenses)", { formula: `B${hospitalShareRowNum}-B${expensesRowNum}` }]);
  const payoutsRowNum = summary.rowCount + 1;
  summary.addRow(["Doctor payouts made (paid from doctor share)", doctorPayouts]);
  for (const rowNum of [collectedRowNum, doctorShareRowNum, hospitalShareRowNum, expensesRowNum, netRowNum, payoutsRowNum]) {
    summary.getCell(`B${rowNum}`).numFmt = MONEY_FMT;
  }
  summary.getRow(netRowNum).font = { bold: true, color: { argb: "FF123D3B" } };
  summary.getRow(netRowNum).eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } }; });
  styleDataRows(summary, summaryDataStart, summary.rowCount);
  summary.views = [{ state: "frozen", ySplit: summaryHeaderRow.number, showGridLines: false }];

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
  for (const refund of storeRefunds.rows) {
    dayRows.get(localKey(refund.createdAt))?.push({ when: refund.createdAt, type: "Refund", name: refund.customer, mr: refund.mrNumber, doctor: "", what: "Medical store refund", income: -refund.amount, expense: 0, method: "CASH", note: "" });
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

  const dailySheet = workbook.addWorksheet("Daily Summary", { views: [{ showGridLines: false }] });
  dailySheet.columns = [{ width: 16 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 22 }];
  addTitleBlock(dailySheet, hospitalName, periodLabel, 6);
  const dailyHeader = dailySheet.addRow(["Date", "Payments", "Collected (PKR)", "Expenses (PKR)", "Paid to doctors (PKR)", "Collected - expenses (PKR)"]);
  styleHeaderRow(dailyHeader);
  const dailyStart = dailySheet.rowCount + 1;
  for (const key of dayList) {
    const rows = dayRows.get(key) ?? [];
    const dayCollected = rows.reduce((sum, row) => sum + row.income, 0);
    const dayExpenses = rows.reduce((sum, row) => sum + row.expense, 0);
    const row = dailySheet.addRow([formatDate(key), rows.filter((item) => item.type === "Income").length, dayCollected, dayExpenses, payoutsByDay.get(key) ?? 0, dayCollected - dayExpenses]);
    for (const col of [3, 4, 5, 6]) row.getCell(col).numFmt = MONEY_FMT;
  }
  const dailyEnd = dailySheet.rowCount;
  styleDataRows(dailySheet, dailyStart, dailyEnd);
  const dailyTotal = dailySheet.addRow(["Total", { formula: `SUM(B${dailyStart}:B${dailyEnd})` }, ...["C", "D", "E", "F"].map((col) => ({ formula: `SUM(${col}${dailyStart}:${col}${dailyEnd})` }))]);
  for (const col of [3, 4, 5, 6]) dailyTotal.getCell(col).numFmt = MONEY_FMT;
  dailyTotal.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { bold: true, color: { argb: "FF123D3B" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } };
    cell.border = { ...BORDER, top: { style: "medium", color: { argb: "FF123D3B" } } };
  });
  dailySheet.views = [{ state: "frozen", ySplit: dailyHeader.number, showGridLines: false }];

  const DETAIL_COLUMNS = [{ width: 12 }, { width: 10 }, { width: 26 }, { width: 14 }, { width: 24 }, { width: 24 }, { width: 16 }, { width: 16 }, { width: 14 }, { width: 30 }];
  const sortDay = (key: string) => (dayRows.get(key) ?? []).sort((a, b) => (a.when?.getTime() ?? Infinity) - (b.when?.getTime() ?? Infinity));

  // One day's banner, its payments/refunds/expenses and its total, written at the bottom of the given sheet.
  function writeDay(sheet: ExcelJS.Worksheet, key: string) {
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

  // All days in one sheet, one block per day.
  const detailSheet = workbook.addWorksheet("Day by Day", { views: [{ showGridLines: false }] });
  detailSheet.columns = DETAIL_COLUMNS;
  addTitleBlock(detailSheet, hospitalName, periodLabel, 10);
  for (const key of dayList) writeDay(detailSheet, key);

  // For a week or a month (up to two months) every day also gets a sheet of its own, so each day opens as its own tab.
  const perDayTabs = dayList.length <= DAY_SHEET_MAX_DAYS;
  if (perDayTabs) {
    for (const key of dayList) {
      const sheet = workbook.addWorksheet(sheetNameForDay(key, dayList.length > 7), { views: [{ showGridLines: false }] });
      sheet.columns = DETAIL_COLUMNS;
      addTitleBlock(sheet, hospitalName, periodLabel, 10);
      writeDay(sheet, key);
    }
  }


  // ---- Income by Service sheet ----
  const serviceSheet = workbook.addWorksheet("Income by Service", { views: [{ showGridLines: false }] });
  serviceSheet.columns = [{ key: "service", width: 28 }, { key: "amount", width: 20 }, { key: "share", width: 14 }];
  addTitleBlock(serviceSheet, hospitalName, periodLabel, 3);
  const serviceHeaderRow = serviceSheet.addRow(["Service", "Collected (PKR)", "Share"]);
  styleHeaderRow(serviceHeaderRow);
  const serviceDataStart = serviceSheet.rowCount + 1;
  const sortedServices = Object.keys(serviceLabels)
    .map((key) => ({ label: serviceLabels[key], amount: serviceTotals[key] ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  for (const row of sortedServices) {
    const excelRow = serviceSheet.addRow([row.label, row.amount, collected > 0 ? row.amount / collected : 0]);
    excelRow.getCell(2).numFmt = MONEY_FMT;
    excelRow.getCell(3).numFmt = "0.0%";
  }
  const serviceDataEnd = serviceSheet.rowCount;
  styleDataRows(serviceSheet, serviceDataStart, serviceDataEnd);
  addTotalRow(serviceSheet, "Total", "B", serviceDataStart, serviceDataEnd, 1);
  serviceSheet.autoFilter = { from: { row: serviceHeaderRow.number, column: 1 }, to: { row: serviceHeaderRow.number, column: 3 } };
  serviceSheet.views = [{ state: "frozen", ySplit: serviceHeaderRow.number, showGridLines: false }];

  // ---- Income (transaction detail) sheet ----
  const transactionSheet = workbook.addWorksheet("All Income", { views: [{ showGridLines: false }] });
  transactionSheet.columns = [
    { key: "date", width: 20 },
    { key: "patient", width: 24 },
    { key: "mrNumber", width: 16 },
    { key: "doctor", width: 24 },
    { key: "service", width: 20 },
    { key: "amount", width: 16 },
    { key: "method", width: 16 },
  ];
  addTitleBlock(transactionSheet, hospitalName, periodLabel, 7);
  const incomeHeaderRow = transactionSheet.addRow(["Date", "Patient", "MR Number", "Doctor", "Service", "Amount (PKR)", "Method"]);
  styleHeaderRow(incomeHeaderRow);
  const incomeDataStart = transactionSheet.rowCount + 1;
  for (const payment of payments) {
    const party = describePaymentParty(payment);
    const excelRow = transactionSheet.addRow([
      payment.createdAt,
      party.patientName,
      party.mrNumber,
      party.doctorName,
      serviceLabels[paymentSource(payment)] ?? "Other",
      Number(payment.amount),
      payment.method.replaceAll("_", " "),
    ]);
    excelRow.getCell(1).numFmt = DATE_FMT;
    excelRow.getCell(6).numFmt = MONEY_FMT;
  }
  for (const refund of storeRefunds.rows) {
    const excelRow = transactionSheet.addRow([refund.createdAt, refund.customer, refund.mrNumber, "", "Medical store refund", -refund.amount, "CASH"]);
    excelRow.getCell(1).numFmt = DATE_FMT;
    excelRow.getCell(6).numFmt = MONEY_FMT;
  }
  const incomeDataEnd = transactionSheet.rowCount;
  styleDataRows(transactionSheet, incomeDataStart, incomeDataEnd);
  addTotalRow(transactionSheet, "Total collected", "F", incomeDataStart, incomeDataEnd, 5);
  transactionSheet.autoFilter = { from: { row: incomeHeaderRow.number, column: 1 }, to: { row: incomeHeaderRow.number, column: 7 } };
  transactionSheet.views = [{ state: "frozen", ySplit: incomeHeaderRow.number, showGridLines: false }];

  // ---- Expenses sheet ----
  const expenseSheet = workbook.addWorksheet("All Expenses", { views: [{ showGridLines: false }] });
  expenseSheet.columns = [
    { key: "date", width: 20 },
    { key: "category", width: 22 },
    { key: "linked", width: 24 },
    { key: "amount", width: 16 },
    { key: "method", width: 16 },
    { key: "note", width: 36 },
  ];
  addTitleBlock(expenseSheet, hospitalName, periodLabel, 6);
  const expenseHeaderRow = expenseSheet.addRow(["Date", "Category", "Linked To", "Amount (PKR)", "Method", "Note"]);
  styleHeaderRow(expenseHeaderRow);
  const expenseDataStart = expenseSheet.rowCount + 1;
  for (const expense of expenses) {
    const excelRow = expenseSheet.addRow([
      expense.expenseDate,
      expense.category.replaceAll("_", " "),
      expense.doctor?.name ?? expense.employee?.name ?? "General clinic",
      Number(expense.amount),
      expense.method.replaceAll("_", " "),
      expense.note ?? "",
    ]);
    excelRow.getCell(1).numFmt = DATE_FMT;
    excelRow.getCell(4).numFmt = MONEY_FMT;
  }
  const expenseDataEnd = expenseSheet.rowCount;
  styleDataRows(expenseSheet, expenseDataStart, expenseDataEnd);
  addTotalRow(expenseSheet, "Total expenses", "D", expenseDataStart, expenseDataEnd, 3);
  expenseSheet.autoFilter = { from: { row: expenseHeaderRow.number, column: 1 }, to: { row: expenseHeaderRow.number, column: 6 } };
  expenseSheet.views = [{ state: "frozen", ySplit: expenseHeaderRow.number, showGridLines: false }];

  // With a tab per day, the combined "Day by Day" sheet and the flat all-range lists only repeat the same rows, so leave
  // them out; a long range (no day tabs) keeps them.
  if (perDayTabs) {
    workbook.removeWorksheet(detailSheet.id);
    workbook.removeWorksheet(transactionSheet.id);
    workbook.removeWorksheet(expenseSheet.id);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="careledger-report-${start.toISOString().slice(0, 10)}.xlsx"`,
    },
  });
}
