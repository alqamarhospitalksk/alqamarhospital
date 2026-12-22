"use client";

import { Text } from "@chakra-ui/react";
import { ink, money, status } from "./dashboard-ui";

// "Received" column of a closer's handover history (front desk app/doctor-payout, store app/medical-store/day-closing):
// what management confirmed it received, with any shortage, so the closer sees it without the paper slip.
export function ReceivedCell({ row }: { row: { status: string; handedOver: number; receivedAmount: number | null } }) {
  if (row.status !== "RECEIVED" || row.receivedAmount === null) return <Text color={ink.muted}>—</Text>;
  const short = Math.round((row.handedOver - row.receivedAmount) * 100) / 100;
  return (
    <>
      <Text>{money(row.receivedAmount)}</Text>
      {short > 0.005 && <Text fontSize="xs" fontWeight="700" color={status.critical}>{money(short)} short</Text>}
    </>
  );
}
