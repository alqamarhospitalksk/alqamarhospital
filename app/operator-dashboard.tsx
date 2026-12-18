"use client";

import { useState } from "react";
import { DateInput } from "./date-input";
import { localDateString } from "./ledger-date-filter";
import { useRouter } from "next/navigation";
import { Box, Button, Flex, Grid, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBed,
  faBedPulse,
  faCashRegister,
  faChartColumn,
  faCircleCheck,
  faDisplay,
  faClockRotateLeft,
  faFlask,
  faHeartPulse,
  faWaveSquare,
  faXRay,
  faHospitalUser,
  faHourglassHalf,
  faKitMedical,
  faNotesMedical,
  faPrint,
  faUserDoctor,
  faVault,
  faUserPlus,
  faVial,
  type IconDefinition,
} from "@fortawesome/free-solid-svg-icons";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "react-toastify";
import { RefreshButton } from "./refresh-button";
import { usePolling } from "./use-polling";
import {
  ChartBox,
  DashboardBody,
  DashboardHeader,
  EmptyState,
  IconChip,
  KpiTile,
  Money,
  Panel,
  RankedBars,
  Segmented,
  StatLine,
  chartAxisTick,
  chartGrid,
  chartTooltipStyle,
  formatNumber,
  ink,
  series,
  status,
} from "./dashboard-ui";

type DoctorRow = { id: number; name: string; specialization: string; patients: number; free: number; lastToken: number; onDutyNow: boolean };
type TestRow = { module: string; receipts: number; items: number; ready: number; pending: number; readyToPrint: number };
type ActivityRow = { kind: "OPD" | "TEST" | "EMERGENCY" | "ADMISSION" | "OT"; at: string; patient: string; mrNumber: string; detail: string };
type PeriodKey = "shift" | "today" | "yesterday" | "week" | "custom";
type DeskData = {
  generatedAt: string;
  user: { name: string };
  opd: { visits: number; uniquePatients: number; freeVisits: number; newPatientVisits: number; newPatients: number; returned: number; returnedAmount: number; discounted: number; discountedAmount: number };
  doctors: DoctorRow[];
  hourly: { hour: number; opd: number; tests: number; emergency: number }[];
  tests: TestRow[];
  emergency: { visits: number };
  admissions: { inHouse: number; awaitingDischarge: number; admittedToday: number; dischargedToday: number };
  ot: { booked: number; inProgress: number; readyForDischarge: number; newToday: number; dischargedToday: number };
  collection: { total: number; mine: number; payments: number; cashInHand: number; byService: { key: string; label: string; amount: number; count: number }[]; byMethod: { method: string; amount: number }[] };
  activity: ActivityRow[];
  period: { key: PeriodKey; from: string; until: string; ownOnly: boolean; testReceipts: number; emergencyVisits: number };
};

// Live screen: refresh every minute while the tab is open (usePolling pauses it when hidden).
const POLL_MS = 60000;

const moduleLabels: Record<string, string> = { LABORATORY: "Laboratory", "X-RAY": "X-Ray", ULTRASOUND: "Ultrasound", ECG: "ECG", ECO: "ECO" };
const methodLabels: Record<string, string> = { CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", ONLINE: "Online" };
const activityLook: Record<ActivityRow["kind"], { label: string; icon: IconDefinition; color: string }> = {
  OPD: { label: "OPD", icon: faNotesMedical, color: series.teal },
  TEST: { label: "Tests", icon: faFlask, color: series.violet },
  EMERGENCY: { label: "Emergency", icon: faKitMedical, color: series.orange },
  ADMISSION: { label: "Admission", icon: faHospitalUser, color: "#0e7490" },
  OT: { label: "OT", icon: faBed, color: status.critical },
};

const periodOptions: { value: PeriodKey; label: string }[] = [
  { value: "shift", label: "This shift" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "custom", label: "Custom" },
];
const periodNames: Record<PeriodKey, string> = { shift: "This shift", today: "Today", yesterday: "Yesterday", week: "This week", custom: "Custom dates" };

const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "am" : "pm"}`;
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-PK", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" });

function greeting(date: Date) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <Flex align="center" gap="1.5">
      <Box w="9px" h="9px" borderRadius="2px" bg={color} />
      <Text fontSize="xs" color={ink.secondary}>
        {label}
      </Text>
    </Flex>
  );
}

export default function OperatorDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DeskData | null>(null);

  // The money and count cards follow this period (the operator's own figures only); the rest stays live for today.
  const [period, setPeriod] = useState<PeriodKey>("shift");
  const [customFrom, setCustomFrom] = useState(() => localDateString(6));
  const [customTo, setCustomTo] = useState(() => localDateString());

  async function load(next?: { period?: PeriodKey; from?: string; to?: string }) {
    const key = next?.period ?? period;
    const query = new URLSearchParams({ period: key });
    if (key === "custom") {
      query.set("from", next?.from ?? customFrom);
      query.set("to", next?.to ?? customTo);
    }
    const response = await fetch(`/api/dashboard/operator?${query}`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load today's figures.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }

  usePolling(() => load(), POLL_MS);

  function choosePeriod(next: PeriodKey) {
    setPeriod(next);
    void load({ period: next }).catch(() => undefined);
  }
  function chooseCustom(from: string, to: string) {
    setCustomFrom(from);
    setCustomTo(to);
    if (from && to && from <= to) void load({ period: "custom", from, to }).catch(() => undefined);
  }

  const now = data ? new Date(data.generatedAt) : new Date();
  const dateText = now.toLocaleDateString("en-PK", { timeZone: "Asia/Karachi", weekday: "long", day: "numeric", month: "long", year: "numeric" });

  // Show the working day from 8 am (or the first earlier activity) up to now (or the last later activity).
  const hourly = data?.hourly ?? [];
  const active = hourly.filter((h) => h.opd + h.tests + h.emergency > 0).map((h) => h.hour);
  const firstHour = Math.min(8, ...active);
  const lastHour = Math.min(23, Math.max(now.getHours(), firstHour, ...active));
  const flow = hourly.filter((h) => h.hour >= firstHour && h.hour <= lastHour).map((h) => ({ ...h, label: hourLabel(h.hour) }));
  const flowTotal = flow.reduce((sum, h) => sum + h.opd + h.tests + h.emergency, 0);
  const busiest = flow.reduce<(typeof flow)[number] | null>((best, h) => (!best || h.opd + h.tests + h.emergency > best.opd + best.tests + best.emergency ? h : best), null);

  const tests = data?.tests ?? [];
  const testReceipts = tests.reduce((sum, t) => sum + t.receipts, 0); // today, whole desk: the "Test results" work list below
  const readyToPrint = tests.reduce((sum, t) => sum + t.readyToPrint, 0);
  const otOpen = data ? data.ot.booked + data.ot.inProgress + data.ot.readyForDischarge : 0;
  const maxPatients = Math.max(1, ...(data?.doctors ?? []).map((d) => d.patients));
  const serviceAmount = (key: string) => data?.collection.byService.find((row) => row.key === key)?.amount ?? 0;

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow="Front desk · Today"
        title={data ? `${greeting(now)}, ${data.user.name}` : "Today at the desk"}
        subtitle={
          <Flex as="span" align="center" gap="2" display="inline-flex" flexWrap="wrap">
            {dateText}
            {data && (
              <Flex as="span" align="center" gap="1.5" color={ink.muted} fontSize="xs">
                <Box as="span" w="7px" h="7px" borderRadius="full" bg={status.good} boxShadow={`0 0 0 3px ${status.good}26`} />
                Live · updated {timeOf(data.generatedAt)}
              </Flex>
            )}
          </Flex>
        }
        actions={<RefreshButton onRefresh={() => load().catch(() => undefined)} />}
      />

      <DashboardBody>
        {/* Explanation on the left, period buttons on the right (they wrap under it on a phone). */}
        <Flex align="center" justify="space-between" gap="3" flexWrap="wrap">
          <Text fontSize="xs" color={ink.muted} minW="0" flex="1 1 260px">
            {data
              ? period === "shift"
                ? `Your own figures since your last close, ${new Date(data.period.from).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${timeOf(data.period.from)}. They start again from 0 after "Close my day".`
                : `Your own figures for ${periodNames[period].toLowerCase()}. Cash in hand and the live counts are always right now.`
              : ""}
          </Text>
          <Flex align="center" justify="flex-end" gap="3" flexWrap="wrap">
            {period === "custom" && (
              <Flex align="center" gap="2" flexWrap="wrap">
                <DateInput size="sm" value={customFrom} max={customTo} onChange={(event) => chooseCustom(event.target.value, customTo)} w="150px" borderRadius="8px" bg="white" />
                <Text fontSize="sm" color={ink.secondary}>to</Text>
                <DateInput size="sm" value={customTo} min={customFrom} max={localDateString()} onChange={(event) => chooseCustom(customFrom, event.target.value)} w="150px" borderRadius="8px" bg="white" />
              </Flex>
            )}
            <Segmented options={periodOptions} value={period} onChange={choosePeriod} />
          </Flex>
        </Flex>

        {/* Five cards a line on wide screens: counts, then the money taken at the desk, then the tests counter. */}
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))", xl: "repeat(5, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="OPD patients" value={formatNumber(data?.opd.visits ?? 0)} icon={faNotesMedical} color={series.teal} />
          <KpiTile label="Test receipts" value={formatNumber(data?.period.testReceipts ?? 0)} icon={faFlask} color={series.violet} />
          <KpiTile label="Emergency visits" value={formatNumber(data?.period.emergencyVisits ?? 0)} icon={faKitMedical} color={series.orange} />
          <KpiTile label="In-patients now" value={formatNumber(data?.admissions.inHouse ?? 0)} icon={faBedPulse} color="#0e7490" />
          {/* OT cases still open (booked, in progress or ready for discharge). */}
          <KpiTile label="OT Cases" value={formatNumber(otOpen)} icon={faBed} color={status.critical} />

          {/* Falls to 0 once the operator has paid doctors and handed the rest over at "Close my day". */}
          <KpiTile label="Cash in hand (now)" value={<Money value={data?.collection.cashInHand ?? 0} size="inherit" />} icon={faVault} color={status.good} />
          <KpiTile label="OPD collected" value={<Money value={serviceAmount("OPD")} size="inherit" />} icon={faNotesMedical} color={series.teal} />
          <KpiTile label="Collected at desk" value={<Money value={data?.collection.total ?? 0} size="inherit" />} icon={faCashRegister} color={status.good} />
          {/* OT money taken at the desk: advances and part-payments included. */}
          <KpiTile label="OT collected" value={<Money value={serviceAmount("OT")} size="inherit" />} icon={faBed} color="#0e7490" />
          {/* Money taken on the Admissions page (advances, part-payments, the payment at discharge, less any excess
              handed back). An operation added to an admission is paid on that bill, so it is counted here, not under OT. */}
          <KpiTile label="Ward patients collected" value={<Money value={serviceAmount("ADMISSION")} size="inherit" />} icon={faBedPulse} color="#0e7490" />
          <KpiTile label="Minor emergency collected" value={<Money value={serviceAmount("EMERGENCY")} size="inherit" />} icon={faKitMedical} color={series.orange} />

          {/* Paid test slips per service, taken from the same desk collection total. */}
          <KpiTile label="Laboratory collected" value={<Money value={serviceAmount("LABORATORY")} size="inherit" />} icon={faFlask} color={series.orange} />
          <KpiTile label="X-Ray collected" value={<Money value={serviceAmount("X-RAY")} size="inherit" />} icon={faXRay} color={series.violet} />
          <KpiTile label="ECG collected" value={<Money value={serviceAmount("ECG")} size="inherit" />} icon={faHeartPulse} color={status.critical} />
          <KpiTile label="ECO collected" value={<Money value={serviceAmount("ECO")} size="inherit" />} icon={faWaveSquare} color={series.teal} />
          <KpiTile label="Ultrasound collected" value={<Money value={serviceAmount("ULTRASOUND")} size="inherit" />} icon={faDisplay} color={series.violet} />
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "minmax(0, 1.75fr) minmax(0, 1fr)" }} gap={{ base: "4", md: "5" }}>
          <Panel
            title="Patient flow by hour"
            subtitle={flowTotal > 0 && busiest ? `${flowTotal} registrations today · busiest at ${busiest.label}` : undefined}
            icon={faChartColumn}
            action={
              <Flex gap="3" flexWrap="wrap">
                <Swatch color={series.teal} label="OPD" />
                <Swatch color={series.violet} label="Tests" />
                <Swatch color={series.orange} label="Emergency" />
              </Flex>
            }
          >
            {data && flowTotal === 0 ? (
              <EmptyState text="No patients through the desk yet today." py="20" />
            ) : (
              <ChartBox vh={32}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={flow} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke={chartGrid} vertical={false} />
                    <XAxis dataKey="label" tick={chartAxisTick} axisLine={{ stroke: ink.border }} tickLine={false} minTickGap={6} />
                    <YAxis allowDecimals={false} tick={chartAxisTick} axisLine={false} tickLine={false} width={40} />
                    <Tooltip cursor={{ fill: "rgba(15,143,127,0.07)" }} contentStyle={chartTooltipStyle} labelStyle={{ color: ink.primary, fontWeight: 700 }} />
                    {/* The white outline leaves a hairline gap between stacked parts. */}
                    <Bar dataKey="opd" name="OPD" stackId="flow" fill={series.teal} stroke="#fff" strokeWidth={1} maxBarSize={30} />
                    <Bar dataKey="tests" name="Tests" stackId="flow" fill={series.violet} stroke="#fff" strokeWidth={1} maxBarSize={30} />
                    <Bar dataKey="emergency" name="Emergency" stackId="flow" fill={series.orange} stroke="#fff" strokeWidth={1} maxBarSize={30} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartBox>
            )}
          </Panel>

          <Panel title="Doctors today" icon={faUserDoctor} iconColor={series.violet} bodyPadding={false}>
            {!data || data.doctors.length === 0 ? (
              <Box px={{ base: "4", md: "5" }} pb="4">
                <EmptyState text={data ? "No doctors scheduled or seen today." : "Loading…"} />
              </Box>
            ) : (
              <Box maxH={{ xl: "clamp(220px, 36vh, 400px)" }} overflowY="auto">
                {data.doctors.map((doctor) => (
                  <Box key={doctor.id} px={{ base: "4", md: "5" }} py="2.5" borderTop={`1px solid ${ink.hairline}`}>
                    <Flex align="center" justify="space-between" gap="3">
                      <Box minW="0">
                        <Text fontSize="sm" fontWeight="600" lineClamp={1}>
                          {doctor.name}
                        </Text>
                        <Flex align="center" gap="2" fontSize="xs" color={ink.muted}>
                          <Flex align="center" gap="1" color={doctor.onDutyNow ? status.good : ink.muted} fontWeight="600" flexShrink="0">
                            <Box w="6px" h="6px" borderRadius="full" bg={doctor.onDutyNow ? status.good : "#c5d3cf"} />
                            {doctor.onDutyNow ? "On duty" : "Off now"}
                          </Flex>
                          {doctor.specialization && <Text as="span" lineClamp={1}>{doctor.specialization}</Text>}
                        </Flex>
                      </Box>
                      <Box textAlign="right" flexShrink="0">
                        <Text fontSize="lg" fontWeight="800" lineHeight="1.1" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {doctor.patients}
                        </Text>
                        <Text fontSize="11px" color={ink.muted}>
                          {doctor.lastToken ? `last token ${doctor.lastToken}` : "no tokens yet"}
                        </Text>
                      </Box>
                    </Flex>
                    <Box h="4px" bg={ink.hairline} borderRadius="3px" mt="2" overflow="hidden">
                      <Box h="100%" w={`${(doctor.patients / maxPatients) * 100}%`} bg={series.teal} borderRadius="3px" />
                    </Box>
                  </Box>
                ))}
              </Box>
            )}
          </Panel>
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <Panel
            title="Test results"
            icon={faVial}
            iconColor={series.violet}
            action={
              readyToPrint > 0 ? (
                <Button size="xs" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => router.push("/results")}>
                  <FontAwesomeIcon icon={faPrint} /> {readyToPrint} to print
                </Button>
              ) : undefined
            }
          >
            {testReceipts === 0 ? (
              <EmptyState text="No tests booked today yet." />
            ) : (
              <Flex direction="column" gap="3.5">
                {tests
                  .filter((t) => t.receipts > 0)
                  .map((t) => (
                    <Box key={t.module}>
                      <Flex justify="space-between" align="baseline" mb="1.5" gap="2">
                        <Text fontSize="sm" fontWeight="600">
                          {moduleLabels[t.module] ?? t.module}
                          <Text as="span" fontWeight="400" color={ink.muted} ml="1.5" fontSize="xs">
                            {t.receipts} receipt{t.receipts === 1 ? "" : "s"} · {t.items} test{t.items === 1 ? "" : "s"}
                          </Text>
                        </Text>
                        <Flex gap="2.5" fontSize="xs" fontWeight="700" flexShrink="0">
                          <Flex align="center" gap="1" color={status.good}>
                            <FontAwesomeIcon icon={faCircleCheck} /> {t.ready} ready
                          </Flex>
                          {t.pending > 0 && (
                            <Flex align="center" gap="1" color={status.warning}>
                              <FontAwesomeIcon icon={faHourglassHalf} /> {t.pending} waiting
                            </Flex>
                          )}
                        </Flex>
                      </Flex>
                      <Box h="6px" bg={`${status.warning}33`} borderRadius="4px" overflow="hidden">
                        <Box h="100%" w={`${(t.ready / t.receipts) * 100}%`} bg={status.good} borderRadius="4px" transition="width 0.4s ease" />
                      </Box>
                    </Box>
                  ))}
              </Flex>
            )}
          </Panel>

          <Panel title="In-patients & OT" icon={faHospitalUser} iconColor="#0e7490">
            <StatLine icon={faBedPulse} color="#0e7490" label="Admitted (in a bed)" value={data?.admissions.inHouse ?? 0} />
            <StatLine icon={faHourglassHalf} color={status.warning} label="Invoiced, awaiting discharge" value={data?.admissions.awaitingDischarge ?? 0} />
            <StatLine icon={faUserPlus} color={series.teal} label="Admitted today" value={data?.admissions.admittedToday ?? 0} />
            <StatLine icon={faCircleCheck} color={status.good} label="Discharged today" value={data?.admissions.dischargedToday ?? 0} />
            <Text fontSize="11px" fontWeight="700" color={ink.muted} textTransform="uppercase" letterSpacing="0.06em" mt="3" mb="1">
              Operation theater
            </Text>
            <StatLine label="Booked" value={data?.ot.booked ?? 0} />
            <StatLine label="In progress" value={data?.ot.inProgress ?? 0} />
            <StatLine label="Ready for discharge" value={data?.ot.readyForDischarge ?? 0} />
          </Panel>

          <Panel title={`${periodNames[period]} collection`} icon={faCashRegister} iconColor={status.good} gridColumn={{ md: "span 2", xl: "auto" }}>
            <Flex align="end" justify="space-between" gap="3" mb="3" flexWrap="wrap">
              <Money value={data?.collection.total ?? 0} size="2xl" />
              <Flex gap="1.5" flexWrap="wrap">
                {(data?.collection.byMethod ?? []).map((m) => (
                  <Box key={m.method} fontSize="xs" bg={ink.wash} border={`1px solid ${ink.border}`} borderRadius="6px" px="2" py="0.5" color={ink.secondary}>
                    {methodLabels[m.method] ?? m.method} <Text as="span" fontWeight="700" color={ink.primary}>{formatNumber(m.amount)}</Text>
                  </Box>
                ))}
              </Flex>
            </Flex>
            <RankedBars
              emptyText="No payments taken in this period."
              rows={(data?.collection.byService ?? []).map((row) => ({ key: row.key, label: row.label, value: row.amount, display: formatNumber(row.amount), note: `×${row.count}` }))}
            />
            {data && data.opd.freeVisits > 0 && (
              <Text fontSize="xs" color={ink.muted} mt="3">
                {data.opd.freeVisits} OPD visit{data.opd.freeVisits === 1 ? " was" : "s were"} free of charge.
              </Text>
            )}
            {data && data.opd.discounted > 0 && (
              <Text fontSize="xs" color={ink.muted} mt="1">
                {data.opd.discounted} OPD slip{data.opd.discounted === 1 ? "" : "s"} discounted by PKR {formatNumber(data.opd.discountedAmount)} in total.
              </Text>
            )}
            {data && data.opd.returned > 0 && (
              <Text fontSize="xs" color={ink.muted} mt="1">
                {data.opd.returned} OPD slip{data.opd.returned === 1 ? "" : "s"} returned in this period, PKR {formatNumber(data.opd.returnedAmount)} handed back.
              </Text>
            )}
          </Panel>
        </Grid>

        <Panel title="Today's activity" icon={faClockRotateLeft} bodyPadding={false}>
          {!data || data.activity.length === 0 ? (
            <Box px={{ base: "4", md: "5" }} pb="4">
              <EmptyState text={data ? "Nothing registered yet today." : "Loading…"} />
            </Box>
          ) : (
            // Two columns on wide screens, filled top-to-bottom so the newest-first order still reads down the page.
            <Grid
              templateColumns={{ base: "minmax(0, 1fr)", lg: "repeat(2, minmax(0, 1fr))" }}
              templateRows={{ lg: `repeat(${Math.ceil(data.activity.length / 2)}, auto)` }}
              gridAutoFlow={{ lg: "column" }}
              columnGap="0"
            >
              {data.activity.map((row, index) => {
                const look = activityLook[row.kind];
                return (
                  <Flex key={`${row.kind}-${row.at}-${index}`} align="center" gap="3" px={{ base: "4", md: "5" }} py="2.5" borderTop={`1px solid ${ink.hairline}`} minW="0">
                    <IconChip icon={look.icon} color={look.color} size="30px" />
                    <Box flex="1" minW="0">
                      <Flex align="baseline" gap="2" minW="0">
                        <Text fontSize="sm" fontWeight="600" lineClamp={1}>
                          {row.patient}
                        </Text>
                        <Text fontSize="xs" color={ink.muted} flexShrink="0">
                          {row.mrNumber || "Walk-in"}
                        </Text>
                      </Flex>
                      <Text fontSize="xs" color={ink.secondary} lineClamp={1}>
                        <Text as="span" fontWeight="700" color={look.color}>
                          {look.label}
                        </Text>{" "}
                        · {row.detail}
                      </Text>
                    </Box>
                    <Text fontSize="xs" color={ink.muted} flexShrink="0" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {timeOf(row.at)}
                    </Text>
                  </Flex>
                );
              })}
            </Grid>
          )}
        </Panel>
      </DashboardBody>
    </Box>
  );
}
