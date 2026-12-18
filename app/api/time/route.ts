import { NextResponse } from "next/server";
import { internetNow } from "../../../lib/internet-time";

// The clinic's clock for open screens. Every "Today / Yesterday / This week" filter in the browser is
// worked out from this instead of the PC's own clock, which may be wrong or set to another time zone.
// No sign-in check and no database: it only tells the time, and every open tab asks for it.
export async function GET() {
  const { now, source, serverOffsetMs } = await internetNow();
  return NextResponse.json(
    { now: now.getTime(), timeZone: "Asia/Karachi", source, serverOffsetMs },
    { headers: { "Cache-Control": "no-store" } },
  );
}
