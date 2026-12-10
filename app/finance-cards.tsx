"use client";

// Two cards shared by the management dashboard and the Billing & Reports page, so both show the same thing:
// the Revenue trend (gross, net and expenses as lines over the last 7 / 30 days or 12 months) and the
// Latest payments list. Both read the figures /api/dashboard returns (revenueHistory and activity).
import { useState } from "react";
import { Box, Flex, Text } from "@chakra-ui/react";
import { faReceipt } from "@fortawesome/free-solid-svg-icons";
import { EmptyState, Panel, Segmented, ink, money, status } from "./dashboard-ui";
import { ChartCard, EmptyChart, Headline, LineLegend, MultiTrendLines, type LineSeries } from "./medical-store/store-charts";

// Per clinic day: gross collected, expenses (doctor payouts left out) and net (gross - doctor share - expenses).
export type RevenueHistoryEntry = { createdAt: string; amount: number; expenses?: number; net?: number };
export type ActivityRow = { id: number; patient: string; mrNumber: string; doctor: string; type: string; amount: number; method: string; createdAt: string };

type TrendRange = "7d" | "30d" | "12m";

const toDateStr = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

function sumEntries(entries: RevenueHistoryEntry[]) {
  return {
    total: entries.reduce((sum, p) => sum + p.amount, 0),
    expenses: entries.reduce((sum, p) => sum + (p.expenses ?? 0), 0),
    net: entries.reduce((sum, p) => sum + (p.net ?? p.amount), 0),
  };
}

// The three lines of the Revenue trend card: gross blue, net green, expenses orange.
const trendLines: LineSeries[] = [
  { key: "gross", name: "Gross collected", color: "#257de0" },
  { key: "net", name: "Net (hospital)", color: "#16a34a" },
  { key: "expenses", name: "Expenses", color: "#d0731f" },
];

function buildRevenueTrend(history: RevenueHistoryEntry[], range: TrendRange) {
  const now = new Date();
  if (range === "12m") {
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
      return {
        label: d.toLocaleDateString("en-PK", { month: "short", year: "2-digit" }),
        tooltip: d.toLocaleDateString("en-PK", { month: "long", year: "numeric" }),
        ...sumEntries(
          history.filter((p) => {
            const pd = new Date(p.createdAt);
            return pd.getFullYear() === d.getFullYear() && pd.getMonth() === d.getMonth();
          })
        ),
      };
    });
  }
  const days = range === "30d" ? 30 : 7;
  const byDay = new Map<string, RevenueHistoryEntry[]>();
  for (const p of history) {
    const key = toDateStr(new Date(p.createdAt));
    byDay.set(key, [...(byDay.get(key) ?? []), p]);
  }
  return Array.from({ length: days }, (_, i) => {
    const d = addDays(now, -(days - 1 - i));
    return {
      // Labels stay unique per point so the axis never merges two days into one tick.
      label: days === 7 ? d.toLocaleDateString("en-PK", { weekday: "short", day: "numeric" }) : d.toLocaleDateString("en-PK", { day: "numeric", month: "short" }),
      tooltip: d.toLocaleDateString("en-PK", { weekday: "long", day: "numeric", month: "long" }),
      ...sumEntries(byDay.get(toDateStr(d)) ?? []),
    };
  });
}

export function RevenueTrendCard({ history, loading, title = "Revenue trend" }: { history: RevenueHistoryEntry[]; loading: boolean; title?: string }) {
  const [range, setRange] = useState<TrendRange>("7d");
  const trend = buildRevenueTrend(history, range);
  const points = trend.map((row, index) => ({ label: row.tooltip, axisText: range === "30d" && index % 4 !== 0 ? "" : row.label, gross: row.total, net: row.net, expenses: row.expenses }));
  const total = trend.reduce((sum, row) => sum + row.total, 0);
  const average = trend.length ? total / trend.length : 0;
  const net = trend.reduce((sum, row) => sum + row.net, 0);
  const expenses = trend.reduce((sum, row) => sum + row.expenses, 0);
  return (
    <ChartCard
      title={title}
      subtitle={`Gross average ${money(Math.round(average))} per ${range === "12m" ? "month" : "day"} · net ${money(Math.round(net))} · expenses ${money(Math.round(expenses))}`}
      action={
        // ml="auto" keeps the range buttons in the right-hand corner even when they wrap below the title.
        <Flex direction="column" align="flex-end" gap="2" ml="auto">
          <Segmented
            size="xs"
            value={range}
            onChange={setRange}
            options={[
              { value: "7d", label: "7 days" },
              { value: "30d", label: "30 days" },
              { value: "12m", label: "12 months" },
            ]}
          />
          <LineLegend lines={trendLines} />
        </Flex>
      }
    >
      <Headline value={money(total)} note={range === "7d" ? "last 7 days" : range === "30d" ? "last 30 days" : "last 12 months"} />
      {!loading && history.length === 0 ? <EmptyChart text="No payments in the last year to chart yet." height={250} /> : <MultiTrendLines data={points} lines={trendLines} />}
    </ChartCard>
  );
}

const methodLabels: Record<string, string> = { CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank", ONLINE: "Online", FREE: "Free" };
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" });

export function LatestPaymentsCard({ rows }: { rows: ActivityRow[] }) {
  return (
    <Panel title="Latest payments" icon={faReceipt} bodyPadding={false}>
      {rows.length === 0 ? (
        <Box px={{ base: "4", md: "5" }} pb="4">
          <EmptyState text="No payments in this period yet." />
        </Box>
      ) : (
        <Box>
          {rows.map((row) => (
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
  );
}
