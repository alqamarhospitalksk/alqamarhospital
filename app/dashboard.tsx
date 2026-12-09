"use client";

import { useEffect, useRef, useState } from "react";
import { Box, Flex, Grid, HStack, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowTrendUp,
  faBed,
  faBoxOpen,
  faCoins,
  faFlaskVial,
  faXRay,
  faHandHoldingDollar,
  faHospital,
  faHospitalUser,
  faReceipt,
  faSackDollar,
  faUserDoctor,
  faUserGroup,
  faUsers,
} from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { DateInput } from "./date-input";
import { RefreshButton } from "./refresh-button";
import { usePolling } from "./use-polling";
import { formatDate } from "../lib/format-date";
import { ACCENT, ACCENT_LIGHT, ChartCard, DonutWithLegend, EmptyChart, Headline, SERIES_COLORS, SimpleBars, TrendArea } from "./medical-store/store-charts";
import { foldSlices, methodSlices, serviceSlices, trendBars, trendUnit, type MethodRow, type TrendData } from "./finance-chart-data";
import {
  DashboardBody,
  DashboardHeader,
  EmptyState,
  KpiTile,
  Money,
  Panel,
  Segmented,
  StatLine,
  formatNumber,
  ink,
  money,
  series,
  status,
} from "./dashboard-ui";

const serviceLabels: Record<string, string> = {
  OPD: "OPD consultation",
  LABORATORY: "Laboratory",
  ECO: "ECO",
  ECG: "ECG",
  "X-RAY": "X-Ray",
  ULTRASOUND: "Ultrasound",
  OT: "Operation theater",
  ADMISSION: "In-patient admission",
  EMERGENCY: "Minor emergency",
  MEDICAL_STORE: "Medical store",
  OTHER: "Other / unlinked",
};

type RevenueHistoryEntry = { createdAt: string; amount: number };
type ActivityRow = { id: number; patient: string; mrNumber: string; doctor: string; type: string; amount: number; method: string; createdAt: string };
type Summary = {
  totals: Record<string, number>;
  collected: number;
  doctorShare: number;
  doctorPayouts: number;
  doctorRemaining: number;
  doctorEarnedTotal: number;
  doctorPaidTotal: number;
  totalExpenses: number;
  medicineWastage: number;
  supplierRefunds: number;
  netRevenue: number;
  patientsSeen: number;
  opdReturns: { count: number; amount: number };
  opdDiscounts: { count: number; amount: number };
  patientCount: number;
  doctorCount: number;
  labTestCount: number;
  otCaseCount: number;
  admittedNow: number;
  activity: ActivityRow[];
  doctorShareDetail: { doctor: string; amount: number }[];
  revenueHistory: RevenueHistoryEntry[];
  trend: TrendData;
  byMethod: MethodRow[];
};
const emptySummary: Summary = {
  totals: {},
  collected: 0,
  doctorShare: 0,
  doctorPayouts: 0,
  doctorRemaining: 0,
  doctorEarnedTotal: 0,
  doctorPaidTotal: 0,
  totalExpenses: 0,
  medicineWastage: 0,
  supplierRefunds: 0,
  netRevenue: 0,
  patientsSeen: 0,
  opdReturns: { count: 0, amount: 0 },
  opdDiscounts: { count: 0, amount: 0 },
  patientCount: 0,
  doctorCount: 0,
  labTestCount: 0,
  otCaseCount: 0,
  admittedNow: 0,
  activity: [],
  doctorShareDetail: [],
  revenueHistory: [],
  trend: { granularity: "day", points: [] },
  byMethod: [],
};

const methodLabels: Record<string, string> = { CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank", ONLINE: "Online", FREE: "Free" };

function toDateStr(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

type Period = "daily" | "yesterday" | "weekly" | "monthly" | "custom" | "all";

function periodRange(period: Exclude<Period, "custom" | "all">) {
  const now = new Date();
  const end = toDateStr(now);
  if (period === "daily") return { start: end, end };
  if (period === "yesterday") {
    const yesterday = toDateStr(addDays(now, -1));
    return { start: yesterday, end: yesterday };
  }
  if (period === "weekly") {
    const day = now.getDay(); // 0 = Sunday
    const diffToMonday = day === 0 ? 6 : day - 1;
    return { start: toDateStr(addDays(now, -diffToMonday)), end };
  }
  return { start: toDateStr(new Date(now.getFullYear(), now.getMonth(), 1)), end };
}

type TrendRange = "7d" | "30d" | "12m";

function buildRevenueTrend(history: RevenueHistoryEntry[], range: TrendRange) {
  const now = new Date();
  if (range === "12m") {
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
      return {
        label: d.toLocaleDateString("en-PK", { month: "short", year: "2-digit" }),
        tooltip: d.toLocaleDateString("en-PK", { month: "long", year: "numeric" }),
        total: history
          .filter((p) => {
            const pd = new Date(p.createdAt);
            return pd.getFullYear() === d.getFullYear() && pd.getMonth() === d.getMonth();
          })
          .reduce((sum, p) => sum + p.amount, 0),
      };
    });
  }
  const days = range === "30d" ? 30 : 7;
  const byDay = new Map<string, number>();
  for (const p of history) {
    const key = toDateStr(new Date(p.createdAt));
    byDay.set(key, (byDay.get(key) ?? 0) + p.amount);
  }
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(now, -(days - 1 - i));
    return {
      // Labels stay unique per bar so the axis never merges two days into one tick.
      label: days === 7 ? d.toLocaleDateString("en-PK", { weekday: "short", day: "numeric" }) : d.toLocaleDateString("en-PK", { day: "numeric", month: "short" }),
      tooltip: d.toLocaleDateString("en-PK", { weekday: "long", day: "numeric", month: "long" }),
      total: byDay.get(toDateStr(d)) ?? 0,
    };
  });
}

// All time sends ?all=1; the server then answers from database totals (see app/api/dashboard/route.ts).
const summaryUrl = (start: string, end: string, all: boolean) => (all ? "/api/dashboard?all=1" : `/api/dashboard?start=${start}&end=${end}`);

async function fetchSummary(start: string, end: string, all = false): Promise<Summary | null> {
  try {
    const response = await fetch(summaryUrl(start, end, all));
    const data = await response.json();
    if (response.ok) return { ...emptySummary, ...data };
    toast.error(data.error ?? "Unable to load dashboard data.");
  } catch {
    toast.error("Unable to load dashboard data.");
  }
  return null;
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" });

export default function Dashboard() {
  const [period, setPeriod] = useState<Period>("daily");
  const [start, setStart] = useState(() => toDateStr(new Date()));
  const [end, setEnd] = useState(() => toDateStr(new Date()));
  const [summary, setSummary] = useState<Summary>(emptySummary);
  // The range the figures on screen belong to; while it differs from the picker, a load is under way.
  const [loadedRange, setLoadedRange] = useState("");
  const allTime = period === "all";
  const rangeKey = allTime ? "all" : `${start}|${end}`;
  const loading = loadedRange !== rangeKey;
  const [trendRange, setTrendRange] = useState<TrendRange>("7d");

  function show(data: Summary | null, range: string) {
    if (data) setSummary(data);
    setLoadedRange(range);
  }

  async function loadSummary() {
    show(await fetchSummary(start, end, allTime), rangeKey);
  }

  // Keeps the figures current while the dashboard stays open, so a change made elsewhere (an expense edited
  // or a slip returned on another screen) shows up without pressing Refresh. Silent: no toast on a failed poll.
  const currentRange = useRef("");
  useEffect(() => {
    currentRange.current = rangeKey;
  }, [rangeKey]);
  usePolling(
    async () => {
      if (!start || !end) return;
      const range = rangeKey;
      const response = await fetch(summaryUrl(start, end, allTime));
      if (!response.ok) throw new Error("load failed"); // lets usePolling slow down after a failure
      const data = await response.json();
      // The picker may have moved on while this was in flight: drop the old range's answer.
      if (currentRange.current === range) show({ ...emptySummary, ...data }, range);
    },
    60000,
    { runNow: false }
  );

  useEffect(() => {
    if (!start || !end) return;
    // A slower answer for a range the user has already moved away from is dropped.
    let stale = false;
    const range = rangeKey;
    void fetchSummary(start, end, allTime).then((data) => {
      if (!stale) show(data, range);
    });
    return () => {
      stale = true;
    };
  }, [end, start, allTime, rangeKey]);

  function changePeriod(next: Period) {
    setPeriod(next);
    if (next === "custom" || next === "all") return;
    const range = periodRange(next);
    setStart(range.start);
    setEnd(range.end);
  }

  const rangeText = allTime ? "since the hospital opened" : start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
  const periodName = { daily: "Today", yesterday: "Yesterday", weekly: "This week", monthly: "This month", custom: "Selected range", all: "All time" }[period];

  const serviceRows = Object.entries(serviceLabels)
    .map(([key, label]) => ({ key, label, value: summary.totals[key] ?? 0 }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value);
  const serviceTotal = serviceRows.reduce((sum, row) => sum + row.value, 0);

  const trend = buildRevenueTrend(summary.revenueHistory, trendRange);
  // The same shapes the store dashboard draws: a smooth area, and donuts that fold their small slices into "Other".
  const trendPoints = trend.map((row, index) => ({ label: row.tooltip, axisText: trendRange === "30d" && index % 4 !== 0 ? "" : row.label, value: row.total }));
  const servicePie = serviceSlices(summary.totals, serviceLabels);
  const methodPie = methodSlices(summary.byMethod);
  const doctorPie = foldSlices(summary.doctorShareDetail.map((row) => ({ name: row.doctor, value: row.amount })));
  const trendTotal = trend.reduce((sum, row) => sum + row.total, 0);
  const trendAverage = trend.length ? trendTotal / trend.length : 0;

  const storeNet = summary.supplierRefunds - summary.medicineWastage;

  // How each rupee collected in the period was split. Only drawn when the split adds up to the gross.
  const split = [
    // Lighter steps of the chart teal / violet / orange, so they stand out on the dark card.
    { key: "net", label: "Hospital net", value: summary.netRevenue, color: "#5fd4bf" },
    { key: "doctor", label: "Doctor share", value: summary.doctorShare, color: "#a99cf0" },
    { key: "expenses", label: "Expenses", value: summary.totalExpenses, color: "#f0a35e" },
  ];
  const showSplit = summary.collected > 0 && split.every((part) => part.value >= 0);

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow="Management"
        title="Hospital overview"
        subtitle={
          <>
            {periodName} · {rangeText}
          </>
        }
        actions={
          <>
            <Segmented
              value={period}
              onChange={changePeriod}
              options={[
                { value: "daily", label: "Today" },
                { value: "yesterday", label: "Yesterday" },
                { value: "weekly", label: "This week" },
                { value: "monthly", label: "This month" },
                { value: "custom", label: "Custom" },
                { value: "all", label: "All time" },
              ]}
            />
            <RefreshButton onRefresh={loadSummary} />
          </>
        }
      />

      <DashboardBody>
        {period === "custom" && (
          <Flex bg="white" border={`1px solid ${ink.border}`} borderRadius="12px" px="4" py="3" gap="3" align="center" flexWrap="wrap">
            <Text fontSize="sm" fontWeight="600" color={ink.secondary}>
              Show figures from
            </Text>
            <HStack gap="2" flexWrap="wrap">
              <DateInput value={start} onChange={(event) => setStart(event.target.value)} max={end} w="150px" size="sm" />
              <Text fontSize="sm" color={ink.muted}>
                to
              </Text>
              <DateInput value={end} onChange={(event) => setEnd(event.target.value)} min={start} w="150px" size="sm" />
            </HStack>
          </Flex>
        )}

        {/* Money for the selected period. Net + doctor share + expenses add up to the gross collected. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", "2xl": "repeat(8, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={loading ? 0.65 : 1} transition="opacity 0.2s ease">
          <Box
            gridColumn={{ base: "span 2", md: "span 3", "2xl": "span 2" }}
            bg="linear-gradient(135deg, #0e2a27 0%, #12403b 100%)"
            color="white"
            borderRadius="14px"
            p={{ base: "4", md: "5" }}
            boxShadow="0 6px 20px rgba(14,42,39,0.22)"
            display="flex"
            flexDirection={{ base: "column", md: "row", "2xl": "column" }}
            gap={{ base: "4", md: "8", "2xl": "4" }}
            justifyContent="space-between"
            minW="0"
          >
            <Box minW="0">
              <Flex align="center" gap="2" mb="1.5">
                <FontAwesomeIcon icon={faSackDollar} style={{ color: "#5fd4bf" }} />
                <Text fontSize="11px" fontWeight="700" textTransform="uppercase" letterSpacing="0.08em" color="#a9cfc8">
                  Net revenue (hospital)
                </Text>
              </Flex>
              <Text fontSize={{ base: "2xl", md: "3xl" }} fontWeight="800" letterSpacing="-0.03em" lineHeight="1.1" color={summary.netRevenue < 0 ? "#ff9b8f" : "white"} whiteSpace="nowrap">
                <Text as="span" fontSize="0.5em" color="#a9cfc8" mr="1.5" fontWeight="700">
                  PKR
                </Text>
                {formatNumber(summary.netRevenue)}
              </Text>
            </Box>
            {showSplit ? (
              <Box flex="1" minW="0" maxW={{ md: "520px", "2xl": "none" }} alignSelf={{ md: "center", "2xl": "stretch" }}>
                <Flex h="10px" borderRadius="5px" overflow="hidden" gap="2px" bg="rgba(255,255,255,0.08)">
                  {split
                    .filter((part) => part.value > 0)
                    .map((part) => (
                      <Box key={part.key} h="100%" bg={part.color} w={`${(part.value / summary.collected) * 100}%`} title={`${part.label}: ${money(part.value)}`} />
                    ))}
                </Flex>
                <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap="3" mt="3">
                  {split.map((part) => (
                    <Box key={part.key} minW="0">
                      <Flex align="center" gap="1.5">
                        <Box w="8px" h="8px" borderRadius="2px" flexShrink="0" bg={part.color} />
                        <Text fontSize="11px" color="#a9cfc8" lineClamp={1}>
                          {part.label}
                        </Text>
                      </Flex>
                      <Text fontSize="sm" fontWeight="700" whiteSpace="nowrap">
                        {Math.round((part.value / summary.collected) * 100)}%
                      </Text>
                    </Box>
                  ))}
                </Grid>
              </Box>
            ) : null}
          </Box>
          <KpiTile label="Gross collected" value={<Money value={summary.collected} size="inherit" />} icon={faArrowTrendUp} color={series.teal} />
          <KpiTile label="Doctor share" value={<Money value={summary.doctorShare} size="inherit" />} icon={faUserDoctor} color={series.violet} />
          <KpiTile label="Expenses" value={<Money value={summary.totalExpenses} size="inherit" />} icon={faCoins} color={series.orange} />
          {/* Paid lab and X-ray slips (counter payments) in the selected period; already inside Gross collected. */}
          <KpiTile label="Laboratory" value={<Money value={summary.totals.LABORATORY ?? 0} size="inherit" />} icon={faFlaskVial} color={series.orange} hint={periodName} />
          <KpiTile label="X-Ray" value={<Money value={summary.totals["X-RAY"] ?? 0} size="inherit" />} icon={faXRay} color={series.violet} hint={periodName} />
          <KpiTile label="Patients seen" value={formatNumber(summary.patientsSeen)} icon={faUserGroup} color={series.teal} />
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "minmax(0, 1.75fr) minmax(0, 1fr)" }} gap={{ base: "4", md: "5" }}>
          <ChartCard
            title="Revenue trend"
            subtitle={`Collected · average ${money(Math.round(trendAverage))} per ${trendRange === "12m" ? "month" : "day"}`}
            action={
              <Segmented
                size="xs"
                value={trendRange}
                onChange={setTrendRange}
                options={[
                  { value: "7d", label: "7 days" },
                  { value: "30d", label: "30 days" },
                  { value: "12m", label: "12 months" },
                ]}
              />
            }
          >
            <Headline value={money(trendTotal)} note={trendRange === "7d" ? "last 7 days" : trendRange === "30d" ? "last 30 days" : "last 12 months"} />
            {!loading && summary.revenueHistory.length === 0 ? <EmptyChart text="No payments in the last year to chart yet." height={250} /> : <TrendArea data={trendPoints} />}
          </ChartCard>

          <ChartCard title="Revenue by service" subtitle={`${periodName} · ${money(serviceTotal)} in total`}>
            {servicePie.length === 0 ? (
              <EmptyChart text="Nothing billed in this period yet." />
            ) : (
              <DonutWithLegend data={servicePie} centerValue={formatNumber(serviceTotal)} centerLabel="PKR collected" height={190} />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", lg: "repeat(3, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <ChartCard title="Collected vs expenses" subtitle={`${periodName} · by ${trendUnit(summary.trend)}${summary.trend.granularity === "hour" ? " (expenses are filed by date, not by hour)" : ""}`}>
            {summary.trend.points.every((point) => point.collected === 0 && point.expenses === 0) ? (
              <EmptyChart text="Nothing in this period yet." />
            ) : (
              <SimpleBars data={trendBars(summary.trend)} series={[{ key: "collected", name: "Collected", color: ACCENT }, { key: "expenses", name: "Expenses", color: SERIES_COLORS[1] }]} />
            )}
          </ChartCard>

          <ChartCard title="Payment methods" subtitle={`${periodName} · money by how it was paid`}>
            {methodPie.length === 0 ? (
              <EmptyChart text="No payments in this period yet." />
            ) : (
              <DonutWithLegend data={methodPie} centerValue={formatNumber(methodPie.reduce((sum, slice) => sum + slice.value, 0))} centerLabel="PKR paid" height={170} />
            )}
          </ChartCard>

          <ChartCard title="Number of payments" subtitle={`${periodName} · by ${trendUnit(summary.trend)}`}>
            {summary.trend.points.every((point) => point.payments === 0) ? (
              <EmptyChart text="No payments in this period yet." />
            ) : (
              <SimpleBars data={trendBars(summary.trend)} series={[{ key: "payments", name: "Payments", color: ACCENT_LIGHT }]} format={(v) => `${v}`} tickFormat={(v) => String(v)} />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <Panel title="Doctor accounts" icon={faHandHoldingDollar} iconColor={series.violet}>
            <Box bg={summary.doctorRemaining > 0 ? `${status.critical}0d` : `${status.good}0d`} border="1px solid" borderColor={summary.doctorRemaining > 0 ? `${status.critical}26` : `${status.good}26`} borderRadius="10px" px="3.5" py="3" mb="3">
              <Text fontSize="11px" fontWeight="700" textTransform="uppercase" letterSpacing="0.06em" color={summary.doctorRemaining > 0 ? status.critical : status.good}>
                {summary.doctorRemaining > 0 ? "Still owed to doctors" : "Doctors fully paid"}
              </Text>
              <Money value={summary.doctorRemaining} size="xl" color={summary.doctorRemaining > 0 ? status.critical : status.good} />
            </Box>
            <StatLine label={`Paid to doctors (${periodName.toLowerCase()})`} value={money(summary.doctorPayouts)} />
            <StatLine label="Earned, all time" value={money(summary.doctorEarnedTotal)} />
            <StatLine label="Paid, all time" value={money(summary.doctorPaidTotal)} />
          </Panel>

          <Panel title="Medical store adjustments" icon={faBoxOpen} iconColor={series.orange}>
            <StatLine label="Wastage written off" value={<Text as="span" color={summary.medicineWastage > 0 ? status.critical : ink.primary}>{summary.medicineWastage > 0 ? "− " : ""}{money(summary.medicineWastage)}</Text>} />
            <StatLine label="Supplier refunds received" value={<Text as="span" color={summary.supplierRefunds > 0 ? status.good : ink.primary}>{summary.supplierRefunds > 0 ? "+ " : ""}{money(summary.supplierRefunds)}</Text>} />
            <StatLine strong label="Net effect" value={<Text as="span" color={storeNet < 0 ? status.critical : storeNet > 0 ? status.good : ink.primary}>{money(storeNet)}</Text>} />
            <Text fontSize="xs" color={ink.muted} mt="3">
              Cash cut for damaged or expired stock, against money suppliers paid back.
            </Text>
          </Panel>

          <Panel title="OPD discounts and returns" icon={faHandHoldingDollar} iconColor={series.orange}>
            <StatLine label={`Slips discounted (${summary.opdDiscounts.count})`} value={<Text as="span" color={summary.opdDiscounts.amount > 0 ? status.critical : ink.primary}>{summary.opdDiscounts.amount > 0 ? "− " : ""}{money(summary.opdDiscounts.amount)}</Text>} />
            <StatLine label={`Slips returned (${summary.opdReturns.count})`} value={<Text as="span" color={summary.opdReturns.amount > 0 ? status.critical : ink.primary}>{summary.opdReturns.amount > 0 ? "− " : ""}{money(summary.opdReturns.amount)}</Text>} />
            <Text fontSize="xs" color={ink.muted} mt="3">
              Fees the front desk waived at the counter, and fees handed back when a patient did not see the doctor. Returned fees are already out of Collected.
            </Text>
          </Panel>

          <Panel title="Hospital at a glance" icon={faHospital} gridColumn={{ md: "span 2", xl: "auto" }}>
            <StatLine icon={faHospitalUser} color="#0e7490" label="Currently admitted" value={formatNumber(summary.admittedNow)} />
            <StatLine icon={faUserDoctor} color={series.violet} label="Active doctors" value={formatNumber(summary.doctorCount)} />
            <StatLine icon={faUsers} color={series.teal} label="Registered patients" value={formatNumber(summary.patientCount)} />
            <StatLine icon={faFlaskVial} color={series.orange} label="Lab receipts, all time" value={formatNumber(summary.labTestCount)} />
            <StatLine icon={faBed} color={status.critical} label="OT cases, all time" value={formatNumber(summary.otCaseCount)} />
          </Panel>
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "minmax(0, 1.75fr) minmax(0, 1fr)" }} gap={{ base: "4", md: "5" }}>
          <Panel title="Latest payments" icon={faReceipt} bodyPadding={false}>
            {summary.activity.length === 0 ? (
              <Box px={{ base: "4", md: "5" }} pb="4">
                <EmptyState text="No payments in this period yet." />
              </Box>
            ) : (
              <Box>
                {summary.activity.map((row) => (
                  <Flex key={row.id} align="center" gap="3" px={{ base: "4", md: "5" }} py="2.5" borderTop={`1px solid ${ink.hairline}`} _hover={{ bg: ink.wash }}>
                    <Text fontSize="xs" color={ink.muted} w="58px" flexShrink="0" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {timeOf(row.createdAt)}
                    </Text>
                    <Box flex="1" minW="0">
                      <Text fontSize="sm" fontWeight="600" color={ink.primary} lineClamp={1}>
                        {row.patient}
                      </Text>
                      <Text fontSize="xs" color={ink.muted} lineClamp={1}>
                        {[row.type, row.mrNumber, row.doctor].filter(Boolean).join(" · ")}
                      </Text>
                    </Box>
                    <Box textAlign="right" flexShrink="0">
                      <Text fontSize="sm" fontWeight="700" color={row.amount < 0 ? status.critical : ink.primary} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {money(row.amount)}
                      </Text>
                      <Text fontSize="xs" color={ink.muted}>
                        {methodLabels[row.method] ?? row.method}
                      </Text>
                    </Box>
                  </Flex>
                ))}
              </Box>
            )}
          </Panel>

          <ChartCard title="Doctor share by doctor" subtitle={`${periodName} · earned by each doctor`}>
            {doctorPie.length === 0 ? (
              <EmptyChart text="No doctor earnings in this period." />
            ) : (
              <DonutWithLegend data={doctorPie} centerValue={formatNumber(summary.doctorShare)} centerLabel="PKR doctor share" height={170} />
            )}
          </ChartCard>
        </Grid>

      </DashboardBody>
    </Box>
  );
}

