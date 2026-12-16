import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { db } from "../../../lib/db";
import { prismaClientStatus } from "../../../lib/prisma-status";

// Which recent features this code has. Add a word here when you ship something you may need to confirm on the host.
const FEATURES = [
  "opd-serial",
  "patient-city",
  "slip-token-no",
  "start-db-updates",
  "doctor-day-schedule",
  "hospital-whatsapp",
  "opd-slip-2026-11-19",
  "favicon-icon",
  "walk-in-name-only",
  "opd-discount-return",
  "expense-edit",
  "slip-time",
  "build-check-on-start",
  "no-page-cache",
  "day-closing-suppliers",
  "update-banner",
  "store-cash-handover",
  "user-login-lock",
];

// The code version this build was made from (written by scripts/ensure-build.cjs). Compare it with
// `node scripts/ensure-build.cjs --version` on the PC to see whether the host runs your latest code.
function codeVersion() {
  // The preview runs `next dev`; a stamp lying in .next there belongs to an older production build.
  if (process.env.NODE_ENV !== "production") return "development";
  try {
    const stamp = JSON.parse(readFileSync(join(process.cwd(), process.env.NEXT_DIST_DIR || ".next", "source-stamp.json"), "utf8"));
    return typeof stamp.fingerprint === "string" ? stamp.fingerprint.slice(0, 12) : "unknown";
  } catch {
    return "unknown";
  }
}

// Used by uptime monitors / the hosting panel: 200 when the app and its database are reachable.
// "build" is when this code was built and "started" when this server process started: together they show
// whether a deployment really runs new code. The failure response is deliberately plain; the real error
// goes to the server log.
export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: "ok",
      build: process.env.BUILD_TIME ?? "unknown",
      codeVersion: codeVersion(),
      started: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      features: FEATURES,
      // "stale" = the database client was generated from an older schema; walk-in and other new fields will fail.
      prismaClient: prismaClientStatus(),
    });
  } catch (error) {
    console.error("Health check: database error", error);
    return NextResponse.json({ status: "database unreachable" }, { status: 503 });
  }
}
