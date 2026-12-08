import { NextResponse } from "next/server";

// Which build the server is running. Open screens compare it with the build they were loaded from and offer a
// reload when the app was updated (staff keep the app open all day, so they would otherwise keep using the
// old screens). No sign-in check: it reveals only a build time, the same value /api/health shows, and it
// must not touch the database because every open tab asks for it.
export async function GET() {
  return NextResponse.json({ build: process.env.BUILD_TIME ?? null }, { headers: { "Cache-Control": "no-store" } });
}
