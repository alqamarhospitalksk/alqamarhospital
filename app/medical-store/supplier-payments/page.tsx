"use client";
import { DateInput } from "../../date-input";

import { useEffect, useState } from "react";
import { Box, Button, Flex, Grid, Heading, HStack, Input, NativeSelect, Table, Text } from "@chakra-ui/react";
import { faCoins, faHandHoldingDollar, faTruckMedical } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { formatDate } from "../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../table-pdf";
import { SearchBox, matchesSearch, searchFilterLabel } from "../../search-box";
import { clinicToday } from "../../../lib/clinic-date";
import { StatCard } from "../../stat-card";
import { TablePagination } from "../../table-pagination";
import { EditRequestButton, StoreEditRequestDialog, StoreEditRequestsCard, useStoreEditRequests } from "../store-edit-request";

type SupplierBalance = { id: number; name: string; active: boolean; purchased: number; paid: number; creditReturns: number; balance: number };
type Payment = { id: number; supplierName: string; amount: string; method: string; paidOn: string; note: string | null; createdBy: string; createdAt: string };

const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
// The clinic's date (Pakistan, internet time), not the PC's own clock.
const today = () => clinicToday();

export default function SupplierPaymentsPage() {
  const [suppliers, setSuppliers] = useState<SupplierBalance[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [supplierId, setSupplierId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("CASH");
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // The store login's cash in hand (null for everyone else): cash payments stop at it.
  const [cashInHand, setCashInHand] = useState<number | null>(null);
  // The Store Admin and management pay from the store wallet instead, by any method (null for a store login).
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  // A payment entered wrongly is corrected through management's approval, not changed here.
  const editRequests = useStoreEditRequests("SUPPLIER_PAYMENT_EDIT");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [balanceSearch, setBalanceSearch] = useState("");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [balancePage, setBalancePage] = useState(1);
  const [balancePageSize, setBalancePageSize] = useState(10);
  const [paymentPage, setPaymentPage] = useState(1);
  const [paymentPageSize, setPaymentPageSize] = useState(10);

  async function load() {
    try {
      const res = await fetch("/api/medical-store/supplier-payments");
      const data = await res.json();
      if (res.ok) {
        setSuppliers(data.suppliers ?? []);
        setPayments(data.payments ?? []);
        setCashInHand(typeof data.cashInHand === "number" ? data.cashInHand : null);
        setWalletBalance(typeof data.walletBalance === "number" ? data.walletBalance : null);
      } else toast.error(data.error ?? "Unable to load supplier balances.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function recordPayment() {
    if (!supplierId) {
      toast.error("Select a supplier.");
      return;
    }
    if (!(Number(amount) > 0)) {
      toast.error("Enter an amount greater than zero.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/medical-store/supplier-payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplierId: Number(supplierId), amount: Number(amount), method, paidOn, note }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to record the payment.");
        return;
      }
      toast.success(`Payment of ${money(Number(amount))} recorded.`);
      setAmount("");
      setNote("");
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  // What this payment may not exceed, and where the money comes from.
  const available = walletBalance ?? (method === "CASH" ? cashInHand : null);
  const availableLabel = walletBalance !== null ? "store wallet balance" : "cash in hand";
  const cashTooMuch = available !== null && Number(amount) > available + 0.005;
  const totalOwed = suppliers.reduce((sum, s) => sum + Math.max(s.balance, 0), 0);
  const totalPaid = suppliers.reduce((sum, s) => sum + s.paid, 0);
  const selected = suppliers.find((s) => String(s.id) === supplierId);
  // Each table has its own search; the cards above always count every supplier.
  const shownSuppliers = suppliers.filter((s) => matchesSearch(balanceSearch, [s.name]));
  const shownPayments = payments.filter((p) =>
    matchesSearch(paymentSearch, [p.supplierName, p.method.replaceAll("_", " "), p.note, p.createdBy, formatDate(p.paidOn.slice(0, 10)), p.amount])
  );
  const visibleSuppliers = shownSuppliers.slice((balancePage - 1) * balancePageSize, balancePage * balancePageSize);
  const visiblePayments = shownPayments.slice((paymentPage - 1) * paymentPageSize, paymentPage * paymentPageSize);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Supplier Payments</Heading>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Grid templateColumns={{ base: "1fr", sm: "repeat(3, 1fr)" }} gap="4" mb="6">
          <StatCard label="Total you owe suppliers" value={loading ? "…" : money(totalOwed)} icon={faTruckMedical} color="#a34258" valueColor={totalOwed > 0 ? "#a34258" : "#123d3b"} />
          <StatCard label="Total paid to suppliers" value={loading ? "…" : money(totalPaid)} icon={faHandHoldingDollar} color="#22633e" />
          <StatCard label="Suppliers with money due" value={loading ? "…" : suppliers.filter((s) => s.balance > 0).length} icon={faCoins} color="#b26732" />
        </Grid>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p={{ base: "20px", md: "28px" }} mb="6" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Heading size="sm" mb="4">Record a Payment</Heading>
          <Grid templateColumns={{ base: "1fr", md: "2fr 1fr 1fr 1fr" }} gap="3" mb="3">
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Supplier</Text>
              <NativeSelect.Root>
                <NativeSelect.Field value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                  <option value="">Select a supplier…</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Box>
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Amount (PKR)</Text>
              <Input type="number" min="0" max={available ?? undefined} value={amount} onChange={(e) => setAmount(e.target.value)} />
              {available !== null && (
                <Text fontSize="xs" mt="1" color={cashTooMuch ? "#a34258" : "#607d76"} fontWeight={cashTooMuch ? "700" : "500"}>
                  {cashTooMuch ? `More than your ${money(available)} ${availableLabel}.` : `${walletBalance !== null ? "Store wallet balance" : "Cash in hand"}: ${money(available)}`}
                </Text>
              )}
            </Box>
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Paid by</Text>
              <NativeSelect.Root>
                <NativeSelect.Field value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="CASH">Cash</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CARD">Card</option>
                  <option value="ONLINE">Online</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Box>
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Date paid</Text>
              <DateInput value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} />
            </Box>
          </Grid>
          <Box mb="4">
            <Text fontSize="sm" fontWeight="700" mb="2">Note (optional)</Text>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. cheque no. 1234, invoice PUR-..." />
          </Box>
          <HStack justify="space-between" flexWrap="wrap" gap="3">
            <Text fontSize="sm" color="#607d76">
              {selected ? <>Currently owed to {selected.name}: <Text as="span" fontWeight="800" color={selected.balance > 0 ? "#a34258" : "#22633e"}>{money(selected.balance)}</Text></> : "Payments are also added to Expenses."}
            </Text>
            <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} disabled={cashTooMuch} onClick={recordPayment}>
              Record Payment
            </Button>
          </HStack>
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" mb="6" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Supplier Balances</Heading>
            <HStack gap="3" flexWrap="wrap">
              <SearchBox value={balanceSearch} onChange={(v) => { setBalanceSearch(v); setBalancePage(1); }} placeholder="Search supplier" width={{ base: "full", md: "260px" }} />
              <TablePdfButton
                build={() => ({
                  title: "Supplier balances",
                  filter: pdfFilter([`As of ${formatDate(today())}`, searchFilterLabel(balanceSearch)]),
                  summary: [{ label: "You owe", value: `PKR ${pdfMoney(shownSuppliers.reduce((sum, s) => sum + s.balance, 0))}` }],
                  sections: [{
                    columns: [pdfCol("Supplier"), pdfNum("Bought"), pdfNum("Paid"), pdfNum("Returns deducted"), pdfNum("You owe")],
                    rows: shownSuppliers.map((s) => [s.name + (s.active ? "" : " (inactive)"), pdfMoney(s.purchased), pdfMoney(s.paid), pdfMoney(s.creditReturns), s.balance < 0 ? `${pdfMoney(-s.balance)} (advance)` : pdfMoney(s.balance)]),
                    totals: ["Total", pdfMoney(shownSuppliers.reduce((sum, s) => sum + s.purchased, 0)), pdfMoney(shownSuppliers.reduce((sum, s) => sum + s.paid, 0)), pdfMoney(shownSuppliers.reduce((sum, s) => sum + s.creditReturns, 0)), pdfMoney(shownSuppliers.reduce((sum, s) => sum + s.balance, 0))],
                  }],
                })}
              />
            </HStack>
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Supplier</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Bought</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Paid</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Returns deducted</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">You owe</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownSuppliers.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={5}><Text py="8" textAlign="center" color="#77908b" fontSize="sm">{loading ? "Loading…" : suppliers.length === 0 ? "No suppliers yet." : "No supplier matches your search."}</Text></Table.Cell>
                  </Table.Row>
                ) : (
                  visibleSuppliers.map((s) => (
                    <Table.Row key={s.id}>
                      <Table.Cell fontWeight="700" fontSize="sm">{s.name}{!s.active && <Text as="span" fontSize="xs" color="#77908b"> (inactive)</Text>}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(s.purchased)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(s.paid)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(s.creditReturns)}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm" fontWeight="800" color={s.balance > 0 ? "#a34258" : "#22633e"}>
                        {s.balance < 0 ? `${money(-s.balance)} (advance)` : money(s.balance)}
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={shownSuppliers.length} page={balancePage} pageSize={balancePageSize} onPageChange={setBalancePage} onPageSizeChange={setBalancePageSize} />
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Recent Payments</Heading>
            <HStack gap="3" flexWrap="wrap">
              <SearchBox value={paymentSearch} onChange={(v) => { setPaymentSearch(v); setPaymentPage(1); }} placeholder="Search supplier, method, note or user" />
              <TablePdfButton
                build={() => {
                  const total = shownPayments.reduce((sum, p) => sum + Number(p.amount), 0);
                  return {
                    title: "Supplier payments",
                    filter: pdfFilter(["Latest payments on the Supplier Payments page", searchFilterLabel(paymentSearch)]),
                    summary: [
                      { label: "Payments", value: String(shownPayments.length) },
                      { label: "Total", value: `PKR ${pdfMoney(total)}` },
                    ],
                    sections: [{
                      columns: [pdfCol("Date paid"), pdfCol("Supplier"), pdfCol("Method"), pdfCol("Note"), pdfCol("By"), pdfNum("Amount")],
                      rows: shownPayments.map((p) => [formatDate(p.paidOn.slice(0, 10)), p.supplierName, p.method.replaceAll("_", " "), p.note ?? "", p.createdBy, pdfMoney(p.amount)]),
                      totals: ["Total", "", "", "", "", pdfMoney(total)],
                    }],
                  };
                }}
              />
            </HStack>
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Date paid</Table.ColumnHeader>
                  <Table.ColumnHeader>Supplier</Table.ColumnHeader>
                  <Table.ColumnHeader>Method</Table.ColumnHeader>
                  <Table.ColumnHeader>Note</Table.ColumnHeader>
                  <Table.ColumnHeader>By</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Amount</Table.ColumnHeader>
                  <Table.ColumnHeader />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownPayments.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}><Text py="8" textAlign="center" color="#77908b" fontSize="sm">{loading ? "Loading…" : payments.length === 0 ? "No payments recorded yet." : "No payment matches your search."}</Text></Table.Cell>
                  </Table.Row>
                ) : (
                  visiblePayments.map((p) => (
                    <Table.Row key={p.id}>
                      <Table.Cell fontSize="sm">{new Date(p.paidOn).toLocaleDateString("en-GB", { timeZone: "UTC" })}</Table.Cell>
                      <Table.Cell fontSize="sm" fontWeight="700">{p.supplierName}</Table.Cell>
                      <Table.Cell fontSize="xs">{p.method.replaceAll("_", " ")}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68">{p.note ?? "—"}</Table.Cell>
                      <Table.Cell fontSize="xs">{p.createdBy}</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800" color="#123d3b">{money(Number(p.amount))}</Table.Cell>
                      <Table.Cell textAlign="right"><EditRequestButton pending={editRequests.pendingFor(p.id)} onClick={() => setEditingId(p.id)} /></Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={shownPayments.length} page={paymentPage} pageSize={paymentPageSize} onPageChange={setPaymentPage} onPageSizeChange={setPaymentPageSize} />
        </Box>

        <StoreEditRequestsCard requests={editRequests.requests} myId={editRequests.myId} onChanged={() => void editRequests.reload()} />
        {editingId !== null && (
          <StoreEditRequestDialog kind="SUPPLIER_PAYMENT_EDIT" entityId={editingId} onClose={() => setEditingId(null)} onSent={() => void editRequests.reload()} />
        )}
      </Box>
    </Box>
  );
}
