"use client";

// Chart building blocks shared by the Store Dashboard and the store Reports page, so both look alike:
// a card, a smooth "over time" area chart with a headline number, a donut with a total in the middle and a
// labelled legend, a funnel, and plain bar charts.
import { useId, type ReactNode } from "react";
import { Box, Flex, Heading, Text } from "@chakra-ui/react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Categorical colours in a fixed order (checked for colour-blind separation). A list longer than this folds
// its tail into "Other" (OTHER_COLOR) instead of inventing new colours.
export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
export const OTHER_COLOR = "#a3aeab";
// The single-series colour (the app's teal), and a lighter step for a second series of the same kind.
export const ACCENT = "#126b68";
export const ACCENT_LIGHT = "#8cc7bd";

export const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
export const compactMoney = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 100000) return `${sign}${(abs / 100000).toFixed(abs % 100000 === 0 ? 0 : 1)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}K`;
  return `${sign}${abs}`;
};

const tooltipStyle = { borderRadius: 10, border: "1px solid #e1e9e6", fontSize: 12, boxShadow: "0 8px 20px rgba(18,59,59,0.12)", padding: "8px 12px" };
const tooltipLabelStyle = { color: "#123d3b", fontWeight: 700, marginBottom: 2 };
const axisTick = { fontSize: 12, fill: "#77908b" };
const gridStroke = "#edf2f0";

export function ChartCard({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Box bg="white" border="1px solid #e1e9e6" borderRadius="16px" p={{ base: "4", md: "5" }} boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)" minW="0">
      <Flex align="flex-start" justify="space-between" gap="3" mb="3" flexWrap="wrap">
        {/* Takes the free width, so a long subtitle wraps under the title instead of pushing the action down a line. */}
        <Box minW="0" flex="1 1 220px">
          <Heading size="sm" color="#0e2420">{title}</Heading>
          {subtitle && <Text fontSize="xs" color="#77908b" mt="0.5">{subtitle}</Text>}
        </Box>
        {action}
      </Flex>
      {children}
    </Box>
  );
}

export function EmptyChart({ text, height = 240 }: { text: string; height?: number }) {
  return (
    <Flex h={`${height}px`} align="center" justify="center">
      <Text color="#77908b" fontSize="sm">{text}</Text>
    </Flex>
  );
}

// The big number above a trend, with its change against the previous period. The arrow and the words carry
// the meaning, so it never depends on colour alone.
export function Headline({ value, delta, comparedTo, note }: { value: string; delta?: number | null; comparedTo?: string; note?: string }) {
  const up = (delta ?? 0) >= 0;
  return (
    <Flex align="baseline" gap="3" flexWrap="wrap" mb="2">
      <Text fontSize={{ base: "2xl", md: "3xl" }} fontWeight="800" letterSpacing="-0.03em" color="#0e2420">{value}</Text>
      {delta != null && Number.isFinite(delta) && (
        <Text fontSize="sm" fontWeight="700" color={up ? "#1e7a3c" : "#b03a4e"}>
          {up ? "↑" : "↓"} {Math.abs(delta).toFixed(1)}%{comparedTo ? <Text as="span" fontWeight="500" color="#77908b"> vs {comparedTo}</Text> : null}
        </Text>
      )}
      {note && <Text fontSize="sm" color="#77908b">{note}</Text>}
    </Flex>
  );
}

export type TrendPoint = { label: string; axisText?: string; value: number };

// A smooth area chart for one measure over time, with a crosshair tooltip.
export function TrendArea({ data, height = 250, valueName = "Revenue", format = money }: { data: TrendPoint[]; height?: number; valueName?: string; format?: (v: number) => string }) {
  const gradientId = `trend-${useId().replace(/:/g, "")}`;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 10, right: 24, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ACCENT} stopOpacity={0.28} />
            <stop offset="100%" stopColor={ACCENT} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={gridStroke} vertical={false} />
        <XAxis
          dataKey="label"
          tick={axisTick}
          axisLine={false}
          tickLine={false}
          interval={0}
          tickFormatter={(_value, index) => data[index]?.axisText ?? data[index]?.label ?? ""}
          minTickGap={0}
        />
        <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => compactMoney(Number(v))} />
        <Tooltip
          cursor={{ stroke: ACCENT, strokeWidth: 1, strokeDasharray: "4 4" }}
          contentStyle={tooltipStyle}
          labelStyle={tooltipLabelStyle}
          formatter={(value) => [format(Number(value)), valueName]}
        />
        <Area type="monotone" dataKey="value" name={valueName} stroke={ACCENT} strokeWidth={2.5} fill={`url(#${gradientId})`} dot={false} activeDot={{ r: 6, fill: ACCENT, stroke: "#ffffff", strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export type DonutSlice = { name: string; value: number; color: string; detail?: string };

// A donut with the total in its middle and a legend that names every slice with its amount and share.
export function DonutWithLegend({ data, centerValue, centerLabel, format = money, height = 220 }: { data: DonutSlice[]; centerValue: string; centerLabel: string; format?: (v: number) => string; height?: number }) {
  const total = data.reduce((sum, slice) => sum + slice.value, 0);
  return (
    // Legend under the donut: the cards are often a third of the screen wide, too narrow for names beside it.
    <Flex direction="column" align="center" gap="4">
      <Box position="relative" w={`${height}px`} h={`${height}px`} flexShrink="0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="96%" paddingAngle={data.length > 1 ? 2 : 0} stroke="#ffffff" strokeWidth={2} startAngle={90} endAngle={-270}>
              {data.map((slice) => <Cell key={slice.name} fill={slice.color} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} labelStyle={tooltipLabelStyle} formatter={(value, name) => [format(Number(value)), String(name)]} />
          </PieChart>
        </ResponsiveContainer>
        <Flex position="absolute" inset="0" direction="column" align="center" justify="center" pointerEvents="none">
          <Text fontSize="xl" fontWeight="800" color="#0e2420" lineHeight="1.1">{centerValue}</Text>
          <Text fontSize="xs" color="#77908b">{centerLabel}</Text>
        </Flex>
      </Box>
      <Box flex="1" minW="0" w="100%">
        {data.map((slice) => (
          <Flex key={slice.name} align="center" gap="3" py="1.5" borderBottom="1px solid #f1f5f3">
            <Box w="10px" h="10px" borderRadius="full" bg={slice.color} flexShrink="0" />
            <Text fontSize="sm" color="#3e5e58" flex="1" minW="0" truncate title={slice.name}>{slice.name}</Text>
            <Text fontSize="sm" fontWeight="700" color="#0e2420" whiteSpace="nowrap">{format(slice.value)}</Text>
            <Text fontSize="xs" color="#77908b" w="44px" textAlign="right">{total > 0 ? `${Math.round((slice.value / total) * 100)}%` : "–"}</Text>
          </Flex>
        ))}
      </Box>
    </Flex>
  );
}

export type FunnelStep = { label: string; value: number; note?: string };

// Stages of one amount narrowing down (e.g. sales → after returns → profit). Bar width is the share of the
// first stage; the text beside each bar says the amount and that share.
export function Funnel({ steps, format = money }: { steps: FunnelStep[]; format?: (v: number) => string }) {
  const first = Math.max(steps[0]?.value ?? 0, 0);
  const shades = ["#126b68", "#2b8a80", "#52a99d", "#86c6bb"];
  return (
    <Box>
      {steps.map((step, index) => {
        const share = first > 0 ? Math.max(step.value, 0) / first : 0;
        return (
          <Flex key={step.label} align="center" gap="4" py="2">
            <Flex flex="1" justify="center" minW="0">
              <Box h="44px" w={`${Math.max(share * 100, step.value > 0 ? 6 : 2)}%`} bg={shades[index % shades.length]} borderRadius="8px" transition="width 0.4s ease" />
            </Flex>
            <Box w={{ base: "130px", md: "150px" }} flexShrink="0">
              <Text fontSize="xs" color="#77908b">{step.label}</Text>
              <Text fontSize="md" fontWeight="800" color={step.value < 0 ? "#b03a4e" : "#0e2420"} lineHeight="1.2">{format(step.value)}</Text>
              <Text fontSize="xs" color="#77908b">{index === 0 ? "100%" : first > 0 ? `${Math.round((step.value / first) * 100)}% of ${steps[0].label.toLowerCase()}` : "–"}{step.note ? ` · ${step.note}` : ""}</Text>
            </Box>
          </Flex>
        );
      })}
    </Box>
  );
}

export type BarPoint = { label: string; axisText?: string; [key: string]: string | number | undefined };

// Vertical bars for one or two measures that share a unit (never two scales on one chart).
export function SimpleBars({
  data,
  series,
  height = 240,
  format = money,
  tickFormat = (v: number) => compactMoney(v),
}: {
  data: BarPoint[];
  series: { key: string; name: string; color: string }[];
  height?: number;
  format?: (v: number) => string;
  tickFormat?: (v: number) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 10, right: 22, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid stroke={gridStroke} vertical={false} />
        <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} interval={0} tickFormatter={(_value, index) => (data[index]?.axisText ?? data[index]?.label ?? "") as string} />
        <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} allowDecimals={false} tickFormatter={(v) => tickFormat(Number(v))} />
        <Tooltip cursor={{ fill: "rgba(18,107,104,0.06)" }} contentStyle={tooltipStyle} labelStyle={tooltipLabelStyle} formatter={(value, name) => [format(Number(value)), String(name)]} />
        {series.length > 1 && <Legend verticalAlign="top" align="right" height={28} iconType="circle" formatter={(value) => <span style={{ color: "#3e5e58", fontSize: 12 }}>{value}</span>} />}
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={series.length > 1 ? 18 : 30} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

// Horizontal bars, for ranked lists with long names (suppliers, categories).
export function RankedBars({ data, color = ACCENT, format = money, detail }: { data: { name: string; value: number; detail?: string }[]; color?: string; format?: (v: number) => string; detail?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, data.length * 42)}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} horizontal={false} />
        <XAxis type="number" tick={axisTick} axisLine={false} tickLine={false} tickFormatter={(v) => compactMoney(Number(v))} />
        <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 12, fill: "#3e5e58", fontWeight: 600 }} axisLine={false} tickLine={false} />
        <Tooltip
          cursor={{ fill: "rgba(18,107,104,0.06)" }}
          contentStyle={tooltipStyle}
          labelStyle={tooltipLabelStyle}
          formatter={(value, _name, item) => [`${format(Number(value))}${detail && (item?.payload as { detail?: string })?.detail ? ` · ${(item?.payload as { detail?: string }).detail}` : ""}`, ""]}
          separator=""
        />
        <Bar dataKey="value" fill={color} radius={[0, 4, 4, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export type LineSeries = { key: string; name: string; color: string; dashed?: boolean };
export type MultiTrendPoint = { label: string; axisText?: string; [key: string]: string | number | undefined };

// Several measures over time as lines on one scale (e.g. gross, net and expenses), with a shared tooltip.
// The legend is drawn by the card (LineLegend), so the chart keeps its full height for the lines.
export function MultiTrendLines({ data, lines, height = 250, format = money }: { data: MultiTrendPoint[]; lines: LineSeries[]; height?: number; format?: (v: number) => string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 10, right: 24, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={gridStroke} vertical={false} />
        <XAxis
          dataKey="label"
          tick={axisTick}
          axisLine={false}
          tickLine={false}
          interval={0}
          tickFormatter={(_value, index) => (data[index]?.axisText as string | undefined) ?? (data[index]?.label as string) ?? ""}
          minTickGap={0}
        />
        <YAxis tick={axisTick} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => compactMoney(Number(v))} />
        {/* Net can fall below zero on a day with big expenses: the zero line makes that easy to see. */}
        <ReferenceLine y={0} stroke="#c9d6d2" />
        <Tooltip
          cursor={{ stroke: ACCENT, strokeWidth: 1, strokeDasharray: "4 4" }}
          contentStyle={tooltipStyle}
          labelStyle={tooltipLabelStyle}
          formatter={(value, name) => [format(Number(value)), name]}
        />
        {lines.map((line) => (
          <Line
            key={line.key}
            type="monotone"
            dataKey={line.key}
            name={line.name}
            stroke={line.color}
            strokeWidth={2.5}
            strokeDasharray={line.dashed ? "6 4" : undefined}
            dot={false}
            activeDot={{ r: 5, fill: line.color, stroke: "#ffffff", strokeWidth: 2 }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// Colour key for a chart's lines, small enough to sit in a card's corner.
export function LineLegend({ lines }: { lines: LineSeries[] }) {
  return (
    <Flex gap="3" flexWrap="wrap" align="center">
      {lines.map((line) => (
        <Flex key={line.key} align="center" gap="1.5">
          <Box w="14px" h="3px" borderRadius="2px" bg={line.color} />
          <Text fontSize="xs" fontWeight="600" color="#3e5e58">{line.name}</Text>
        </Flex>
      ))}
    </Flex>
  );
}
