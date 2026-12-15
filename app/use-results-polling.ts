"use client";

import { useRef, useState } from "react";
import { usePolling } from "./use-polling";
import { useResultsRefreshInterval } from "./results-refresh-interval";

// Even with nothing new, a full reload at least this often, so details the version check
// does not cover (a patient's corrected name, for example) still show up.
const FULL_RELOAD_MS = 2 * 60 * 1000;

// Background refresh for the test-results screens (Results, Lab dashboard, Lab upload). Every
// interval (the user's "Auto-refresh" choice, see results-refresh-interval.tsx) it asks
// /api/diagnostics/results/version whether anything changed, and calls `reload` only when it did.
// The full list is heavy (hundreds of receipts with all their result values); fetching it every
// 15 seconds from every open screen kept the hosting busy all day.
export function useResultsPolling(reload: () => Promise<unknown>) {
  const intervalMs = useResultsRefreshInterval();
  const lastVersion = useRef<string | null>(null);
  const lastReload = useRef(0);
  // Once the session has ended (logged out in another tab, expired after 8 hours), stop asking:
  // every further request would only be refused.
  const [signedOut, setSignedOut] = useState(false);
  // With a long interval, a full reload on every check would undo the saving; space them out too.
  const fullReloadMs = Math.max(FULL_RELOAD_MS, 4 * intervalMs);

  usePolling(
    async () => {
      const response = await fetch("/api/diagnostics/results/version");
      if (response.status === 401) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error("version check failed"); // usePolling slows down after failures
      const { version } = (await response.json()) as { version: string };
      const first = lastVersion.current === null;
      const changed = !first && version !== lastVersion.current;
      lastVersion.current = version;
      // The first answer is the baseline: the page loaded its list itself just before.
      if (first) {
        lastReload.current = Date.now();
        return;
      }
      if (changed || Date.now() - lastReload.current >= fullReloadMs) {
        await reload();
        lastReload.current = Date.now();
      }
    },
    intervalMs,
    { enabled: !signedOut },
  );
}
