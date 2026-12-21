"use client";

import { useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Grid, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCashRegister, faClockRotateLeft, faRotateLeft, faTruck, faVault } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../../refresh-button";
import { useConfirm } from "../../confirm-dialog";
import { usePolling } from "../../use-polling";
import { printSlip } from "../../cash-slip";
import { formatDate } from "../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../table-pdf";
import { SearchBox, matchesSearch, searchFilterLabel } from "../../search-box";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, formatNumber, ink, money, series, status } from "../../dashboard-ui";

// The store counter's end of duty, the same as the front desk's: the cash in this login's drawer since their last
// closing (lib/store-drawer.ts) is counted and handed to management, who confirms it on the Cash received page.
// Some cash may be kept as change; it becomes the opening cash of the next period.

type Drawer = {
  since: string;
  openingCash: number;
  cashCollected: number;
  cashRefunds: number;
  supplierPaid: number;
  supplierCashBack: number;
  nonCashCollected: number;
  expectedCash: number;
};
type SupplierPaymentRow = { id: number; supplierName: string; amount: number; method: string; note: string | null; createdAt: string };
type ClosingRow = { id: number; closedAt: string; expectedCash: number; handedOver: number; keptCash: number; difference: number; status: string; receivedAt: string | null; receivedAmount: number | null };
type LegacyClosing = { closingDate: string; expectedCash: number; countedCash: number; difference: number; note: string | null; closedBy: string };
type PageData = { drawer: Drawer; supplierPayments: SupplierPaymentRow[]; closings: ClosingRow[]; legacy: LegacyClosing[] };
type SavedClosing = Drawer & { id: number; operator: string; periodStart: string; closedAt: string; countedCash: number; handedOver: number; keptCash: number; difference: number; note: string | null };

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};
const statusLabel = (status: string) => (status === "RECEIVED" ? "Received" : "Waiting for management");
const methodLabel = (method: string) => (method === "CASH" ? "Cash · from drawer" : method.replaceAll("_", " ").toLowerCase());

export default function StoreDayClosingPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [clinicName, setClinicName] = useState("Al Qamar General Hospital");
  const [counted, setCounted] = useState("");
  // Empty means "hand over everything counted"; a smaller amount leaves the rest in the drawer for the next shift.
  const [handOver, setHandOver] = useState("");
  const [note, setNote] = useState("");
  const [closing, setClosing] = useState(false);
  const [handoverSearch, setHandoverSearch] = useState("");
  const [confirm, confirmDialog] = useConfirm();

  async function load() {
    const response = await fetch("/api/medical-store/day-closing");
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load your drawer.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }
  const reload = () => load().catch(() => undefined);

  // Sales at other tills and in other tabs change the drawer, so keep it fresh (paused while the tab is hidden).
  usePolling(load, 60000);

  useEffect(() => {
    void fetch("/api/hospital-settings").then(async (response) => {
      if (response.ok) {
        const name = (await response.json()).settings?.name;
        if (name) setClinicName(name);
      }
    });
  }, []);

  const drawer = data?.drawer;
  // "My handovers" search: handover #, date/time, status, or an amount (typed with or without commas).
  const shownClosings = (data?.closings ?? []).filter((r) =>
    matchesSearch(handoverSearch, [
      r.id,
      `#${r.id}`,
      stamp(r.closedAt),
      statusLabel(r.status),
      ...[r.expectedCash, r.handedOver, r.keptCash, r.difference, r.receivedAmount].flatMap((v) => (v === null ? [] : [String(v), formatNumber(v)])),
    ])
  );
  const countedValue = counted === "" ? null : Number(counted);
  const difference = countedValue === null || !Number.isFinite(countedValue) ? null : Math.round((countedValue - (drawer?.expectedCash ?? 0)) * 100) / 100;
  const handOverValue = handOver === "" ? countedValue ?? 0 : Number(handOver);
  const handOverInvalid = handOver !== "" && (!Number.isFinite(handOverValue) || handOverValue < 0 || handOverValue > (countedValue ?? 0) + 0.005);
  const keptValue = handOverInvalid ? 0 : Math.round(((countedValue ?? 0) - handOverValue) * 100) / 100;

  async function closeDay() {
    if (difference === null) {
      toast.error("Enter the cash you counted in the drawer (0 if there is none).");
      return;
    }
    if (handOverInvalid) {
      toast.error("The cash you hand over cannot be more than the cash you counted.");
      return;
    }
    if (difference !== 0 && !note.trim()) {
      toast.error("Write a note explaining the difference.");
      return;
    }
    const ok = await confirm({
      title: "Close my day?",
      message: keptValue > 0
        ? `You are handing PKR ${formatNumber(handOverValue)} to management and keeping PKR ${formatNumber(keptValue)} in your drawer. Your next period starts with PKR ${formatNumber(keptValue)} cash in hand. This cannot be undone.`
        : `You are handing PKR ${formatNumber(handOverValue)} to management. Your cash in hand becomes 0 and a new period starts. This cannot be undone.`,
      confirmLabel: "Close and hand over",
    });
    if (!ok) return;
    setClosing(true);
    try {
      const response = await fetch("/api/medical-store/day-closing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countedCash: counted, handedOver: handOver === "" ? counted : handOver, note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to close the day.");
        return;
      }
      const saved = body.closing as SavedClosing;
      toast.success("Day closed. Hand the cash and the slip to management.");
      setCounted("");
      setHandOver("");
      setNote("");
      await reload();
      const optional = (show: boolean, row: [string, string]) => (show ? [row] : []);
      printSlip(`Store cash handover #${saved.id}`, clinicName, [
        ["Medical store", saved.operator],
        ["From", stamp(saved.periodStart)],
        ["To", stamp(saved.closedAt)],
        ...optional(saved.openingCash > 0, ["Opening cash", money(saved.openingCash)]),
        ["Cash collected", money(saved.cashCollected)],
        ["Cash handed back", money(saved.cashRefunds)],
        ["Paid to suppliers", money(saved.supplierPaid)],
        ...optional(saved.supplierCashBack > 0, ["Cash back from suppliers", money(saved.supplierCashBack)]),
        ["Expected cash", money(saved.expectedCash)],
        ["Counted cash", money(saved.countedCash)],
        ["Difference", money(saved.difference)],
        ["Handed over", money(saved.handedOver)],
        ...optional(saved.keptCash > 0, ["Kept in drawer", money(saved.keptCash)]),
        ...optional(saved.nonCashCollected > 0, ["Card / bank (not cash)", money(saved.nonCashCollected)]),
        ...optional(Boolean(saved.note), ["Note", saved.note ?? ""]),
      ], ["Store staff signature", "Received by (management)"]);
    } catch {
      toast.error("Network error while closing the day.");
    } finally {
      setClosing(false);
    }
  }

  const lines: [string, number, string][] = drawer
    ? [
        ...((drawer.openingCash > 0 ? [["Opening cash (kept at last closing)", drawer.openingCash, "+"]] : []) as [string, number, string][]),
        ["Cash collected (sales and in-patient bills)", drawer.cashCollected, "+"],
        ["Cash handed back (returns, edited sales)", drawer.cashRefunds, "−"],
        ["Paid to suppliers in cash", drawer.supplierPaid, "−"],
        ...((drawer.supplierCashBack > 0 ? [["Cash back from suppliers (returned stock)", drawer.supplierCashBack, "+"]] : []) as [string, number, string][]),
      ]
    : [];

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow="Medical store"
        title="Day closing"
        subtitle={drawer ? `Your drawer, counting from ${stamp(drawer.since)}` : undefined}
        actions={<RefreshButton onRefresh={reload} />}
      />

      <DashboardBody>
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", lg: "repeat(4, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="Cash collected" value={<Money value={drawer?.cashCollected ?? 0} size="inherit" />} icon={faCashRegister} color={series.teal} />
          <KpiTile label="Cash handed back" value={<Money value={drawer?.cashRefunds ?? 0} size="inherit" />} icon={faRotateLeft} color={status.warning} />
          <KpiTile label="Paid to suppliers (cash)" value={<Money value={drawer?.supplierPaid ?? 0} size="inherit" />} icon={faTruck} color={series.orange} />
          <KpiTile label="Cash in hand" value={<Money value={drawer?.expectedCash ?? 0} size="inherit" />} icon={faVault} color={status.good} hint="What should be in your drawer now" />
        </Grid>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "repeat(2, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <Panel title="Close my day" icon={faVault} iconColor={status.good}>
            <Box fontSize="sm" mb="3">
              {lines.map(([label, value, sign]) => (
                <Flex key={label} justify="space-between" py="1" color={ink.secondary}>
                  <Text>{sign} {label}</Text>
                  <Text>{money(value)}</Text>
                </Flex>
              ))}
              <Flex justify="space-between" py="1.5" mt="1" borderTop={`1px solid ${ink.border}`} fontWeight="800">
                <Text>Expected cash in drawer</Text>
                <Text>{money(drawer?.expectedCash ?? 0)}</Text>
              </Flex>
              {(drawer?.nonCashCollected ?? 0) > 0 && (
                <Text fontSize="xs" color={ink.muted}>PKR {formatNumber(drawer?.nonCashCollected ?? 0)} was taken by card, bank or online. It is not in the drawer.</Text>
              )}
            </Box>

            <Text fontSize="sm" fontWeight="700" mb="1">Cash you counted</Text>
            <Input type="number" min="0" value={counted} onChange={(event) => setCounted(event.target.value)} placeholder="0" mb="2" bg="white" />
            {difference !== null && (
              <Text fontSize="sm" fontWeight="700" mb="2" color={difference === 0 ? status.good : status.critical}>
                {difference === 0 ? "Matches the expected cash." : difference > 0 ? `PKR ${formatNumber(difference)} more than expected.` : `PKR ${formatNumber(Math.abs(difference))} short.`}
              </Text>
            )}
            <Text fontSize="sm" fontWeight="700" mb="1">Cash to hand over to management</Text>
            <Input
              type="number"
              min="0"
              value={handOver}
              onChange={(event) => setHandOver(event.target.value)}
              placeholder={countedValue !== null && Number.isFinite(countedValue) ? `${formatNumber(countedValue)} (all of it)` : "all of the counted cash"}
              mb="1"
              bg="white"
            />
            <Text fontSize="xs" mb="2" color={handOverInvalid ? status.critical : ink.muted}>
              {handOverInvalid
                ? "You cannot hand over more than you counted."
                : keptValue > 0
                  ? `PKR ${formatNumber(keptValue)} stays in your drawer as cash in hand for your next shift.`
                  : "Leave empty to hand over everything. Enter less to keep change in your drawer."}
            </Text>
            <Text fontSize="sm" fontWeight="700" mb="1">Note {difference !== null && difference !== 0 ? "(required)" : "(optional)"}</Text>
            <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. reason for any difference" mb="4" bg="white" />
            <Button bg={status.good} color="white" _hover={{ bg: "#17703d" }} onClick={() => void closeDay()} disabled={closing || difference === null || handOverInvalid}>
              <FontAwesomeIcon icon={faVault} />
              &nbsp; {closing ? "Closing…" : "Close my day and hand over"}
            </Button>
          </Panel>

          <Panel title="Suppliers you paid in this period" icon={faTruck} iconColor={series.orange} bodyPadding={false}>
            {!data || data.supplierPayments.length === 0 ? (
              <Box px={{ base: "4", md: "5" }} pb="4">
                <EmptyState text={data ? "You have not paid a supplier since your last closing." : "Loading…"} />
              </Box>
            ) : (
              data.supplierPayments.map((row) => (
                <Flex key={row.id} justify="space-between" align="center" gap="3" px={{ base: "4", md: "5" }} py="2.5" borderTop={`1px solid ${ink.hairline}`}>
                  <Box minW="0">
                    <Text fontSize="sm" fontWeight="600" lineClamp={1}>{row.supplierName}</Text>
                    <Text fontSize="xs" color={ink.muted}>
                      {stamp(row.createdAt)} · {methodLabel(row.method)}
                      {row.note ? ` · ${row.note}` : ""}
                    </Text>
                  </Box>
                  <Text fontWeight="800" color={row.method === "CASH" ? ink.primary : ink.muted}>{money(row.amount)}</Text>
                </Flex>
              ))
            )}
          </Panel>
        </Grid>

        <Panel
          title="My handovers"
          icon={faClockRotateLeft}
          bodyPadding={false}
          action={
            <HStack gap="3" flexWrap="wrap">
              <SearchBox value={handoverSearch} onChange={setHandoverSearch} placeholder="Search #, date, status or amount" width={{ base: "full", md: "280px" }} />
              <TablePdfButton
                build={() => {
                  const rows = shownClosings;
                  return {
                    title: "Store day closings",
                    filter: pdfFilter(["My handovers", searchFilterLabel(handoverSearch)]),
                    summary: [
                      { label: "Closings", value: String(rows.length) },
                      { label: "Handed over", value: `PKR ${pdfMoney(rows.reduce((sum, r) => sum + r.handedOver, 0))}` },
                      { label: "Waiting for management", value: String(rows.filter((r) => r.status !== "RECEIVED").length) },
                    ],
                    sections: [{
                      columns: [pdfNum("#"), pdfCol("Closed at"), pdfNum("Expected"), pdfNum("Handed over"), pdfNum("Kept"), pdfNum("Difference"), pdfCol("Status")],
                      rows: rows.map((r) => [
                        String(r.id),
                        stamp(r.closedAt),
                        pdfMoney(r.expectedCash),
                        pdfMoney(r.handedOver),
                        r.keptCash ? pdfMoney(r.keptCash) : "",
                        pdfMoney(r.difference),
                        r.status === "RECEIVED" ? `${statusLabel(r.status)}${r.receivedAmount !== null && Math.abs(r.receivedAmount - r.handedOver) > 0.005 ? ` (PKR ${pdfMoney(r.receivedAmount)})` : ""}` : "Waiting for management",
                      ]),
                      totals: ["", "Total", pdfMoney(rows.reduce((s, r) => s + r.expectedCash, 0)), pdfMoney(rows.reduce((s, r) => s + r.handedOver, 0)), pdfMoney(rows.reduce((s, r) => s + r.keptCash, 0)), pdfMoney(rows.reduce((s, r) => s + r.difference, 0)), ""],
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
                  <Table.ColumnHeader>Closed at</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Expected</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Handed over</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Difference</Table.ColumnHeader>
                  <Table.ColumnHeader pr={{ base: "4", md: "5" }}>Status</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownClosings.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <EmptyState text={!data ? "Loading…" : data.closings.length === 0 ? "No handovers yet." : "No handover matches your search."} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  shownClosings.map((row) => (
                    <Table.Row key={row.id}>
                      <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="700">{row.id}</Table.Cell>
                      <Table.Cell>{stamp(row.closedAt)}</Table.Cell>
                      <Table.Cell textAlign="right">{money(row.expectedCash)}</Table.Cell>
                      <Table.Cell textAlign="right">
                        {money(row.handedOver)}
                        {row.keptCash > 0 && <Text fontSize="xs" color={ink.muted}>{money(row.keptCash)} kept</Text>}
                      </Table.Cell>
                      <Table.Cell textAlign="right" color={row.difference === 0 ? ink.secondary : status.critical}>{money(row.difference)}</Table.Cell>
                      <Table.Cell pr={{ base: "4", md: "5" }}>
                        <Badge bg={row.status === "RECEIVED" ? "#dcf3e4" : "#fdf1d6"} color={row.status === "RECEIVED" ? status.good : status.warning} fontWeight="800" borderRadius="full" px="2">
                          {statusLabel(row.status)}
                        </Badge>
                        {row.status === "RECEIVED" && row.receivedAmount !== null && Math.abs(row.receivedAmount - row.handedOver) > 0.005 && (
                          <Text fontSize="xs" color={status.critical}>Management received {money(row.receivedAmount)}</Text>
                        )}
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>

        {data && data.legacy.length > 0 && (
          <Panel title="Earlier day closings (before handing cash to management)" icon={faClockRotateLeft} bodyPadding={false}>
            <Box overflowX="auto">
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row bg="#fafcfb">
                    <Table.ColumnHeader pl={{ base: "4", md: "5" }}>Date</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">Should be</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">Counted</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">Difference</Table.ColumnHeader>
                    <Table.ColumnHeader>Note</Table.ColumnHeader>
                    <Table.ColumnHeader pr={{ base: "4", md: "5" }}>By</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data.legacy.map((row) => (
                    <Table.Row key={row.closingDate}>
                      <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="700">{formatDate(row.closingDate)}</Table.Cell>
                      <Table.Cell textAlign="right">{money(row.expectedCash)}</Table.Cell>
                      <Table.Cell textAlign="right">{money(row.countedCash)}</Table.Cell>
                      <Table.Cell textAlign="right" color={Math.abs(row.difference) < 0.005 ? ink.secondary : status.critical}>{money(row.difference)}</Table.Cell>
                      <Table.Cell fontSize="xs" color={ink.muted}>{row.note ?? "—"}</Table.Cell>
                      <Table.Cell pr={{ base: "4", md: "5" }} fontSize="xs">{row.closedBy}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Box>
          </Panel>
        )}
      </DashboardBody>
      {confirmDialog}
    </Box>
  );
}
