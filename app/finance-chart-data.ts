import { OTHER_COLOR, SERIES_COLORS, type BarPoint, type DonutSlice, type TrendPoint } from "./medical-store/store-charts";

// Turns the figures of /api/dashboard into what the shared store chart components draw
// (app/medical-store/store-charts.tsx), so the management dashboard and Billing & Reports look like the store's.

export type TrendData = { granularity: "hour" | "day" | "month"; points: { key: string; collected: number; expenses: number; payments: number }[] };
export type MethodRow = { method: string; amount: number; count: number };

export const methodNames: Record<string, string> = { CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank transfer", ONLINE: "Online", FREE: "Free" };

// The biggest few slices keep their own colour; the rest fold into "Other" instead of inventing colours.
export function foldSlices(rows: { name: string; value: number }[], max = SERIES_COLORS.length - 1): DonutSlice[] {
  const sorted = rows.filter((row) => row.value > 0).sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, sorted.length > max + 1 ? max : sorted.length);
  const tail = sorted.slice(head.length);
  const slices: DonutSlice[] = head.map((row, index) => ({ ...row, color: SERIES_COLORS[index] }));
  if (tail.length > 0) slices.push({ name: "Other", value: tail.reduce((sum, row) => sum + row.value, 0), color: OTHER_COLOR });
  return slices;
}

export const serviceSlices = (totals: Record<string, number>, labels: Record<string, string>) =>
  foldSlices(Object.entries(labels).map(([key, name]) => ({ name, value: totals[key] ?? 0 })));

export const methodSlices = (rows: MethodRow[]) => foldSlices(rows.map((row) => ({ name: methodNames[row.method] ?? row.method, value: row.amount })));

const hourText = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? "am" : "pm"}`;

// One label per point, plus a thinned-out axis text so a 30-day chart does not print 30 crowded labels.
export function trendLabels(trend: TrendData) {
  const every = Math.max(1, Math.ceil(trend.points.length / 8));
  return trend.points.map((point, index) => {
    let label: string;
    if (trend.granularity === "hour") label = hourText(Number(point.key));
    else if (trend.granularity === "day") label = new Date(`${point.key}T00:00:00`).toLocaleDateString("en-PK", { weekday: "short", day: "numeric", month: "short" });
    else label = new Date(`${point.key}-01T00:00:00`).toLocaleDateString("en-PK", { month: "short", year: "2-digit" });
    const short = trend.granularity === "day" ? new Date(`${point.key}T00:00:00`).toLocaleDateString("en-PK", { day: "numeric", month: "short" }) : label;
    return { label, axisText: index % every === 0 ? short : "" };
  });
}

export function trendArea(trend: TrendData): TrendPoint[] {
  const names = trendLabels(trend);
  return trend.points.map((point, index) => ({ label: names[index].label, axisText: names[index].axisText, value: point.collected }));
}

export function trendBars(trend: TrendData): BarPoint[] {
  const names = trendLabels(trend);
  return trend.points.map((point, index) => ({ label: names[index].label, axisText: names[index].axisText, collected: point.collected, expenses: point.expenses, payments: point.payments }));
}

export const trendUnit = (trend: TrendData) => (trend.granularity === "hour" ? "hour" : trend.granularity === "day" ? "day" : "month");
