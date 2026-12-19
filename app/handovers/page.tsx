"use client";

import { useState } from "react";
import { Badge, Box, Button, Flex, Grid, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck, faHourglassHalf, faVault, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { usePolling } from "../use-polling";
import { Segmented, DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, ink, money, series, status } from "../dashboard-ui";
import { TablePdfButton, pdfCol, pdfMoney, pdfNum } from "../table-pdf";

// Management's side of the counters' day close (front desk and medical store): confirm that the cash handed over
// was received. Only then does it go into the admin wallet (lib/admin-wallet.ts). Nothing here is income or
// expense: the money is already in the ledger as payments, doctor payouts and supplier payments.

type Handover = {
  id: number;
  operator: string;
  counter: "FRONT_DESK" | "STORE";
  periodStart: string;
  closedAt: string;
  cashCollected: number;
  cashRefunds: number;
  doctorPayouts: number;
  supplierCashPaid: number;
  nonCashCollected: number;
  expectedCash: number;
  countedCash: number;
  // Counted cash = handed over + kept in the drawer as the operator's opening cash for the next shift.
  handedOver: number;
  keptCash: number;
  difference: number;
  note: string | null;
  status: string;
  receivedBy: string | null;
  receivedAt: string | null;
  receivedAmount: number | null;
  receivedNote: string | null;
};
type PageData = { pendingCount: number; pendingCash: number; handovers: Handover[] };

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};

export default function HandoversPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [filter, setFilter] = useState<"PENDING" | "ALL">("PENDING");
  const [receiving, setReceiving] = useState<Handover | null>(null);
  const [received, setReceived] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function load(which: "PENDING" | "ALL" = filter) {
    const response = await fetch(`/api/operator/handovers${which === "PENDING" ? "?status=PENDING" : ""}`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load the handovers.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }
  const reload = (which?: "PENDING" | "ALL") => load(which).catch(() => undefined);

  usePolling(() => load(), 60000);

  function openReceive(row: Handover) {
    setReceiving(row);
    setReceived(String(row.handedOver));
    setNote("");
  }

  async function confirmReceived() {
    if (!receiving) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/operator/handovers/${receiving.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receivedAmount: received, note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to confirm the handover.");
        return;
      }
      toast.success(`Handover #${receiving.id} confirmed.`);
      setReceiving(null);
      await reload();
    } catch {
      toast.error("Network error while confirming the handover.");
    } finally {
      setSaving(false);
    }
  }

  const receivedValue = Number(received);
  const mismatch = receiving && Number.isFinite(receivedValue) && Math.abs(receivedValue - receiving.handedOver) > 0.005;

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow="Finance"
        title="Cash received"
        subtitle="Cash the front desk and the medical store handed over at the end of duty. Confirm it when you receive it; it then goes into the admin wallet."
        actions={<RefreshButton onRefresh={() => reload()} />}
      />
      <DashboardBody>
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(2, minmax(0, 260px))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="Waiting to be received" value={String(data?.pendingCount ?? 0)} icon={faHourglassHalf} color={status.warning} />
          <KpiTile label="Cash waiting" value={<Money value={data?.pendingCash ?? 0} size="inherit" />} icon={faVault} color={status.good} />
        </Grid>

        <Panel
          title="Cash received"
          icon={faVault}
          iconColor={series.teal}
          bodyPadding={false}
          action={
            <HStack gap="2" flexWrap="wrap">
              <Segmented
                options={[{ value: "PENDING", label: "Pending" }, { value: "ALL", label: "All" }]}
                value={filter}
                onChange={(next) => {
                  setFilter(next);
                  void reload(next);
                }}
                size="xs"
              />
              {/* The handovers the table shows (pending, or all). */}
              <TablePdfButton
                build={() => {
                  const rows = data?.handovers ?? [];
                  const handed = rows.reduce((sum, r) => sum + r.handedOver, 0);
                  const received = rows.filter((r) => r.status === "RECEIVED").reduce((sum, r) => sum + (r.receivedAmount ?? 0), 0);
                  return {
                    title: "Cash received (handovers)",
                    landscape: true,
                    filter: filter === "PENDING" ? "Waiting to be received" : "All handovers",
                    summary: [
                      { label: "Handovers", value: String(rows.length) },
                      { label: "Handed over", value: `PKR ${pdfMoney(handed)}` },
                      { label: "Received", value: `PKR ${pdfMoney(received)}` },
                    ],
                    sections: [{
                      columns: [pdfNum("#"), pdfCol("Closed at"), pdfCol("By"), pdfCol("Counter"), pdfNum("Expected"), pdfNum("Counted"), pdfNum("Difference"), pdfNum("Kept"), pdfNum("Handed over"), pdfCol("Status"), pdfCol("Received by"), pdfNum("Received"), pdfCol("Note")],
                      rows: rows.map((r) => [
                        String(r.id),
                        stamp(r.closedAt),
                        r.operator,
                        r.counter === "STORE" ? "Store" : "Front desk",
                        pdfMoney(r.expectedCash),
                        pdfMoney(r.countedCash),
                        r.difference ? pdfMoney(r.difference) : "",
                        r.keptCash ? pdfMoney(r.keptCash) : "",
                        pdfMoney(r.handedOver),
                        r.status === "RECEIVED" ? "Received" : "Pending",
                        r.receivedBy ? `${r.receivedBy}${r.receivedAt ? `, ${stamp(r.receivedAt)}` : ""}` : "",
                        r.receivedAmount != null ? pdfMoney(r.receivedAmount) : "",
                        [r.note, r.receivedNote].filter(Boolean).join(" / "),
                      ]),
                      totals: ["", "Total", "", "", "", "", pdfMoney(rows.reduce((s, r) => s + r.difference, 0)), "", pdfMoney(handed), "", "", pdfMoney(received), ""],
                    }],
                  };
                }}
              />
            </HStack>
          }
        >
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader pl={{ base: "4", md: "5" }}>#</Table.ColumnHeader>
                  <Table.ColumnHeader>From</Table.ColumnHeader>
                  <Table.ColumnHeader>Period</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Collected</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Refunds</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Paid out</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Handed over</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Difference</Table.ColumnHeader>
                  <Table.ColumnHeader pr={{ base: "4", md: "5" }}>Status</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {!data || data.handovers.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={9}>
                      <EmptyState text={data ? (filter === "PENDING" ? "Nothing is waiting to be received." : "No handovers yet.") : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  data.handovers.map((row) => (
                    <Table.Row key={row.id} _hover={{ bg: "#f9fbfa" }} verticalAlign="top">
                      <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="800">{row.id}</Table.Cell>
                      <Table.Cell fontWeight="600">
                        {row.operator}
                        <Text fontSize="xs" fontWeight="700" color={row.counter === "STORE" ? series.violet : ink.muted}>{row.counter === "STORE" ? "Medical store" : "Front desk"}</Text>
                      </Table.Cell>
                      <Table.Cell fontSize="xs" color={ink.secondary} whiteSpace="nowrap">
                        {stamp(row.periodStart)}
                        <br />
                        to {stamp(row.closedAt)}
                      </Table.Cell>
                      <Table.Cell textAlign="right">{money(row.cashCollected)}</Table.Cell>
                      <Table.Cell textAlign="right">{money(row.cashRefunds)}</Table.Cell>
                      <Table.Cell textAlign="right">
                        {money(row.counter === "STORE" ? row.supplierCashPaid : row.doctorPayouts)}
                        <Text fontSize="xs" color={ink.muted}>{row.counter === "STORE" ? "to suppliers" : "to doctors"}</Text>
                      </Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800">
                        {money(row.handedOver)}
                        {row.keptCash > 0 && <Text fontSize="xs" fontWeight="600" color={ink.muted} whiteSpace="nowrap">{money(row.keptCash)} kept in drawer</Text>}
                        {row.note && <Text fontSize="xs" fontWeight="500" color={ink.muted} maxW="200px" ml="auto">{row.note}</Text>}
                      </Table.Cell>
                      <Table.Cell textAlign="right" color={row.difference === 0 ? ink.secondary : status.critical}>{money(row.difference)}</Table.Cell>
                      <Table.Cell pr={{ base: "4", md: "5" }}>
                        {row.status === "PENDING" ? (
                          <Button size="xs" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => openReceive(row)}>
                            Receive
                          </Button>
                        ) : (
                          <Box>
                            <Badge bg="#dcf3e4" color={status.good} fontWeight="800" borderRadius="full" px="2">
                              <FontAwesomeIcon icon={faCircleCheck} />
                              &nbsp;Received
                            </Badge>
                            <Text fontSize="xs" color={ink.muted} mt="1">
                              {money(row.receivedAmount ?? 0)} · {row.receivedBy} · {row.receivedAt ? stamp(row.receivedAt) : ""}
                            </Text>
                            {row.receivedNote && <Text fontSize="xs" color={ink.muted} maxW="220px">{row.receivedNote}</Text>}
                          </Box>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>
      </DashboardBody>

      {receiving && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faVault} />
                <Heading size="sm">Receive handover #{receiving.id}</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setReceiving(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>From</Text><Text fontWeight="700">{receiving.operator} · {receiving.counter === "STORE" ? "Medical store" : "Front desk"}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Expected by the system</Text><Text fontWeight="700">{money(receiving.expectedCash)}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Operator counted</Text><Text fontWeight="700">{money(receiving.countedCash)}</Text></Flex>
              {receiving.keptCash > 0 && (
                <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Kept in drawer for next shift</Text><Text fontWeight="700">{money(receiving.keptCash)}</Text></Flex>
              )}
              <Flex justify="space-between" fontSize="sm" mb="4"><Text color={ink.secondary}>Operator says handed over</Text><Text fontWeight="800">{money(receiving.handedOver)}</Text></Flex>
              <Text fontSize="sm" fontWeight="700" mb="1">Cash you received</Text>
              <Input type="number" min="0" value={received} onChange={(event) => setReceived(event.target.value)} mb="2" />
              {mismatch && <Text fontSize="xs" color={status.critical} mb="2">This differs from what the operator handed over. Write a note.</Text>}
              <Text fontSize="sm" fontWeight="700" mb="1">Note {mismatch ? "(required)" : "(optional)"}</Text>
              <Input value={note} onChange={(event) => setNote(event.target.value)} />
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setReceiving(null)}>Cancel</Button>
              <Button bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} disabled={saving || received === "" || !Number.isFinite(receivedValue)} onClick={() => void confirmReceived()}>
                {saving ? "Saving…" : "Confirm received"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
