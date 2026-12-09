"use client";
import { DateInput } from "../date-input";

import { useEffect, useState } from "react";
import { Box, Button, Flex, Grid, Heading, HStack, Link, Text, VStack } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faArrowTrendUp, faCoins, faDownload, faFileExcel, faFilePdf, faHandHoldingDollar, faHospital, faSackDollar, faUserDoctor, faUserGroup, faXmark } from "@fortawesome/free-solid-svg-icons";
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "react-toastify";
import { StatCard } from "../stat-card";
import { Segmented } from "../dashboard-ui";
import { serviceLabels } from "../../lib/payment-source";
import { formatDate } from "../../lib/format-date";
import { ACCENT, ACCENT_LIGHT, ChartCard, DonutWithLegend, EmptyChart, Funnel, Headline, SERIES_COLORS, SimpleBars, TrendArea } from "../medical-store/store-charts";
import { foldSlices, methodSlices, serviceSlices, trendArea, trendBars, trendUnit, type MethodRow, type TrendData } from "../finance-chart-data";

type TransactionRow = { id: number; patient: string; mrNumber: string; doctor: string; detail: string; type: string; amount: number; status: string; method: string; createdAt: string };
type ExpenseRow = { id: number; category: string; linkedTo: string; amount: number; method: string; note: string; expenseDate: string };
type Report = {
  totals: Record<string, number>;
  collected: number;
  doctorShare: number;
  doctorPayouts: number;
  hospitalShare: number;
  totalExpenses: number;
  netRevenue: number;
  patientsSeen: number;
  opdReturns: { count: number; amount: number };
  opdDiscounts: { count: number; amount: number };
  trend: TrendData;
  byMethod: MethodRow[];
  doctorShareDetail: { doctor: string; amount: number }[];
  firstActivity: string | null;
  allTime: boolean;
  activity: { id: number; patient: string; detail: string; type: string; amount: number; status: string }[];
  transactions: TransactionRow[];
  expenseDetail: ExpenseRow[];
};

const money = (value: number) =>
  `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

const chartTooltipStyle = { borderRadius: 8, border: "1px solid #e1e9e6", fontSize: 12, boxShadow: "0 8px 20px rgba(18,59,59,0.12)" };
const chartAxisTick = { fontSize: 12, fill: "#898781" };
const chartYAxisTick = { fontSize: 12, fill: "#3e5e58", fontWeight: 600 };
const compactMoney = (val: number) => {
  if (val >= 100000) return `${(val / 100000).toFixed(val % 100000 === 0 ? 0 : 1)}L`;
  if (val >= 1000) return `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}K`;
  return String(val);
};

const emptyReport: Report = { totals: {}, collected: 0, doctorShare: 0, doctorPayouts: 0, hospitalShare: 0, totalExpenses: 0, netRevenue: 0, patientsSeen: 0, opdReturns: { count: 0, amount: 0 }, opdDiscounts: { count: 0, amount: 0 }, trend: { granularity: "day", points: [] }, byMethod: [], doctorShareDetail: [], firstActivity: null, allTime: false, activity: [], transactions: [], expenseDetail: [] };

type Period = "daily" | "yesterday" | "weekly" | "monthly" | "custom" | "all";

function toDateStr(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function periodRange(period: "daily" | "yesterday" | "weekly" | "monthly") {
  const now = new Date();
  const end = toDateStr(now);
  if (period === "daily") return { start: end, end };
  if (period === "yesterday") {
    const yesterday = toDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    return { start: yesterday, end: yesterday };
  }
  if (period === "weekly") {
    const day = now.getDay(); // 0 = Sunday
    const diffToMonday = day === 0 ? 6 : day - 1;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday);
    return { start: toDateStr(monday), end };
  }
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return { start: toDateStr(firstOfMonth), end };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}

// Build print HTML as plain string concatenation — no template literal with </script> issues
function buildPrintHtml(start: string, end: string, report: Report, hospitalName: string, hospitalLogo: string): string {
  const clinicName = escapeHtml(hospitalName || "Al Qamar General Hospital");
  const css = [
    "@page{size:A4 portrait;margin:14mm 12mm}",
    "*{box-sizing:border-box;margin:0;padding:0}",
    "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;color:#1a1a1a;background:white}",
    ".letterhead{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:2px solid #333;padding-bottom:14px;margin-bottom:18px}",
    ".letterhead-id{display:flex;align-items:center;gap:12px}",
    ".letterhead-id img{width:46px;height:46px;object-fit:contain;border-radius:8px}",
    ".letterhead-id h1{font-size:19px;font-weight:800;color:#111;letter-spacing:-0.02em}",
    ".letterhead-id p{font-size:11px;color:#555;margin-top:2px;text-transform:uppercase;letter-spacing:0.06em}",
    ".letterhead-meta{text-align:right;font-size:11px;color:#333;line-height:1.6}",
    ".letterhead-meta strong{color:#111}",
    ".card{margin-bottom:18px;border:1px solid #ddd;border-radius:6px;overflow:hidden;page-break-inside:avoid}",
    ".card-head{padding:12px 16px;background:#f5f5f5;border-bottom:1px solid #ddd;page-break-after:avoid}",
    ".card.day{page-break-inside:auto}",
    ".card.day.busy{page-break-before:always}",
    ".card-head h2{font-size:14px;font-weight:700;color:#111}",
    "table{width:100%;border-collapse:collapse}",
    "th{padding:8px 12px;text-align:left;font-size:10.5px;font-weight:700;color:#333;text-transform:uppercase;letter-spacing:0.03em;background:#f0f0f0;border-bottom:1px solid #ddd}",
    "td{padding:8px 12px;border-bottom:1px solid #e8e8e8;font-size:12px;vertical-align:top;color:#1a1a1a}",
    "tr:last-child td{border-bottom:none}",
    "tr{page-break-inside:avoid}",
    ".num{text-align:right;font-weight:700;color:#1a1a1a;white-space:nowrap}",
    ".muted{color:#777;font-size:11px}",
    ".totalrow td{border-top:2px solid #333;font-weight:800;color:#111;background:#f5f5f5}",
    ".empty{padding:20px;text-align:center;color:#777;font-size:12px}",
    ".footer{margin-top:22px;font-size:10.5px;color:#999;text-align:center;border-top:1px solid #ddd;padding-top:12px}",
    "@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}",
  ].join("");

  const sortedServiceRows = Object.entries(serviceLabels)
    .map(([key, label]) => ({ label, amount: report.totals[key] ?? 0 }))
    .sort((a, b) => b.amount - a.amount);
  const serviceTableRows = sortedServiceRows
    .map((r) => {
      const pct = report.collected > 0 ? ((r.amount / report.collected) * 100).toFixed(1) : "0.0";
      return "<tr><td>" + escapeHtml(r.label) + "</td><td class='num'>" + money(r.amount) + "</td><td class='muted' style='text-align:right'>" + pct + "%</td></tr>";
    })
    .join("");
  const serviceTable = sortedServiceRows.every((r) => r.amount === 0)
    ? "<div class='empty'>No income recorded in this range.</div>"
    : "<table><thead><tr><th>Service</th><th style='text-align:right'>Collected</th><th style='text-align:right'>Share</th></tr></thead><tbody>" +
      serviceTableRows +
      "<tr class='totalrow'><td>Total</td><td class='num'>" + money(report.collected) + "</td><td></td></tr>" +
      "</tbody></table>";

  // Every day of the range on its own: that day's payments and expenses, with the day's totals.
  const dayOf = (iso: string) => {
    const d = new Date(iso);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const days = new Map<string, { payments: TransactionRow[]; expenses: ExpenseRow[] }>();
  const dayEntry = (key: string) => {
    let entry = days.get(key);
    if (!entry) {
      entry = { payments: [], expenses: [] };
      days.set(key, entry);
    }
    return entry;
  };
  for (const row of report.transactions) dayEntry(dayOf(row.createdAt)).payments.push(row);
  // An expense date is a calendar date (stored as UTC midnight), so its ISO text already is the day.
  for (const row of report.expenseDetail) dayEntry(row.expenseDate.slice(0, 10)).expenses.push(row);
  const dayKeys = [...days.keys()].sort();
  const dayTitle = (key: string) => new Date(key + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "short", year: "numeric" });
  const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);

  const dailySummaryTable = dayKeys.length === 0
    ? "<div class='empty'>No payments or expenses in this range.</div>"
    : "<table><thead><tr><th>Date</th><th style='text-align:right'>Payments</th><th style='text-align:right'>Collected</th><th style='text-align:right'>Expenses</th></tr></thead><tbody>" +
      dayKeys.map((key) => {
        const day = days.get(key)!;
        return "<tr><td>" + escapeHtml(dayTitle(key)) + "</td><td class='num'>" + day.payments.length + "</td><td class='num'>" + money(sum(day.payments)) + "</td><td class='num'>" + money(sum(day.expenses)) + "</td></tr>";
      }).join("") +
      "<tr class='totalrow'><td>Total</td><td class='num'>" + report.transactions.length + "</td><td class='num'>" + money(report.collected) + "</td><td class='num'>" + money(report.totalExpenses) + "</td></tr>" +
      "</tbody></table>";

  const dayCards = dayKeys.map((key) => {
    const day = days.get(key)!;
    const payRows = day.payments.map((row) => {
      const time = new Date(row.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase();
      return "<tr><td>" + time + "</td><td>" + escapeHtml(row.patient) + "<div class='muted'>MR: " + escapeHtml(row.mrNumber) + "</div></td><td>" + escapeHtml(row.doctor) + "</td><td>" + escapeHtml(row.type) + "</td><td>" + escapeHtml(row.method.replaceAll("_", " ")) + "</td><td class='num'>" + money(row.amount) + "</td></tr>";
    }).join("");
    const payTable = day.payments.length === 0
      ? "<div class='empty'>No payments this day.</div>"
      : "<table><thead><tr><th>Time</th><th>Patient</th><th>Doctor</th><th>Service</th><th>Method</th><th style='text-align:right'>Amount</th></tr></thead><tbody>" + payRows +
        "<tr class='totalrow'><td colspan='5'>Collected this day</td><td class='num'>" + money(sum(day.payments)) + "</td></tr></tbody></table>";
    const expRows = day.expenses.map((row) =>
      "<tr><td>" + escapeHtml(row.category.replaceAll("_", " ")) + "</td><td>" + escapeHtml(row.linkedTo) + "</td><td>" + escapeHtml(row.method.replaceAll("_", " ")) + "</td><td class='muted'>" + escapeHtml(row.note || "—") + "</td><td class='num'>" + money(row.amount) + "</td></tr>"
    ).join("");
    const expTable = day.expenses.length === 0
      ? ""
      : "<table><thead><tr><th>Expense</th><th>Linked To</th><th>Method</th><th>Note</th><th style='text-align:right'>Amount</th></tr></thead><tbody>" + expRows +
        "<tr class='totalrow'><td colspan='4'>Expenses this day</td><td class='num'>" + money(sum(day.expenses)) + "</td></tr></tbody></table>";
    return "<div class='card day" + (day.payments.length + day.expenses.length > 0 ? " busy" : "") + "'><div class='card-head'><h2>" + escapeHtml(dayTitle(key)) + "</h2><div class='muted'>" + day.payments.length + " payment" + (day.payments.length === 1 ? "" : "s") + " · collected " + money(sum(day.payments)) + " · expenses " + money(sum(day.expenses)) + "</div></div>" + payTable + expTable + "</div>";
  }).join("");

  const generated = new Date().toLocaleString("en-GB", { hour12: true });
  const logoImg = hospitalLogo ? "<img src='" + hospitalLogo + "' alt='logo' />" : "";

  // Build using array join so </script> never appears as a literal token in this source file
  return [
    "<!DOCTYPE html><html lang='en'><head><meta charset='UTF-8'>",
    "<title>" + clinicName + " Report " + start + " to " + end + "</title>",
    "<style>" + css + "</style>",
    "</head><body>",
    "<div class='letterhead'>",
    "<div class='letterhead-id'>" + logoImg + "<div><h1>" + clinicName + "</h1><p>Financial Report</p></div></div>",
    "<div class='letterhead-meta'>Period: <strong>" + start + " to " + end + "</strong><br>Generated: " + generated + "<br>" + report.patientsSeen + " patients seen in this period</div>",
    "</div>",
    "<div class='card'><div class='card-head'><h2>Summary</h2></div><table><tbody>",
    "<tr><td>Total collected (gross)</td><td class='num'>" + money(report.collected) + "</td></tr>",
    "<tr><td>Doctor share (owed to doctors)</td><td class='num'>" + money(report.doctorShare) + "</td></tr>",
    "<tr><td>Hospital share</td><td class='num'>" + money(report.collected - report.doctorShare) + "</td></tr>",
    "<tr><td>Total expenses</td><td class='num'>" + money(report.totalExpenses) + "</td></tr>",
    "<tr class='totalrow'><td>Net revenue (hospital share - expenses)</td><td class='num'>" + money(report.netRevenue) + "</td></tr>",
    "</tbody></table></div>",
    "<div class='card'><div class='card-head'><h2>Income by Service</h2></div>" + serviceTable + "</div>",
    "<div class='card'><div class='card-head'><h2>Day by Day Summary</h2></div>" + dailySummaryTable + "</div>",
    dayCards,
    "<div class='footer'>" + clinicName + " &nbsp;&middot;&nbsp; Confidential &nbsp;&middot;&nbsp; " + start + " to " + end + "</div>",
    "</body></html>",
  ].join("");
}

export default function ReportsPage() {
  const [period, setPeriod] = useState<Period>("daily");
  const [start, setStart] = useState(new Date().toISOString().slice(0, 10));
  const [end, setEnd] = useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<Report>(emptyReport);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // "Download report" form: its own dates, independent of the range on screen.
  const [showDownload, setShowDownload] = useState(false);
  const [downloadPreset, setDownloadPreset] = useState<"today" | "week" | "month" | "custom" | "all">("custom");
  const [downloadFrom, setDownloadFrom] = useState("");
  const [downloadTo, setDownloadTo] = useState("");
  const [busyFile, setBusyFile] = useState<"" | "excel" | "pdf">("");
  const [hospitalName, setHospitalName] = useState("");
  const [hospitalLogo, setHospitalLogo] = useState("");

  useEffect(() => {
    fetch("/api/hospital-settings")
      .then(async (response) => {
        if (response.ok) {
          const settings = (await response.json()).settings;
          setHospitalName(settings?.name ?? "");
          setHospitalLogo(settings?.logoDataUrl ?? "");
        }
      })
      .catch(() => undefined);
  }, []);

  // All time asks for ?all=1: the server answers from database totals, with no long transaction lists.
  async function load(rangeStart = start, rangeEnd = end, all = period === "all") {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(all ? "/api/dashboard?all=1" : `/api/dashboard?start=${rangeStart}&end=${rangeEnd}`);
      const data = await response.json();
      if (response.ok) setReport(data);
      else setError(data.error ?? "Unable to load report.");
    } catch {
      setError("Unable to reach the server.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function changePeriod(next: "daily" | "yesterday" | "weekly" | "monthly") {
    const range = periodRange(next);
    setPeriod(next);
    setStart(range.start);
    setEnd(range.end);
    void load(range.start, range.end, false);
  }

  function showAllTime() {
    setPeriod("all");
    void load(start, end, true);
  }

  // The form's quick ranges. "All time" starts at the hospital's first payment or expense (the server tells us when).
  async function choosePreset(next: "today" | "week" | "month" | "custom" | "all") {
    setDownloadPreset(next);
    if (next === "custom") return;
    if (next === "all") {
      try {
        const response = await fetch("/api/dashboard?all=1");
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          toast.error((data as { error?: string }).error ?? "Unable to find the first record.");
          return;
        }
        setDownloadFrom((data as { firstActivity?: string | null }).firstActivity ?? toDateStr(new Date()));
        setDownloadTo(toDateStr(new Date()));
      } catch {
        toast.error("Unable to reach the server.");
      }
      return;
    }
    const range = periodRange(next === "today" ? "daily" : next === "week" ? "weekly" : "monthly");
    setDownloadFrom(range.start);
    setDownloadTo(range.end);
  }

  function openDownload() {
    // Starts from what is on screen. All time has no dates of its own, so it asks the server for the first one.
    setShowDownload(true);
    if (period === "all") {
      void choosePreset("all");
      return;
    }
    const preset = period === "daily" ? "today" : period === "weekly" ? "week" : period === "monthly" ? "month" : "custom";
    setDownloadPreset(preset);
    setDownloadFrom(start);
    setDownloadTo(end);
  }

  const downloadRangeOk = Boolean(downloadFrom && downloadTo && downloadFrom <= downloadTo);
  const downloadDays = downloadRangeOk ? Math.round((new Date(`${downloadTo}T00:00:00`).getTime() - new Date(`${downloadFrom}T00:00:00`).getTime()) / 86400000) + 1 : 0;
  // A PDF of more than a year of days would be thousands of pages and freeze the browser; Excel has no such limit.
  const PDF_MAX_DAYS = 366;

  async function downloadExcel() {
    setBusyFile("excel");
    try {
      const response = await fetch(`/api/reports/export?start=${downloadFrom}&end=${downloadTo}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        toast.error((data as { error?: string }).error ?? "Failed to generate Excel report.");
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `careledger-report-${downloadFrom}-to-${downloadTo}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setShowDownload(false);
    } catch {
      toast.error("Unable to download the report. Please try again.");
    } finally {
      setBusyFile("");
    }
  }

  // Loads the chosen dates, renders the report in a hidden same-page iframe and prints that (choose "Save as
  // PDF" in the print dialog). No separate browser window ever becomes visible.
  async function downloadPdf() {
    setBusyFile("pdf");
    try {
      const response = await fetch(`/api/dashboard?start=${downloadFrom}&end=${downloadTo}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error((data as { error?: string }).error ?? "Failed to load the report.");
        return;
      }
      const frame = document.createElement("iframe");
      frame.style.position = "fixed";
      frame.style.right = "0";
      frame.style.bottom = "0";
      frame.style.width = "0";
      frame.style.height = "0";
      frame.style.border = "0";
      document.body.appendChild(frame);

      const frameDoc = frame.contentWindow?.document;
      if (!frameDoc) {
        frame.remove();
        toast.error("Unable to prepare the report for printing.");
        return;
      }
      frameDoc.open();
      frameDoc.write(buildPrintHtml(downloadFrom, downloadTo, { ...emptyReport, ...data }, hospitalName, hospitalLogo));
      frameDoc.close();

      frame.onload = () => {
        const win = frame.contentWindow;
        if (!win) {
          frame.remove();
          return;
        }
        win.addEventListener("afterprint", () => frame.remove(), { once: true });
        win.focus();
        win.print();
      };
      setShowDownload(false);
    } catch {
      toast.error("Unable to prepare the PDF. Please try again.");
    } finally {
      setBusyFile("");
    }
  }

  // The same chart shapes as the store dashboard (app/medical-store/store-charts.tsx).
  const servicePie = serviceSlices(report.totals, serviceLabels);
  const methodPie = methodSlices(report.byMethod);
  const doctorPie = foldSlices(report.doctorShareDetail.map((row) => ({ name: row.doctor, value: row.amount })));
  const periodName = period === "daily" ? "Today" : period === "yesterday" ? "Yesterday" : period === "weekly" ? "This week" : period === "monthly" ? "This month" : period === "all" ? "All time" : "Selected range";
  const noTrendData = report.trend.points.every((point) => point.collected === 0 && point.expenses === 0 && point.payments === 0);
  const unit = trendUnit(report.trend);
  const averagePerUnit = report.trend.points.length > 0 ? report.collected / report.trend.points.length : 0;
  // `key` stays unique per row (so the chart's category axis never collapses two
  // same-named patients into one tick) while `name` — shown via the YAxis
  // tickFormatter below — is what the axis actually prints.
  const activityChartData = report.activity.map((row) => ({ key: `${row.patient}-${row.id}`, name: row.patient, amount: row.amount, type: row.type, detail: row.detail }));

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      {/* Header */}
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <HStack gap="4">
          <Link href="/" color="#2da08b" _hover={{ color: "#1a8070" }} transition="color 0.15s ease">
            <FontAwesomeIcon icon={faArrowLeft} />
          </Link>
          <Box>
            <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em" color="#0e2420">Billing & Reports</Heading>
          </Box>
        </HStack>
        <Button bg="#11695e" color="white" fontWeight="700" _hover={{ bg: "#0d5850" }} onClick={openDownload}>
          <FontAwesomeIcon icon={faDownload} />
          &nbsp; Download report
        </Button>
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        {/* Date filter */}
        <Flex
          justify="space-between"
          align={{ base: "start", md: "center" }}
          direction={{ base: "column", md: "row" }}
          gap="4"
          mb="7"
        >
          <Box>
            <Text fontWeight="700" mt="1">{period === "all" ? "All time (since the hospital opened)" : start === end ? start : `${start} to ${end}`}</Text>
          </Box>
          <VStack gap="3" align="flex-end">
            <HStack gap="2">
              {(["daily", "yesterday", "weekly", "monthly"] as const).map((p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={period === p ? "solid" : "outline"}
                  bg={period === p ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                  color={period === p ? "white" : "#3e5e58"}
                  borderColor={period === p ? "transparent" : "#dbe5e1"}
                  borderRadius="8px"
                  fontWeight="700"
                  boxShadow={period === p ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                  onClick={() => changePeriod(p)}
                >
                  {p === "daily" ? "Today" : p.charAt(0).toUpperCase() + p.slice(1)}
                </Button>
              ))}
              <Button
                size="sm"
                variant={period === "custom" ? "solid" : "outline"}
                bg={period === "custom" ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                color={period === "custom" ? "white" : "#3e5e58"}
                borderColor={period === "custom" ? "transparent" : "#dbe5e1"}
                borderRadius="8px"
                fontWeight="700"
                boxShadow={period === "custom" ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                onClick={() => setPeriod("custom")}
              >
                Custom
              </Button>
              <Button
                size="sm"
                variant={period === "all" ? "solid" : "outline"}
                bg={period === "all" ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                color={period === "all" ? "white" : "#3e5e58"}
                borderColor={period === "all" ? "transparent" : "#dbe5e1"}
                borderRadius="8px"
                fontWeight="700"
                boxShadow={period === "all" ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                onClick={showAllTime}
              >
                All time
              </Button>
            </HStack>

            {period === "custom" && (
              <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" p="2" flexWrap="wrap">
                <Text fontSize="sm">From</Text>
                <DateInput variant="flushed" value={start} onChange={(e) => setStart(e.target.value)} w="130px" />
                <Text fontSize="sm">to</Text>
                <DateInput variant="flushed" value={end} onChange={(e) => setEnd(e.target.value)} w="130px" />
                <Button
                  size="sm"
                  bg="#11695e"
                  color="white"
                  fontWeight="700"
                  onClick={() => void load()}
                  loading={loading} _hover={{ bg: "#0d5850" }}>
                  Apply
                </Button>
              </HStack>
            )}
          </VStack>
        </Flex>

        {error && (
          <Text bg="#fbecef" color="#a34258" borderRadius="8px" p="3" mb="5">{error}</Text>
        )}

        {/* KPI Cards */}
        <Grid templateColumns={{ base: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }} gap="4" mb="4">
          <StatCard compact label="Total collected (gross)" value={money(report.collected)} icon={faArrowTrendUp} color="#22633e" />
          <StatCard compact label="Doctor share" value={money(report.doctorShare)} icon={faUserDoctor} color="#4a3aa7" />
          <StatCard compact label="Total expenses" value={money(report.totalExpenses)} icon={faCoins} color="#b26732" />
          <StatCard compact label="Net revenue (hospital)" value={money(report.netRevenue)} icon={faSackDollar} color="#22633e" />
        </Grid>
        <Grid templateColumns={{ base: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }} gap="4" mb="6">
          <StatCard compact label="Hospital share" value={money(report.hospitalShare)} icon={faHospital} color="#126b68" />
          <StatCard compact label="Patients seen" value={String(report.patientsSeen)} icon={faUserGroup} color="#126b68" />
          <StatCard compact label="Paid to doctors" value={money(report.doctorPayouts)} icon={faHandHoldingDollar} color="#4a3aa7" />
          <StatCard compact label="OPD discounts and returns" value={money(report.opdDiscounts.amount + report.opdReturns.amount)} icon={faCoins} color="#b26732" />
        </Grid>

        {/* Charts: the same building blocks as the Store Dashboard */}
        <Grid templateColumns={{ base: "1fr", xl: "2fr 1fr" }} gap="6" mb="6">
          <ChartCard title="Revenue over time" subtitle={`${periodName} · collected per ${unit}, after medicine refunds`}>
            <Headline value={money(report.collected)} note={`average ${money(Math.round(averagePerUnit))} per ${unit}`} />
            {noTrendData ? <EmptyChart text="Nothing collected in this range." height={250} /> : <TrendArea data={trendArea(report.trend)} />}
          </ChartCard>

          <ChartCard title="Income by service" subtitle={periodName}>
            {servicePie.length === 0 ? (
              <EmptyChart text="No income in this range." />
            ) : (
              <DonutWithLegend data={servicePie} centerValue={report.collected.toLocaleString("en-PK", { maximumFractionDigits: 0 })} centerLabel="PKR collected" height={190} />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "1fr", lg: "repeat(3, 1fr)" }} gap="6" mb="6">
          <ChartCard title="Collected vs expenses" subtitle={`${periodName} · by ${unit}${report.trend.granularity === "hour" ? " (expenses are filed by date, not by hour)" : ""}`}>
            {noTrendData ? (
              <EmptyChart text="Nothing in this range." />
            ) : (
              <SimpleBars data={trendBars(report.trend)} series={[{ key: "collected", name: "Collected", color: ACCENT }, { key: "expenses", name: "Expenses", color: SERIES_COLORS[1] }]} />
            )}
          </ChartCard>

          <ChartCard title="Payment methods" subtitle={`${periodName} · money by how it was paid`}>
            {methodPie.length === 0 ? (
              <EmptyChart text="No payments in this range." />
            ) : (
              <DonutWithLegend data={methodPie} centerValue={methodPie.reduce((sum, slice) => sum + slice.value, 0).toLocaleString("en-PK", { maximumFractionDigits: 0 })} centerLabel="PKR paid" height={170} />
            )}
          </ChartCard>

          <ChartCard title="Number of payments" subtitle={`${periodName} · by ${unit}`}>
            {noTrendData ? (
              <EmptyChart text="No payments in this range." />
            ) : (
              <SimpleBars data={trendBars(report.trend)} series={[{ key: "payments", name: "Payments", color: ACCENT_LIGHT }]} format={(v) => `${v}`} tickFormat={(v) => String(v)} />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "1fr", lg: "repeat(2, 1fr)" }} gap="6" mb="6">
          <ChartCard title="Where the money goes" subtitle={`${periodName} · gross, then what is left after the doctors and after expenses`}>
            <Funnel
              steps={[
                { label: "Gross collected", value: report.collected },
                { label: "Hospital share", value: report.hospitalShare, note: "after doctor share" },
                { label: "Net revenue", value: report.netRevenue, note: "after expenses" },
              ]}
            />
          </ChartCard>

          <ChartCard title="Doctor share by doctor" subtitle={`${periodName} · earned by each doctor`}>
            {doctorPie.length === 0 ? (
              <EmptyChart text="No doctor earnings in this range." />
            ) : (
              <DonutWithLegend data={doctorPie} centerValue={report.doctorShare.toLocaleString("en-PK", { maximumFractionDigits: 0 })} centerLabel="PKR doctor share" height={170} />
            )}
          </ChartCard>
        </Grid>

        <ChartCard title="Latest payments" subtitle="The 8 most recent paid transactions in this range">
          {activityChartData.length === 0 ? (
            <EmptyChart text="No transactions in this range." />
          ) : (
            <ResponsiveContainer width="100%" height={320}>
              <BarChart data={activityChartData} margin={{ top: 24, right: 12, left: 4, bottom: 44 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e1e0d9" vertical={false} />
                <XAxis
                  dataKey="key"
                  tick={chartAxisTick}
                  axisLine={{ stroke: "#c3c2b7" }}
                  tickLine={false}
                  interval={0}
                  angle={-35}
                  textAnchor="end"
                  height={60}
                  tickFormatter={(_value, index) => activityChartData[index]?.name ?? ""}
                />
                <YAxis allowDecimals={false} tick={chartYAxisTick} axisLine={false} tickLine={false} width={54} tickFormatter={(value) => compactMoney(Number(value))} />
                <Tooltip
                  cursor={{ fill: "rgba(18,107,104,0.06)" }}
                  contentStyle={chartTooltipStyle}
                  labelStyle={{ color: "#123d3b", fontWeight: 700 }}
                  labelFormatter={(_label, payloadArr) => (payloadArr?.[0]?.payload as { name?: string } | undefined)?.name ?? ""}
                  formatter={(value, _name, item) => {
                    const payload = item?.payload as { type?: string; detail?: string } | undefined;
                    return [`${money(Number(value))} · ${payload?.type ?? ""}`, payload?.detail ?? "Amount"];
                  }}
                />
                <Bar dataKey="amount" name="Amount" fill={ACCENT} radius={[4, 4, 0, 0]} maxBarSize={40}>
                  <LabelList dataKey="amount" position="top" formatter={(value: unknown) => money(Number(value))} style={{ fontSize: 11, fontWeight: 700, fill: "#123d3b" }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </Box>
      {showDownload && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="460px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faDownload} />
                <Heading size="sm">Download report</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setShowDownload(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Text fontSize="sm" color="#3e5e58" mb="3">Choose the dates the report should cover, then pick the file type. The file shows every day of the range separately, with that day&apos;s payments and expenses.</Text>
              <Box mb="4">
                <Segmented
                  size="xs"
                  value={downloadPreset}
                  onChange={(next) => void choosePreset(next)}
                  options={[
                    { value: "today", label: "Today" },
                    { value: "week", label: "This week" },
                    { value: "month", label: "This month" },
                    { value: "custom", label: "Custom" },
                    { value: "all", label: "All time" },
                  ]}
                />
              </Box>
              {/* The date boxes are only for Custom; the other buttons already decide the dates. */}
              {downloadPreset === "custom" && (
                <HStack gap="3" mb="2" flexWrap="wrap">
                  <Box>
                    <Text fontSize="sm" fontWeight="700" mb="1">From</Text>
                    <DateInput value={downloadFrom} max={downloadTo} onChange={(e) => setDownloadFrom(e.target.value)} w="170px" />
                  </Box>
                  <Box>
                    <Text fontSize="sm" fontWeight="700" mb="1">To</Text>
                    <DateInput value={downloadTo} min={downloadFrom} onChange={(e) => setDownloadTo(e.target.value)} w="170px" />
                  </Box>
                </HStack>
              )}
              {downloadPreset !== "custom" && downloadRangeOk && (
                <Text fontSize="sm" fontWeight="700" color="#123d3b" mb="1">{formatDate(downloadFrom)} to {formatDate(downloadTo)}</Text>
              )}
              {!downloadRangeOk && <Text fontSize="xs" color="#a34258">Choose both dates, with From not after To.</Text>}
              {downloadRangeOk && <Text fontSize="xs" color="#77908b">{downloadDays} day{downloadDays === 1 ? "" : "s"} selected.</Text>}
              {downloadRangeOk && downloadDays > PDF_MAX_DAYS && <Text fontSize="xs" color="#a34258" mt="1">A PDF can cover at most {PDF_MAX_DAYS} days. For a longer period, use Excel.</Text>}
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0" flexWrap="wrap">
              <Button variant="outline" borderColor="#c8dad5" color="#126b68" bg="white" disabled={!downloadRangeOk || downloadDays > PDF_MAX_DAYS || busyFile !== ""} loading={busyFile === "pdf"} onClick={() => void downloadPdf()}>
                <FontAwesomeIcon icon={faFilePdf} />
                &nbsp; Download PDF
              </Button>
              <Button bg="#11695e" color="white" fontWeight="700" _hover={{ bg: "#0d5850" }} disabled={!downloadRangeOk || busyFile !== ""} loading={busyFile === "excel"} onClick={() => void downloadExcel()}>
                <FontAwesomeIcon icon={faFileExcel} />
                &nbsp; Download Excel
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
