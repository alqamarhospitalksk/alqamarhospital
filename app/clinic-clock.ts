"use client";

import { useSyncExternalStore } from "react";
import { clinicClockOffset, clinicToday, setClinicClockOffset } from "../lib/clinic-date";

// Keeps this browser's idea of "now" on internet time (via /api/time), so a PC whose clock is a day out or set
// to another zone still files today's receipts under Today. Started by workspace-shell.tsx and by any screen
// that uses useClinicToday().

const STORAGE_KEY = "careledger_clock_offset";
// Re-check now and then: PC clocks drift, and someone may change the date by hand.
const RESYNC_MS = 10 * 60 * 1000;
// How often screens are told to look at the date again, so a screen left open past midnight moves to the new day.
const TICK_MS = 30 * 1000;

const listeners = new Set<() => void>();
let started = false;
let syncing: Promise<void> | null = null;

function notify() {
  listeners.forEach((listener) => listener());
}

async function syncNow() {
  try {
    const sentAt = Date.now();
    const response = await fetch("/api/time", { cache: "no-store" });
    const receivedAt = Date.now();
    if (!response.ok) return;
    const { now } = (await response.json()) as { now?: number };
    if (typeof now !== "number" || !Number.isFinite(now)) return;
    // The server read the time roughly halfway through the round trip.
    const offset = now - (sentAt + receivedAt) / 2;
    const changed = Math.abs(offset - clinicClockOffset()) > 1000;
    setClinicClockOffset(offset);
    try {
      localStorage.setItem(STORAGE_KEY, String(Math.round(offset)));
    } catch { /* storage blocked: the offset still holds for this tab */ }
    if (changed) notify();
  } catch {
    // Offline for a moment: keep the last offset and try again at the next sync.
  }
}

/** Ask the server for the time now (one request at a time). */
export function syncClinicClock() {
  syncing ??= syncNow().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Start keeping the clock in step. Safe to call many times. */
export function startClinicClock() {
  if (started || typeof window === "undefined") return;
  started = true;
  // The last known offset first, so the first screen after a reload is already on the right day.
  const saved = Number(localStorage.getItem(STORAGE_KEY));
  if (Number.isFinite(saved) && saved !== 0) setClinicClockOffset(saved);
  void syncClinicClock();
  window.setInterval(() => void syncClinicClock(), RESYNC_MS);
  window.setInterval(notify, TICK_MS);
  // A laptop waking from sleep or a tab coming back may have missed a resync.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncClinicClock().then(notify);
  });
}

function subscribe(listener: () => void) {
  startClinicClock();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The clinic's date today ("YYYY-MM-DD", Pakistan, internet time). The screen re-renders when it changes: once
 * the internet time has arrived, and again at midnight on a screen that stays open.
 */
export function useClinicToday() {
  return useSyncExternalStore(subscribe, clinicToday, clinicToday);
}
