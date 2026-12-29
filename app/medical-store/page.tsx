"use client";
import { DateInput } from "../date-input";

import { useEffect, useState, type ReactNode } from "react";
import { usePolling } from "../use-polling";
import { Box, Button, Flex, Grid, Heading, HStack, NativeSelect, Text, VStack } from "@chakra-ui/react";
import { faCashRegister, faHospitalUser, faHourglassHalf, faPercent, faSkullCrossbones, faTriangleExclamation, faTruck, faVault, faWallet } from "@fortawesome/free-solid-svg-icons";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, PolarAngleAxis, RadialBar, RadialBarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ACCENT, ChartCard, DonutWithLegend, EmptyChart, Headline, OTHER_COLOR, RankedBars, SERIES_COLORS, SimpleBars, TrendArea, money } from "./store-charts";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { StatCard } from "../stat-card";
import { OperatorBalances, type OperatorBalance } from "../store-wallet/operator-balances";
import { useClinicToday } from "../clinic-clock";
import { addDaysToDate, clinicDateOf, clinicToday, labelForDate, monthKeyBack } from "../../lib/clinic-date";

type StockRow = {
  id: number;
  name: string;
  unit: string;
  totalQuantity: number;
  reorderLevel: number;
  nearestExpiry: string | null;
  expiredQuantity?: number;
  expiredValue?: number;
};
type StockStatusCounts = { ok: number; lowStock: number; expiringSoon: number; expired: number };
type SalesHistoryEntry = { createdAt: string; total: number; credit?: boolean };
// The login's own money for the chosen period (the whole store when management looks), and their cash in hand now.
type CounterFigures = {
  key: CounterPeriod;
  from: string;
  until: string;
  ownOnly: boolean;
  collected: number;
  payments: number;
  supplierPaid: number;
  supplierPayments: number;
  discount: number;
  discountedSales: number;
  cashInHand: number;
  drawerSince: string | null;
};
type DashboardData = {
  // Only for the Store Admin.
  storeAdmin: { walletBalance: number; operators: OperatorBalance[] } | null;
  counter: CounterFigures;
  todayRevenue: number;
  todaySalesCount: number;
  inPatientPending: number;
  inPatientPendingList: { key: string; name: string; mrNumber: string; reference: string; amount: number }[];
  lowStock: StockRow[];
  expiringSoon: StockRow[];
  expired: StockRow[];
  stockStatusCounts: StockStatusCounts;
  salesHistory: SalesHistoryEntry[];
  refundsHistory: SalesHistoryEntry[];
};

function daysUntil(dateStr: string) {
  // Compare pure calendar dates in UTC on both sides — the expiry date is stored as
  // UTC midnight; "today" is the clinic's date (Pakistan, internet time).
  const target = new Date(dateStr);
  const todayUTC = Date.parse(`${clinicToday()}T00:00:00Z`);
  const targetUTC = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  return Math.max(0, Math.round((targetUTC - todayUTC) / (24 * 60 * 60 * 1000)));
}

type SalesPeriod = "weekly" | "monthly" | "yearly";

const salesPeriodCopy: Record<SalesPeriod, { window: string; previous: string }> = {
  weekly: { window: "Last 7 days", previous: "previous 7 days" },
  monthly: { window: "Last 30 days", previous: "previous 30 days" },
  yearly: { window: "Last 12 months", previous: "" },
};

// A slot of clinic days, "YYYY-MM-DD" from (inclusive) to (exclusive), on the Pakistan calendar.
type Bucket = { label: string; axisText: string; from: string; to: string };

// The chart's time slots, oldest first. `offset` 1 gives the slots of the period just before (for the
// "vs previous" change); the yearly view has no previous year of data, so it is never compared.
function salesBuckets(period: SalesPeriod, today: string, offset = 0): Bucket[] {
  if (period === "yearly") {
    return Array.from({ length: 12 }, (_, i) => {
      const month = monthKeyBack(today, 11 - i + offset * 12);
      const next = monthKeyBack(today, 10 - i + offset * 12);
      const label = labelForDate(month, { month: "short", year: "2-digit" });
      return { label, axisText: labelForDate(month, { month: "short" }), from: `${month}-01`, to: `${next}-01` };
    });
  }
  const days = period === "monthly" ? 30 : 7;
  return Array.from({ length: days }, (_, i) => {
    const from = addDaysToDate(today, -(days - 1 - i) - offset * days);
    const label = labelForDate(from, { day: "2-digit", month: "short" });
    // Weekly: every day named. Monthly: every 6th day counted back from today, so labels never crowd.
    const axisText = days === 7 ? labelForDate(from, { weekday: "short" }) : (days - 1 - i) % 6 === 0 ? label : "";
    return { label, axisText, from, to: addDaysToDate(from, 1) };
  });
}

// Net revenue (sales minus refunds) and number of sales per slot.
function buildSalesTrend(sales: SalesHistoryEntry[], refunds: SalesHistoryEntry[], buckets: Bucket[]) {
  return buckets.map((b) => {
    const inSlot = (e: SalesHistoryEntry) => {
      const day = clinicDateOf(e.createdAt);
      return day >= b.from && day < b.to;
    };
    const slotSales = sales.filter(inSlot);
    return {
      label: b.label,
      axisText: b.axisText,
      value: slotSales.reduce((sum, e) => sum + e.total, 0) - refunds.filter(inSlot).reduce((sum, e) => sum + e.total, 0),
      count: slotSales.length,
    };
  });
}

type CounterPeriod = "shift" | "today" | "yesterday" | "week" | "custom";

const periodOptions: { value: CounterPeriod; label: string }[] = [
  { value: "shift", label: "This shift" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "custom", label: "Custom" },
];
const periodNames: Record<CounterPeriod, string> = { shift: "This shift", today: "Today", yesterday: "Yesterday", week: "This week", custom: "In range" };

export default function MedicalStoreDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [salesPeriod, setSalesPeriod] = useState<SalesPeriod>("weekly");
  // The top money cards and "Revenue by source" follow this period; the stock cards and other charts do not.
  const [period, setPeriod] = useState<CounterPeriod>("shift");
  // The clinic's day (Pakistan, internet time) for the charts and the custom range's limits.
  const today = useClinicToday();
  const [customStart, setCustomStart] = useState(() => clinicToday(6));
  const [customEnd, setCustomEnd] = useState(() => clinicToday());

  function choosePeriod(next: CounterPeriod) {
    setPeriod(next);
    void load(false, { period: next });
  }

  function chooseCustom(start: string, end: string) {
    setCustomStart(start);
    setCustomEnd(end);
    // A half-typed range (end before start) waits until it is complete.
    if (start && end && start <= end) void load(false, { period: "custom", start, end });
  }

  async function load(silent = false, next?: { period?: CounterPeriod; start?: string; end?: string }) {
    if (!silent) setLoading(true);
    const key = next?.period ?? period;
    const query = new URLSearchParams({ period: key });
    if (key === "custom") {
      query.set("from", next?.start ?? customStart);
      query.set("to", next?.end ?? customEnd);
    }
    try {
      const res = await fetch(`/api/medical-store/dashboard?${query}`);
      const json = await res.json();
      if (res.ok) setData(json);
      else if (!silent) toast.error(json.error ?? "Unable to load the store dashboard.");
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refreshes quietly in the background; pauses while the tab is hidden and never overlaps requests.
  usePolling(() => load(true), 30000, { runNow: false });

  // The period the server used for the top cards, so "Revenue by source" covers exactly the same time.
  const counter = data?.counter;
  const salesInRange = (data?.salesHistory ?? []).filter((s) => {
    if (!counter) return false;
    const t = new Date(s.createdAt).getTime();
    return t >= new Date(counter.from).getTime() && t < new Date(counter.until).getTime();
  });

  const stats = [
    {
      // Always live (not tied to the revenue period): in-patient medicine the store has not yet marked paid.
      label: "In-patients Pending Amount",
      value: data ? money(data.inPatientPending) : "…",
      icon: faHospitalUser,
      color: "#0e7490",
    },
    { label: "Low Stock Items", value: data ? String(data.lowStock.length) : "…", icon: faTriangleExclamation, color: "#b26732" },
    { label: "Expiring Within 30 Days", value: data ? String(data.expiringSoon.length) : "…", icon: faHourglassHalf, color: "#a34258" },
    { label: "Already Expired", value: data ? String(data.expired.length) : "…", icon: faSkullCrossbones, color: "#7c2d2d" },
  ];

  // The store's profit is management's figure now (on the management dashboard); this counter sees its own money.
  // Without a drawer of its own (Store Admin, management) there is no shift: the server answers with today.
  const wholeStore = counter?.ownOnly === false;
  const shownPeriod = wholeStore && period === "shift" ? "today" : period;
  const periodLabel = periodNames[shownPeriod];
  const counterStats: { label: string; value: string; icon: typeof faVault; color: string; footnote?: string }[] = [
    ...(data?.storeAdmin ? [{ label: "Store wallet", value: money(data.storeAdmin.walletBalance), icon: faWallet, color: "#6d5bd0", footnote: "In your wallet now" }] : []),
    {
      label: `Gross collected · ${periodLabel}`,
      value: counter ? money(counter.collected) : "…",
      icon: faCashRegister,
      color: "#126b68",
      footnote: counter ? `${counter.payments} payment${counter.payments === 1 ? "" : "s"}, all methods, before refunds` : undefined,
    },
    {
      label: `Paid to suppliers · ${periodLabel}`,
      value: counter ? money(counter.supplierPaid) : "…",
      icon: faTruck,
      color: "#9a5b13",
      footnote: counter ? `${counter.supplierPayments} payment${counter.supplierPayments === 1 ? "" : "s"}` : undefined,
    },
    {
      label: `Discount given · ${periodLabel}`,
      value: counter ? money(counter.discount) : "…",
      icon: faPercent,
      color: "#a34258",
      footnote: counter ? `on ${counter.discountedSales} sale${counter.discountedSales === 1 ? "" : "s"}` : undefined,
    },
    {
      label: counter?.ownOnly === false ? "Cash with store staff" : "Cash in hand",
      value: counter ? money(counter.cashInHand) : "…",
      icon: faVault,
      color: "#22633e",
      footnote: counter?.drawerSince ? `Right now, since ${new Date(counter.drawerSince).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit", hour12: true })}. Hand it over on Day closing.` : "Right now, in every store drawer.",
    },
  ];

  // The trend nets refunds off the day they were paid back.
  const salesTrend = buildSalesTrend(data?.salesHistory ?? [], data?.refundsHistory ?? [], salesBuckets(salesPeriod, today));
  const trendTotal = salesTrend.reduce((sum, p) => sum + p.value, 0);
  const trendSalesCount = salesTrend.reduce((sum, p) => sum + p.count, 0);
  const previousTotal = salesPeriod === "yearly" ? null : buildSalesTrend(data?.salesHistory ?? [], data?.refundsHistory ?? [], salesBuckets(salesPeriod, today, 1)).reduce((sum, p) => sum + p.value, 0);
  const trendDelta = previousTotal != null && previousTotal > 0 ? ((trendTotal - previousTotal) / previousTotal) * 100 : null;

  // Where the period's money came from: the counter, or in-patient medicine paid at "Mark paid".
  const counterRevenue = salesInRange.filter((s) => !s.credit).reduce((sum, s) => sum + s.total, 0);
  const creditRevenue = salesInRange.filter((s) => s.credit).reduce((sum, s) => sum + s.total, 0);
  const sourceData = [
    { name: "Counter sales", value: counterRevenue, color: SERIES_COLORS[0] },
    { name: "In-patient (paid credit)", value: creditRevenue, color: SERIES_COLORS[1] },
  ].filter((slice) => slice.value > 0);

  const countFormat = (v: number) => `${v} sale${v === 1 ? "" : "s"}`;

  const stockPieData = data
    ? [
        { name: "OK", value: data.stockStatusCounts.ok, color: "#22633e" },
        { name: "Low Stock", value: data.stockStatusCounts.lowStock, color: "#b26732" },
        { name: "Expiring Soon", value: data.stockStatusCounts.expiringSoon, color: "#a34258" },
        { name: "Expired", value: data.stockStatusCounts.expired, color: "#7c2d2d" },
      ].filter((slice) => slice.value > 0)
    : [];

  // The three stock cards share the look of the charts above: same card, grid, tooltip and rounded bars,
  // with the number written at the end of each bar.
  const stockTooltip = { borderRadius: 10, border: "1px solid #e1e9e6", fontSize: 12, boxShadow: "0 8px 20px rgba(18,59,59,0.12)", padding: "8px 12px" };
  const stockAxisTick = { fontSize: 12, fill: "#77908b" };

  function stockCardBody(rows: StockRow[], emptyText: string, chart: ReactNode) {
    if (loading) return <EmptyChart text="Loading…" height={200} />;
    if (rows.length === 0) return <EmptyChart text={emptyText} height={200} />;
    return (
      <>
        {chart}
        {rows.length > 8 && <Text fontSize="xs" color="#77908b" mt="2" textAlign="right">+{rows.length - 8} more not shown</Text>}
      </>
    );
  }

  function countSubtitle(rows: StockRow[], text: string) {
    return `${rows.length} medicine${rows.length === 1 ? "" : "s"} · ${text}`;
  }

  // Low stock: bars for what is on the shelf, a line for the level at which it should be reordered (the
  // combo style of the sales charts). Each medicine is read against its own reorder point.
  function renderLowStockChart(rows: StockRow[]) {
    const chartRows = rows.slice(0, 8).map((r) => ({
      name: r.name,
      // Names are tilted under the bars; long ones are cut short (the tooltip shows the full name).
      short: r.name.length > 14 ? `${r.name.slice(0, 13)}…` : r.name,
      current: r.totalQuantity,
      reorder: r.reorderLevel,
      unit: r.unit.toLowerCase(),
    }));
    return (
      <ChartCard title="Low stock" subtitle={countSubtitle(rows, "in stock (bars) against the reorder level (line)")}>
        {stockCardBody(rows, "Nothing low on stock.", (
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart data={chartRows} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#edf2f0" vertical={false} />
              <XAxis dataKey="short" tick={{ ...stockAxisTick, fill: "#3e5e58" }} axisLine={false} tickLine={false} interval={0} angle={-35} textAnchor="end" height={78} />
              <YAxis tick={stockAxisTick} axisLine={false} tickLine={false} width={44} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: "rgba(18,107,104,0.06)" }}
                contentStyle={stockTooltip}
                labelStyle={{ color: "#123d3b", fontWeight: 700 }}
                labelFormatter={(_label, payload) => (payload?.[0]?.payload as { name?: string } | undefined)?.name ?? ""}
                formatter={(value, name, item) => [`${value} ${(item?.payload as { unit?: string } | undefined)?.unit ?? ""}`, name]}
              />
              <Legend verticalAlign="top" align="right" height={28} iconType="circle" formatter={(value) => <span style={{ color: "#3e5e58", fontSize: 12 }}>{value}</span>} />
              <Bar dataKey="current" name="In stock" fill={SERIES_COLORS[1]} radius={[4, 4, 0, 0]} maxBarSize={30} />
              <Line type="monotone" dataKey="reorder" name="Reorder level" stroke={ACCENT} strokeWidth={2.5} dot={{ r: 5, fill: "#ffffff", stroke: ACCENT, strokeWidth: 2 }} activeDot={{ r: 6 }} />
            </ComposedChart>
          </ResponsiveContainer>
        ))}
      </ChartCard>
    );
  }

  // How urgent an expiry is. The list beside the rings names each medicine and its days, so it never relies
  // on colour alone.
  const urgencyLevels = [
    { max: 7, color: "#b03a4e", label: "7 days or less" },
    { max: 15, color: "#e0773a", label: "8–15 days" },
    { max: 31, color: "#f2a600", label: "16–30 days" },
  ];
  function urgencyColor(days: number) {
    return (urgencyLevels.find((level) => days <= level.max) ?? urgencyLevels[urgencyLevels.length - 1]).color;
  }

  // Expiring soon: one ring per medicine, filled by the days left out of 30 (soonest on the outside).
  function renderExpiringSoonChart(rows: StockRow[]) {
    const items = rows
      .map((r) => ({ name: r.name, days: r.nearestExpiry ? daysUntil(r.nearestExpiry) : 0, unit: r.unit.toLowerCase(), quantity: r.totalQuantity }))
      .sort((a, b) => a.days - b.days)
      .slice(0, 6);
    // RadialBarChart draws the first item innermost, so reverse to put the soonest on the outside.
    const ringData = [...items].reverse().map((item) => ({ ...item, value: Math.max(item.days, 0.6), fill: urgencyColor(item.days) }));
    return (
      <ChartCard title="Expiring soon" subtitle={countSubtitle(rows, "days left out of 30, soonest on the outside")}>
        {stockCardBody(rows, "Nothing expiring in the next month.", (
          <Flex direction="column" align="center" gap="3">
            <Box w="200px" h="200px">
              <ResponsiveContainer width="100%" height="100%">
                <RadialBarChart data={ringData} innerRadius="28%" outerRadius="100%" startAngle={90} endAngle={-270} barSize={10}>
                  <PolarAngleAxis type="number" domain={[0, 30]} tick={false} axisLine={false} />
                  <RadialBar dataKey="value" background={{ fill: "#eef3f1" }} cornerRadius={6} />
                  <Tooltip
                    contentStyle={stockTooltip}
                    labelStyle={{ display: "none" }}
                    formatter={(_value, _name, item) => {
                      const payload = item?.payload as { name?: string; days?: number; quantity?: number; unit?: string } | undefined;
                      return [`${payload?.days ?? 0} days left · ${payload?.quantity ?? ""} ${payload?.unit ?? ""}`, payload?.name ?? ""];
                    }}
                  />
                </RadialBarChart>
              </ResponsiveContainer>
            </Box>
            <Box w="100%">
              {items.map((item) => (
                <Flex key={item.name} align="center" gap="3" py="1.5" borderBottom="1px solid #f1f5f3">
                  <Box w="10px" h="10px" borderRadius="full" bg={urgencyColor(item.days)} flexShrink="0" />
                  <Text fontSize="sm" color="#3e5e58" flex="1" minW="0" truncate title={item.name}>{item.name}</Text>
                  <Text fontSize="sm" fontWeight="700" color="#0e2420" whiteSpace="nowrap">{item.days === 0 ? "Today" : `${item.days} day${item.days === 1 ? "" : "s"}`}</Text>
                  <Text fontSize="xs" color="#77908b" whiteSpace="nowrap">{item.quantity} {item.unit}</Text>
                </Flex>
              ))}
              {rows.length > items.length && <Text fontSize="xs" color="#77908b" mt="2" textAlign="right">+{rows.length - items.length} more on the Expiry tracker</Text>}
            </Box>
          </Flex>
        ))}
      </ChartCard>
    );
  }

  // Expired: a donut of the money tied up in expired stock (at purchase cost), so medicines sold in different
  // units can be added together. Six medicines get their own slice; the rest fold into "Other".
  function renderExpiredChart(rows: StockRow[]) {
    const valued = rows.map((r) => ({ name: r.name, value: r.expiredValue ?? 0, quantity: r.expiredQuantity ?? r.totalQuantity, unit: r.unit.toLowerCase() })).sort((a, b) => b.value - a.value);
    const shown = valued.slice(0, 6).map((r, i) => ({ name: r.name, value: r.value, color: SERIES_COLORS[i] }));
    const rest = valued.slice(6);
    if (rest.length) shown.push({ name: `Other (${rest.length})`, value: rest.reduce((sum, r) => sum + r.value, 0), color: OTHER_COLOR });
    const totalLost = valued.reduce((sum, r) => sum + r.value, 0);
    const slices = shown.filter((slice) => slice.value > 0);
    return (
      <ChartCard title="Expired" subtitle={countSubtitle(rows, "value lost at purchase cost: remove it with a stock adjustment")}>
        {loading ? (
          <EmptyChart text="Loading…" height={200} />
        ) : rows.length === 0 ? (
          <EmptyChart text="No expired stock." height={200} />
        ) : slices.length === 0 ? (
          <EmptyChart text={`${rows.length} expired medicine${rows.length === 1 ? "" : "s"} with no purchase cost recorded.`} height={200} />
        ) : (
          <DonutWithLegend data={slices} centerValue={money(totalLost).replace("PKR ", "")} centerLabel="PKR lost" height={170} />
        )}
      </ChartCard>
    );
  }

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em" color="#0e2420">
            Store Dashboard
          </Heading>
        </Box>
        <Box ml="auto"><RefreshButton onRefresh={() => load()} /></Box>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Flex justify="space-between" align="flex-start" gap="3" mb="5" flexWrap="wrap">
          <Text fontSize="sm" color="#5b706b" maxW="560px">
            {counter?.ownOnly === false
              ? "The whole store's figures for the period. Each store login sees only their own."
              : period === "shift"
                ? "Your own figures since your last day closing. They start again from 0 after you close and hand over."
                : `Your own figures for ${periodNames[period].toLowerCase()}. Cash in hand is always right now.`}
          </Text>
          <VStack align="flex-end" gap="3">
            <HStack gap="2" flexWrap="wrap" justify="flex-end">
              {periodOptions.filter((option) => !(wholeStore && option.value === "shift")).map((option) => (
                <Button
                  key={option.value}
                  size="sm"
                  variant={shownPeriod === option.value ? "solid" : "outline"}
                  bg={shownPeriod === option.value ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                  color={shownPeriod === option.value ? "white" : "#3e5e58"}
                  borderColor={shownPeriod === option.value ? "transparent" : "#c8dad5"}
                  borderRadius="8px"
                  fontWeight="700"
                  boxShadow={shownPeriod === option.value ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                  onClick={() => choosePeriod(option.value)}
                >
                  {option.label}
                </Button>
              ))}
            </HStack>

            {period === "custom" && (
              <HStack gap="2" flexWrap="wrap">
                <DateInput size="sm" value={customStart} max={customEnd} onChange={(event) => chooseCustom(event.target.value, customEnd)} w="150px" borderRadius="8px" bg="white" />
                <Text fontSize="sm" color="#77908b">to</Text>
                <DateInput size="sm" value={customEnd} min={customStart} max={today} onChange={(event) => chooseCustom(customStart, event.target.value)} w="150px" borderRadius="8px" bg="white" />
              </HStack>
            )}
          </VStack>
        </Flex>

        {/* One grid, so every card has the same size: this login's money first, then the store-wide stock cards. */}
        <Grid templateColumns={{ base: "1fr", sm: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }} gridAutoRows="1fr" gap="4" mb="8">
          {counterStats.map((stat) => (
            <StatCard key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} color={stat.color} footnote={stat.footnote} />
          ))}
          {stats.map((stat) => (
            <StatCard key={stat.label} label={stat.label} value={loading ? "…" : stat.value} icon={stat.icon} color={stat.color} />
          ))}
        </Grid>

        {data?.storeAdmin && <Box mb="8"><OperatorBalances operators={data.storeAdmin.operators} /></Box>}

        <Grid templateColumns={{ base: "1fr", xl: "2fr 1fr" }} gap="6" mb="6">
          <ChartCard
            title="Revenue over time"
            subtitle={`${salesPeriodCopy[salesPeriod].window} · after refunds`}
            action={
              <NativeSelect.Root size="sm" width="140px">
                <NativeSelect.Field value={salesPeriod} onChange={(event) => setSalesPeriod(event.target.value as SalesPeriod)}>
                  <option value="weekly">Last 7 days</option>
                  <option value="monthly">Last 30 days</option>
                  <option value="yearly">Last 12 months</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
            }
          >
            <Headline value={loading ? "…" : money(trendTotal)} delta={trendDelta} comparedTo={salesPeriodCopy[salesPeriod].previous} note={`${trendSalesCount} sale${trendSalesCount === 1 ? "" : "s"}`} />
            {loading ? <EmptyChart text="Loading…" height={250} /> : (data?.salesHistory.length ?? 0) === 0 ? <EmptyChart text="No sales yet to chart." height={250} /> : <TrendArea data={salesTrend} />}
          </ChartCard>

          <ChartCard title="Stock status" subtitle="Every medicine in stock, by its worst status">
            {loading ? (
              <EmptyChart text="Loading…" />
            ) : stockPieData.length === 0 ? (
              <EmptyChart text="No medicines in stock yet." />
            ) : (
              <DonutWithLegend
                data={stockPieData}
                centerValue={String(stockPieData.reduce((sum, s) => sum + s.value, 0))}
                centerLabel="medicines"
                format={(v) => `${v}`}
                height={190}
              />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "1fr", lg: "repeat(3, 1fr)" }} gap="6" mb="6">
          <ChartCard title="Number of sales" subtitle={salesPeriodCopy[salesPeriod].window}>
            {loading ? <EmptyChart text="Loading…" /> : trendSalesCount === 0 ? <EmptyChart text="No sales in this period." /> : <SimpleBars data={salesTrend} series={[{ key: "count", name: "Sales", color: ACCENT }]} format={countFormat} tickFormat={(v) => String(v)} />}
          </ChartCard>

          <ChartCard title="Revenue by source" subtitle={`${periodLabel} · the whole store`}>
            {loading ? (
              <EmptyChart text="Loading…" />
            ) : sourceData.length === 0 ? (
              <EmptyChart text="No sales in this period." />
            ) : (
              <DonutWithLegend data={sourceData} centerValue={money(counterRevenue + creditRevenue).replace("PKR ", "")} centerLabel="PKR sold" height={170} />
            )}
          </ChartCard>

          <ChartCard title="In-patients" subtitle="Medicine not yet paid, by patient">
            {loading ? (
              <EmptyChart text="Loading…" />
            ) : (data?.inPatientPendingList.length ?? 0) === 0 ? (
              <EmptyChart text="No in-patient owes the store." />
            ) : (
              <>
                {/* The biggest balances get a bar each; the chart stays readable when many patients owe. */}
                <RankedBars
                  data={data!.inPatientPendingList.slice(0, 8).map((p) => ({ name: p.name, value: p.amount, detail: `${p.reference}${p.mrNumber ? ` · ${p.mrNumber}` : ""}` }))}
                  color="#0e7490"
                  detail
                />
                {data!.inPatientPendingList.length > 8 && (
                  <Text fontSize="xs" color="#5b706b" mt="2">Top 8 of {data!.inPatientPendingList.length} in-patients shown.</Text>
                )}
              </>
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "1fr", lg: "repeat(3, 1fr)" }} gap="6">
          {renderLowStockChart(data?.lowStock ?? [])}
          {renderExpiringSoonChart(data?.expiringSoon ?? [])}
          {renderExpiredChart(data?.expired ?? [])}
        </Grid>
      </Box>
    </Box>
  );
}
