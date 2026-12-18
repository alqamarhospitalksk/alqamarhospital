import { CLINIC_TIME_ZONE, clinicDateOf, clinicNow } from "./clinic-date";

// Time of day for printed receipts, e.g. "03:45 PM", in Pakistan time whatever zone the PC is set to. Falls
// back to "now" (internet time, see lib/clinic-date.ts) when the value is missing or unreadable.
export function formatTime(value?: string | Date | null) {
  const parsed = value ? new Date(value) : clinicNow();
  const at = isNaN(parsed.getTime()) ? clinicNow() : parsed;
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: CLINIC_TIME_ZONE }).toUpperCase();
}

// Display dates as dd/mm/yyyy. A plain date ("2026-10-06", a date column) is shown as it is. A timestamp
// ("2026-10-06T20:00:00Z" or a Date) is shown as the Pakistan calendar day it fell on: reading its UTC date
// instead put anything done between midnight and 5 AM on the day before. (A date column sent as UTC midnight
// is 5 AM the same day in Pakistan, so it keeps its date.)
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "";
  const ymd = typeof value === "string" && !value.includes("T") ? value.slice(0, 10) : clinicDateOf(value);
  const [year, month, day] = ymd.split("-");
  return year && month && day ? `${day}/${month}/${year}` : String(value).slice(0, 10);
}

/** Today's date as dd/mm/yyyy for printed slips (Pakistan, internet time). */
export function formatToday() {
  return formatDate(clinicNow());
}
