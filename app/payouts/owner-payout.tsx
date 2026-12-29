"use client";

import { useState } from "react";
import { Box, Button, Flex, Grid, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCrown, faWallet } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { StatCard } from "../stat-card";
import { useConfirm } from "../confirm-dialog";
import { usePolling } from "../use-polling";
import { splitPayout, toPaisa, type PayoutShare } from "../../lib/fixed-assets";

// The admin wallet and "Pay to Owner" on the Payouts page. The wallet is the cash management holds: cash confirmed on
// the Cash received page, less what has been paid to the owner. A payout is divided among the shareholders by what
// each holds in the fixed assets (see lib/fixed-assets.ts). It is not an expense.

type Wallet = { received: number; counterNet?: number; paidToOwner: number; inventoryNet: number; expensesPaid?: number; givenToStore?: number; balance: number };
type Holder = { id: number; name: string; value: number; percent: number };
type OwnerPayoutRow = { id: number; amount: number; note: string | null; createdAt: string; by: string; split: PayoutShare[] };
type PageData = { wallet: Wallet; shareholders: Holder[]; payouts: OwnerPayoutRow[] };

const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const percent = (value: number) => `${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}%`;
const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};

function SplitList({ split }: { split: PayoutShare[] }) {
  return (
    <Box border="1px solid #e2e9e6" borderRadius="10px" overflow="hidden">
      {split.map((row) => (
        <Flex key={row.shareholderId} justify="space-between" gap="3" px="3" py="2" fontSize="sm" borderBottom="1px solid #edf2f0" bg="white">
          <Text fontWeight="600" color="#3e5e58">{row.name} <Text as="span" color="#77908b" fontWeight="500">({percent(row.percent)})</Text></Text>
          <Text fontWeight="800" color="#123d3b" whiteSpace="nowrap">{money(row.amount)}</Text>
        </Flex>
      ))}
    </Box>
  );
}

export function OwnerPayoutSection() {
  const [data, setData] = useState<PageData | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastPayout, setLastPayout] = useState<{ amount: number; split: PayoutShare[] } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function load() {
    const response = await fetch("/api/owner-payouts");
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load the admin wallet.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }
  usePolling(load, 60000);

  const wallet = data?.wallet;
  const holders = data?.shareholders ?? [];
  const value = Number(amount);
  const valueOk = amount !== "" && Number.isFinite(value) && value > 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
  const overWallet = valueOk && wallet ? toPaisa(value) > toPaisa(wallet.balance) : false;
  // The same division the server makes, so what is shown here is what gets saved.
  const holderPaisa = holders.map((holder) => ({ id: holder.id, name: holder.name, paisa: toPaisa(holder.value) }));
  const split = valueOk ? splitPayout(toPaisa(value), holderPaisa, holderPaisa.reduce((sum, holder) => sum + holder.paisa, 0)) : [];

  async function pay() {
    const ok = await confirm({
      title: "Pay to Owner?",
      message: (
        <Box>
          <Text fontSize="sm" color="#3e5e58" lineHeight="1.6" mb="3">
            {money(value)} will be taken from the admin wallet and paid to the owner.
            {split.length > 0 ? " Give each shareholder:" : " No shareholder shares are recorded, so there is no split to show."}
          </Text>
          {split.length > 0 && <SplitList split={split} />}
        </Box>
      ),
      confirmLabel: "Pay to owner",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const response = await fetch("/api/owner-payouts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: value, note }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to pay the owner.");
        return;
      }
      toast.success(`${money(body.payout.amount)} paid to the owner.`);
      setLastPayout({ amount: body.payout.amount, split: body.payout.split });
      setAmount("");
      setNote("");
      await load().catch(() => undefined);
    } catch {
      toast.error("Network error while paying the owner.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Box mb="6">
      <Grid templateColumns={{ base: "1fr", md: "repeat(2, minmax(0, 1fr))", xl: "repeat(4, minmax(0, 1fr))" }} gap="4" mb="4">
        <StatCard label="Admin wallet" value={wallet ? money(wallet.balance) : "…"} icon={faWallet} color="#1f8a4c" footnote={wallet ? `Received ${money(wallet.received)}${wallet.counterNet ? ` · own counter cash ${money(wallet.counterNet)}` : ""} · paid to owner ${money(wallet.paidToOwner)}${wallet.inventoryNet !== 0 ? ` · inventory ${money(wallet.inventoryNet)}` : ""}${wallet.expensesPaid ? ` · expenses ${money(wallet.expensesPaid)}` : ""}${wallet.givenToStore ? ` · ${wallet.givenToStore > 0 ? "given to" : "from"} medical store ${money(Math.abs(wallet.givenToStore))}` : ""}` : undefined} />
      </Grid>

      <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
        <Box p="20px" borderBottom="1px solid #edf2f0">
          <HStack gap="3" mb="4">
            <Flex w="34px" h="34px" bg="#123d3b" color="#d6e66c" borderRadius="8px" align="center" justify="center">
              <FontAwesomeIcon icon={faCrown} />
            </Flex>
            <Box>
              <Heading size="sm">Pay to Owner</Heading>
              <Text fontSize="xs" color="#77908b">Taken from the admin wallet and divided among the shareholders by their share.</Text>
            </Box>
          </HStack>

          <Grid templateColumns={{ base: "1fr", lg: "minmax(0, 1fr) minmax(0, 1fr)" }} gap="6">
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="1">Amount (PKR)</Text>
              <Input type="number" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0" mb="1" />
              <Text fontSize="xs" color={overWallet ? "#c0392b" : "#77908b"} mb="3">
                {overWallet ? `The admin wallet has only ${money(wallet?.balance ?? 0)}.` : wallet ? `Available in the admin wallet: ${money(wallet.balance)}` : ""}
              </Text>
              <Text fontSize="sm" fontWeight="700" mb="1">Note (optional)</Text>
              <Input value={note} maxLength={255} onChange={(event) => setNote(event.target.value)} placeholder="e.g. profit share for December" mb="4" />
              <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} disabled={saving || !valueOk || overWallet || !data} onClick={() => void pay()}>
                <FontAwesomeIcon icon={faCrown} />
                &nbsp; {saving ? "Paying…" : "Pay to owner"}
              </Button>
            </Box>
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="1">How this is divided</Text>
              {holders.length === 0 ? (
                <Text fontSize="sm" color="#77908b">Add shareholders and assets on the Fixed assets page to see each shareholder&apos;s share of a payout.</Text>
              ) : valueOk ? (
                <SplitList split={split} />
              ) : (
                <Box border="1px solid #e2e9e6" borderRadius="10px" overflow="hidden">
                  {holders.map((holder) => (
                    <Flex key={holder.id} justify="space-between" px="3" py="2" fontSize="sm" borderBottom="1px solid #edf2f0">
                      <Text fontWeight="600" color="#3e5e58">{holder.name}</Text>
                      <Text fontWeight="800" color="#123d3b">{percent(holder.percent)}</Text>
                    </Flex>
                  ))}
                </Box>
              )}
            </Box>
          </Grid>

          {lastPayout && (
            <Box mt="5" bg="#eef8f1" border="1px solid #cfe8d8" borderRadius="12px" p="4">
              <Flex justify="space-between" align="center" mb="2" gap="3">
                <Text fontWeight="800" color="#1f6a3d">Paid {money(lastPayout.amount)} to the owner.{lastPayout.split.length > 0 ? " Give each shareholder:" : ""}</Text>
                <Button size="xs" variant="ghost" onClick={() => setLastPayout(null)}>Dismiss</Button>
              </Flex>
              {lastPayout.split.length > 0 && <SplitList split={lastPayout.split} />}
            </Box>
          )}
        </Box>

        <Box overflowX="auto">
          <Table.Root size="sm">
            <Table.Header>
              <Table.Row bg="#fafcfb">
                <Table.ColumnHeader pl="20px">Date</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">Paid to owner</Table.ColumnHeader>
                <Table.ColumnHeader>Divided as</Table.ColumnHeader>
                <Table.ColumnHeader pr="20px">Note / by</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {!data || data.payouts.length === 0 ? (
                <Table.Row>
                  <Table.Cell colSpan={4}>
                    <Text py="6" textAlign="center" fontSize="sm" color="#77908b">{data ? "Nothing has been paid to the owner yet." : "Loading…"}</Text>
                  </Table.Cell>
                </Table.Row>
              ) : (
                data.payouts.map((row) => (
                  <Table.Row key={row.id} verticalAlign="top">
                    <Table.Cell pl="20px" whiteSpace="nowrap">{stamp(row.createdAt)}</Table.Cell>
                    <Table.Cell textAlign="right" fontWeight="800" whiteSpace="nowrap">{money(row.amount)}</Table.Cell>
                    <Table.Cell fontSize="xs">
                      {row.split.length === 0 ? <Text color="#77908b">No shareholder shares recorded</Text> : row.split.map((part) => (
                        <Text key={part.shareholderId} whiteSpace="nowrap">{part.name} ({percent(part.percent)}): <b>{money(part.amount)}</b></Text>
                      ))}
                    </Table.Cell>
                    <Table.Cell pr="20px" fontSize="xs" color="#4b6862">
                      {row.note && <Text>{row.note}</Text>}
                      <Text color="#77908b">{row.by}</Text>
                    </Table.Cell>
                  </Table.Row>
                ))
              )}
            </Table.Body>
          </Table.Root>
        </Box>
      </Box>
      {confirmDialog}
    </Box>
  );
}
