"use client";

import { useSyncExternalStore } from "react";
import { NativeSelect } from "@chakra-ui/react";

// How often the test-results screens (Lab dashboard, Enter results, operator's Lab results) and the
// operator's "result uploaded" alerts ask the server for news. Staff pick it per browser. The whole
// hospital shares one public IP, and checking every 15 seconds from every open screen got that IP
// blocked by the hosting's firewall, so the default is 1 minute.
export const RESULTS_REFRESH_OPTIONS = [
  { ms: 30_000, label: "30 seconds" },
  { ms: 60_000, label: "1 minute" },
  { ms: 120_000, label: "2 minutes" },
  { ms: 300_000, label: "5 minutes" },
] as const;

const DEFAULT_MS = 60_000;
const STORAGE_KEY = "careledger_results_refresh_ms";
// localStorage's own "storage" event only reaches OTHER tabs; this one tells this tab's hooks.
const CHANGE_EVENT = "careledger-results-refresh";

function readInterval(): number {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if (RESULTS_REFRESH_OPTIONS.some((option) => option.ms === saved)) return saved;
  } catch {
    /* storage blocked: use the default */
  }
  return DEFAULT_MS;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function useResultsRefreshInterval(): number {
  return useSyncExternalStore(subscribe, readInterval, () => DEFAULT_MS);
}

function saveInterval(ms: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(ms));
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

// Header dropdown for the results screens. The choice applies to every results screen and tab in this browser.
export function ResultsRefreshSelect() {
  const intervalMs = useResultsRefreshInterval();
  return (
    <NativeSelect.Root size="sm" width="190px" title="How often this screen checks for new or changed results">
      <NativeSelect.Field
        value={String(intervalMs)}
        onChange={(event) => saveInterval(Number(event.target.value))}
        bg="white"
        borderColor="#c8dad5"
      >
        {RESULTS_REFRESH_OPTIONS.map((option) => (
          <option key={option.ms} value={option.ms}>
            Auto-refresh: {option.label}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}
