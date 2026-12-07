// Time of day for printed receipts, e.g. "03:45 PM". Uses the PC's clock (the clinic's timezone), and falls
// back to "now" when the value is missing or unreadable.
export function formatTime(value?: string | Date | null) {
  const parsed = value ? new Date(value) : new Date();
  const at = isNaN(parsed.getTime()) ? new Date() : parsed;
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase();
}

// Display dates as dd/mm/yyyy. Takes an ISO string ("2026-10-06" or "2026-10-06T10:00:00Z")
// or a Date; the calendar date is read straight from the ISO text so no timezone shift occurs.
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "";
  const iso = typeof value === "string" ? value : value.toISOString();
  const [year, month, day] = iso.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : iso.slice(0, 10);
}
