"use client";

import { useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Grid, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCashRegister, faClockRotateLeft, faPrint, faRotateLeft, faTruck, faVault } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../../refresh-button";
import { useConfirm } from "../../confirm-dialog";
import { usePolling } from "../../use-polling";
import { printHandoverSlip, type HandoverSlipData } from "../../cash-slip";
import { ReceivedCell } from "../../handover-received-cell";
import { formatDate } from "../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../table-pdf";
import { SearchBox, matchesSearch, searchFilterLabel } from "../../search-box";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, formatNumber, ink, money, series, status } from "../../dashboard-ui";

// The store counter's end of duty, the same as the front desk's: the cash in this login's drawer since their last
// closing (lib/store-drawer.ts) is handed to the Store Admin (management while there is none), who confirms it on the Cash received page. Some cash may
// be kept as change; it becomes the opening cash of the next period. The hand-over can't exceed the cash in hand.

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
// Every figure of the handover slip comes with the row, so "Print slip" can print it again.
type Receiver = "STORE_ADMIN" | "MANAGEMENT";
type ClosingRow = HandoverSlipData & { countedCash: number; difference: number; status: string; receivedAt: string | null; receivedAmount: number | null };
type LegacyClosing = { closingDate: string; expectedCash: number; countedCash: number; difference: number; note: string | null; closedBy: string };
type PageData = { drawer: Drawer; handoverTo: Receiver; supplierPayments: SupplierPaymentRow[]; closings: ClosingRow[]; legacy: LegacyClosing[] };
type SavedClosing = Drawer & { id: number; handoverTo: Receiver; operator: string; periodStart: string; closedAt: string; countedCash: number; handedOver: number; keptCash: number; difference: number; note: string | null };

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};
// CANCELLED: the receiver cancelled the handover and the cash came back into this drawer.
const receiverName = (to?: Receiver) => (to === "STORE_ADMIN" ? "the store admin" : "management");
const statusLabel = (status: string, to?: Receiver) => (status === "RECEIVED" ? "Received" : status === "CANCELLED" ? "Cancelled (cash back in drawer)" : `Waiting for ${receiverName(to)}`);
const methodLabel = (method: string) => (method === "CASH" ? "Cash · from drawer" : method.replaceAll("_", " ").toLowerCase());

export default function StoreDayClosingPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [clinicName, setClinicName] = useState("Al Qamar General Hospital");
  // Empty means "hand over all the cash in hand"; a smaller amount leaves the rest in the drawer for the next shift.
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
  const receiver = receiverName(data?.handoverTo);
  // "My handovers" search: handover #, date/time, status, or an amount (typed with or without commas).
  const shownClosings = (data?.closings ?? []).filter((r) =>
    matchesSearch(handoverSearch, [
      r.id,
      `#${r.id}`,
      stamp(r.closedAt),
      statusLabel(r.status, r.handoverTo),
      ...[r.expectedCash, r.handedOver, r.keptCash, r.difference, r.receivedAmount].flatMap((v) => (v === null ? [] : [String(v), formatNumber(v)])),
    ])
  );
  // The hand-over may not be more than the cash in hand; the server checks the same against its own figure.
  const cashInHand = Math.max(0, drawer?.expectedCash ?? 0);
  const handOverValue = handOver === "" ? cashInHand : Number(handOver);
  const handOverTooMuch = Number.isFinite(handOverValue) && handOverValue > cashInHand + 0.005;
  const handOverInvalid = !Number.isFinite(handOverValue) || handOverValue < 0 || handOverTooMuch;
  const keptValue = handOverInvalid ? 0 : Math.round((cashInHand - handOverValue) * 100) / 100;

  async function closeDay() {
    if (!drawer) return;
    if (handOverInvalid) {
      toast.error(handOverTooMuch ? `You cannot hand over more than the PKR ${formatNumber(cashInHand)} cash in your hand.` : "Enter the cash you are handing over (0 if none).");
      return;
    }
    const ok = await confirm({
      title: "Close my day?",
      message: keptValue > 0
        ? `You are handing PKR ${formatNumber(handOverValue)} to ${receiver} and keeping PKR ${formatNumber(keptValue)} in your drawer. Your next period starts with PKR ${formatNumber(keptValue)} cash in hand. This cannot be undone.`
        : `You are handing PKR ${formatNumber(handOverValue)} to ${receiver}. Your cash in hand becomes 0 and a new period starts. This cannot be undone.`,
      confirmLabel: "Close and hand over",
    });
    if (!ok) return;
    setClosing(true);
    try {
      const response = await fetch("/api/medical-store/day-closing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Send the figure the store staff confirmed: if the drawer changed meanwhile, the server refuses rather than hand over a different amount.
        body: JSON.stringify({ handedOver: handOverValue, note }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to close the day.");
        return;
      }
      const saved = body.closing as SavedClosing;
      toast.success(`Day closed. Hand the cash and the slip to ${receiverName(saved.handoverTo)}.`);
      setHandOver("");
      setNote("");
      await reload();
      printHandoverSlip(clinicName, "STORE", saved);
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
                <Text>Cash in hand</Text>
                <Text>{money(drawer?.expectedCash ?? 0)}</Text>
              </Flex>
              {(drawer?.nonCashCollected ?? 0) > 0 && (
                <Text fontSize="xs" color={ink.muted}>PKR {formatNumber(drawer?.nonCashCollected ?? 0)} was taken by card, bank or online. It is not in the drawer.</Text>
              )}
              {(drawer?.expectedCash ?? 0) < 0 && (
                <Text fontSize="xs" color={status.critical}>More cash went out than came in. The shortfall is recorded with this closing.</Text>
              )}
            </Box>

            <Text fontSize="sm" fontWeight="700" mb="1">Cash to hand over to {receiver}</Text>
            <Input
              type="number"
              min="0"
              max={cashInHand}
              value={handOver}
              onChange={(event) => setHandOver(event.target.value)}
              placeholder={`${formatNumber(cashInHand)} (all of it)`}
              mb="1"
              bg="white"
              borderColor={handOverInvalid ? status.critical : undefined}
            />
            <Text fontSize="xs" mb="2" color={handOverInvalid ? status.critical : ink.muted}>
              {handOverTooMuch
                ? `You cannot hand over more than the PKR ${formatNumber(cashInHand)} cash in your hand.`
                : handOverInvalid
                  ? "Enter the cash you are handing over (0 if none)."
                  : keptValue > 0
                    ? `PKR ${formatNumber(keptValue)} stays in your drawer as cash in hand for your next shift.`
                    : "Leave empty to hand over everything. Enter less to keep change in your drawer."}
            </Text>
            <Text fontSize="sm" fontWeight="700" mb="1">Note (optional)</Text>
            <Input value={note} onChange={(event) => setNote(event.target.value)} placeholder={`e.g. anything ${receiver} should know`} mb="4" bg="white" />
            <Button bg={status.good} color="white" _hover={{ bg: "#17703d" }} onClick={() => void closeDay()} disabled={closing || !drawer || handOverInvalid}>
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
                      // A cancelled handover's cash came back into the drawer, so it is not added up.
                      { label: "Handed over", value: `PKR ${pdfMoney(rows.filter((r) => r.status !== "CANCELLED").reduce((sum, r) => sum + r.handedOver, 0))}` },
                      { label: `Waiting for ${receiver}`, value: String(rows.filter((r) => r.status === "PENDING").length) },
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
                        r.status === "RECEIVED" ? `${statusLabel(r.status, r.handoverTo)}${r.receivedAmount !== null && Math.abs(r.receivedAmount - r.handedOver) > 0.005 ? ` (PKR ${pdfMoney(r.receivedAmount)})` : ""}` : statusLabel(r.status, r.handoverTo),
                      ]),
                      totals: ["", "Total", pdfMoney(rows.reduce((s, r) => s + r.expectedCash, 0)), pdfMoney(rows.filter((r) => r.status !== "CANCELLED").reduce((s, r) => s + r.handedOver, 0)), pdfMoney(rows.reduce((s, r) => s + r.keptCash, 0)), pdfMoney(rows.reduce((s, r) => s + r.difference, 0)), ""],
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
                  <Table.ColumnHeader textAlign="right">Received</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right" pr={{ base: "4", md: "5" }}>Slip</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownClosings.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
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
                      <Table.Cell textAlign="right">
                        <ReceivedCell row={row} />
                      </Table.Cell>
                      <Table.Cell>
                        <Badge
                          bg={row.status === "RECEIVED" ? "#dcf3e4" : row.status === "CANCELLED" ? "#fdecef" : "#fdf1d6"}
                          color={row.status === "RECEIVED" ? status.good : row.status === "CANCELLED" ? status.critical : status.warning}
                          fontWeight="800"
                          borderRadius="full"
                          px="2"
                        >
                          {statusLabel(row.status, row.handoverTo)}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right" pr={{ base: "4", md: "5" }}>
                        {/* A lost slip can be printed again, with what the receiver did. */}
                        <Button size="xs" variant="outline" borderColor="#c8dad5" onClick={() => printHandoverSlip(clinicName, "STORE", row, true)}>
                          <FontAwesomeIcon icon={faPrint} />
                          &nbsp;Print slip
                        </Button>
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
