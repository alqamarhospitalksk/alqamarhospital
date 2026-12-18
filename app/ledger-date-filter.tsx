"use client";
import { DateInput } from "./date-input";

import { HStack, Text } from "@chakra-ui/react";
import { clinicToday } from "../lib/clinic-date";

// "YYYY-MM-DD" of the clinic's day (Pakistan, internet time), `daysBack` days ago; not the PC's own clock.
export function localDateString(daysBack = 0) {
  return clinicToday(daysBack);
}

// From / To pickers for the expense and payout ledgers, which show the last 90 days by default
// so a long-running hospital never loses older rows off the end of a "latest 50" list.
export function LedgerDateFilter({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <HStack gap="2" flexWrap="wrap">
      <Text fontSize="sm" color="#607d76">From</Text>
      <DateInput size="sm" value={from} max={to} onChange={(event) => onChange(event.target.value, to)} w="150px" borderRadius="8px" bg="white" />
      <Text fontSize="sm" color="#607d76">to</Text>
      <DateInput size="sm" value={to} min={from} onChange={(event) => onChange(from, event.target.value)} w="150px" borderRadius="8px" bg="white" />
    </HStack>
  );
}
