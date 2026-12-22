"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, NativeSelect, Table, Text, Textarea } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClipboardCheck, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { SearchBox } from "../../search-box";
import { Segmented } from "../../dashboard-ui";
import { StockCountSheet } from "./stock-count-sheet";

// Stock adjustments and the stock count on one page (two tabs), both listed in Recent Adjustments:
//   - "Adjust one batch": a known loss on one batch (damage, expiry, return, correction), with its reason.
//   - "Stock count": the periodic full count of the shelf, correcting every batch that differs.
// `?tab=count` opens the count (the old /medical-store/stock-count address sends people here).
type Tab = "single" | "count";

type Medicine = { id: number; name: string; unit: string };
type Batch = { id: number; batchNumber: string | null; quantityRemaining: string; expiryDate: string; purchasePrice: string };
type AdjustmentHistoryItem = {
  id: number;
  medicineName: string;
  batchNumber: string | null;
  type: string;
  quantity: string;
  reason: string | null;
  adjustedBy: string;
  createdAt: string;
  // "IN" when the adjustment added stock (a stock count that found more than the system had).
  direction: "IN" | "OUT";
};

const types = [
  { value: "DAMAGE", label: "Damage" },
  { value: "EXPIRED", label: "Expired" },
  { value: "RETURN", label: "Return to Supplier" },
  { value: "CORRECTION", label: "Stock Correction" },
];

const typeColor: Record<string, string> = {
  DAMAGE: "orange",
  EXPIRED: "red",
  RETURN: "purple",
  CORRECTION: "blue",
  STOCK_COUNT: "teal",
};

export default function StockAdjustmentsPage() {
  const [tab, setTab] = useState<Tab>("single");
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [history, setHistory] = useState<AdjustmentHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  // Recent Adjustments search: the server looks through every adjustment (medicine, batch #, type, reason or
  // user), so one older than the latest 50 can still be found.
  const [historySearch, setHistorySearch] = useState("");
  const [searchedAdjustments, setSearchedAdjustments] = useState<AdjustmentHistoryItem[] | null>(null);
  const [searchingAdjustments, setSearchingAdjustments] = useState(false);
  // Only the newest search may fill the list: an older, slower reply must not overwrite it.
  const historySearchSeq = useRef(0);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState(false);

  const [medicineItemId, setMedicineItemId] = useState("");
  const [medicineSearch, setMedicineSearch] = useState("");
  const [batchId, setBatchId] = useState("");
  const [type, setType] = useState("DAMAGE");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  // Rendered via a portal so it can never be clipped by a scrolling ancestor, matching the
  // medicine search used on the Sell and Purchase pages.
  const [showMedicineDropdown, setShowMedicineDropdown] = useState(false);
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const medicineInputRef = useRef<HTMLInputElement | null>(null);

  function openMedicineSearch() {
    const el = medicineInputRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setDropdownRect({ top: rect.bottom, left: rect.left, width: rect.width });
    }
    setShowMedicineDropdown(true);
  }

  useEffect(() => {
    if (!showMedicineDropdown) return;
    const close = () => setShowMedicineDropdown(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [showMedicineDropdown]);

  async function load() {
    try {
      const [medRes, adjRes] = await Promise.all([
        fetch("/api/medical-store/medicines"),
        fetch("/api/medical-store/adjustments"),
      ]);
      const medData = await medRes.json();
      const adjData = await adjRes.json();
      if (medRes.ok) setMedicines(medData.items ?? []);
      if (adjRes.ok) setHistory(adjData.adjustments ?? []);
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  useEffect(() => {
    void load();
    // Read after mount (not during render) so the server and the browser render the same first screen.
    if (new URLSearchParams(window.location.search).get("tab") === "count") setTab("count");
  }, []);

  useEffect(() => {
    setBatchId("");
    if (!medicineItemId) {
      setBatches([]);
      return;
    }
    let cancelled = false;
    setLoadingBatches(true);
    (async () => {
      try {
        const res = await fetch(`/api/medical-store/medicines/${medicineItemId}/batches`);
        const data = await res.json();
        if (!cancelled && res.ok) setBatches(data.batches ?? []);
      } catch {
        if (!cancelled) toast.error("Unable to load batches for this medicine.");
      } finally {
        if (!cancelled) setLoadingBatches(false);
      }
    })();
    return () => { cancelled = true; };
  }, [medicineItemId]);

  const medicine = medicines.find((m) => String(m.id) === medicineItemId);
  const batch = batches.find((b) => String(b.id) === batchId);

  function resetForm() {
    setMedicineItemId(""); setMedicineSearch(""); setBatchId(""); setBatches([]); setType("DAMAGE"); setQuantity(""); setReason("");
  }

  function selectMedicine(m: Medicine) {
    setMedicineItemId(String(m.id));
    setMedicineSearch(m.name);
    setShowMedicineDropdown(false);
  }

  async function submit() {
    if (!batchId) {
      toast.error("Select a medicine and batch to adjust.");
      return;
    }
    if (!Number(quantity) || Number(quantity) <= 0) {
      toast.error("Enter a valid quantity to remove.");
      return;
    }
    if (batch && Number(quantity) > Number(batch.quantityRemaining)) {
      toast.error(`Only ${batch.quantityRemaining} ${medicine?.unit.toLowerCase() ?? "units"} remaining in this batch.`);
      return;
    }
    if (!reason.trim()) {
      toast.error("Enter a reason for this adjustment.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/medical-store/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: Number(batchId), type, quantity: Number(quantity), reason: reason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to record the adjustment.");
        return;
      }
      toast.success("Stock adjustment recorded.");
      resetForm();
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  // Runs again when the list reloads after a new adjustment, so the search results stay current.
  useEffect(() => {
    const seq = ++historySearchSeq.current;
    const q = historySearch.trim();
    if (!q) return;
    const timer = setTimeout(async () => {
      setSearchingAdjustments(true);
      try {
        const res = await fetch(`/api/medical-store/adjustments?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (seq !== historySearchSeq.current) return;
        if (res.ok) setSearchedAdjustments(data.adjustments ?? []);
        else toast.error(data.error ?? "Unable to search adjustments.");
      } catch {
        if (seq === historySearchSeq.current) toast.error("Unable to reach the clinic server.");
      } finally {
        if (seq === historySearchSeq.current) setSearchingAdjustments(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [historySearch, history]);

  const searchActive = historySearch.trim() !== "";
  const shownHistory = searchActive ? (searchedAdjustments ?? []) : history;
  const historyPageCount = Math.max(1, Math.ceil(shownHistory.length / historyPageSize));
  const visibleHistory = shownHistory.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize);
  const firstHistoryRecord = shownHistory.length === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const lastHistoryRecord = Math.min(historyPage * historyPageSize, shownHistory.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Stock Adjustments
          </Heading>
        </Box>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p={{ base: "20px", md: "28px" }} mb="8" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex mb="5" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <HStack>
              <Flex w="36px" h="36px" bg="#e9f1ef" color={tab === "count" ? "#126b68" : "#b26732"} borderRadius="9px" align="center" justify="center">
                <FontAwesomeIcon icon={tab === "count" ? faClipboardCheck : faTriangleExclamation} />
              </Flex>
              <Heading size="sm">{tab === "count" ? "Stock Count" : "Adjust Stock"}</Heading>
            </HStack>
            <Segmented
              options={[{ value: "single", label: "Adjust one batch" }, { value: "count", label: "Stock count" }]}
              value={tab}
              onChange={setTab}
            />
          </Flex>
          {tab === "count" ? (
            <StockCountSheet onSaved={load} />
          ) : (
          <>
          <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="5" mb="5">
            <Field.Root required>
              <Field.Label fontWeight="700">Medicine</Field.Label>
              <Box position="relative">
                <Input
                  ref={medicineInputRef}
                  placeholder="Search medicine…"
                  value={medicineSearch}
                  bg={medicineItemId ? "#f0faf7" : "white"}
                  borderColor={medicineItemId ? "#126b68" : undefined}
                  onChange={(e) => {
                    setMedicineSearch(e.target.value);
                    setMedicineItemId("");
                    openMedicineSearch();
                  }}
                  onFocus={openMedicineSearch}
                  onBlur={() => setTimeout(() => setShowMedicineDropdown(false), 150)}
                />
                {showMedicineDropdown && dropdownRect && createPortal(
                  <Box
                    position="fixed"
                    top={`${dropdownRect.top}px`}
                    left={`${dropdownRect.left}px`}
                    width={`${dropdownRect.width}px`}
                    mt="1"
                    bg="white"
                    border="1.5px solid #126b68"
                    borderRadius="8px"
                    boxShadow="0 8px 24px rgba(18,59,59,0.15)"
                    zIndex="1000"
                  >
                    {medicines.filter((m) => m.name.toLowerCase().includes(medicineSearch.trim().toLowerCase())).length === 0 ? (
                      <Box px="3" py="2"><Text fontSize="xs" color="#77908b">No medicines found.</Text></Box>
                    ) : (
                      medicines
                        .filter((m) => m.name.toLowerCase().includes(medicineSearch.trim().toLowerCase()))
                        .map((m) => (
                          <Box
                            key={m.id}
                            px="3"
                            py="2"
                            cursor="pointer"
                            _hover={{ bg: "#f0faf7" }}
                            borderBottom="1px solid #f0f4f3"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => selectMedicine(m)}
                          >
                            <Text fontSize="sm" fontWeight="700" color="#123d3b">{m.name}</Text>
                          </Box>
                        ))
                    )}
                  </Box>,
                  document.body
                )}
              </Box>
            </Field.Root>

            <Field.Root required>
              <Field.Label fontWeight="700">Batch</Field.Label>
              <NativeSelect.Root>
                <NativeSelect.Field value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                  <option value="">{loadingBatches ? "Loading batches…" : medicineItemId ? "Select batch" : "Select a medicine first"}</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchNumber || `Batch #${b.id}`} — {b.quantityRemaining} left — exp {new Date(b.expiryDate).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })}
                    </option>
                  ))}
                </NativeSelect.Field>
              </NativeSelect.Root>
              {batch && (
                <Text fontSize="10px" color="#77908b" mt="1">
                  {batch.quantityRemaining} {medicine?.unit.toLowerCase()} remaining in this batch.
                </Text>
              )}
            </Field.Root>

            <Field.Root required>
              <Field.Label fontWeight="700">Adjustment Type</Field.Label>
              <NativeSelect.Root>
                <NativeSelect.Field value={type} onChange={(e) => setType(e.target.value)}>
                  {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Field.Root>

            <Field.Root required>
              <Field.Label fontWeight="700">Quantity to Remove {medicine ? `(${medicine.unit.toLowerCase()})` : ""}</Field.Label>
              <Input type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 5" />
            </Field.Root>
          </Grid>

          <Field.Root required mb="5">
            <Field.Label fontWeight="700">Reason</Field.Label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Carton dropped and 5 bottles broke in storage" rows={2} />
          </Field.Root>

          <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} onClick={submit}>
            Record Adjustment
          </Button>
          </>
          )}
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Recent Adjustments</Heading>
            <SearchBox value={historySearch} onChange={(v) => { setHistorySearch(v); setHistoryPage(1); }} placeholder="Search medicine, batch #, type, reason or user" width={{ base: "full", md: "360px" }} />
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader>Batch</Table.ColumnHeader>
                  <Table.ColumnHeader>Type</Table.ColumnHeader>
                  <Table.ColumnHeader>Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader>Reason</Table.ColumnHeader>
                  <Table.ColumnHeader>By</Table.ColumnHeader>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownHistory.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={7}><Text py="8" textAlign="center" color="#77908b">{searchActive ? (searchingAdjustments || searchedAdjustments === null ? "Searching…" : "No adjustment matches your search.") : "No adjustments recorded yet."}</Text></Table.Cell></Table.Row>
                ) : (
                  visibleHistory.map((a) => (
                    <Table.Row key={a.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="700" fontSize="sm">{a.medicineName}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68">{a.batchNumber || "—"}</Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={typeColor[a.type] ?? "gray"} borderRadius="full">{a.type}</Badge>
                      </Table.Cell>
                      <Table.Cell fontWeight="700" color={a.direction === "IN" ? "#22633e" : "#a34258"}>{a.direction === "IN" ? "+" : "-"}{a.quantity}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="240px">{a.reason || "—"}</Table.Cell>
                      <Table.Cell fontSize="xs">{a.adjustedBy}</Table.Cell>
                      <Table.Cell fontSize="xs">{new Date(a.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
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
              {Array.from({ length: historyPageCount }, (_, index) => index + 1).map((p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={p === historyPage ? "solid" : "outline"}
                  bg={p === historyPage ? "#123d3b" : undefined}
                  color={p === historyPage ? "white" : undefined}
                  onClick={() => setHistoryPage(p)}
                >
                  {p}
                </Button>
              ))}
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
