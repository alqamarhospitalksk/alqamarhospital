"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Box, Flex, Grid, HStack, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowTrendUp,
  faBed,
  faCapsules,
  faChartLine,
  faPercent,
  faCoins,
  faFlaskVial,
  faXRay,
  faHeartPulse,
  faWaveSquare,
  faDisplay,
  faBaby,
  faKitMedical,
  faHandHoldingDollar,
  faHospitalUser,
  faSackDollar,
  faWallet,
  faUserDoctor,
  faUserGroup,
  faVault,
} from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { DateInput } from "./date-input";
import { RefreshButton } from "./refresh-button";
import { usePolling } from "./use-polling";
import { LatestPaymentsCard, RevenueTrendCard, type ActivityRow, type RevenueHistoryEntry } from "./finance-cards";
import { formatDate } from "../lib/format-date";
import { useClinicToday } from "./clinic-clock";
import { clinicPeriodRange } from "../lib/clinic-date";
import { ChartCard, DonutWithLegend, EmptyChart, RankedBars } from "./medical-store/store-charts";
import { foldSlices, serviceSlices, type MethodRow, type TrendData } from "./finance-chart-data";
import {
  DashboardBody,
  DashboardHeader,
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

// The store's money in the period (lib/store-drawer.ts storeCashTotals).
type StoreCash = { collected: number; nonCash: number; cashTaken: number; cashReturned: number; supplierPaid: number; supplierBack: number; netBalance: number; handedOver: number; inHand: number | null };

type Summary = {
  totals: Record<string, number>;
  collected: number;
  doctorShare: number;
  doctorPayouts: number;
  doctorRemaining: number;
  doctorEarnedTotal: number;
  doctorPaidTotal: number;
  totalExpenses: number;
  medicineCost: number;
  netRevenue: number;
  store: { grossCollected: number; costOfGoodsSold: number; grossProfit: number; profitMarginPercent: number; linesWithoutCost: number; cash: StoreCash };
  pendingHandover: { count: number; amount: number };
  patientsSeen: number;
  nicuNow: number;
  emergencyVisits: number;
  operatorCash: { operator: string; cash: number }[];
  adminWalletBalance: number;
  otCasesInPeriod: number;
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
  medicineCost: 0,
  netRevenue: 0,
  store: { grossCollected: 0, costOfGoodsSold: 0, grossProfit: 0, profitMarginPercent: 0, linesWithoutCost: 0, cash: { collected: 0, nonCash: 0, cashTaken: 0, cashReturned: 0, supplierPaid: 0, supplierBack: 0, netBalance: 0, handedOver: 0, inHand: null } },
  pendingHandover: { count: 0, amount: 0 },
  patientsSeen: 0,
  nicuNow: 0,
  emergencyVisits: 0,
  operatorCash: [],
  adminWalletBalance: 0,
  otCasesInPeriod: 0,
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


type Period = "daily" | "yesterday" | "weekly" | "monthly" | "custom" | "all";

// The period buttons ("daily" is the clinic's today) as from/to days, by Pakistan internet time.
function periodRange(period: Exclude<Period, "custom" | "all">, today: string) {
  return clinicPeriodRange(period === "daily" ? "today" : period, today);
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


export default function Dashboard() {
  // The clinic's day (Pakistan, internet time). A preset period follows it, also past midnight on an open screen.
  const today = useClinicToday();
  const [period, setPeriod] = useState<Period>("daily");
  const [customStart, setStart] = useState(today);
  const [customEnd, setEnd] = useState(today);
  const { start, end } = period === "custom" || period === "all" ? { start: customStart, end: customEnd } : periodRange(period, today);
  const [summary, setSummary] = useState<Summary>(emptySummary);
  // The range the figures on screen belong to; while it differs from the picker, a load is under way.
  const [loadedRange, setLoadedRange] = useState("");
  const allTime = period === "all";
  const rangeKey = allTime ? "all" : `${start}|${end}`;
  const loading = loadedRange !== rangeKey;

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
    const range = periodRange(next, today);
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

  const servicePie = serviceSlices(summary.totals, serviceLabels);
  const doctorPie = foldSlices(summary.doctorShareDetail.map((row) => ({ name: row.doctor, value: row.amount })));


  // How each rupee collected in the period was split. Only drawn when the split adds up to the gross.
  const split = [
    // Lighter steps of the chart teal / violet / orange, so they stand out on the dark card.
    { key: "net", label: "Hospital net", value: summary.netRevenue, color: "#5fd4bf" },
    { key: "doctor", label: "Doctor share", value: summary.doctorShare, color: "#a99cf0" },
    { key: "expenses", label: "Expenses", value: summary.totalExpenses, color: "#f0a35e" },
    // What the medicines the store sold had cost it: the store's revenue less this is its profit, which is in the net.
    { key: "medicine", label: "Medicine cost", value: summary.medicineCost, color: "#7fb8f0" },
  ];
  const storeCash = summary.store.cash;
  // Where the net balance is: with the store now, or handed over. What the store held before the period began (or cash
  // of days it never closed) is the difference, named so that the figures always add up.
  const storeCarried = storeCash.inHand === null ? 0 : Math.round((storeCash.inHand + storeCash.handedOver - storeCash.netBalance) * 100) / 100;
  const storeLoss = summary.store.grossProfit < 0;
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

        {/* Row 1, money for the selected period, the medical store included. Net + doctor share + expenses + medicine
            cost add up to the gross collected. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", xl: "minmax(0, 1.6fr) repeat(4, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={loading ? 0.65 : 1} transition="opacity 0.2s ease">
          <Box
            gridColumn={{ base: "span 2", md: "span 3", xl: "auto" }}
            bg="linear-gradient(135deg, #0e2a27 0%, #12403b 100%)"
            color="white"
            borderRadius="14px"
            p={{ base: "4", md: "5" }}
            boxShadow="0 6px 20px rgba(14,42,39,0.22)"
            display="flex"
            flexDirection={{ base: "column", md: "row", xl: "column" }}
            gap={{ base: "4", md: "8", xl: "4" }}
            justifyContent="space-between"
            minW="0"
          >
            <Box minW="0">
              <Flex align="center" gap="2" mb="1.5">
                <FontAwesomeIcon icon={faSackDollar} style={{ color: "#5fd4bf" }} />
                <Text fontSize="11px" fontWeight="700" textTransform="uppercase" letterSpacing="0.08em" color="#a9cfc8">
                  Net revenue (hospital + store)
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
              <Box flex="1" minW="0" maxW={{ md: "520px", xl: "none" }} alignSelf={{ md: "center", xl: "stretch" }}>
                <Flex h="10px" borderRadius="5px" overflow="hidden" gap="2px" bg="rgba(255,255,255,0.08)">
                  {split
                    .filter((part) => part.value > 0)
                    .map((part) => (
                      <Box key={part.key} h="100%" bg={part.color} w={`${(part.value / summary.collected) * 100}%`} title={`${part.label}: ${money(part.value)}`} />
                    ))}
                </Flex>
                <Grid templateColumns="repeat(4, minmax(0, 1fr))" gap="3" mt="3">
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
          <KpiTile
            label="Gross collected"
            value={<Money value={summary.collected} size="inherit" />}
            icon={faArrowTrendUp}
            color={series.teal}
            hint={summary.store.grossCollected !== 0 ? `incl. medical store ${money(summary.store.grossCollected)}` : undefined}
          />
          <KpiTile label="Doctor share" value={<Money value={summary.doctorShare} size="inherit" />} icon={faUserDoctor} color={series.violet} />
          <KpiTile label="Expenses" value={<Money value={summary.totalExpenses} size="inherit" />} icon={faCoins} color={series.orange} />
          {/* Live balance, not tied to the period picker: cash received from the counters, less what was paid to the
              owner. Cash handed over but not confirmed yet is shown under it, as it is in nobody's drawer meanwhile. */}
          <KpiTile
            label="Admin wallet"
            value={<Money value={summary.adminWalletBalance} size="inherit" />}
            icon={faWallet}
            color={status.good}
            hint={
              summary.pendingHandover.count > 0 ? (
                <Link href="/handovers" style={{ color: status.warning, fontWeight: 700 }}>
                  + {money(summary.pendingHandover.amount)} handed over, waiting for you to confirm ({summary.pendingHandover.count})
                </Link>
              ) : undefined
            }
          />
        </Grid>

        {/* Row 2: the medical store for the selected period, by the same rules as the store's Reports page. Its
            revenue is inside Gross collected above, and its profit inside Net revenue. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", xl: "repeat(5, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={loading ? 0.65 : 1} transition="opacity 0.2s ease">
          <KpiTile
            label="Medical store gross collected"
            value={<Money value={storeCash.collected} size="inherit" />}
            icon={faCapsules}
            color="#0e7490"
            hint={storeCash.nonCash > 0 ? `All money taken, before returns. ${money(storeCash.nonCash)} of it by card, bank or online` : "All money taken, before returns"}
          />
          <KpiTile
            label="Medical store net balance"
            value={<Money value={storeCash.netBalance} size="inherit" color={storeCash.netBalance < 0 ? status.critical : undefined} />}
            icon={faVault}
            color={storeCash.netBalance < 0 ? status.critical : status.good}
            hint={
              storeCash.inHand !== null ? (
                <>
                  With store now {money(storeCash.inHand)} · handed over {money(storeCash.handedOver)}
                  {storeCarried > 0 && <> · {money(storeCarried)} of it from before</>}
                  {storeCarried < 0 && <> · {money(-storeCarried)} from days without a day closing</>}
                </>
              ) : undefined
            }
          />
          <KpiTile label="Cost of medicines sold" value={<Money value={summary.store.costOfGoodsSold} size="inherit" />} icon={faCoins} color={series.orange} />
          <KpiTile
            label="Medical store profit"
            value={<Money value={summary.store.grossProfit} size="inherit" color={storeLoss ? status.critical : status.good} />}
            icon={faChartLine}
            color={storeLoss ? status.critical : status.good}
          />
          <KpiTile
            label="Store profit margin"
            value={`${summary.store.profitMarginPercent.toFixed(1)}%`}
            icon={faPercent}
            color={status.good}
            hint={summary.store.linesWithoutCost > 0 ? `${summary.store.linesWithoutCost} older sale line(s) without a cost are left out` : undefined}
          />
        </Grid>

        {/* Row 3: paid test slips per service in the selected period; already inside Gross collected. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", xl: "repeat(5, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={loading ? 0.65 : 1} transition="opacity 0.2s ease">
          <KpiTile label="Laboratory" value={<Money value={summary.totals.LABORATORY ?? 0} size="inherit" />} icon={faFlaskVial} color={series.orange} />
          <KpiTile label="X-Ray" value={<Money value={summary.totals["X-RAY"] ?? 0} size="inherit" />} icon={faXRay} color={series.violet} />
          <KpiTile label="ECG" value={<Money value={summary.totals.ECG ?? 0} size="inherit" />} icon={faHeartPulse} color={status.critical} />
          <KpiTile label="ECO" value={<Money value={summary.totals.ECO ?? 0} size="inherit" />} icon={faWaveSquare} color={series.teal} />
          <KpiTile label="Ultrasound" value={<Money value={summary.totals.ULTRASOUND ?? 0} size="inherit" />} icon={faDisplay} color={series.violet} />
        </Grid>

        {/* Row 4: patients and cases. OPD, minor emergency and OT follow the period; in-patients and NICU are who is in a bed right now. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", xl: "repeat(5, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={loading ? 0.65 : 1} transition="opacity 0.2s ease">
          <KpiTile label="OPD patients seen" value={formatNumber(summary.patientsSeen)} icon={faUserGroup} color={series.teal} />
          <KpiTile label="In-patients" value={formatNumber(summary.admittedNow)} icon={faHospitalUser} color="#0e7490" />
          <KpiTile label="NICU patients" value={formatNumber(summary.nicuNow)} icon={faBaby} color={series.violet} />
          <KpiTile label="OT cases" value={formatNumber(summary.otCasesInPeriod)} icon={faBed} color={status.critical} />
          <KpiTile label="Minor emergency" value={formatNumber(summary.emergencyVisits)} icon={faKitMedical} color={series.orange} />
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "minmax(0, 1.75fr) minmax(0, 1fr)" }} gap={{ base: "4", md: "5" }}>
          <RevenueTrendCard history={summary.revenueHistory} loading={loading} />

          <ChartCard title="Revenue by service" subtitle={`${periodName} · ${money(serviceTotal)} in total`}>
            {servicePie.length === 0 ? (
              <EmptyChart text="Nothing billed in this period yet." />
            ) : (
              <DonutWithLegend data={servicePie} centerValue={formatNumber(serviceTotal)} centerLabel="PKR collected" height={190} />
            )}
          </ChartCard>
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <ChartCard title="Doctor share by doctor" subtitle={`${periodName} · earned by each doctor`}>
            {doctorPie.length === 0 ? (
              <EmptyChart text="No doctor earnings in this period." />
            ) : (
              <DonutWithLegend data={doctorPie} centerValue={formatNumber(summary.doctorShare)} centerLabel="PKR doctor share" height={170} />
            )}
          </ChartCard>

          <Panel title="OPD discounts and returns" icon={faHandHoldingDollar} iconColor={series.orange}>
            <StatLine label={`Slips discounted (${summary.opdDiscounts.count})`} value={<Text as="span" color={summary.opdDiscounts.amount > 0 ? status.critical : ink.primary}>{summary.opdDiscounts.amount > 0 ? "− " : ""}{money(summary.opdDiscounts.amount)}</Text>} />
            <StatLine label={`Slips returned (${summary.opdReturns.count})`} value={<Text as="span" color={summary.opdReturns.amount > 0 ? status.critical : ink.primary}>{summary.opdReturns.amount > 0 ? "− " : ""}{money(summary.opdReturns.amount)}</Text>} />
            <Text fontSize="xs" color={ink.muted} mt="3">
              Fees the front desk waived at the counter, and fees handed back when a patient did not see the doctor. Returned fees are already out of Collected.
            </Text>
          </Panel>

          {/* Live: the cash each operator holds now (since their last "Close my day"), like their own Cash in hand card. */}
          <Box gridColumn={{ md: "span 2", xl: "auto" }} minW="0">
            <ChartCard title="Cash with each operator and the store" subtitle={`Right now · ${money(summary.operatorCash.reduce((sum, row) => sum + row.cash, 0))} in total`}>
              {summary.operatorCash.every((row) => row.cash === 0) ? (
                <EmptyChart text="No operator is holding cash right now." />
              ) : (
                <RankedBars data={[...summary.operatorCash].sort((a, b) => b.cash - a.cash).map((row) => ({ name: row.operator, value: row.cash }))} color="#257de0" />
              )}
            </ChartCard>
          </Box>
        </Grid>

        <Grid templateColumns="minmax(0, 1fr)" gap={{ base: "4", md: "5" }}>
          <LatestPaymentsCard rows={summary.activity} />
        </Grid>

      </DashboardBody>
    </Box>
  );
}

