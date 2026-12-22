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
import { printHandoverSlip, printSlip, type HandoverSlipData } from "../cash-slip";
import { ReceivedCell } from "../handover-received-cell";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, formatNumber, ink, money, series, status } from "../dashboard-ui";

// The front desk's doctor payouts and end-of-duty closing. What a doctor is owed comes from the same figures as
// management's Payouts page; the operator sees only collected / paid / due. The cash drawer is the operator's own
// (lib/operator-drawer.ts): the cash kept at their last closing, plus cash taken, minus cash handed back and paid to
// doctors since then. At closing the operator may keep some cash as change; it carries into the next period.

type DoctorRow = { id: number; name: string; specialization: string; totalCollected: number; paidToDate: number; balanceDue: number };
type Drawer = { since: string; openingCash: number; cashCollected: number; cashRefunds: number; doctorPayouts: number; nonCashCollected: number; expectedCash: number };
type PayoutRow = { id: number; doctor: string; amount: number; at: string; note: string | null };
// Every figure of the handover slip comes with the row, so "Print slip" can print it again.
type ClosingRow = HandoverSlipData & { countedCash: number; difference: number; status: string; receivedAt: string | null; receivedAmount: number | null };
type PageData = { doctors: DoctorRow[]; drawer: Drawer; payouts: PayoutRow[]; closings: ClosingRow[] };
type SavedClosing = { id: number; operator: string; periodStart: string; closedAt: string; openingCash: number; cashCollected: number; cashRefunds: number; doctorPayouts: number; nonCashCollected: number; expectedCash: number; countedCash: number; handedOver: number; keptCash: number; difference: number; note: string | null };
type HospitalSettings = { name: string };

const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};
export default function DoctorPayoutPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [hospital, setHospital] = useState<HospitalSettings | null>(null);
  const [payDoctor, setPayDoctor] = useState<DoctorRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payNote, setPayNote] = useState("");
  const [saving, setSaving] = useState(false);
  // Empty means "hand over all the cash in hand"; a smaller amount leaves the rest in the drawer for the next shift.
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

  // The hand-over may not be more than the cash in hand; the server checks the same against its own figure.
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
        // Send the figure the operator confirmed: if the drawer changed meanwhile, the server refuses rather than hand over a different amount.
        body: JSON.stringify({ handedOver: handOverValue, note: closeNote }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to close the day.");
        return;
      }
      const saved = body.closing as SavedClosing;
      toast.success("Day closed. Hand the cash and the slip to management.");
      setHandOver("");
      setCloseNote("");
      await reload();
      printHandoverSlip(clinicName, "FRONT_DESK", saved);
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
          <Panel title="Close my day" icon={faVault} iconColor={status.good}>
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

            <Text fontSize="sm" fontWeight="700" mb="1">Cash to hand over to management</Text>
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
            <Input value={closeNote} onChange={(event) => setCloseNote(event.target.value)} placeholder="e.g. anything management should know" mb="4" bg="white" />
            <Button bg={status.good} color="white" _hover={{ bg: "#17703d" }} onClick={() => void closeDay()} disabled={closing || !drawer || handOverInvalid}>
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

        <Panel title="My handovers" icon={faClockRotateLeft} bodyPadding={false}>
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
                {!data || data.closings.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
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
                      <Table.Cell textAlign="right">
                        <ReceivedCell row={row} />
                      </Table.Cell>
                      <Table.Cell>
                        {/* Cancelled: management cancelled it and the cash came back into this drawer. */}
                        <Badge
                          bg={row.status === "RECEIVED" ? "#dcf3e4" : row.status === "CANCELLED" ? "#fdecef" : "#fdf1d6"}
                          color={row.status === "RECEIVED" ? status.good : row.status === "CANCELLED" ? status.critical : status.warning}
                          fontWeight="800"
                          borderRadius="full"
                          px="2"
                        >
                          {row.status === "RECEIVED" ? "Received" : row.status === "CANCELLED" ? "Cancelled (cash back in drawer)" : "Pending"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right" pr={{ base: "4", md: "5" }}>
                        {/* A lost slip can be printed again, with what management received. */}
                        <Button size="xs" variant="outline" borderColor="#c8dad5" onClick={() => printHandoverSlip(clinicName, "FRONT_DESK", row, true)}>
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
