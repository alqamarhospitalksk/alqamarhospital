"use client";

import { useState } from "react";
import { Badge, Box, Button, Flex, Grid, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBan, faCircleCheck, faHourglassHalf, faVault, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { usePolling } from "../use-polling";
import { Segmented, DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, ink, money, series, status } from "../dashboard-ui";
import { TablePdfButton, pdfCol, pdfMoney, pdfNum } from "../table-pdf";

// The receiver's side of the counters' day close: confirm that the cash handed over was received. Management receives
// the front desk's, into the admin wallet (lib/admin-wallet.ts); the Store Admin the medical store's, into the store
// wallet (lib/store-wallet.ts). Without a Store Admin, management receives the store's too (still into the store wallet). Nothing here is income or
// expense: the money is already in the ledger as payments, doctor payouts and supplier payments.
// A pending handover can be cancelled instead (with a reason): the cash goes back into the closer's drawer.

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
  // For a CANCELLED handover the received* fields hold who cancelled it, when, and the reason.
  receivedNote: string | null;
};
type PageData = { wallet: "ADMIN" | "STORE"; pendingCount: number; pendingCash: number; handovers: Handover[] };

const statusLabel = (value: string) => (value === "RECEIVED" ? "Received" : value === "CANCELLED" ? "Cancelled" : "Pending");

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};

export default function HandoversPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [filter, setFilter] = useState<"PENDING" | "ALL">("PENDING");
  const [receiving, setReceiving] = useState<Handover | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [cancelling, setCancelling] = useState<Handover | null>(null);
  const [cancelReason, setCancelReason] = useState("");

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
    setNote("");
  }

  async function confirmReceived() {
    if (!receiving) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/operator/handovers/${receiving.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // The amount is fixed: management receives exactly what was handed over (the server records the same).
        body: JSON.stringify({ receivedAmount: receiving.handedOver, note }),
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

  function openCancel(row: Handover) {
    setCancelling(row);
    setCancelReason("");
  }

  async function confirmCancel() {
    if (!cancelling || !cancelReason.trim()) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/operator/handovers/${cancelling.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to cancel the handover.");
        return;
      }
      toast.success(`Handover #${cancelling.id} cancelled. The cash is back in ${cancelling.operator}'s drawer.`);
      setCancelling(null);
      await reload();
    } catch {
      toast.error("Network error while cancelling the handover.");
    } finally {
      setSaving(false);
    }
  }

  const forStore = data?.wallet === "STORE";

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow={forStore ? "Medical store" : "Finance"}
        title="Cash received"
        subtitle={forStore
          ? "Cash the store operators handed over at the end of duty. Confirm it when you receive it; it then goes into the store wallet."
          : "Cash handed over at the end of duty. Confirm it when you receive it; it then goes into the admin wallet. Medical store cash always goes into the store wallet, and the Store Admin receives it when there is one."}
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
                  // A cancelled handover never reached management, so it is listed but not added up.
                  const handed = rows.filter((r) => r.status !== "CANCELLED").reduce((sum, r) => sum + r.handedOver, 0);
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
                      columns: [pdfNum("#"), pdfCol("Closed at"), pdfCol("By"), pdfCol("Counter"), pdfNum("Cash in hand"), pdfNum("Handed over"), pdfNum("Remaining"), pdfCol("Status"), pdfCol("Received by"), pdfNum("Received"), pdfCol("Note")],
                      rows: rows.map((r) => [
                        String(r.id),
                        stamp(r.closedAt),
                        r.operator,
                        r.counter === "STORE" ? "Store" : "Front desk",
                        pdfMoney(r.expectedCash),
                        pdfMoney(r.handedOver),
                        r.status === "CANCELLED" ? "" : pdfMoney(r.keptCash),
                        statusLabel(r.status),
                        r.receivedBy ? `${r.receivedBy}${r.receivedAt ? `, ${stamp(r.receivedAt)}` : ""}` : "",
                        r.receivedAmount != null ? pdfMoney(r.receivedAmount) : "",
                        [r.note, r.receivedNote].filter(Boolean).join(" / "),
                      ]),
                      totals: ["", "Total", "", "", "", pdfMoney(handed), pdfMoney(rows.filter((r) => r.status !== "CANCELLED").reduce((s, r) => s + r.keptCash, 0)), "", "", pdfMoney(received), ""],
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
                  <Table.ColumnHeader textAlign="right">Remaining</Table.ColumnHeader>
                  <Table.ColumnHeader pr={{ base: "4", md: "5" }}>Action</Table.ColumnHeader>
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
                        {row.note && <Text fontSize="xs" fontWeight="500" color={ink.muted} maxW="200px" ml="auto">{row.note}</Text>}
                      </Table.Cell>
                      {/* What stayed in the closer's drawer as their next opening cash. The hand-over can no longer
                          exceed the cash in hand, so there is no difference to show. A cancelled handover's cash is
                          all back in the drawer, so nothing "remains" from it. */}
                      <Table.Cell textAlign="right" color={ink.secondary}>
                        {row.status === "CANCELLED" ? "—" : money(row.keptCash)}
                        {row.status !== "CANCELLED" && row.keptCash > 0 && <Text fontSize="xs" color={ink.muted} whiteSpace="nowrap">in drawer</Text>}
                      </Table.Cell>
                      <Table.Cell pr={{ base: "4", md: "5" }}>
                        {row.status === "PENDING" ? (
                          <HStack gap="2">
                            <Button size="xs" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => openReceive(row)}>
                              Receive
                            </Button>
                            <Button size="xs" variant="outline" borderColor={status.critical} color={status.critical} _hover={{ bg: "#fdecef" }} onClick={() => openCancel(row)}>
                              Cancel
                            </Button>
                          </HStack>
                        ) : row.status === "CANCELLED" ? (
                          <Box>
                            <Badge bg="#fdecef" color={status.critical} fontWeight="800" borderRadius="full" px="2">
                              <FontAwesomeIcon icon={faBan} />
                              &nbsp;Cancelled
                            </Badge>
                            <Text fontSize="xs" color={ink.muted} mt="1">
                              {row.receivedBy} · {row.receivedAt ? stamp(row.receivedAt) : ""}
                            </Text>
                            {row.receivedNote && <Text fontSize="xs" color={ink.muted} maxW="220px">{row.receivedNote}</Text>}
                          </Box>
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
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Cash in hand at closing</Text><Text fontWeight="700">{money(receiving.expectedCash)}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Remaining in drawer</Text><Text fontWeight="700">{money(receiving.keptCash)}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="4"><Text color={ink.secondary}>Operator says handed over</Text><Text fontWeight="800">{money(receiving.handedOver)}</Text></Flex>
              <Text fontSize="sm" fontWeight="700" mb="1">Cash you received</Text>
              {/* Not editable: management confirms exactly the amount handed over. If the cash does not match, cancel the handover instead. */}
              <Box px="3" py="2" mb="3" bg="#f1f5f4" border="1px solid #d7e2df" borderRadius="8px">
                <Text fontWeight="800" fontSize="md">{money(receiving.handedOver)}</Text>
              </Box>
              <Text fontSize="sm" fontWeight="700" mb="1">Note (optional)</Text>
              <Input value={note} onChange={(event) => setNote(event.target.value)} />
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setReceiving(null)}>Cancel</Button>
              <Button bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} disabled={saving} onClick={() => void confirmReceived()}>
                {saving ? "Saving…" : "Confirm received"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {cancelling && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#a34258" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faBan} />
                <Heading size="sm">Cancel handover #{cancelling.id}</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#8a3549" }} p="2" minW="auto" onClick={() => setCancelling(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>From</Text><Text fontWeight="700">{cancelling.operator} · {cancelling.counter === "STORE" ? "Medical store" : "Front desk"}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Handed over</Text><Text fontWeight="800">{money(cancelling.handedOver)}</Text></Flex>
              {cancelling.keptCash > 0 && (
                <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Remaining in drawer</Text><Text fontWeight="700">{money(cancelling.keptCash)}</Text></Flex>
              )}
              <Text fontSize="sm" color={ink.secondary} mt="3" mb="4" lineHeight="1.6">
                Nothing goes into the {cancelling.counter === "STORE" ? "store" : "admin"} wallet. {cancelling.operator}&apos;s day stays open from {stamp(cancelling.periodStart)}, so this
                cash is back in their hand and they close again later. Only their latest handover can be cancelled.
              </Text>
              <Text fontSize="sm" fontWeight="700" mb="1">Reason (required)</Text>
              <Input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="e.g. cash not handed over yet" maxLength={500} />
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setCancelling(null)}>Back</Button>
              <Button bg="#a34258" color="white" _hover={{ bg: "#8a3549" }} disabled={saving || !cancelReason.trim()} onClick={() => void confirmCancel()}>
                {saving ? "Cancelling…" : "Cancel handover"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
