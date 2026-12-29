"use client";

import { useState } from "react";
import { Badge, Box, Button, Flex, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus, faSackDollar, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { EmptyState, Panel, Segmented, ink, money, series, status as colors } from "../dashboard-ui";

export type Fund = {
  id: number;
  source: "OWNER" | "ADMIN" | "TO_ADMIN";
  amount: number;
  note: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  requestedBy: string;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
};
type Action = "approve" | "reject" | "cancel";

const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
const badge = (fund: Fund): [string, string, string] =>
  fund.status === "PENDING" ? ["Waiting for management", "#fdf1d8", colors.warning]
    : fund.status === "APPROVED" ? [fund.source === "OWNER" ? "Added" : fund.source === "TO_ADMIN" ? "Received by admin" : "Given", "#dcf3e4", colors.good]
      : [fund.status === "REJECTED" ? "Rejected" : "Cancelled", "#fdecef", colors.critical];
const sourceLabel: Record<Fund["source"], string> = { OWNER: "From owner", ADMIN: "From admin", TO_ADMIN: "Given to admin" };
const actionTitle = ({ fund, action }: { fund: Fund; action: Action }) =>
  action === "cancel" ? "Cancel this entry"
    : fund.source === "TO_ADMIN" ? (action === "approve" ? "Confirm you received the money" : "Not received: return it to the store")
      : action === "approve" ? "Approve and give the money" : "Reject the request";

// Money moved between the store wallet and the owner or admin (app/api/store-wallet/funds). The Store Admin adds money,
// asks admin for money and gives spare money to admin; management answers, and can give money to the store itself.
export function FundsPanel({ funds, role, storeBalance, adminBalance, onChanged }: { funds: Fund[] | null; role: string | null; storeBalance: number; adminBalance: number | null; onChanged: () => Promise<unknown> }) {
  // add: into the store wallet. give: the Store Admin's spare money to admin, or management's money to the store.
  const [adding, setAdding] = useState<"add" | "give" | null>(null);
  const isManagement = role === "MANAGEMENT";
  const [source, setSource] = useState<Fund["source"]>("OWNER");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState<{ fund: Fund; action: Action } | null>(null);
  const [saving, setSaving] = useState(false);

  async function send(url: string, method: "POST" | "PATCH", body: object, done: string) {
    setSaving(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(data.error ?? "Unable to save.");
        return;
      }
      toast.success(done);
      close();
      await onChanged();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  function close() {
    setAdding(null);
    setDeciding(null);
    setAmount("");
    setNote("");
  }

  function save() {
    if (deciding) {
      const { fund, action } = deciding;
      const done = action === "approve" ? `${money(fund.amount)} moved to the ${fund.source === "TO_ADMIN" ? "admin" : "store"} wallet.` : action === "reject" ? "Rejected." : "Entry cancelled.";
      void send(`/api/store-wallet/funds/${fund.id}`, "PATCH", { action, note }, done);
      return;
    }
    const from = adding === "give" ? (isManagement ? "ADMIN" : "TO_ADMIN") : source;
    const done = from === "TO_ADMIN" ? "Given to admin. Hand over the money; admin confirms it." : from === "OWNER" || isManagement ? `${money(Number(amount))} added to the store wallet.` : "Request sent to admin.";
    void send("/api/store-wallet/funds", "POST", { source: from, amount: Number(amount), note }, done);
  }

  // What the giver holds: the admin wallet for management, the store wallet for the Store Admin.
  const giveLimit = isManagement ? adminBalance ?? 0 : storeBalance;
  const giveTooMuch = adding === "give" && Number(amount) > giveLimit + 0.005;
  const tooMuch = deciding?.action === "approve" && deciding.fund.source === "ADMIN" && adminBalance !== null && deciding.fund.amount > adminBalance + 0.005;
  const canSave = deciding ? !tooMuch && (deciding.action === "approve" || note.trim() !== "") : Number(amount) > 0 && !giveTooMuch;
  const danger = deciding !== null && deciding.action !== "approve";

  return (
    <Panel
      title="Money added and given"
      subtitle={isManagement ? "Between the admin wallet and the store wallet" : "From the owner or admin, and given to admin"}
      icon={faSackDollar}
      iconColor={series.violet}
      bodyPadding={false}
      action={role ? (
        <HStack gap="2" flexWrap="wrap" justify="flex-end">
          {!isManagement && (
            <Button size="xs" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => setAdding("add")}>
              <FontAwesomeIcon icon={faPlus} />&nbsp;Add balance
            </Button>
          )}
          <Button size="xs" variant="outline" borderColor={series.teal} color={series.teal} onClick={() => setAdding("give")}>
            {isManagement ? "Give to store" : "Give to admin"}
          </Button>
        </HStack>
      ) : undefined}
    >
      <Box overflowX="auto" maxH="360px" overflowY="auto">
        <Table.Root size="sm">
          <Table.Body>
            {!funds || funds.length === 0 ? (
              <Table.Row><Table.Cell><EmptyState text={funds ? "No money has been added or given yet." : "Loading…"} py="6" /></Table.Cell></Table.Row>
            ) : (
              funds.map((fund) => {
                const [label, bg, color] = badge(fund);
                return (
                  <Table.Row key={fund.id} verticalAlign="top">
                    <Table.Cell pl={{ base: "4", md: "5" }}>
                      <Text fontSize="sm" fontWeight="700">{sourceLabel[fund.source]} #{fund.id}</Text>
                      <Text fontSize="xs" color={ink.muted}>{fund.requestedBy} · {stamp(fund.requestedAt)}</Text>
                      {fund.note && <Text fontSize="xs" color={ink.secondary}>{fund.note}</Text>}
                    </Table.Cell>
                    <Table.Cell>
                      <Badge bg={bg} color={color} borderRadius="full" px="2" fontWeight="800">{label}</Badge>
                      {fund.reviewedBy && <Text fontSize="xs" color={ink.muted} mt="1">{fund.reviewedBy}{fund.reviewNote ? `: ${fund.reviewNote}` : ""}</Text>}
                    </Table.Cell>
                    <Table.Cell textAlign="right" pr={{ base: "4", md: "5" }}>
                      <Text fontWeight="800" whiteSpace="nowrap">{fund.source === "TO_ADMIN" ? "− " : "+ "}{money(fund.amount)}</Text>
                      <HStack gap="2" justify="flex-end" mt="1">
                        {role === "MANAGEMENT" && fund.status === "PENDING" && (
                          <>
                            <Button size="xs" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => setDeciding({ fund, action: "approve" })}>{fund.source === "TO_ADMIN" ? "Received" : "Approve"}</Button>
                            <Button size="xs" variant="outline" borderColor={colors.critical} color={colors.critical} onClick={() => setDeciding({ fund, action: "reject" })}>Reject</Button>
                          </>
                        )}
                        {role === "STORE_ADMIN" && (fund.status === "PENDING" || (fund.source === "OWNER" && fund.status === "APPROVED")) && (
                          <Button size="xs" variant="outline" borderColor="#c8dad5" onClick={() => setDeciding({ fund, action: "cancel" })}>Cancel</Button>
                        )}
                      </HStack>
                    </Table.Cell>
                  </Table.Row>
                );
              })
            )}
          </Table.Body>
        </Table.Root>
      </Box>

      {(adding || deciding) && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg={danger ? "#a34258" : "#126b68"} color="white">
              <Heading size="sm">{deciding ? actionTitle(deciding) : adding === "add" ? "Add balance to the store wallet" : isManagement ? "Give money to the store" : "Give balance to admin"}</Heading>
              <Button aria-label="Close" variant="ghost" color="white" _hover={{ bg: "rgba(0,0,0,0.15)" }} p="2" minW="auto" onClick={close}><FontAwesomeIcon icon={faXmark} size="lg" /></Button>
            </Flex>
            <Box p="24px">
              {deciding ? (
                <Box fontSize="sm" mb="4">
                  <Flex justify="space-between" mb="1"><Text color={ink.secondary}>{sourceLabel[deciding.fund.source]}</Text><Text fontWeight="800">{money(deciding.fund.amount)}</Text></Flex>
                  {deciding.action === "approve" && deciding.fund.source === "ADMIN" && adminBalance !== null && (
                    <Flex justify="space-between" mb="1"><Text color={ink.secondary}>In the admin wallet now</Text><Text fontWeight="700" color={tooMuch ? colors.critical : undefined}>{money(adminBalance)}</Text></Flex>
                  )}
                  {deciding.fund.source === "TO_ADMIN" && deciding.action !== "approve" && <Text color={ink.secondary} mt="2">The amount goes back into the store wallet.</Text>}
                  {deciding.action === "cancel" && deciding.fund.status === "APPROVED" && (
                    <Text color={ink.secondary} mt="2">The amount comes out of the store wallet again (now {money(storeBalance)}).</Text>
                  )}
                </Box>
              ) : (
                <>
                  {adding === "give" ? (
                    <Box fontSize="sm" mb="4">
                      <Flex justify="space-between" mb="1"><Text color={ink.secondary}>In the {isManagement ? "admin" : "store"} wallet now</Text><Text fontWeight="800">{money(giveLimit)}</Text></Flex>
                      <Text fontSize="xs" color={ink.muted} mt="2">
                        {isManagement ? "Moves to the store wallet at once." : "Leaves the store wallet now. It enters the admin wallet when admin confirms receiving it."}
                      </Text>
                      {!isManagement && giveLimit > 0 && <Button size="xs" variant="outline" borderColor="#c8dad5" mt="2" onClick={() => setAmount(String(giveLimit))}>Use {money(giveLimit)}</Button>}
                    </Box>
                  ) : (
                    <>
                  <Text fontSize="sm" fontWeight="700" mb="1">Where is the money from?</Text>
                  <Box mb="2"><Segmented options={[{ value: "OWNER" as const, label: "Owner" }, { value: "ADMIN" as const, label: "Admin" }]} value={source} onChange={setSource} /></Box>
                  <Text fontSize="xs" color={ink.muted} mb="4">
                    {source === "OWNER" ? "Added to the store wallet at once. Enter it when you have the money." : "Sent to management. It is added when they approve, and comes out of the admin wallet."}
                  </Text>
                    </>
                  )}
                  <Text fontSize="sm" fontWeight="700" mb="1">Amount (PKR)</Text>
                  <Input type="number" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} mb={giveTooMuch ? "1" : "4"} borderColor={giveTooMuch ? colors.critical : undefined} />
                  {giveTooMuch && <Text fontSize="xs" color={colors.critical} mb="3">More than the {money(giveLimit)} in the wallet.</Text>}
                </>
              )}
              <Text fontSize="sm" fontWeight="700" mb="1">{danger ? "Reason (required)" : "Note (optional)"}</Text>
              <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={255} placeholder={deciding ? undefined : "e.g. to buy new stock"} />
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={close}>Back</Button>
              <Button bg={danger ? "#a34258" : series.teal} color="white" disabled={saving || !canSave} onClick={save}>
                {saving ? "Saving…" : deciding ? (deciding.action === "approve" ? (deciding.fund.source === "TO_ADMIN" ? "Confirm received" : "Approve") : deciding.action === "reject" ? "Reject" : "Cancel entry") : adding === "give" ? "Give money" : source === "OWNER" ? "Add balance" : "Send request"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Panel>
  );
}
