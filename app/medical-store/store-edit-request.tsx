"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Box, Button, Field, Flex, Heading, HStack, Input, NativeSelect, Stack, Table, Text, Textarea } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPenToSquare, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { DateInput } from "../date-input";
import { useClinicToday } from "../clinic-clock";
import { TablePagination } from "../table-pagination";
import { ApprovalStatusBadge, ChangeRowsTable, stamp, type ApprovalView } from "../approval-ui";
import { useConfirm } from "../confirm-dialog";
import { usePolling } from "../use-polling";

// "Request edit" for the store's purchases, purchase returns and supplier payments. A mistake is not changed
// here: the corrected values go to management's Approvals page and only take effect once approved
// (lib/store-approvals.ts).

export type StoreEditKind = "PURCHASE_EDIT" | "PURCHASE_RETURN_EDIT" | "SUPPLIER_PAYMENT_EDIT";

type PurchaseSnapshot = {
  purchaseNumber: string;
  supplierName: string;
  totalCost: number;
  lines: { batchId: number; medicineName: string; batchNumber: string | null; unit: string; levelName: string; unitsPerPack: number; packs: number; quantityReceived: number; quantityUsed: number; lineTotal: number; salePrice: number; expiryDate: string }[];
};
type ReturnSnapshot = {
  returnNumber: string;
  supplierName: string;
  refundMode: string;
  totalAmount: number;
  items: { itemId: number; medicineName: string; batchNumber: string | null; unit: string; quantity: number; unitCost: number; total: number; batchRemaining: number }[];
};
type PaymentSnapshot = { supplierName: string; amount: number; method: string; paidOn: string; note: string | null };

const round2 = (value: number) => Math.round(value * 100) / 100;
const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const lower = (value: string) => value.toLowerCase();
const methods = ["CASH", "CARD", "BANK_TRANSFER", "ONLINE"];

// The store's requests of one kind: which records have an edit waiting, and the history for the card below.
export function useStoreEditRequests(kind: StoreEditKind) {
  const [requests, setRequests] = useState<ApprovalView[]>([]);
  const [myId, setMyId] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/approvals?section=STORE&kind=${kind}&take=200`);
      const data = await res.json();
      if (res.ok) setRequests(data.requests ?? []);
    } catch {
      // The page's own list still works; the edit markers appear on the next refresh.
    }
  }, [kind]);

  // Also picks up management's decisions while the page stays open.
  usePolling(reload, 60000);
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) => (res.ok ? setMyId((await res.json()).user?.id ?? null) : undefined))
      .catch(() => undefined);
  }, []);

  const pendingFor = useCallback((entityId: number) => requests.find((r) => r.entityId === entityId && r.status === "PENDING") ?? null, [requests]);
  return { requests, reload, pendingFor, myId };
}

// Sale returns and sale edits waiting for the Store Admin (lib/store-sale-approvals.ts). Both kinds together, because
// either one holds the sale. Only store operators send them, so for management the lists stay empty.
export function useStoreSaleRequests(onDecided?: () => void) {
  const [requests, setRequests] = useState<ApprovalView[]>([]);
  const [me, setMe] = useState<{ id: number; role: string } | null>(null);
  const waitingIds = useRef<number[]>([]);
  const isOperator = me?.role === "MEDICAL_STORE";

  async function reload() {
    try {
      const res = await fetch("/api/approvals?section=STORE_SALES&take=200");
      const data = await res.json();
      if (!res.ok) return;
      const next: ApprovalView[] = data.requests ?? [];
      // The customer is waiting at the counter: say so as soon as the Store Admin has decided.
      const decided = next.filter((r) => waitingIds.current.includes(r.id) && r.requestedById === me?.id && (r.status === "APPROVED" || r.status === "REJECTED"));
      for (const r of decided) {
        if (r.status === "APPROVED") toast.success(`${r.kindLabel} on ${r.entityLabel} was approved.`);
        else toast.error(`${r.kindLabel} on ${r.entityLabel} was rejected${r.reviewNote ? `: ${r.reviewNote}` : "."}`);
      }
      waitingIds.current = next.filter((r) => r.status === "PENDING").map((r) => r.id);
      setRequests(next);
      if (decided.length > 0) onDecided?.();
    } catch {
      // The page's own list still works; the markers appear on the next refresh.
    }
  }

  const waiting = requests.some((r) => r.status === "PENDING");
  usePolling(reload, waiting ? 10000 : 60000, { enabled: isOperator });
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) => (res.ok ? setMe((await res.json()).user ?? null) : undefined))
      .catch(() => undefined);
  }, []);

  const pendingFor = (saleId: number) => requests.find((r) => r.entityId === saleId && r.status === "PENDING") ?? null;
  return { requests, reload, pendingFor, myId: me?.id ?? null, isOperator };
}

// The button shown on each row: "Request edit", or "Edit waiting" when one is already with management.
export function EditRequestButton({ pending, onClick }: { pending: ApprovalView | null; onClick: () => void }) {
  if (pending) {
    return <Badge colorPalette="orange" borderRadius="full" title={`Request #${pending.id} is waiting for management`}>Edit waiting</Badge>;
  }
  return (
    <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={onClick}>
      <FontAwesomeIcon icon={faPenToSquare} />&nbsp;Request edit
    </Button>
  );
}

export function StoreEditRequestDialog({ kind, entityId, onClose, onSent }: { kind: StoreEditKind; entityId: number; onClose: () => void; onSent: () => void }) {
  const today = useClinicToday();
  const [loading, setLoading] = useState(true);
  const [purchase, setPurchase] = useState<PurchaseSnapshot | null>(null);
  const [purchaseReturn, setPurchaseReturn] = useState<ReturnSnapshot | null>(null);
  const [payment, setPayment] = useState<PaymentSnapshot | null>(null);
  // Typed values, by batch / return item, as strings so a half-typed number is kept.
  const [lineValues, setLineValues] = useState<Record<number, { packs: string; lineTotal: string; salePrice: string; expiryDate: string }>>({});
  const [itemValues, setItemValues] = useState<Record<number, { quantity: string; unitCost: string }>>({});
  const [paymentValues, setPaymentValues] = useState({ amount: "", method: "CASH", paidOn: "" });
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  // Pages pass an inline close function; keep the latest without reloading the record on every render.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/approvals/snapshot?kind=${kind}&entityId=${entityId}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          toast.error(data.error ?? "Unable to load the record.");
          closeRef.current();
          return;
        }
        if (data.pendingRequestId) {
          toast.info(`A change to this record is already waiting for approval (request #${data.pendingRequestId}).`);
          closeRef.current();
          return;
        }
        if (kind === "PURCHASE_EDIT") {
          const snapshot = data.snapshot as PurchaseSnapshot;
          setPurchase(snapshot);
          setLineValues(Object.fromEntries(snapshot.lines.map((l) => [l.batchId, { packs: String(l.packs), lineTotal: String(l.lineTotal), salePrice: String(l.salePrice), expiryDate: l.expiryDate }])));
        } else if (kind === "PURCHASE_RETURN_EDIT") {
          const snapshot = data.snapshot as ReturnSnapshot;
          setPurchaseReturn(snapshot);
          setItemValues(Object.fromEntries(snapshot.items.map((i) => [i.itemId, { quantity: String(i.quantity), unitCost: String(i.unitCost) }])));
        } else {
          const snapshot = data.snapshot as PaymentSnapshot;
          setPayment(snapshot);
          setPaymentValues({ amount: String(snapshot.amount), method: snapshot.method, paidOn: snapshot.paidOn });
        }
      } catch {
        if (!cancelled) {
          toast.error("Unable to reach the clinic server.");
          closeRef.current();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, entityId]);

  async function submit() {
    if (!reason.trim()) {
      toast.error("Enter the reason for the change, for management.");
      return;
    }
    let changes: unknown;
    if (purchase) {
      changes = { lines: purchase.lines.map((l) => ({ batchId: l.batchId, ...lineValues[l.batchId] })) };
    } else if (purchaseReturn) {
      changes = { items: purchaseReturn.items.map((i) => ({ itemId: i.itemId, ...itemValues[i.itemId] })) };
    } else {
      changes = paymentValues;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, entityId, reason: reason.trim(), changes }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to send the request.");
        return;
      }
      toast.success(`Request #${data.request.id} sent to management. Nothing changes until it is approved.`);
      onSent();
      onClose();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const title = purchase ? `Edit ${purchase.purchaseNumber}` : purchaseReturn ? `Edit ${purchaseReturn.returnNumber}` : payment ? `Edit payment to ${payment.supplierName}` : "Request edit";

  // New totals, shown while typing so the operator sees what the correction does.
  const newPurchaseTotal = purchase
    ? round2(purchase.totalCost + purchase.lines.reduce((sum, l) => sum + (Number(lineValues[l.batchId]?.lineTotal) || 0) - l.lineTotal, 0))
    : 0;
  const newReturnTotal = purchaseReturn
    ? round2(purchaseReturn.items.reduce((sum, i) => sum + round2((Number(itemValues[i.itemId]?.quantity) || 0) * (Number(itemValues[i.itemId]?.unitCost) || 0)), 0))
    : 0;

  return (
    <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="200" align="center" justify="center" p="4" onClick={onClose}>
      <Box bg="white" borderRadius="16px" w="full" maxW="1080px" maxH="92vh" display="flex" flexDirection="column" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <Flex justify="space-between" align="center" px="24px" py="16px" bg="#123d3b" color="white" flexShrink="0">
          <Box>
            <Heading size="sm">{title}</Heading>
            <Text fontSize="xs" color="#cfe3de">Sent to management for approval. The record changes only after it is approved.</Text>
          </Box>
          <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={onClose} aria-label="Close">
            <FontAwesomeIcon icon={faXmark} size="lg" />
          </Button>
        </Flex>

        <Box px="24px" py="20px" overflowY="auto">
          {loading ? (
            <Text color="#77908b" fontSize="sm">Loading…</Text>
          ) : (
            <Stack gap="5">
              {purchase && (
                <Box>
                  <Text fontSize="sm" color="#607d76" mb="3">Supplier: <b>{purchase.supplierName}</b>. Change only the values that were entered wrongly.</Text>
                  <Box overflowX="auto">
                    <Table.Root size="sm">
                      <Table.Header>
                        <Table.Row bg="#fafcfb">
                          <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                          <Table.ColumnHeader>Quantity received</Table.ColumnHeader>
                          <Table.ColumnHeader>Total cost (PKR)</Table.ColumnHeader>
                          <Table.ColumnHeader>Sale price per unit (PKR)</Table.ColumnHeader>
                          <Table.ColumnHeader>Expiry date</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {purchase.lines.map((line) => {
                          const value = lineValues[line.batchId];
                          const units = round2((Number(value?.packs) || 0) * line.unitsPerPack);
                          return (
                            <Table.Row key={line.batchId}>
                              <Table.Cell fontSize="sm" fontWeight="700" minW="160px">
                                {line.medicineName}
                                {line.batchNumber && <Text fontSize="10px" color="#77908b">Batch {line.batchNumber}</Text>}
                              </Table.Cell>
                              <Table.Cell minW="170px">
                                <HStack gap="1">
                                  <Input size="sm" type="number" min="0" w="90px" value={value?.packs ?? ""} onChange={(e) => setLineValues((prev) => ({ ...prev, [line.batchId]: { ...prev[line.batchId], packs: e.target.value } }))} />
                                  <Text fontSize="xs" color="#556e68">{lower(line.levelName)}</Text>
                                </HStack>
                                <Text fontSize="10px" color="#77908b">
                                  = {units} {lower(line.unit)}
                                  {line.quantityUsed > 0 ? ` · ${line.quantityUsed} already used` : ""}
                                </Text>
                              </Table.Cell>
                              <Table.Cell w="140px">
                                <Input size="sm" type="number" min="0" value={value?.lineTotal ?? ""} onChange={(e) => setLineValues((prev) => ({ ...prev, [line.batchId]: { ...prev[line.batchId], lineTotal: e.target.value } }))} />
                              </Table.Cell>
                              <Table.Cell w="170px">
                                <Input size="sm" type="number" min="0" value={value?.salePrice ?? ""} onChange={(e) => setLineValues((prev) => ({ ...prev, [line.batchId]: { ...prev[line.batchId], salePrice: e.target.value } }))} />
                                <Text fontSize="10px" color="#77908b">per {lower(line.unit)}</Text>
                              </Table.Cell>
                              <Table.Cell w="170px">
                                <DateInput size="sm" minW="150px" value={value?.expiryDate ?? ""} onChange={(e) => setLineValues((prev) => ({ ...prev, [line.batchId]: { ...prev[line.batchId], expiryDate: e.target.value } }))} />
                                {value?.expiryDate !== line.expiryDate && <Text fontSize="10px" color="#77908b">Was {line.expiryDate.split("-").reverse().join("/")}</Text>}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </Box>
                  <Text fontSize="sm" mt="3">
                    Purchase total: {pkr(purchase.totalCost)}
                    {newPurchaseTotal !== purchase.totalCost && <> → <b>{pkr(newPurchaseTotal)}</b></>}
                  </Text>
                </Box>
              )}

              {purchaseReturn && (
                <Box>
                  <Text fontSize="sm" color="#607d76" mb="3">
                    Supplier: <b>{purchaseReturn.supplierName}</b> · {purchaseReturn.refundMode === "CREDIT" ? "deducted from what you owe" : "cash refund"}. Set a quantity to 0 to take a medicine off the return.
                  </Text>
                  <Box overflowX="auto">
                    <Table.Root size="sm">
                      <Table.Header>
                        <Table.Row bg="#fafcfb">
                          <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                          <Table.ColumnHeader>Quantity returned</Table.ColumnHeader>
                          <Table.ColumnHeader>Price per unit (PKR)</Table.ColumnHeader>
                          <Table.ColumnHeader>Line total</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {purchaseReturn.items.map((item) => {
                          const value = itemValues[item.itemId];
                          return (
                            <Table.Row key={item.itemId}>
                              <Table.Cell fontSize="sm" fontWeight="700" minW="160px">
                                {item.medicineName}
                                {item.batchNumber && <Text fontSize="10px" color="#77908b">Batch {item.batchNumber}</Text>}
                              </Table.Cell>
                              <Table.Cell w="150px">
                                <Input size="sm" type="number" min="0" value={value?.quantity ?? ""} onChange={(e) => setItemValues((prev) => ({ ...prev, [item.itemId]: { ...prev[item.itemId], quantity: e.target.value } }))} />
                                <Text fontSize="10px" color="#77908b">{lower(item.unit)} · {item.batchRemaining} more in stock</Text>
                              </Table.Cell>
                              <Table.Cell w="150px">
                                <Input size="sm" type="number" min="0" value={value?.unitCost ?? ""} onChange={(e) => setItemValues((prev) => ({ ...prev, [item.itemId]: { ...prev[item.itemId], unitCost: e.target.value } }))} />
                              </Table.Cell>
                              <Table.Cell fontSize="sm">{pkr(round2((Number(value?.quantity) || 0) * (Number(value?.unitCost) || 0)))}</Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </Box>
                  <Text fontSize="sm" mt="3">
                    Return total: {pkr(purchaseReturn.totalAmount)}
                    {newReturnTotal !== purchaseReturn.totalAmount && <> → <b>{pkr(newReturnTotal)}</b></>}
                  </Text>
                </Box>
              )}

              {payment && (
                <Flex gap="4" flexWrap="wrap">
                  <Field.Root w="180px">
                    <Field.Label fontWeight="700">Amount (PKR)</Field.Label>
                    <Input type="number" min="0" value={paymentValues.amount} onChange={(e) => setPaymentValues((prev) => ({ ...prev, amount: e.target.value }))} />
                    <Text fontSize="10px" color="#77908b">Was {pkr(payment.amount)}</Text>
                  </Field.Root>
                  <Field.Root w="180px">
                    <Field.Label fontWeight="700">Method</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={paymentValues.method} onChange={(e) => setPaymentValues((prev) => ({ ...prev, method: e.target.value }))}>
                        {methods.map((m) => <option key={m} value={m}>{m.replaceAll("_", " ")}</option>)}
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                    <Text fontSize="10px" color="#77908b">Was {payment.method.replaceAll("_", " ")}</Text>
                  </Field.Root>
                  <Field.Root w="180px">
                    <Field.Label fontWeight="700">Date paid</Field.Label>
                    <DateInput value={paymentValues.paidOn} max={today || undefined} onChange={(e) => setPaymentValues((prev) => ({ ...prev, paidOn: e.target.value }))} />
                    <Text fontSize="10px" color="#77908b">Was {payment.paidOn.split("-").reverse().join("/")}</Text>
                  </Field.Root>
                </Flex>
              )}

              <Field.Root required maxW="560px">
                <Field.Label fontWeight="700">Reason for the change</Field.Label>
                <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Typed 10 boxes, supplier's bill says 8" />
              </Field.Root>
            </Stack>
          )}
        </Box>

        <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f7faf9" borderTop="1px solid #e2e9e6" flexShrink="0">
          <Button variant="outline" borderColor="#c8dad5" onClick={onClose}>Cancel</Button>
          <Button bg="#123d3b" color="white" _hover={{ bg: "#255d58" }} loading={saving} disabled={loading} onClick={submit}>
            Send for approval
          </Button>
        </Flex>
      </Box>
    </Flex>
  );
}

// The store's own view of its requests of one kind: what is waiting, what was approved or rejected and why.
export function StoreEditRequestsCard({ requests, myId, onChanged, title = "Edit requests", subtitle = "Corrections sent to management, and what was decided." }: { requests: ApprovalView[]; myId: number | null; onChanged: () => void; title?: string; subtitle?: string }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [confirm, confirmDialog] = useConfirm();
  if (requests.length === 0) return null;
  const visible = requests.slice((page - 1) * pageSize, page * pageSize);

  async function withdraw(request: ApprovalView) {
    if (!(await confirm({ title: "Withdraw request?", message: `Request #${request.id} for ${request.entityLabel} will be withdrawn. The record stays as it is.`, confirmLabel: "Withdraw" }))) return;
    try {
      const res = await fetch(`/api/approvals/${request.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "cancel" }) });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to withdraw the request.");
        return;
      }
      toast.success(`Request #${request.id} withdrawn.`);
      onChanged();
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  return (
    <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" mt="6" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
      {confirmDialog}
      <Box p="5" borderBottom="1px solid #edf2f0">
        <Heading size="sm">{title}</Heading>
        <Text fontSize="xs" color="#77908b">{subtitle}</Text>
      </Box>
      <Stack gap="0">
        {visible.map((r) => (
          <Box key={r.id} px="5" py="4" borderBottom="1px solid #f0f4f3">
            <Flex justify="space-between" align="flex-start" gap="3" flexWrap="wrap" mb="2">
              <Box>
                <HStack gap="2" flexWrap="wrap">
                  <Text fontWeight="800" color="#126b68">#{r.id} · {r.entityLabel}</Text>
                  <ApprovalStatusBadge status={r.status} />
                </HStack>
                <Text fontSize="xs" color="#607d76">
                  Asked by {r.requestedBy} on {stamp(r.requestedAt)} · Reason: {r.reason}
                </Text>
                {r.reviewedAt && (
                  <Text fontSize="xs" color="#607d76">
                    {r.status === "CANCELLED" ? "Withdrawn" : r.status === "APPROVED" ? "Approved" : "Rejected"} by {r.reviewedBy} on {stamp(r.reviewedAt)}
                    {r.reviewNote ? ` · Note: ${r.reviewNote}` : ""}
                  </Text>
                )}
              </Box>
              {r.status === "PENDING" && myId === r.requestedById && (
                <Button size="xs" variant="outline" borderColor="#e3c4cc" color="#a34258" onClick={() => void withdraw(r)}>Withdraw</Button>
              )}
            </Flex>
            <ChangeRowsTable rows={r.changeRows} kind={r.kind} />
          </Box>
        ))}
      </Stack>
      <TablePagination total={requests.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
    </Box>
  );
}
