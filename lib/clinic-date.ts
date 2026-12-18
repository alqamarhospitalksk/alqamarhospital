// The clinic's calendar: what time it is and which day it is in Pakistan (Asia/Karachi), whatever clock and
// time zone the PC running the browser has. Pure helpers, usable on the server and in the browser.
//
// In the browser, app/clinic-clock.ts asks /api/time (internet time, see lib/internet-time.ts) and stores the
// difference from the PC's clock here, so clinicNow() is right even when the PC's date or zone is wrong.
// On the server the offset stays 0 and the server's own clock is used, the same clock that stamps the records.

export const CLINIC_TIME_ZONE = "Asia/Karachi";

let clockOffsetMs = 0;

/** Set by app/clinic-clock.ts after it has compared this PC's clock with internet time. */
export function setClinicClockOffset(offsetMs: number) {
  clockOffsetMs = Number.isFinite(offsetMs) ? offsetMs : 0;
}

export function clinicClockOffset() {
  return clockOffsetMs;
}

/** The current moment, corrected for this PC's clock error. */
export function clinicNow() {
  return new Date(Date.now() + clockOffsetMs);
}

const dayParts = new Intl.DateTimeFormat("en-GB", { timeZone: CLINIC_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * "YYYY-MM-DD" of the clinic's calendar day on which `value` happened. A plain "YYYY-MM-DD" (a date column)
 * is returned as it is; a timestamp is read in Pakistan time, so 01:00 PKT (20:00 UTC the evening before)
 * belongs to the right day.
 */
export function clinicDateOf(value: Date | string | number) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(dayParts.formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** "YYYY-MM-DD" shifted by whole days (negative goes back). Calendar arithmetic, no time zone involved. */
export function addDaysToDate(ymd: string, days: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1, d + days));
  return moved.toISOString().slice(0, 10);
}

/** Day of the week for a "YYYY-MM-DD": 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The clinic's date today, or `daysBack` days before it. */
export function clinicToday(daysBack = 0) {
  const today = clinicDateOf(clinicNow());
  return daysBack ? addDaysToDate(today, -daysBack) : today;
}

export type PresetPeriod = "today" | "yesterday" | "weekly" | "monthly";

/** The from/to days (inclusive, "YYYY-MM-DD") of the period buttons: week = Monday to today, month = 1st to today. */
export function clinicPeriodRange(period: PresetPeriod, today = clinicToday()) {
  if (period === "today") return { start: today, end: today };
  if (period === "yesterday") {
    const yesterday = addDaysToDate(today, -1);
    return { start: yesterday, end: yesterday };
  }
  if (period === "weekly") {
    const day = weekdayOf(today);
    return { start: addDaysToDate(today, -(day === 0 ? 6 : day - 1)), end: today };
  }
  return { start: `${today.slice(0, 8)}01`, end: today };
}

/** "YYYY-MM" of the month `monthsBack` months before the one `today` is in. */
export function monthKeyBack(today: string, monthsBack: number) {
  const [y, m] = today.split("-").map(Number);
  const moved = new Date(Date.UTC(y, m - 1 - monthsBack, 1));
  return moved.toISOString().slice(0, 7);
}

/** A short label for a "YYYY-MM-DD" (or "YYYY-MM"), e.g. { weekday: "short" } -> "Fri". */
export function labelForDate(ymd: string, options: Intl.DateTimeFormatOptions, locale = "en-PK") {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d || 1, 12)).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
}
