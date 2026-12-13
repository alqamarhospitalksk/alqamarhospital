import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { buildDoctorStatement, clinicDayKey, isDayKey, lastDoctorPayoutDate } from "../../../../../lib/doctor-statement";

// A doctor's statement for a date range. Without `from`, it starts at the doctor's last payout day
// (what has built up unpaid since); `from=all` starts from the beginning.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT"]);
  if (denied) return denied;
  const id = Number((await context.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Invalid doctor." }, { status: 400 });

  const params = new URL(request.url).searchParams;
  const today = clinicDayKey(new Date());
  const fromParam = params.get("from");
  const toParam = params.get("to") || today;
  const from = fromParam === "all" ? null : fromParam ? fromParam : await lastDoctorPayoutDate(id);
  if ((from !== null && !isDayKey(from)) || !isDayKey(toParam)) return NextResponse.json({ error: "Choose a valid From and To date." }, { status: 400 });
  if (from !== null && from > toParam) return NextResponse.json({ error: "The From date cannot be after the To date." }, { status: 400 });

  const statement = await buildDoctorStatement(id, from, toParam);
  if (!statement) return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
  return NextResponse.json({ statement });
}
