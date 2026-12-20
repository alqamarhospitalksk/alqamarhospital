import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { walletLedger } from "../../../lib/admin-wallet";
import { addDaysToDate, clinicToday } from "../../../lib/clinic-date";

const isDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)));
// Midnight at the start of a clinic day. Pakistan has no daylight saving, so the offset is always +05:00.
const dayStart = (day: string) => new Date(`${day}T00:00:00+05:00`);

// The admin wallet's credits and debits for a range of clinic days (from/to inclusive, default today), with the
// balance after each one (the Admin wallet page).
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const today = clinicToday();
  const from = params.get("from");
  const to = params.get("to");
  if ((from && !isDay(from)) || (to && !isDay(to))) return NextResponse.json({ error: "Enter valid dates." }, { status: 400 });
  const start = from ?? today;
  const end = to ?? start;
  if (end < start) return NextResponse.json({ error: "The 'to' date must not be before the 'from' date." }, { status: 400 });

  const ledger = await walletLedger(dayStart(start), dayStart(addDaysToDate(end, 1)));
  return NextResponse.json({
    from: start,
    to: end,
    ...ledger,
    rows: ledger.rows.map((row) => ({ ...row, at: row.at.toISOString() })),
  });
}
