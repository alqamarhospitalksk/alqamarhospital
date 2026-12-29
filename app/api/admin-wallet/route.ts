import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { walletLedger } from "../../../lib/admin-wallet";
import { readWalletRange } from "../../../lib/wallet-ledger";
import { addDaysToDate, clinicToday } from "../../../lib/clinic-date";

// The admin wallet's credits and debits for a range of clinic days (from/to inclusive, default today), with the
// balance after each one (the Admin wallet page).
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;

  const range = readWalletRange(new URL(request.url).searchParams, clinicToday(), (day) => addDaysToDate(day, 1));
  if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });

  const ledger = await walletLedger(range.since, range.until);
  return NextResponse.json({
    from: range.from,
    to: range.to,
    ...ledger,
    rows: ledger.rows.map((row) => ({ ...row, at: row.at.toISOString() })),
  });
}
