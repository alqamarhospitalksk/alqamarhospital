// The time as the internet sees it, so a server or PC whose clock has drifted (or was set by hand to the
// wrong day) cannot move "today". Read from the HTTP `Date` header of a few large sites: that header
// is set from their NTP-synced clocks, needs no API key, and works wherever the server can reach the web.
// The header has one-second resolution, which is plenty for deciding which calendar day it is.

const SOURCES = ["https://www.google.com", "https://www.cloudflare.com", "https://www.microsoft.com"];
// How long one measurement is trusted. Clocks drift slowly, so a quarter of an hour is more than enough.
const RECHECK_MS = 15 * 60 * 1000;
// After every source failed (no internet for a moment), try again sooner than that.
const RETRY_AFTER_FAILURE_MS = 60 * 1000;

type Measurement = { offsetMs: number; source: string | null; checkedAt: number };

let latest: Measurement | null = null;
let pending: Promise<Measurement> | null = null;

async function measure(): Promise<Measurement> {
  for (const url of SOURCES) {
    try {
      const sentAt = Date.now();
      const response = await fetch(url, { method: "HEAD", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(4000) });
      const receivedAt = Date.now();
      const header = response.headers.get("date");
      const remote = header ? Date.parse(header) : NaN;
      if (!Number.isFinite(remote)) continue;
      // The header drops the milliseconds, so on average the real time was half a second later; and it was
      // stamped roughly halfway through the round trip.
      const offsetMs = remote + 500 - (sentAt + receivedAt) / 2;
      return { offsetMs, source: new URL(url).hostname, checkedAt: receivedAt };
    } catch {
      // Unreachable or slow: try the next site.
    }
  }
  // No internet: fall back to this server's own clock rather than failing the page.
  return { offsetMs: 0, source: null, checkedAt: Date.now() };
}

/** The current time from the internet, corrected for this server's clock error; the server clock if offline. */
export async function internetNow(): Promise<{ now: Date; source: string | null; serverOffsetMs: number }> {
  const age = latest ? Date.now() - latest.checkedAt : Infinity;
  const stale = !latest || age > (latest.source ? RECHECK_MS : RETRY_AFTER_FAILURE_MS);
  if (stale) {
    // One measurement at a time, however many tabs ask together.
    pending ??= measure().finally(() => {
      pending = null;
    });
    latest = await pending;
  }
  const m = latest!;
  return { now: new Date(Date.now() + m.offsetMs), source: m.source, serverOffsetMs: Math.round(m.offsetMs) };
}
