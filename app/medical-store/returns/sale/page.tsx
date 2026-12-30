"use client";

import { PageNumbers } from "../../../page-numbers";
import { useEffect, useRef, useState } from "react";
import { Badge, Box, Button, Field, Flex, Heading, HStack, Input, NativeSelect, SimpleGrid, Spinner, Table, Text, Textarea } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMagnifyingGlass, faPills, faRotateLeft, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { formatDate, formatTime } from "../../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../../table-pdf";
import { TablePagination } from "../../../table-pagination";
import { SearchBox, searchFilterLabel } from "../../../search-box";
import { StoreEditRequestsCard, useStoreSaleRequests } from "../../store-edit-request";

type SaleItem = { id: number; batchId: number; name: string; quantity: string; unitPrice: string; total: string; returnedQuantity?: string };
type Sale = {
  id: number;
  saleNumber: string;
  customerName: string;
  mrNumber: string | null;
  createdAt: string;
  total: string;
  status?: string;
  creditStatus?: string | null;
  billNumber?: string | null;
  items: SaleItem[];
};
type ReturnHistoryItem = {
  id: number;
  returnNumber: string;
  saleNumber: string;
  reason: string;
  restock: boolean;
  totalRefund: string;
  refundMode?: string;
  createdBy: string;
  createdAt: string;
  items: { medicineName: string; quantity: string; unitPrice: string; total: string }[];
};

export default function SaleReturnPage() {
  const [results, setResults] = useState<Sale[]>([]);
  const [resultsPage, setResultsPage] = useState(1);
  const [resultsPageSize, setResultsPageSize] = useState(10);
  const [searching, setSearching] = useState(false);
  const [history, setHistory] = useState<ReturnHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  // Recent Returns search: the server looks through every return (return #, sale #, customer, MR number,
  // medicine or reason), so one older than the latest 50 can still be found.
  const [historySearch, setHistorySearch] = useState("");
  const [searchedReturns, setSearchedReturns] = useState<ReturnHistoryItem[] | null>(null);
  const [searchingReturns, setSearchingReturns] = useState(false);
  const historySearchSeq = useRef(0);
  const [sale, setSale] = useState<Sale | null>(null);
  // Slip number, customer name or MR number; and a medicine name to find the slips it was sold on.
  const [saleQuery, setSaleQuery] = useState("");
  const [medicineQuery, setMedicineQuery] = useState("");
  const [searchVersion, setSearchVersion] = useState(0);
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  // Only the newest search may fill the list: an older, slower reply must not overwrite it.
  const searchSeq = useRef(0);
  // An operator's return is only a request until the Store Admin approves it; management's is saved at once.
  const saleRequests = useStoreSaleRequests(() => {
    setSearchVersion((v) => v + 1);
    void loadHistory();
  });
  const needsApproval = saleRequests.isOperator;

  async function loadHistory() {
    try {
      const res = await fetch("/api/medical-store/sale-returns");
      const data = await res.json();
      if (res.ok) setHistory(data.returns ?? []);
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  useEffect(() => {
    void loadHistory();
  }, []);

  // The server searches every sale, so slips older than the latest 50 can be found too. With both
  // boxes empty it lists the latest sales.
  useEffect(() => {
    const seq = ++searchSeq.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const params = new URLSearchParams();
        if (saleQuery.trim()) params.set("q", saleQuery.trim());
        if (medicineQuery.trim()) params.set("medicine", medicineQuery.trim());
        const res = await fetch(`/api/medical-store/sales?${params.toString()}`);
        const data = await res.json();
        if (seq !== searchSeq.current) return;
        if (!res.ok) {
          toast.error(data.error ?? "Unable to search sales.");
          return;
        }
        // A sale that was edited is cancelled and replaced by a new one: return the new one instead.
        setResults((data.sales ?? []).filter((s: Sale) => s.status !== "CANCELLED"));
        setResultsPage(1);
      } catch {
        if (seq === searchSeq.current) toast.error("Unable to reach the clinic server.");
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [saleQuery, medicineQuery, searchVersion]);

  function selectSale(s: Sale) {
    if (saleRequests.pendingFor(s.id)) {
      toast.info(`A return or edit of ${s.saleNumber} is already waiting for the Store Admin.`);
      return;
    }
    setSale(s);
    setQuantities({});
  }

  function clearSale() {
    setSale(null);
    setQuantities({});
    setReason("");
    setRestock(true);
  }

  const medicineNeedle = medicineQuery.trim().toLowerCase();
  // With a medicine search, show only the lines that matched (the server also matches generic names,
  // so fall back to every line when none of the brand names contain the text).
  function shownItems(s: Sale) {
    if (!medicineNeedle) return s.items;
    const matched = s.items.filter((i) => i.name.toLowerCase().includes(medicineNeedle));
    return matched.length > 0 ? matched : s.items;
  }

  async function submit() {
    if (!sale) {
      toast.error("Select a sale to return items from.");
      return;
    }
    const items = Object.entries(quantities)
      .map(([saleItemId, qty]) => ({ saleItemId: Number(saleItemId), quantity: Number(qty) }))
      .filter((i) => i.quantity > 0);
    if (items.length === 0) {
      toast.error("Enter a quantity to return for at least one item.");
      return;
    }
    if (!reason.trim()) {
      toast.error("Enter a reason for this return.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/medical-store/sale-returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saleId: sale.id, reason: reason.trim(), restock, items }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to record the return.");
        return;
      }
      if (data.request) {
        toast.success(`Return on ${data.request.saleNumber} sent to the Store Admin (request #${data.request.id}). Give the money back only after it is approved.`, { autoClose: 8000 });
        clearSale();
        await saleRequests.reload();
        return;
      }
      toast.success(
        data.return.refundMode === "CREDIT"
          ? `Return ${data.return.returnNumber} recorded — PKR ${data.return.totalRefund} taken off the in-patient's unpaid medicine bill (no cash handed back).`
          : `Return ${data.return.returnNumber} recorded — refund PKR ${data.return.totalRefund}.`
      );
      clearSale();
      // Refresh the list so the slip shows what is still returnable.
      setSearchVersion((v) => v + 1);
      await loadHistory();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  // Runs again when the list reloads after a new return, so the search results stay current. Only the newest
  // search may fill the list: an older, slower reply must not overwrite it.
  useEffect(() => {
    const seq = ++historySearchSeq.current;
    const q = historySearch.trim();
    if (!q) return;
    const timer = setTimeout(async () => {
      setSearchingReturns(true);
      try {
        const res = await fetch(`/api/medical-store/sale-returns?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (seq !== historySearchSeq.current) return;
        if (res.ok) setSearchedReturns(data.returns ?? []);
        else toast.error(data.error ?? "Unable to search returns.");
      } catch {
        if (seq === historySearchSeq.current) toast.error("Unable to reach the clinic server.");
      } finally {
        if (seq === historySearchSeq.current) setSearchingReturns(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [historySearch, history]);

  // A list refreshed after a return can be shorter than the page shown: fall back to its last page.
  const currentResultsPage = Math.min(resultsPage, Math.max(1, Math.ceil(results.length / resultsPageSize)));
  const visibleResults = results.slice((currentResultsPage - 1) * resultsPageSize, currentResultsPage * resultsPageSize);

  const historySearchActive = historySearch.trim() !== "";
  const shownHistory = historySearchActive ? (searchedReturns ?? []) : history;
  const historyPageCount = Math.max(1, Math.ceil(shownHistory.length / historyPageSize));
  const visibleHistory = shownHistory.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize);
  const firstHistoryRecord = shownHistory.length === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const lastHistoryRecord = Math.min(historyPage * historyPageSize, shownHistory.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Sale Returns
          </Heading>
        </Box>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p={{ base: "20px", md: "28px" }} mb="8" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <HStack mb="5">
            <Flex w="36px" h="36px" bg="#e9f1ef" color="#a34258" borderRadius="9px" align="center" justify="center">
              <FontAwesomeIcon icon={faRotateLeft} />
            </Flex>
            <Heading size="sm">Return Sold Medicine</Heading>
          </HStack>

          {!sale ? (
            <>
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="4" mb="4" maxW="860px">
                <Field.Root>
                  <Field.Label fontWeight="700">Sale slip</Field.Label>
                  <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" px="3" h="40px" w="full">
                    <FontAwesomeIcon icon={faMagnifyingGlass} color="#77908b" />
                    <Input
                      variant="flushed"
                      placeholder="Store slip #, customer name or MR number"
                      value={saleQuery}
                      onChange={(e) => setSaleQuery(e.target.value)}
                    />
                    {saleQuery && (
                      <Button size="xs" variant="ghost" color="#77908b" aria-label="Clear slip search" onClick={() => setSaleQuery("")}>
                        <FontAwesomeIcon icon={faXmark} />
                      </Button>
                    )}
                  </HStack>
                </Field.Root>
                <Field.Root>
                  <Field.Label fontWeight="700">Medicine</Field.Label>
                  <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" px="3" h="40px" w="full">
                    <FontAwesomeIcon icon={faPills} color="#77908b" />
                    <Input
                      variant="flushed"
                      placeholder="Medicine name, to find the slips it was sold on"
                      value={medicineQuery}
                      onChange={(e) => setMedicineQuery(e.target.value)}
                    />
                    {medicineQuery && (
                      <Button size="xs" variant="ghost" color="#77908b" aria-label="Clear medicine search" onClick={() => setMedicineQuery("")}>
                        <FontAwesomeIcon icon={faXmark} />
                      </Button>
                    )}
                  </HStack>
                </Field.Root>
              </SimpleGrid>

              <HStack mb="2" gap="2">
                <Text fontSize="xs" color="#77908b">
                  {saleQuery.trim() || medicineQuery.trim()
                    ? `${results.length} matching slip${results.length === 1 ? "" : "s"}${results.length >= 50 ? " (latest 50 shown, narrow the search to see older ones)" : ""}`
                    : "Latest sales. Search above to find an older slip."}
                </Text>
                {searching && <Spinner size="xs" color="#126b68" />}
              </HStack>

              <Box border="1px solid #edf2f0" borderRadius="10px" overflow="hidden">
                <Box overflowX="auto" maxH="420px" overflowY="auto">
                  <Table.Root size="sm" stickyHeader>
                    <Table.Header>
                      <Table.Row bg="#fafcfb">
                        <Table.ColumnHeader>Slip #</Table.ColumnHeader>
                        <Table.ColumnHeader>Date</Table.ColumnHeader>
                        <Table.ColumnHeader>Customer</Table.ColumnHeader>
                        <Table.ColumnHeader>MR #</Table.ColumnHeader>
                        <Table.ColumnHeader>{medicineNeedle ? "Matching medicine" : "Medicines"}</Table.ColumnHeader>
                        <Table.ColumnHeader>Total</Table.ColumnHeader>
                        <Table.ColumnHeader />
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {results.length === 0 ? (
                        <Table.Row>
                          <Table.Cell colSpan={7}>
                            <Text py="6" textAlign="center" color="#77908b">{searching ? "Searching…" : "No sale slips found."}</Text>
                          </Table.Cell>
                        </Table.Row>
                      ) : (
                        visibleResults.map((s) => (
                          <Table.Row key={s.id} cursor="pointer" _hover={{ bg: "#f0faf7" }} onClick={() => selectSale(s)}>
                            <Table.Cell fontWeight="800" color="#126b68" whiteSpace="nowrap">{s.saleNumber}</Table.Cell>
                            <Table.Cell fontSize="xs" whiteSpace="nowrap">{formatDate(s.createdAt)} {formatTime(s.createdAt)}</Table.Cell>
                            <Table.Cell fontSize="sm">
                              {s.customerName}
                              {s.creditStatus && (
                                <Text fontSize="10px" fontWeight="600" color="#607d76">
                                  {s.creditStatus === "UNSETTLED" ? "In-patient credit (unpaid)" : "In-patient credit (paid)"}{s.billNumber ? ` · ${s.billNumber}` : ""}
                                </Text>
                              )}
                            </Table.Cell>
                            <Table.Cell fontSize="xs" whiteSpace="nowrap">{s.mrNumber ?? "—"}</Table.Cell>
                            <Table.Cell fontSize="xs" color="#556e68" maxW="320px">
                              {shownItems(s).map((i) => `${i.name} x${i.quantity}`).join(", ")}
                            </Table.Cell>
                            <Table.Cell fontSize="sm" whiteSpace="nowrap">PKR {s.total}</Table.Cell>
                            <Table.Cell>
                              {saleRequests.pendingFor(s.id) ? (
                                <Badge colorPalette="orange" borderRadius="full" whiteSpace="nowrap" title={`Request #${saleRequests.pendingFor(s.id)?.id} is waiting for the Store Admin`}>Waiting for approval</Badge>
                              ) : (
                                <Button size="xs" bg="#126b68" color="white" _hover={{ bg: "#0d5850" }} onClick={(e) => { e.stopPropagation(); selectSale(s); }}>
                                  Select
                                </Button>
                              )}
                            </Table.Cell>
                          </Table.Row>
                        ))
                      )}
                    </Table.Body>
                  </Table.Root>
                </Box>
                <TablePagination total={results.length} page={currentResultsPage} pageSize={resultsPageSize} onPageChange={setResultsPage} onPageSizeChange={setResultsPageSize} />
              </Box>
            </>
          ) : (
            <Flex mb="5" gap="3" align="center" justify="space-between" flexWrap="wrap" bg="#f0faf7" border="1px solid #126b68" borderRadius="10px" px="4" py="3">
              <Box>
                <Text fontWeight="800" color="#123d3b">{sale.saleNumber} — {sale.customerName}</Text>
                <Text fontSize="xs" color="#607d76">
                  {formatDate(sale.createdAt)} {formatTime(sale.createdAt)}
                  {sale.mrNumber ? ` · MR ${sale.mrNumber}` : ""} · PKR {sale.total}
                </Text>
              </Box>
              <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={clearSale}>
                Choose another slip
              </Button>
            </Flex>
          )}

          {sale && (
            <>
              <Box overflowX="auto" mb="5">
                <Table.Root size="sm">
                  <Table.Header>
                    <Table.Row bg="#fafcfb">
                      <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                      <Table.ColumnHeader>Sold Quantity</Table.ColumnHeader>
                      <Table.ColumnHeader>Already Returned</Table.ColumnHeader>
                      <Table.ColumnHeader>Returnable</Table.ColumnHeader>
                      <Table.ColumnHeader>Unit Price</Table.ColumnHeader>
                      <Table.ColumnHeader>Return Quantity</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {sale.items.map((item) => {
                      const returnedQty = Number(item.returnedQuantity ?? 0);
                      const returnable = Number(item.quantity) - returnedQty;
                      return (
                        <Table.Row key={item.id}>
                          <Table.Cell fontWeight="700" fontSize="sm">{item.name}</Table.Cell>
                          <Table.Cell fontSize="sm">{item.quantity}</Table.Cell>
                          <Table.Cell fontSize="sm">{returnedQty}</Table.Cell>
                          <Table.Cell fontSize="sm" fontWeight="700" color={returnable > 0 ? "#126b68" : "#a34258"}>{returnable}</Table.Cell>
                          <Table.Cell fontSize="sm">PKR {item.unitPrice}</Table.Cell>
                          <Table.Cell w="120px">
                            <Input
                              size="sm"
                              type="number"
                              min="0"
                              max={returnable}
                              disabled={returnable <= 0}
                              value={quantities[item.id] ?? ""}
                              onChange={(e) => {
                                const value = Math.min(Number(e.target.value) || 0, returnable);
                                setQuantities((prev) => ({ ...prev, [item.id]: value > 0 ? String(value) : "" }));
                              }}
                            />
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table.Root>
              </Box>

              <HStack mb="5" gap="3">
                <Button size="sm" variant={restock ? "solid" : "outline"} bg={restock ? "#126b68" : undefined} color={restock ? "white" : "#126b68"} borderColor="#c8dad5" onClick={() => setRestock(true)}>
                  Return to Sellable Stock
                </Button>
                <Button size="sm" variant={!restock ? "solid" : "outline"} bg={!restock ? "#a34258" : undefined} color={!restock ? "white" : "#a34258"} borderColor="#c8dad5" onClick={() => setRestock(false)}>
                  Quarantine / Damaged
                </Button>
              </HStack>

              <Field.Root required mb="5" maxW="500px">
                <Field.Label fontWeight="700">Reason</Field.Label>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Patient did not need the full course" rows={2} />
              </Field.Root>

              {needsApproval && (
                <Text mb="3" fontSize="sm" color="#8a5a12">
                  The Store Admin has to approve this return first. Stock and cash stay as they are until then, so do not hand back the money yet.
                </Text>
              )}
              <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} onClick={submit}>
                {needsApproval ? "Send for approval" : "Record Return"}
              </Button>
            </>
          )}
        </Box>

        <Box mb="8">
          <StoreEditRequestsCard
            requests={saleRequests.requests.filter((r) => r.kind === "SALE_RETURN")}
            myId={saleRequests.myId}
            onChanged={() => void saleRequests.reload()}
            title="Return requests"
            subtitle="Returns sent to the Store Admin, and what was decided. Hand back the cash once a return is approved."
          />
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Recent Returns</Heading>
            <HStack gap="3" flexWrap="wrap">
              <SearchBox value={historySearch} onChange={(v) => { setHistorySearch(v); setHistoryPage(1); }} placeholder="Search return #, sale #, customer, MR # or medicine" width={{ base: "full", md: "360px" }} />
              <TablePdfButton
                build={() => {
                  const total = shownHistory.reduce((sum, r) => sum + Number(r.totalRefund), 0);
                  return {
                    title: "Store sale returns",
                    landscape: true,
                    filter: pdfFilter([historySearchActive ? "Returns matching the search (latest 50)" : "Latest returns on the Sale Returns page", searchFilterLabel(historySearch)]),
                    summary: [
                      { label: "Returns", value: String(shownHistory.length) },
                      { label: "Cash refunded", value: `PKR ${pdfMoney(shownHistory.filter((r) => r.refundMode !== "CREDIT").reduce((sum, r) => sum + Number(r.totalRefund), 0))}` },
                      { label: "Taken off in-patient bills", value: `PKR ${pdfMoney(shownHistory.filter((r) => r.refundMode === "CREDIT").reduce((sum, r) => sum + Number(r.totalRefund), 0))}` },
                    ],
                    sections: [{
                      columns: [pdfCol("Date / time"), pdfCol("Return #"), pdfCol("Sale #"), pdfCol("Items"), pdfNum("Refund"), pdfCol("Refund mode"), pdfCol("Stock"), pdfCol("Reason"), pdfCol("By")],
                      rows: shownHistory.map((r) => [
                        `${formatDate(r.createdAt)} ${formatTime(r.createdAt)}`,
                        r.returnNumber,
                        r.saleNumber,
                        r.items.map((i) => `${i.medicineName} x${i.quantity}`).join(", "),
                        pdfMoney(r.totalRefund),
                        r.refundMode === "CREDIT" ? "In-patient bill" : "Cash",
                        r.restock ? "Restocked" : "Quarantined",
                        r.reason,
                        r.createdBy,
                      ]),
                      totals: ["Total", "", "", "", pdfMoney(total), "", "", "", ""],
                    }],
                  };
                }}
              />
            </HStack>
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Return #</Table.ColumnHeader>
                  <Table.ColumnHeader>Sale #</Table.ColumnHeader>
                  <Table.ColumnHeader>Items</Table.ColumnHeader>
                  <Table.ColumnHeader>Refund</Table.ColumnHeader>
                  <Table.ColumnHeader>Stock</Table.ColumnHeader>
                  <Table.ColumnHeader>Reason</Table.ColumnHeader>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownHistory.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={7}><Text py="8" textAlign="center" color="#77908b">{historySearchActive ? (searchingReturns || searchedReturns === null ? "Searching…" : "No return matches your search.") : "No sale returns recorded yet."}</Text></Table.Cell></Table.Row>
                ) : (
                  visibleHistory.map((r) => (
                    <Table.Row key={r.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">{r.returnNumber}</Table.Cell>
                      <Table.Cell fontSize="sm">{r.saleNumber}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68">{r.items.map((i) => `${i.medicineName} x${i.quantity}`).join(", ")}</Table.Cell>
                      <Table.Cell fontWeight="700" color="#a34258">
                        PKR {r.totalRefund}
                        {r.refundMode === "CREDIT" && <Text fontSize="10px" fontWeight="600" color="#607d76">credited to in-patient bill</Text>}
                      </Table.Cell>
                      <Table.Cell><Badge colorPalette={r.restock ? "green" : "orange"} borderRadius="full">{r.restock ? "Restocked" : "Quarantined"}</Badge></Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="200px">{r.reason}</Table.Cell>
                      <Table.Cell fontSize="xs">{new Date(r.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <Flex
            px="5"
            py="4"
            borderTop="1px solid #edf2f0"
            justify="space-between"
            align={{ base: "stretch", md: "center" }}
            direction={{ base: "column", md: "row" }}
            gap="3"
          >
            <Text fontSize="sm" color="#607d76">
              {shownHistory.length ? `Showing ${firstHistoryRecord}-${lastHistoryRecord} of ${shownHistory.length}` : "No records"}
            </Text>
            <HStack gap="2" flexWrap="wrap">
              <Text fontSize="sm" color="#607d76">Rows per page</Text>
              <NativeSelect.Root width="90px" size="sm">
                <NativeSelect.Field
                  value={String(historyPageSize)}
                  onChange={(event) => {
                    setHistoryPageSize(Number(event.target.value));
                    setHistoryPage(1);
                  }}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
              <Button size="sm" variant="outline" disabled={historyPage === 1} onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <PageNumbers page={historyPage} pageCount={historyPageCount} onPageChange={setHistoryPage} />
              <Button size="sm" variant="outline" disabled={historyPage === historyPageCount} onClick={() => setHistoryPage((p) => Math.min(historyPageCount, p + 1))}>
                Next
              </Button>
            </HStack>
          </Flex>
        </Box>
      </Box>
    </Box>
  );
}
