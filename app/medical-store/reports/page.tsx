"use client";
import { DateInput } from "../../date-input";

import { useEffect, useState } from "react";
import { Box, Button, Flex, Grid, Heading, HStack, Table, Text, VStack } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChartLine, faCoins, faDownload, faFileInvoiceDollar, faPrint, faRotateLeft, faWarehouse } from "@fortawesome/free-solid-svg-icons";
import { ACCENT, ACCENT_LIGHT, ChartCard, DonutWithLegend, EmptyChart, Funnel, Headline, OTHER_COLOR, RankedBars, SERIES_COLORS, SimpleBars, TrendArea, compactMoney, money } from "../store-charts";
import { toast } from "react-toastify";
import { StatCard } from "../../stat-card";
import { SearchBox, matchesSearch } from "../../search-box";
import { useClinicToday } from "../../clinic-clock";
import { clinicPeriodRange } from "../../../lib/clinic-date";
import { clinicNow } from "../../../lib/clinic-date";

type Report = {
  totals: {
    salesRevenue: number;
    salesDiscount: number;
    salesCount: number;
    saleReturnsRefund: number;
    purchasesCost: number;
    purchasesCount: number;
    purchaseReturnsAmount: number;
    netRevenue: number;
    stockValue: number;
    costOfGoodsSold: number;
    grossCollected: number;
    grossProfit: number;
    profitMarginPercent: number;
    linesWithoutCost: number;
    revenueWithoutCost: number;
  };
  profitByMedicine: { medicineName: string; quantitySold: number; revenue: number; cost: number; profit: number; marginPercent: number }[];
  topMedicines: { medicineName: string; quantitySold: number; revenue: number }[];
  byCategory: { category: string; quantitySold: number; revenue: number }[];
  bySupplier: { supplierName: string; totalCost: number; purchaseCount: number }[];
  daily: { date: string; sales: number; refunds: number; purchases: number }[];
  hourly: { hour: number; sales: number; refunds: number; purchases: number }[];
};

type Period = "daily" | "yesterday" | "weekly" | "monthly" | "custom";

function toDateStr(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// The period buttons ("daily" is the clinic's today) as from/to days, by Pakistan internet time.
function periodRange(period: "daily" | "yesterday" | "weekly" | "monthly", today: string) {
  return clinicPeriodRange(period === "daily" ? "today" : period, today);
}

type Slot = { label: string; axisText: string; sales: number; refunds: number; purchases: number; net: number };

function hourLabel(hour: number) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? "AM" : "PM"}`;
}

// The report's time slots: hours for a single day, days up to two months, months beyond that.
function buildSlots(report: Report, start: string, end: string): { slots: Slot[]; unit: string } {
  const from = new Date(`${start}T00:00:00`);
  const to = new Date(`${end}T00:00:00`);
  const dayCount = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const make = (label: string, axisText: string, v: { sales: number; refunds: number; purchases: number }): Slot => ({ label, axisText, ...v, net: v.sales - v.refunds });

  if (dayCount <= 1) {
    const active = report.hourly.filter((h) => h.sales || h.refunds || h.purchases).map((h) => h.hour);
    const first = active.length ? Math.min(...active) : 9;
    const last = active.length ? Math.max(...active) : 17;
    const hours = report.hourly.slice(first, last + 1);
    return { slots: hours.map((h, i) => make(hourLabel(h.hour), hours.length <= 8 || i % 3 === 0 ? hourLabel(h.hour) : "", h)), unit: "hour" };
  }
  const byDay = new Map(report.daily.map((d) => [d.date, d]));
  if (dayCount <= 62) {
    const step = dayCount <= 14 ? 1 : Math.ceil(dayCount / 10);
    return {
      slots: Array.from({ length: dayCount }, (_, i) => {
        const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
        const key = toDateStr(d);
        const label = d.toLocaleDateString("en-PK", { day: "2-digit", month: "short" });
        // Counted back from the last day, so the newest date is always labelled and never crowds another.
        return make(label, (dayCount - 1 - i) % step === 0 ? label : "", byDay.get(key) ?? { sales: 0, refunds: 0, purchases: 0 });
      }),
      unit: "day",
    };
  }
  const months: Slot[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const prefix = toDateStr(d).slice(0, 7);
    const sum = report.daily.filter((x) => x.date.startsWith(prefix)).reduce((acc, x) => ({ sales: acc.sales + x.sales, refunds: acc.refunds + x.refunds, purchases: acc.purchases + x.purchases }), { sales: 0, refunds: 0, purchases: 0 });
    const label = d.toLocaleDateString("en-PK", { month: "short", year: "2-digit" });
    months.push(make(label, label, sum));
  }
  return { slots: months, unit: "month" };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}

// Same letterhead/table print style as the Management Billing & Reports PDF (app/reports/page.tsx).
function buildPrintHtml(start: string, end: string, report: Report, hospitalName: string, hospitalLogo: string): string {
  const clinicName = escapeHtml(hospitalName || "Al Qamar General Hospital");
  const t = report.totals;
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
    ".card-head{padding:12px 16px;background:#f5f5f5;border-bottom:1px solid #ddd}",
    ".card-head h2{font-size:14px;font-weight:700;color:#111}",
    "table{width:100%;border-collapse:collapse}",
    "th{padding:8px 12px;text-align:left;font-size:10.5px;font-weight:700;color:#333;text-transform:uppercase;letter-spacing:0.03em;background:#f0f0f0;border-bottom:1px solid #ddd}",
    "td{padding:8px 12px;border-bottom:1px solid #e8e8e8;font-size:12px;vertical-align:top;color:#1a1a1a}",
    "tr:last-child td{border-bottom:none}",
    "tr{page-break-inside:avoid}",
    ".num{text-align:right;font-weight:700;color:#1a1a1a;white-space:nowrap}",
    ".note{padding:10px 16px;font-size:11px;color:#8a5a2b;background:#fdf3e6}",
    ".totalrow td{border-top:2px solid #333;font-weight:800;color:#111;background:#f5f5f5}",
    ".empty{padding:20px;text-align:center;color:#777;font-size:12px}",
    ".footer{margin-top:22px;font-size:10.5px;color:#999;text-align:center;border-top:1px solid #ddd;padding-top:12px}",
    "@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}",
  ].join("");

  const row = (cells: string[], numFrom: number) =>
    "<tr>" + cells.map((c, i) => (i >= numFrom ? "<td class='num'>" + c + "</td>" : "<td>" + c + "</td>")).join("") + "</tr>";
  const table = (headers: string[], numFrom: number, rows: string[][], emptyText: string, totalRow?: string[]) => {
    if (rows.length === 0) return "<div class='empty'>" + emptyText + "</div>";
    const head = "<tr>" + headers.map((h, i) => "<th" + (i >= numFrom ? " style='text-align:right'" : "") + ">" + h + "</th>").join("") + "</tr>";
    const total = totalRow ? row(totalRow, numFrom).replace("<tr>", "<tr class='totalrow'>") : "";
    return "<table><thead>" + head + "</thead><tbody>" + rows.map((r) => row(r, numFrom)).join("") + total + "</tbody></table>";
  };
  const card = (title: string, body: string) => "<div class='card'><div class='card-head'><h2>" + title + "</h2></div>" + body + "</div>";
  const sum = <T,>(list: T[], pick: (item: T) => number) => list.reduce((s, item) => s + pick(item), 0);

  const summaryTable = table(["Metric", "Amount"], 1, [
    ["Sales revenue", money(t.salesRevenue)],
    ["Sale returns (refunded)", money(t.saleReturnsRefund)],
    ["Discounts given", money(t.salesDiscount)],
    ["Purchases cost", money(t.purchasesCost)],
    ["Purchase returns", money(t.purchaseReturnsAmount)],
    ["Current stock value", money(t.stockValue)],
  ], "", ["Net revenue (after sale returns)", money(t.netRevenue)]);

  const profitTable = table(["Metric", "Amount"], 1, [
    ["Cost of medicines sold", money(t.costOfGoodsSold)],
    ["Profit margin", t.profitMarginPercent.toFixed(1) + "%"],
  ], "", ["Profit", money(t.grossProfit)]) +
    (t.linesWithoutCost > 0
      ? "<div class='note'>" + t.linesWithoutCost + " sold item(s) (" + money(t.revenueWithoutCost) + ") were sold before cost price was saved, so they are not included in profit.</div>"
      : "");

  const p = report.profitByMedicine;
  const profitByMedicineTable = table(
    ["Medicine", "Qty sold", "Sold for", "Cost", "Profit", "Margin"], 1,
    p.map((m) => [escapeHtml(m.medicineName), String(m.quantitySold), money(m.revenue), money(m.cost), money(m.profit), m.marginPercent.toFixed(1) + "%"]),
    "No sales in this period.",
    ["Total", String(sum(p, (m) => m.quantitySold)), money(sum(p, (m) => m.revenue)), money(sum(p, (m) => m.cost)), money(sum(p, (m) => m.profit)), ""],
  );
  const topTable = table(["Medicine", "Qty sold", "Revenue"], 1,
    report.topMedicines.map((m) => [escapeHtml(m.medicineName), String(m.quantitySold), money(m.revenue)]), "No sales in this period.");
  const categoryTable = table(["Category", "Qty sold", "Revenue"], 1,
    report.byCategory.map((c) => [escapeHtml(c.category), String(c.quantitySold), money(c.revenue)]), "No sales in this period.",
    ["Total", String(sum(report.byCategory, (c) => c.quantitySold)), money(sum(report.byCategory, (c) => c.revenue))]);
  const supplierTable = table(["Supplier", "Purchases", "Total cost"], 1,
    report.bySupplier.map((s) => [escapeHtml(s.supplierName), String(s.purchaseCount), money(s.totalCost)]), "No purchases in this period.",
    ["Total", String(sum(report.bySupplier, (s) => s.purchaseCount)), money(sum(report.bySupplier, (s) => s.totalCost))]);

  const generated = clinicNow().toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true });
  const logoImg = hospitalLogo ? "<img src='" + hospitalLogo + "' alt='logo' />" : "";

  return [
    "<!DOCTYPE html><html lang='en'><head><meta charset='UTF-8'>",
    "<title>" + clinicName + " Medical Store Report " + start + " to " + end + "</title>",
    "<style>" + css + "</style>",
    "</head><body>",
    "<div class='letterhead'>",
    "<div class='letterhead-id'>" + logoImg + "<div><h1>" + clinicName + "</h1><p>Medical Store Report</p></div></div>",
    "<div class='letterhead-meta'>Period: <strong>" + start + " to " + end + "</strong><br>Generated: " + generated + "<br>" + t.salesCount + " sales · " + t.purchasesCount + " purchases</div>",
    "</div>",
    card("Summary", summaryTable),
    card("Profit", profitTable),
    card("Profit by Medicine", profitByMedicineTable),
    card("Top-Selling Medicines", topTable),
    card("Sales by Category", categoryTable),
    card("Purchases by Supplier", supplierTable),
    "<div class='footer'>" + clinicName + " &nbsp;&middot;&nbsp; Confidential &nbsp;&middot;&nbsp; " + start + " to " + end + "</div>",
    "</body></html>",
  ].join("");
}

export default function MedicalStoreReportsPage() {
  // The clinic's day (Pakistan, internet time). A preset period follows it, also past midnight on an open screen.
  const today = useClinicToday();
  const [period, setPeriod] = useState<Period>("daily");
  const [customStart, setStart] = useState(today);
  const [customEnd, setEnd] = useState(today);
  const { start, end } = period === "custom" ? { start: customStart, end: customEnd } : periodRange(period, today);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [profitSearch, setProfitSearch] = useState("");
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

  async function downloadExcel() {
    setDownloading(true);
    try {
      const response = await fetch(`/api/medical-store/reports/export?start=${start}&end=${end}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        toast.error((data as { error?: string }).error ?? "Failed to generate Excel report.");
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `medical-store-report-${start}-to-${end}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Unable to download the report. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  // Prints from a hidden iframe (same as the Management report) — only the print dialog is shown,
  // where "Save as PDF" gives the PDF file.
  function printReport() {
    if (!report) {
      toast.error("The report is still loading.");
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
    frameDoc.write(buildPrintHtml(start, end, report, hospitalName, hospitalLogo));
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
  }

  async function load(rangeStart = start, rangeEnd = end) {
    setLoading(true);
    try {
      const res = await fetch(`/api/medical-store/reports?start=${rangeStart}&end=${rangeEnd}`);
      const data = await res.json();
      if (res.ok) setReport(data);
      else toast.error(data.error ?? "Unable to load the report.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }

  // On opening, and again for a preset period when the day changes (midnight, or the internet time showed
  // that this PC's date was wrong). A custom range stays as chosen.
  useEffect(() => {
    if (period !== "custom") void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today]);

  function changePeriod(next: "daily" | "yesterday" | "weekly" | "monthly") {
    const range = periodRange(next, today);
    setPeriod(next);
    setStart(range.start);
    setEnd(range.end);
    void load(range.start, range.end);
  }

  const t = report?.totals;
  const profitRows = (report?.profitByMedicine ?? []).filter((m) => matchesSearch(profitSearch, [m.medicineName]));

  // Top 6 medicines get their own slice; anything past that folds into "Other" so the
  // pie never exceeds the fixed 7-color categorical palette (topMedicines can be up to 15).
  const topMedicinesPieData = (() => {
    if (!report || report.topMedicines.length === 0) return [];
    const shown = report.topMedicines.slice(0, 6);
    const rest = report.topMedicines.slice(6);
    const rows = shown.map((m, i) => ({ name: m.medicineName, value: m.revenue, qty: m.quantitySold, color: SERIES_COLORS[i] }));
    if (rest.length > 0) {
      rows.push({
        name: "Other",
        value: rest.reduce((sum, m) => sum + m.revenue, 0),
        qty: rest.reduce((sum, m) => sum + m.quantitySold, 0),
        color: OTHER_COLOR,
      });
    }
    return rows.filter((r) => r.value > 0);
  })();

  const byCategoryBarData = (report?.byCategory ?? []).map((c) => ({ name: c.category, value: c.revenue, detail: `${c.quantitySold} sold` }));
  // Suppliers are unbounded: the top 8 by cost (already sorted by the API).
  const bySupplierBarData = (report?.bySupplier.slice(0, 8) ?? []).map((s) => ({ name: s.supplierName, value: s.totalCost, detail: `${s.purchaseCount} purchase${s.purchaseCount === 1 ? "" : "s"}` }));
  const { slots, unit } = report ? buildSlots(report, start, end) : { slots: [] as Slot[], unit: "day" };
  const trendData = slots.map((slot) => ({ label: slot.label, axisText: slot.axisText, value: slot.net }));
  const hasMoneyMovement = slots.some((slot) => slot.sales || slot.purchases || slot.refunds);

  const loss = Boolean(t && t.grossProfit < 0);
  // Row one: the profit figures. Row two: purchases, returns, stock and discounts (four cards a row on wide screens).
  const stats: { label: string; value: string; icon: typeof faChartLine; color: string; valueColor?: string }[] = [
    { label: "Gross Collected", value: t ? money(t.grossCollected) : "…", icon: faChartLine, color: "#126b68" },
    { label: "Cost of medicines sold", value: t ? money(t.costOfGoodsSold) : "…", icon: faFileInvoiceDollar, color: "#b26732" },
    { label: "Profit", value: t ? money(t.grossProfit) : "…", icon: faCoins, color: loss ? "#a34258" : "#22633e", valueColor: loss ? "#a34258" : "#22633e" },
    { label: "Profit margin", value: t ? `${t.profitMarginPercent.toFixed(1)}%` : "…", icon: faChartLine, color: "#22633e" },
    { label: "Purchases Cost", value: t ? money(t.purchasesCost) : "…", icon: faFileInvoiceDollar, color: "#b26732" },
    { label: "Purchase Returns", value: t ? money(t.purchaseReturnsAmount) : "…", icon: faRotateLeft, color: "#a34258" },
    { label: "Current Stock Value", value: t ? money(t.stockValue) : "…", icon: faWarehouse, color: "#123d3b" },
    { label: "Discounts Given", value: t ? money(t.salesDiscount) : "…", icon: faCoins, color: "#77908b" },
  ];

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Reports
          </Heading>
        </Box>
        <HStack gap="3">
          <Button variant="outline" borderColor="#c8dad5" color="#126b68" bg="white" borderRadius="8px" onClick={printReport} disabled={loading || !report}>
            <FontAwesomeIcon icon={faPrint} />
            &nbsp; Print PDF
          </Button>
          <Button
            bg="#11695e"
            color="white"
            fontWeight="700"
            _hover={{ bg: "#0d5850" }}
            onClick={() => void downloadExcel()}
            loading={downloading}
          >
            <FontAwesomeIcon icon={faDownload} />
            &nbsp; Download Excel
          </Button>
        </HStack>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Flex justify="flex-end" mb="6">
          <VStack gap="3" align="flex-end">
            <HStack gap="2">
              {(["daily", "yesterday", "weekly", "monthly"] as const).map((p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={period === p ? "solid" : "outline"}
                  bg={period === p ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                  color={period === p ? "white" : "#3e5e58"}
                  borderColor={period === p ? "transparent" : "#c8dad5"}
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
                borderColor={period === "custom" ? "transparent" : "#c8dad5"}
                borderRadius="8px"
                fontWeight="700"
                boxShadow={period === "custom" ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                onClick={() => setPeriod("custom")}
              >
                Custom
              </Button>
            </HStack>

            {period === "custom" && (
              <HStack gap="2" flexWrap="wrap">
                <DateInput size="sm" value={start} onChange={(e) => setStart(e.target.value)} w="150px" borderRadius="8px" bg="white" />
                <Text fontSize="sm" color="#77908b">to</Text>
                <DateInput size="sm" value={end} onChange={(e) => setEnd(e.target.value)} w="150px" borderRadius="8px" bg="white" />
                <Button
                  size="sm"
                  bg="#11695e"
                  color="white"
                  fontWeight="700"
                  loading={loading}
                  onClick={() => void load()} _hover={{ bg: "#0d5850" }}>
                  Apply
                </Button>
              </HStack>
            )}
          </VStack>
        </Flex>

        <Grid templateColumns={{ base: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }} gap="4" mb="8">
          {stats.map((stat) => (
            <StatCard key={stat.label} label={stat.label} value={loading ? "…" : stat.value} icon={stat.icon} color={stat.color} valueColor={stat.valueColor} />
          ))}
        </Grid>

        <Grid templateColumns={{ base: "1fr", xl: "2fr 1fr" }} gap="6" mb="6">
          <ChartCard title="Revenue over time" subtitle={`Net revenue (sales minus refunds) per ${unit}`}>
            <Headline value={loading || !t ? "…" : money(t.netRevenue)} note={t ? `${t.salesCount} sale${t.salesCount === 1 ? "" : "s"}${t.saleReturnsRefund > 0 ? ` · ${money(t.saleReturnsRefund)} refunded` : ""}` : undefined} />
            {loading ? <EmptyChart text="Loading…" height={250} /> : !hasMoneyMovement ? <EmptyChart text="No sales in this period." height={250} /> : <TrendArea data={trendData} valueName="Net revenue" />}
          </ChartCard>
          <ChartCard title="From sales to profit" subtitle="How much of what was sold is left as profit">
            {loading || !t ? (
              <EmptyChart text="Loading…" />
            ) : t.salesRevenue === 0 ? (
              <EmptyChart text="No sales in this period." />
            ) : (
              <Funnel
                steps={[
                  { label: "Sales revenue", value: t?.salesRevenue ?? 0 },
                  { label: "After returns", value: t?.netRevenue ?? 0 },
                  { label: "Profit", value: t?.grossProfit ?? 0, note: "after cost" },
                ]}
              />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "1fr", lg: "1fr 1fr" }} gap="6" mb="8">
          <ChartCard title="Money in vs money out" subtitle={`Sales and purchases per ${unit}`}>
            {loading ? (
              <EmptyChart text="Loading…" />
            ) : !hasMoneyMovement ? (
              <EmptyChart text="Nothing sold or bought in this period." />
            ) : (
              <SimpleBars data={slots} series={[{ key: "sales", name: "Sales", color: ACCENT }, { key: "purchases", name: "Purchases", color: ACCENT_LIGHT }]} />
            )}
          </ChartCard>
          <ChartCard title="Top-selling medicines" subtitle="Share of revenue">
            {loading ? (
              <EmptyChart text="Loading…" />
            ) : topMedicinesPieData.length === 0 ? (
              <EmptyChart text="No sales in this period." />
            ) : (
              <DonutWithLegend data={topMedicinesPieData} centerValue={compactMoney(topMedicinesPieData.reduce((sum, m) => sum + m.value, 0))} centerLabel="PKR revenue" height={180} />
            )}
          </ChartCard>
        </Grid>

        <Heading size="md" mb="1" letterSpacing="-0.02em">Profit</Heading>
        <Text fontSize="sm" color="#607d76" mb="4">
          Profit = what customers paid for the medicines (after discounts), minus what you paid the supplier for them. Returned items are taken out.
        </Text>
        {t && t.linesWithoutCost > 0 && (
          <Text fontSize="xs" color="#b26732" bg="#fdf3e6" borderRadius="8px" px="3" py="2" mb="4">
            {t.linesWithoutCost} sold item{t.linesWithoutCost === 1 ? "" : "s"} (PKR {t.revenueWithoutCost.toLocaleString("en-PK")}) were sold before cost price was being saved, so they are not included in profit.
          </Text>
        )}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" mb="8" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Profit by Medicine</Heading>
            <SearchBox value={profitSearch} onChange={setProfitSearch} placeholder="Search medicine" width={{ base: "full", md: "280px" }} />
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Qty sold</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Sold for</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Cost</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Profit</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Margin</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {profitRows.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <Text py="8" textAlign="center" color="#77908b" fontSize="sm">{loading ? "Loading…" : report && report.profitByMedicine.length > 0 ? "No medicine sold in this period matches your search." : "No sales in this period."}</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  profitRows.map((m) => (
                    <Table.Row key={m.medicineName}>
                      <Table.Cell fontWeight="700" fontSize="sm">{m.medicineName}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{m.quantitySold}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(m.revenue)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(m.cost)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm" fontWeight="800" color={m.profit < 0 ? "#a34258" : "#22633e"}>{money(m.profit)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{m.marginPercent.toFixed(1)}%</Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Box>

        <Grid templateColumns={{ base: "1fr", lg: "1fr 1fr" }} gap="6">
          <ChartCard title="Sales by category" subtitle="Revenue from each kind of medicine">
            {loading ? <EmptyChart text="Loading…" /> : byCategoryBarData.length === 0 ? <EmptyChart text="No sales in this period." /> : <RankedBars data={byCategoryBarData} detail />}
          </ChartCard>
          <ChartCard title="Purchases by supplier" subtitle="Top 8 suppliers by what was bought">
            {loading ? <EmptyChart text="Loading…" /> : bySupplierBarData.length === 0 ? <EmptyChart text="No purchases in this period." /> : <RankedBars data={bySupplierBarData} color={SERIES_COLORS[1]} detail />}
          </ChartCard>
        </Grid>
      </Box>
    </Box>
  );
}
