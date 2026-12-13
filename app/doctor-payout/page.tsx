"use client";

import { useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Grid, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClockRotateLeft, faHandHoldingDollar, faPrint, faUserDoctor, faVault, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { useConfirm } from "../confirm-dialog";
import { usePolling } from "../use-polling";
import { printDoctorStatement } from "../doctor-statement-slip";
import type { DoctorStatement } from "../../lib/doctor-statement";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, formatNumber, ink, money, series, status } from "../dashboard-ui";

// The front desk's doctor payouts and end-of-duty closing. What a doctor is owed comes from the same figures as
// management's Payouts page; the operator sees only collected / paid / due. The cash drawer is the operator's own
// (lib/operator-drawer.ts): the cash kept at their last closing, plus cash taken, minus cash handed back and paid to
// doctors since then. At closing the operator may keep some cash as change; it carries into the next period.

type DoctorRow = { id: number; name: string; specialization: string; totalCollected: number; paidToDate: number; balanceDue: number };
type Drawer = { since: string; openingCash: number; cashCollected: number; cashRefunds: number; doctorPayouts: number; nonCashCollected: number; expectedCash: number };
type PayoutRow = { id: number; doctor: string; amount: number; at: string; note: string | null };
type ClosingRow = { id: number; closedAt: string; expectedCash: number; countedCash: number; handedOver: number; keptCash: number; difference: number; status: string; receivedAt: string | null };
type PageData = { doctors: DoctorRow[]; drawer: Drawer; payouts: PayoutRow[]; closings: ClosingRow[] };
type SavedClosing = { id: number; operator: string; periodStart: string; closedAt: string; openingCash: number; cashCollected: number; cashRefunds: number; doctorPayouts: number; nonCashCollected: number; expectedCash: number; countedCash: number; handedOver: number; keptCash: number; difference: number; note: string | null };
type HospitalSettings = { name: string };

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB")} ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

// 80mm thermal slip in a pop-up, like the other receipts.
function printSlip(title: string, clinicName: string, rows: [string, string][], footer: string[]) {
  const printWindow = window.open("", "payout-slip", "width=420,height=700");
  if (!printWindow) {
    toast.error("Allow pop-ups to print the slip.");
    return;
  }
  printWindow.addEventListener("load", () => {
    printWindow.focus();
    printWindow.print();
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  }, { once: true });
  printWindow.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
    body { font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.35; padding: 4mm; }
    .center { text-align: center; } .clinic { font-weight: 800; font-size: 12pt; } .title { font-weight: 700; margin: 2mm 0; letter-spacing: 0.04em; }
    .row { display: flex; justify-content: space-between; gap: 4mm; padding: 0.6mm 0; } .row b { text-align: right; }
    .rule { border-top: 1px dashed #000; margin: 2.5mm 0; } .sign { margin-top: 9mm; border-top: 1px solid #000; padding-top: 1mm; font-size: 9pt; }
  </style></head><body>
    <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
    <div class="center title">${escapeHtml(title.toUpperCase())}</div>
    <div class="rule"></div>
    ${rows.map(([label, value]) => `<div class="row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join("")}
    <div class="rule"></div>
    ${footer.map((line) => `<div class="sign">${escapeHtml(line)}</div>`).join("")}
  </body></html>`);
  printWindow.document.close();
}

export default function DoctorPayoutPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [hospital, setHospital] = useState<HospitalSettings | null>(null);
  const [payDoctor, setPayDoctor] = useState<DoctorRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [counted, setCounted] = useState("");
  // Empty means "hand over everything counted"; a smaller amount leaves the rest in the drawer for the next shift.
  const [handOver, setHandOver] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [closing, setClosing] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  async function load() {
    const response = await fetch("/api/operator/doctor-payout");
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load the doctor payouts.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }

  // For callers that must not fail because a refresh did (the payout is already saved by then).
  const reload = () => load().catch(() => undefined);

  // The drawer changes as other tabs take payments, so keep it fresh (paused while the tab is hidden).
  usePolling(load, 60000);

  useEffect(() => {
    void fetch("/api/hospital-settings").then(async (response) => {
      if (response.ok) setHospital((await response.json()).settings);
    });
  }, []);

  const clinicName = hospital?.name || "Al Qamar General Hospital";
  const drawer = data?.drawer;
  const cashInHand = Math.max(0, drawer?.expectedCash ?? 0);

  function openPay(doctor: DoctorRow) {
    setPayDoctor(doctor);
    // The most the operator may pay: what is owed, and what is in the drawer.
    setPayAmount(String(Math.min(doctor.balanceDue, cashInHand)));
    setPayNote("");
  }

  async function savePayout() {
    if (!payDoctor) return;
    setSaving(true);
    try {
      const response = await fetch("/api/operator/doctor-payout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ doctorId: payDoctor.id, amount: payAmount, note: payNote }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to record the payout.");
        return;
      }
      const payout = body.payout as { doctor: string; specialization: string; amount: number; at: string; balanceAfter: number; by: string };
      toast.success(`PKR ${formatNumber(payout.amount)} paid to ${payout.doctor}.`);
      setPayDoctor(null);
      await reload();
      // The slip lists what this payment settles: the earnings since the doctor's previous payout.
      const statement = body.statement as DoctorStatement | null;
      if (statement) {
        printDoctorStatement(clinicName, statement, { amount: payout.amount, balanceAfter: payout.balanceAfter, at: payout.at, by: payout.by });
      } else {
        printSlip("Doctor payment", clinicName, [
          ["Doctor", payout.doctor],
          ["Paid", money(payout.amount)],
          ["Balance left", money(payout.balanceAfter)],
          ["Date / time", stamp(payout.at)],
          ["Paid by", payout.by],
        ], ["Doctor's signature"]);
      }
    } catch {
      toast.error("Network error while recording the payout.");
    } finally {
      setSaving(false);
    }
  }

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
    if (difference !== 0 && !closeNote.trim()) {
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
      const response = await fetch("/api/operator/day-close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countedCash: counted, handedOver: handOver === "" ? counted : handOver, note: closeNote }),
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
      setCloseNote("");
      await reload();
      printSlip(`Cash handover #${saved.id}`, clinicName, [
        ["Operator", saved.operator],
        ["From", stamp(saved.periodStart)],
        ["To", stamp(saved.closedAt)],
        ...(saved.openingCash > 0 ? ([["Opening cash", money(saved.openingCash)]] as [string, string][]) : []),
        ["Cash collected", money(saved.cashCollected)],
        ["Cash handed back", money(saved.cashRefunds)],
        ["Paid to doctors", money(saved.doctorPayouts)],
        ["Expected cash", money(saved.expectedCash)],
        ["Counted cash", money(saved.countedCash)],
        ["Difference", money(saved.difference)],
        ["Handed over", money(saved.handedOver)],
        ...(saved.keptCash > 0 ? ([["Kept in drawer", money(saved.keptCash)]] as [string, string][]) : []),
        ...(saved.nonCashCollected > 0 ? ([["Card / bank (not cash)", money(saved.nonCashCollected)]] as [string, string][]) : []),
        ...(saved.note ? ([["Note", saved.note]] as [string, string][]) : []),
      ], ["Operator's signature", "Received by (management)"]);
    } catch {
      toast.error("Network error while closing the day.");
    } finally {
      setClosing(false);
    }
  }

  const payValue = Number(payAmount);
  const payInvalid = !payDoctor || !Number.isFinite(payValue) || payValue <= 0 || payValue > payDoctor.balanceDue + 0.005 || payValue > cashInHand + 0.005;

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow="Front desk"
        title="Doctor payout & day close"
        subtitle={drawer ? `Counting from ${stamp(drawer.since)}` : undefined}
        actions={<RefreshButton onRefresh={reload} />}
      />

      <DashboardBody>
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(4, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="Cash collected" value={<Money value={drawer?.cashCollected ?? 0} size="inherit" />} icon={faVault} color={series.teal} />
          <KpiTile label="Cash handed back" value={<Money value={drawer?.cashRefunds ?? 0} size="inherit" />} icon={faClockRotateLeft} color={status.warning} />
          <KpiTile label="Paid to doctors" value={<Money value={drawer?.doctorPayouts ?? 0} size="inherit" />} icon={faUserDoctor} color={series.violet} />
          <KpiTile
            label="Cash in hand"
            value={<Money value={drawer?.expectedCash ?? 0} size="inherit" />}
            icon={faHandHoldingDollar}
            color={status.good}
            hint={(drawer?.openingCash ?? 0) > 0 ? `Includes PKR ${formatNumber(drawer?.openingCash ?? 0)} kept from your last closing` : undefined}
          />
        </Grid>

        <Panel title="Doctors" icon={faUserDoctor} iconColor={series.violet} bodyPadding={false}>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader pl={{ base: "4", md: "5" }}>Doctor</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Total collected</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Paid to date</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Balance due</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right" pr={{ base: "4", md: "5" }}>Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {!data || data.doctors.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={5}>
                      <EmptyState text={data ? "No doctor has earnings yet." : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  data.doctors.map((doctor) => (
                    <Table.Row key={doctor.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell pl={{ base: "4", md: "5" }}>
                        <Text fontWeight="700" fontSize="sm">{doctor.name}</Text>
                        <Text fontSize="xs" color={ink.muted}>{doctor.specialization}</Text>
                      </Table.Cell>
                      <Table.Cell textAlign="right">{money(doctor.totalCollected)}</Table.Cell>
                      <Table.Cell textAlign="right">{money(doctor.paidToDate)}</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800" color={doctor.balanceDue > 0.005 ? status.warning : ink.secondary}>{money(doctor.balanceDue)}</Table.Cell>
                      <Table.Cell textAlign="right" pr={{ base: "4", md: "5" }}>
                        <Button
                          size="xs"
                          bg={series.teal}
                          color="white"
                          _hover={{ bg: "#0c7568" }}
                          disabled={doctor.balanceDue <= 0.005 || cashInHand <= 0.005}
                          title={doctor.balanceDue <= 0.005 ? "Nothing is owed to this doctor." : cashInHand <= 0.005 ? "There is no cash in your drawer." : "Pay this doctor"}
                          onClick={() => openPay(doctor)}
                        >
                          Pay
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>

        <Grid templateColumns={{ base: "minmax(0, 1fr)", xl: "repeat(2, minmax(0, 1fr))" }} gap={{ base: "4", md: "5" }}>
          <Panel title="Close my day" subtitle="End of duty: count the drawer and hand the cash to management. You may keep some as change for your next shift." icon={faVault} iconColor={status.good}>
            <Box fontSize="sm" mb="3">
              {[
                ...((drawer?.openingCash ?? 0) > 0 ? [["Opening cash (kept at last closing)", drawer?.openingCash ?? 0, "+"]] : []),
                ["Cash collected", drawer?.cashCollected ?? 0, "+"],
                ["Cash handed back", drawer?.cashRefunds ?? 0, "−"],
                ["Paid to doctors", drawer?.doctorPayouts ?? 0, "−"],
              ].map(([label, value, sign]) => (
                <Flex key={String(label)} justify="space-between" py="1" color={ink.secondary}>
                  <Text>{sign} {label}</Text>
                  <Text>{money(Number(value))}</Text>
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
            <Input value={closeNote} onChange={(event) => setCloseNote(event.target.value)} placeholder="e.g. reason for any difference" mb="4" bg="white" />
            <Button bg={status.good} color="white" _hover={{ bg: "#17703d" }} onClick={() => void closeDay()} disabled={closing || difference === null || handOverInvalid}>
              <FontAwesomeIcon icon={faVault} />
              &nbsp; {closing ? "Closing…" : "Close my day and hand over"}
            </Button>
          </Panel>

          <Panel title="Paid to doctors in this period" icon={faHandHoldingDollar} iconColor={series.violet} bodyPadding={false}>
            {!data || data.payouts.length === 0 ? (
              <Box px={{ base: "4", md: "5" }} pb="4">
                <EmptyState text={data ? "You have not paid a doctor since your last closing." : "Loading…"} />
              </Box>
            ) : (
              data.payouts.map((row) => (
                <Flex key={row.id} justify="space-between" align="center" gap="3" px={{ base: "4", md: "5" }} py="2.5" borderTop={`1px solid ${ink.hairline}`}>
                  <Box minW="0">
                    <Text fontSize="sm" fontWeight="600" lineClamp={1}>{row.doctor}</Text>
                    <Text fontSize="xs" color={ink.muted}>{stamp(row.at)}</Text>
                  </Box>
                  <Text fontWeight="800">{money(row.amount)}</Text>
                </Flex>
              ))
            )}
          </Panel>
        </Grid>

        <Panel title="My handovers" subtitle="Pending means management has not yet confirmed receiving the cash." icon={faClockRotateLeft} bodyPadding={false}>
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
                {!data || data.closings.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <EmptyState text={data ? "No handovers yet." : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  data.closings.map((row) => (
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
                          {row.status === "RECEIVED" ? "Received" : "Pending"}
                        </Badge>
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>
      </DashboardBody>

      {payDoctor && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faHandHoldingDollar} />
                <Heading size="sm">Pay {payDoctor.name}</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setPayDoctor(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Flex justify="space-between" fontSize="sm" mb="1"><Text color={ink.secondary}>Balance due</Text><Text fontWeight="800">{money(payDoctor.balanceDue)}</Text></Flex>
              <Flex justify="space-between" fontSize="sm" mb="4"><Text color={ink.secondary}>Cash in your drawer</Text><Text fontWeight="800">{money(cashInHand)}</Text></Flex>
              <Text fontSize="sm" fontWeight="700" mb="1">Amount to pay (cash)</Text>
              <Input type="number" min="0" value={payAmount} onChange={(event) => setPayAmount(event.target.value)} mb="1" />
              {payDoctor && Number.isFinite(payValue) && (payValue > payDoctor.balanceDue + 0.005 || payValue > cashInHand + 0.005) && (
                <Text fontSize="xs" color={status.critical} mb="2">You cannot pay more than the balance due or the cash you hold.</Text>
              )}
              <Text fontSize="sm" fontWeight="700" mt="2" mb="1">Note (optional)</Text>
              <Input value={payNote} onChange={(event) => setPayNote(event.target.value)} placeholder="e.g. leaving for the day" />
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setPayDoctor(null)}>Cancel</Button>
              <Button bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} disabled={saving || payInvalid} onClick={() => void savePayout()}>
                <FontAwesomeIcon icon={faPrint} />
                &nbsp; {saving ? "Saving…" : "Pay and print slip"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
      {confirmDialog}
    </Box>
  );
}
