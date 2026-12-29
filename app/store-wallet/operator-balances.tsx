"use client";

import { Box, Flex, Text } from "@chakra-ui/react";
import { faCashRegister } from "@fortawesome/free-solid-svg-icons";
import { EmptyState, Panel, ink, money, series, status } from "../dashboard-ui";

export type OperatorBalance = { id: number; name: string; cashInHand: number; collected: number; since: string; waiting: number };

const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit", hour12: true });

// The cash each store operator holds right now (since their last closing), and what they handed over that still has
// to be received on "Cash received". Shown on the Store wallet page and the Store Admin's dashboard.
export function OperatorBalances({ operators }: { operators: OperatorBalance[] | null }) {
  const total = (operators ?? []).reduce((sum, o) => sum + o.cashInHand, 0);
  return (
    <Panel title="Balance with each operator" subtitle={operators ? `Right now · ${money(total)} in all` : undefined} icon={faCashRegister} iconColor={series.orange} bodyPadding={false}>
      {!operators || operators.length === 0 ? (
        <EmptyState text={operators ? "There is no active store operator." : "Loading…"} py="6" />
      ) : (
        operators.map((o) => (
          <Flex key={o.id} justify="space-between" align="center" gap="3" px={{ base: "4", md: "5" }} py="3" borderTop={`1px solid ${ink.hairline}`}>
            <Box minW="0">
              <Text fontSize="sm" fontWeight="700" lineClamp={1}>{o.name}</Text>
              <Text fontSize="xs" color={ink.muted}>Collected {money(o.collected)} in cash since {stamp(o.since)}</Text>
            </Box>
            <Box textAlign="right" flexShrink="0">
              <Text fontWeight="800" color={o.cashInHand < 0 ? status.critical : ink.primary}>{money(o.cashInHand)}</Text>
              {o.waiting > 0 && <Text fontSize="xs" fontWeight="700" color={status.warning}>+ {money(o.waiting)} handed over, to be received</Text>}
            </Box>
          </Flex>
        ))
      )}
    </Panel>
  );
}
