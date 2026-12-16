// The period a counter dashboard's money cards cover (front desk: app/api/dashboard/operator, medical store:
// app/api/medical-store/dashboard): "this shift" (since the login's last closing), today, yesterday, this week
// (Monday on) or up to 31 days of their choice. The server runs in Asia/Karachi, so local midnight is the clinic's day.

export const COUNTER_PERIODS = ["shift", "today", "yesterday", "week", "custom"] as const;
export type CounterPeriod = (typeof COUNTER_PERIODS)[number];
const MAX_CUSTOM_DAYS = 31;

// `shiftStart` is where the login's cash drawer period starts, so a closing makes "this shift" start again from 0.
export function resolveCounterPeriod(params: URLSearchParams, now: Date, shiftStart: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const requested = params.get("period") as CounterPeriod | null;
  const key: CounterPeriod = requested && COUNTER_PERIODS.includes(requested) ? requested : "shift";
  let from = start;
  let until = end;
  let fromIsExclusive = false;
  if (key === "shift") {
    from = shiftStart;
    until = new Date(now.getTime() + 1);
    fromIsExclusive = true;
  } else if (key === "yesterday") {
    from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    until = start;
  } else if (key === "week") {
    from = new Date(start);
    from.setDate(from.getDate() - ((start.getDay() + 6) % 7)); // back to Monday
  } else if (key === "custom") {
    const day = (name: string) => {
      const value = params.get(name);
      const parsed = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : null;
      return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
    };
    const fromDay = day("from");
    const toDay = day("to");
    if (!fromDay || !toDay || fromDay > toDay || toDay >= end) return { error: "Choose a valid From and To date (not after today)." } as const;
    if ((toDay.getTime() - fromDay.getTime()) / 86400000 >= MAX_CUSTOM_DAYS) return { error: `Choose at most ${MAX_CUSTOM_DAYS} days.` } as const;
    from = fromDay;
    until = new Date(toDay.getFullYear(), toDay.getMonth(), toDay.getDate() + 1);
  }
  // A where-clause for a DateTime column (createdAt) inside the period.
  const createdIn = fromIsExclusive ? { gt: from, lt: until } : { gte: from, lt: until };
  return { key, from, until, createdIn } as const;
}
