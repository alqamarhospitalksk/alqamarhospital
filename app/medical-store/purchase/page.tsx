"use client";
import { DateInput } from "../../date-input";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Button, Flex, Heading, HStack, Input, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBoxesStacked, faChevronDown, faMagnifyingGlass, faPlus, faTrash, faTruckMedical, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { formatDate, formatTime } from "../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../table-pdf";
import { SearchBox, searchFilterLabel } from "../../search-box";
import { useConfirm } from "../../confirm-dialog";
import { EditRequestButton, StoreEditRequestDialog, StoreEditRequestsCard, useStoreEditRequests } from "../store-edit-request";

type PackagingLevel = { level: number; name: string; unitsInLevel: number; cumulativeUnits: number };
type Medicine = { id: number; name: string; unit: string; salePrice: string; packagingLevels: PackagingLevel[]; lastPurchaseCostPerPack: number | null; lastPurchaseUnitsPerPack: number | null };
type Supplier = { id: number; name: string };
type PurchaseLine = {
  medicineItemId: string;
  search: string;
  batchNumber: string;
  levelName: string;
  quantityAtLevel: string;
  totalCost: string;
  // Selling price of one salePriceLevel pack (carton, box, strip, tablet...). The server turns it into a price per base unit.
  salePrice: string;
  salePriceLevel: string;
  expiryDate: string;
};
type PurchaseHistoryItem = {
  id: number;
  purchaseNumber: string;
  supplier: string;
  totalCost: string;
  createdAt: string;
  createdBy: string;
  batches: { medicineName: string; batchNumber: string | null; packsReceived: string | null; receivedLevelName: string | null; quantityReceived: string; salePrice: number; unit: string; expiryDate: string }[];
};

const emptySupplierForm = { name: "", contactPerson: "", phone: "", address: "" };

const emptyLine: PurchaseLine = { medicineItemId: "", search: "", batchNumber: "", levelName: "", quantityAtLevel: "", totalCost: "", salePrice: "", salePriceLevel: "", expiryDate: "" };

function levelOptions(medicine: Medicine | undefined) {
  if (!medicine) return [];
  // Sorted by actual pack size (cumulativeUnits), not the stored level index — guarantees
  // the biggest pack (e.g. Carton) always comes first and the base unit always comes last,
  // regardless of what order the levels happened to be entered in on the Catalog page.
  const packLevels = medicine.packagingLevels.slice().sort((a, b) => b.cumulativeUnits - a.cumulativeUnits).map((l) => ({ name: l.name, cumulativeUnits: l.cumulativeUnits }));
  return [...packLevels, { name: medicine.unit, cumulativeUnits: 1 }];
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const lower = (name: string) => name.toLowerCase();

// How many base units one pack of `levelName` holds (1 for the base unit).
function unitsOf(medicine: Medicine | undefined, levelName: string) {
  return levelOptions(medicine).find((o) => o.name === levelName)?.cumulativeUnits ?? 0;
}

// The typed sale price as a price per base unit, the way the server stores it.
function salePricePerUnit(line: PurchaseLine, medicine: Medicine | undefined) {
  const units = unitsOf(medicine, line.salePriceLevel);
  const price = Number(line.salePrice);
  return units > 0 && line.salePrice !== "" && Number.isFinite(price) && price > 0 ? round2(price / units) : null;
}

// The same price for a different pack size, so switching "per Box" to "per Strip" keeps the price, not the number.
function convertPrice(value: string, fromUnits: number, toUnits: number) {
  const price = Number(value);
  if (value === "" || !Number.isFinite(price) || fromUnits <= 0 || toUnits <= 0) return value;
  return String(round2((price / fromUnits) * toUnits));
}

const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
// A cost per unit this many times above or below the last purchase is most likely a typing slip
// (a unit price typed as the total, or the other way round).
const COST_JUMP_FACTOR = 3;

// What one base unit costs on a line: the Total Cost is for the whole quantity, so divide by the units.
function unitCostOf(line: PurchaseLine, medicine: Medicine | undefined) {
  const chosen = levelOptions(medicine).find((o) => o.name === line.levelName);
  const units = Number(line.quantityAtLevel || 0) * (chosen?.cumulativeUnits ?? 0);
  const total = Number(line.totalCost);
  return units > 0 && line.totalCost !== "" && Number.isFinite(total) ? total / units : null;
}

export default function PurchasePage() {
  const [confirm, confirmDialog] = useConfirm();
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [history, setHistory] = useState<PurchaseHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  // Recent Purchases search: the server looks through every purchase (purchase #, supplier, medicine or
  // batch #), so one older than the latest 50 can still be found.
  const [historySearch, setHistorySearch] = useState("");
  const [searchedPurchases, setSearchedPurchases] = useState<PurchaseHistoryItem[] | null>(null);
  const [searchingPurchases, setSearchingPurchases] = useState(false);
  // Only the newest search may fill the list: an older, slower reply must not overwrite it.
  const historySearchSeq = useRef(0);
  const [supplierId, setSupplierId] = useState("");
  // The supplier dropdown opens a list with its own search box, so a long list can be filtered by typing.
  const [supplierListOpen, setSupplierListOpen] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState("");
  const supplierPickerRef = useRef<HTMLDivElement | null>(null);
  // "Add" beside the dropdown: a dialog over this page, so the purchase being typed is kept as it is.
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [supplierForm, setSupplierForm] = useState(emptySupplierForm);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [lines, setLines] = useState<PurchaseLine[]>([{ ...emptyLine }]);
  const [saving, setSaving] = useState(false);
  // A purchase entered wrongly is corrected through management's approval, not changed here.
  const editRequests = useStoreEditRequests("PURCHASE_EDIT");
  const [editingId, setEditingId] = useState<number | null>(null);

  // Rendered via a portal (see openMedicineSearch below) rather than positioned relative to
  // its own input — the input sits inside a horizontally-scrolling table (`overflowX="auto"`),
  // and any `overflow-x` other than `visible` forces the browser to clip the Y axis too.
  const [openMedicineDropdown, setOpenMedicineDropdown] = useState<number | null>(null);
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const medicineInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  function openMedicineSearch(index: number) {
    const el = medicineInputRefs.current.get(index);
    if (el) {
      const rect = el.getBoundingClientRect();
      setDropdownRect({ top: rect.bottom, left: rect.left, width: rect.width });
    }
    setOpenMedicineDropdown(index);
  }

  useEffect(() => {
    if (openMedicineDropdown === null) return;
    const close = () => setOpenMedicineDropdown(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [openMedicineDropdown]);

  async function load() {
    try {
      const [medRes, supRes, purRes] = await Promise.all([
        fetch("/api/medical-store/medicines"),
        fetch("/api/medical-store/suppliers"),
        fetch("/api/medical-store/purchases"),
      ]);
      const medData = await medRes.json();
      const supData = await supRes.json();
      const purData = await purRes.json();
      if (medRes.ok) setMedicines(medData.items ?? []);
      if (supRes.ok) setSuppliers(supData.suppliers ?? []);
      if (purRes.ok) setHistory(purData.purchases ?? []);
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  // Close the supplier list on a click anywhere outside it.
  useEffect(() => {
    if (!supplierListOpen) return;
    const closeOutside = (event: MouseEvent) => {
      if (supplierPickerRef.current && !supplierPickerRef.current.contains(event.target as Node)) setSupplierListOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [supplierListOpen]);

  function toggleSupplierList() {
    setSupplierSearch("");
    setSupplierListOpen((open) => !open);
  }

  function chooseSupplier(supplier: Supplier) {
    setSupplierId(String(supplier.id));
    setSupplierListOpen(false);
  }

  function openAddSupplier() {
    setSupplierListOpen(false);
    setSupplierForm(emptySupplierForm);
    setAddingSupplier(true);
  }

  async function saveSupplier() {
    const name = supplierForm.name.trim();
    if (!name) {
      toast.error("Enter a supplier name.");
      return;
    }
    // Two records for one supplier would split what is owed to it, so stop an exact duplicate here.
    if (suppliers.some((s) => s.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error(`${name} is already in the supplier list. Select it from the dropdown.`);
      return;
    }
    setSavingSupplier(true);
    try {
      const res = await fetch("/api/medical-store/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...supplierForm, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Unable to add the supplier.");
        return;
      }
      const created = data.supplier as Supplier;
      setSuppliers((prev) => [...prev, { id: created.id, name: created.name }].sort((a, b) => a.name.localeCompare(b.name)));
      setSupplierId(String(created.id));
      setAddingSupplier(false);
      toast.success(`Supplier ${created.name} added and selected.`);
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSavingSupplier(false);
    }
  }

  function updateLine(index: number, patch: Partial<PurchaseLine>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function selectMedicine(index: number, medicineItemId: string) {
    const medicine = medicines.find((m) => String(m.id) === medicineItemId);
    const options = levelOptions(medicine);
    const level = options[0]?.name ?? "";
    // The sale price starts as the last purchase's, for the same pack; staff only change it when the price changed.
    const latest = Number(medicine?.salePrice ?? 0);
    updateLine(index, {
      medicineItemId,
      search: medicine?.name ?? "",
      levelName: level,
      quantityAtLevel: "",
      totalCost: "",
      salePriceLevel: level,
      salePrice: latest > 0 ? String(round2(latest * (options[0]?.cumulativeUnits ?? 1))) : "",
    });
    setOpenMedicineDropdown(null);
  }

  function addLine() {
    setLines((prev) => [...prev, { ...emptyLine }]);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
    setOpenMedicineDropdown(null);
  }

  async function submit() {
    if (!supplierId) {
      toast.error("Select a supplier.");
      return;
    }
    const validLines = lines.filter((l) => l.medicineItemId && l.levelName && l.quantityAtLevel && l.totalCost && l.expiryDate);
    if (validLines.length === 0) {
      toast.error("Add at least one complete purchase line (medicine, packaging level, quantity, total cost, sale price, expiry).");
      return;
    }
    const unpriced = validLines.find((l) => salePricePerUnit(l, medicines.find((m) => String(m.id) === l.medicineItemId)) == null);
    if (unpriced) {
      toast.error(`Enter the sale price for ${unpriced.search || "every line"}.`);
      return;
    }
    // The Total Cost drives every profit figure, so ask before saving a cost that looks wrong.
    const doubts: string[] = [];
    for (const l of validLines) {
      const medicine = medicines.find((m) => String(m.id) === l.medicineItemId);
      const unitCost = unitCostOf(l, medicine);
      if (!medicine || unitCost == null) continue;
      const salePrice = salePricePerUnit(l, medicine) ?? 0;
      const lastUnitCost = medicine.lastPurchaseCostPerPack != null && medicine.lastPurchaseUnitsPerPack ? medicine.lastPurchaseCostPerPack / medicine.lastPurchaseUnitsPerPack : null;
      if (salePrice > 0 && unitCost >= salePrice) {
        doubts.push(`${medicine.name}: costs ${pkr(unitCost)} per ${medicine.unit.toLowerCase()}, but it would sell for only ${pkr(salePrice)}. Check the Total Cost and the Sale Price (and its "per box / strip / tablet").`);
      } else if (lastUnitCost && lastUnitCost > 0 && (unitCost > lastUnitCost * COST_JUMP_FACTOR || unitCost < lastUnitCost / COST_JUMP_FACTOR)) {
        doubts.push(`${medicine.name}: costs ${pkr(unitCost)} per ${medicine.unit.toLowerCase()}, but the last purchase was ${pkr(lastUnitCost)}.`);
      }
    }
    if (doubts.length > 0) {
      const proceed = await confirm({
        title: "Please check the cost and sale price",
        message: (
          <Box>
            <Text fontSize="sm" color="#3e5e58" lineHeight="1.6" mb="2">Total Cost is the full amount paid for the whole quantity, not the price of one unit, and the Sale Price is for the pack chosen next to it. These lines look unusual:</Text>
            <Box as="ul" pl="5" mb="2" fontSize="sm" color="#a34258" fontWeight="600">
              {doubts.map((d) => <li key={d}>{d}</li>)}
            </Box>
            <Text fontSize="sm" color="#3e5e58">Are these figures correct?</Text>
          </Box>
        ),
        confirmLabel: "Yes, record purchase",
        cancelLabel: "No, let me fix it",
        tone: "danger",
      });
      if (!proceed) return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/medical-store/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId: Number(supplierId),
          lines: validLines.map((l) => ({
            medicineItemId: Number(l.medicineItemId),
            batchNumber: l.batchNumber,
            levelName: l.levelName,
            quantityAtLevel: Number(l.quantityAtLevel),
            totalCost: Number(l.totalCost),
            salePrice: Number(l.salePrice),
            salePriceLevel: l.salePriceLevel,
            expiryDate: l.expiryDate,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to record purchase.");
        return;
      }
      toast.success(`Purchase ${data.purchase.purchaseNumber} recorded — PKR ${data.purchase.totalCost}.`);
      setSupplierId("");
      setLines([{ ...emptyLine }]);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  // Runs again when the list reloads after a new purchase, so the search results stay current.
  useEffect(() => {
    const seq = ++historySearchSeq.current;
    const q = historySearch.trim();
    if (!q) return;
    const timer = setTimeout(async () => {
      setSearchingPurchases(true);
      try {
        const res = await fetch(`/api/medical-store/purchases?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (seq !== historySearchSeq.current) return;
        if (res.ok) setSearchedPurchases(data.purchases ?? []);
        else toast.error(data.error ?? "Unable to search purchases.");
      } catch {
        if (seq === historySearchSeq.current) toast.error("Unable to reach the clinic server.");
      } finally {
        if (seq === historySearchSeq.current) setSearchingPurchases(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [historySearch, history]);

  const searchActive = historySearch.trim() !== "";
  const shownHistory = searchActive ? (searchedPurchases ?? []) : history;
  const historyPageCount = Math.max(1, Math.ceil(shownHistory.length / historyPageSize));
  const visibleHistory = shownHistory.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize);
  const selectedSupplier = suppliers.find((s) => String(s.id) === supplierId);
  const supplierNeedle = supplierSearch.trim().toLowerCase();
  const matchingSuppliers = supplierNeedle ? suppliers.filter((s) => s.name.toLowerCase().includes(supplierNeedle)) : suppliers;

  const firstHistoryRecord = shownHistory.length === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const lastHistoryRecord = Math.min(historyPage * historyPageSize, shownHistory.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Purchase (Stock In)
          </Heading>
        </Box>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p={{ base: "20px", md: "28px" }} mb="8" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <HStack mb="5">
            <Flex w="36px" h="36px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
              <FontAwesomeIcon icon={faBoxesStacked} />
            </Flex>
            <Heading size="sm">New Purchase</Heading>
          </HStack>
          <Box mb="4" maxW="460px">
            <Text fontSize="sm" fontWeight="700" mb="2">Supplier</Text>
            <HStack gap="2" align="flex-start">
              <Box position="relative" flex="1" ref={supplierPickerRef}>
                {/* Looks like the usual dropdown; opening it shows a search box above the list. */}
                <Button
                  type="button"
                  w="full"
                  justifyContent="space-between"
                  variant="outline"
                  bg="white"
                  borderColor={supplierListOpen ? "#126b68" : "#d7e2df"}
                  fontWeight={supplierId ? "600" : "400"}
                  color={supplierId ? "#17252b" : "#77908b"}
                  onClick={toggleSupplierList}
                  aria-haspopup="listbox"
                  aria-expanded={supplierListOpen}
                >
                  <Text as="span" truncate>{selectedSupplier?.name ?? (suppliers.length === 0 ? "No suppliers yet" : "Select supplier")}</Text>
                  <FontAwesomeIcon icon={faChevronDown} fontSize="12px" />
                </Button>
                {supplierListOpen && (
                  <Box position="absolute" top="100%" left="0" right="0" mt="1" bg="white" border="1.5px solid #126b68" borderRadius="8px" boxShadow="0 8px 24px rgba(18,59,59,0.15)" zIndex="50" overflow="hidden">
                    <Box p="2" borderBottom="1px solid #edf2f0" position="relative">
                      <Box position="absolute" left="5" top="50%" transform="translateY(-50%)" color="#77908b" fontSize="12px" pointerEvents="none">
                        <FontAwesomeIcon icon={faMagnifyingGlass} />
                      </Box>
                      <Input
                        size="sm"
                        pl="8"
                        autoFocus
                        placeholder="Search supplier…"
                        value={supplierSearch}
                        onChange={(e) => setSupplierSearch(e.target.value)}
                        onKeyDown={(e) => {
                          // Enter picks the first match; Escape closes the list.
                          if (e.key === "Enter" && matchingSuppliers[0]) { e.preventDefault(); chooseSupplier(matchingSuppliers[0]); }
                          if (e.key === "Escape") setSupplierListOpen(false);
                        }}
                      />
                    </Box>
                    <Box maxH="240px" overflowY="auto" role="listbox">
                      {matchingSuppliers.length === 0 ? (
                        <Box px="3" py="3">
                          <Text fontSize="xs" color="#77908b">
                            {suppliers.length === 0 ? "No suppliers yet. Use Add to create one." : `No supplier matches "${supplierSearch.trim()}".`}
                          </Text>
                        </Box>
                      ) : (
                        matchingSuppliers.map((s) => (
                          <Box
                            key={s.id}
                            role="option"
                            aria-selected={String(s.id) === supplierId}
                            px="3"
                            py="2"
                            cursor="pointer"
                            bg={String(s.id) === supplierId ? "#f0faf7" : undefined}
                            _hover={{ bg: "#f0faf7" }}
                            borderBottom="1px solid #f0f4f3"
                            onClick={() => chooseSupplier(s)}
                          >
                            <Text fontSize="sm" fontWeight={String(s.id) === supplierId ? "800" : "600"} color="#123d3b">{s.name}</Text>
                          </Box>
                        ))
                      )}
                    </Box>
                  </Box>
                )}
              </Box>
              <Button type="button" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={openAddSupplier} title="Add a new supplier">
                <FontAwesomeIcon icon={faPlus} />
                &nbsp; Add
              </Button>
            </HStack>
          </Box>

          <Box overflowX="auto" mb="4">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader>Batch #</Table.ColumnHeader>
                  <Table.ColumnHeader>Received As</Table.ColumnHeader>
                  <Table.ColumnHeader>Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader whiteSpace="nowrap">Total Units</Table.ColumnHeader>
                  <Table.ColumnHeader whiteSpace="nowrap">Total Cost (PKR)</Table.ColumnHeader>
                  <Table.ColumnHeader whiteSpace="nowrap">Sale Price (PKR)</Table.ColumnHeader>
                  <Table.ColumnHeader>Expiry Date</Table.ColumnHeader>
                  <Table.ColumnHeader></Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {lines.map((line, index) => {
                  const medicine = medicines.find((m) => String(m.id) === line.medicineItemId);
                  const options = levelOptions(medicine);
                  const chosen = options.find((o) => o.name === line.levelName);
                  const totalUnits = Number(line.quantityAtLevel || 0) * (chosen?.cumulativeUnits ?? 0);
                  const matches = medicines.filter((m) => m.name.toLowerCase().includes(line.search.trim().toLowerCase()));
                  return (
                    <Table.Row key={index}>
                      <Table.Cell minW="200px">
                        <Box position="relative">
                          <Input
                            ref={(el) => {
                              if (el) medicineInputRefs.current.set(index, el);
                              else medicineInputRefs.current.delete(index);
                            }}
                            size="sm"
                            placeholder="Search medicine…"
                            value={line.search}
                            bg={line.medicineItemId ? "#f0faf7" : "white"}
                            borderColor={line.medicineItemId ? "#126b68" : undefined}
                            onChange={(e) => {
                              updateLine(index, { search: e.target.value, medicineItemId: "" });
                              openMedicineSearch(index);
                            }}
                            onFocus={() => openMedicineSearch(index)}
                            onBlur={() => setTimeout(() => setOpenMedicineDropdown((cur) => (cur === index ? null : cur)), 150)}
                          />
                          {openMedicineDropdown === index && dropdownRect && createPortal(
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
                              {matches.length === 0 ? (
                                <Box px="3" py="2"><Text fontSize="xs" color="#77908b">No medicines found.</Text></Box>
                              ) : (
                                matches.map((m) => (
                                  <Box
                                    key={m.id}
                                    px="3"
                                    py="2"
                                    cursor="pointer"
                                    _hover={{ bg: "#f0faf7" }}
                                    borderBottom="1px solid #f0f4f3"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => selectMedicine(index, String(m.id))}
                                  >
                                    <Text fontSize="sm" fontWeight="700" color="#123d3b">{m.name}</Text>
                                  </Box>
                                ))
                              )}
                            </Box>,
                            document.body
                          )}
                        </Box>
                      </Table.Cell>
                      <Table.Cell><Input size="sm" value={line.batchNumber} onChange={(e) => updateLine(index, { batchNumber: e.target.value })} /></Table.Cell>
                      <Table.Cell w="130px">
                        <NativeSelect.Root size="sm">
                          <NativeSelect.Field
                            value={line.levelName}
                            onChange={(e) => {
                              const next = e.target.value;
                              // A sale price that was for the received pack follows it to the new pack size.
                              if (line.salePriceLevel === line.levelName) {
                                updateLine(index, { levelName: next, salePriceLevel: next, salePrice: convertPrice(line.salePrice, unitsOf(medicine, line.levelName), unitsOf(medicine, next)) });
                              } else {
                                updateLine(index, { levelName: next });
                              }
                            }}
                          >
                            {options.length === 0 && <option value="">Select medicine first</option>}
                            {options.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
                          </NativeSelect.Field>
                        </NativeSelect.Root>
                      </Table.Cell>
                      <Table.Cell w="90px">
                        <Input size="sm" type="number" min="0" value={line.quantityAtLevel} onChange={(e) => updateLine(index, { quantityAtLevel: e.target.value })} />
                      </Table.Cell>
                      <Table.Cell fontSize="xs" fontWeight="700" color="#126b68">
                        {totalUnits > 0 ? `${totalUnits} ${medicine?.unit.toLowerCase() ?? "units"}` : "—"}
                      </Table.Cell>
                      <Table.Cell w="130px">
                        <Input size="sm" type="number" min="0" step="0.01" value={line.totalCost} onChange={(e) => updateLine(index, { totalCost: e.target.value })} />
                        {(() => {
                          // Shown live so a total typed as a unit price is spotted straight away.
                          const unitCost = unitCostOf(line, medicine);
                          return unitCost != null && medicine ? <Text fontSize="10px" fontWeight="700" color="#126b68" mt="1">= {pkr(unitCost)} per {medicine.unit.toLowerCase()}</Text> : null;
                        })()}
                        {medicine?.lastPurchaseCostPerPack != null && (
                          <Text fontSize="10px" color="#77908b" mt="1">Last paid: PKR {medicine.lastPurchaseCostPerPack} for {medicine.lastPurchaseUnitsPerPack} {medicine.unit.toLowerCase()}</Text>
                        )}
                      </Table.Cell>
                      <Table.Cell minW="190px">
                        <HStack gap="1">
                          <Input size="sm" w="90px" type="number" min="0" step="0.01" placeholder="required" value={line.salePrice} onChange={(e) => updateLine(index, { salePrice: e.target.value })} />
                          <NativeSelect.Root size="sm" w="100px">
                            <NativeSelect.Field
                              value={line.salePriceLevel}
                              onChange={(e) => updateLine(index, { salePriceLevel: e.target.value, salePrice: convertPrice(line.salePrice, unitsOf(medicine, line.salePriceLevel), unitsOf(medicine, e.target.value)) })}
                            >
                              {options.length === 0 && <option value="">—</option>}
                              {options.map((o) => <option key={o.name} value={o.name}>per {lower(o.name)}</option>)}
                            </NativeSelect.Field>
                          </NativeSelect.Root>
                        </HStack>
                        {(() => {
                          // Spells out what one base unit will sell for, so a box price typed "per strip" is spotted.
                          const perUnit = salePricePerUnit(line, medicine);
                          if (!medicine) return null;
                          return (
                            <>
                              {perUnit != null && line.salePriceLevel !== medicine.unit && (
                                <Text fontSize="10px" fontWeight="700" color="#126b68" mt="1">= {pkr(perUnit)} per {lower(medicine.unit)}</Text>
                              )}
                              {Number(medicine.salePrice) > 0 && (
                                <Text fontSize="10px" color="#77908b" mt="1">Last price: {pkr(Number(medicine.salePrice))} per {lower(medicine.unit)}</Text>
                              )}
                            </>
                          );
                        })()}
                      </Table.Cell>
                      <Table.Cell w="160px"><DateInput size="sm" value={line.expiryDate} onChange={(e) => updateLine(index, { expiryDate: e.target.value })} /></Table.Cell>
                      <Table.Cell>
                        <Button size="xs" variant="ghost" color="#a34258" onClick={() => removeLine(index)} disabled={lines.length === 1}>
                          <FontAwesomeIcon icon={faTrash} />
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table.Root>
          </Box>

          <HStack justify="space-between">
            <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={addLine}>
              <FontAwesomeIcon icon={faPlus} />
              &nbsp; Add Line
            </Button>
            <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} onClick={submit}>
              Record Purchase
            </Button>
          </HStack>
        </Box>

        {confirmDialog}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
            <Heading size="sm">Recent Purchases</Heading>
            <HStack gap="3" flexWrap="wrap">
              <SearchBox value={historySearch} onChange={(v) => { setHistorySearch(v); setHistoryPage(1); }} placeholder="Search purchase #, supplier, medicine or batch #" />
              <TablePdfButton
                build={() => {
                  const total = shownHistory.reduce((sum, p) => sum + Number(p.totalCost), 0);
                  return {
                    title: "Purchases (stock in)",
                    landscape: true,
                    filter: pdfFilter([searchActive ? "Purchases matching the search (latest 50)" : "Latest purchases on the Purchase page", searchFilterLabel(historySearch)]),
                    summary: [
                      { label: "Purchases", value: String(shownHistory.length) },
                      { label: "Total cost", value: `PKR ${pdfMoney(total)}` },
                    ],
                    sections: [{
                      columns: [pdfCol("Date / time"), pdfCol("Purchase #"), pdfCol("Supplier"), pdfCol("Medicines (quantity received, sale price)"), pdfNum("Total cost"), pdfCol("By")],
                      rows: shownHistory.map((p) => [
                        `${formatDate(p.createdAt)} ${formatTime(p.createdAt)}`,
                        p.purchaseNumber,
                        p.supplier,
                        p.batches
                          .map((b) => `${b.medicineName}${b.batchNumber ? ` [${b.batchNumber}]` : ""}: ${b.packsReceived ? `${b.packsReceived} ${lower(b.receivedLevelName ?? "unit")} = ` : ""}${b.quantityReceived} ${lower(b.unit)} @ PKR ${b.salePrice}/${lower(b.unit)}`)
                          .join("; "),
                        pdfMoney(p.totalCost),
                        p.createdBy,
                      ]),
                      totals: ["Total", "", "", "", pdfMoney(total), ""],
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
                  <Table.ColumnHeader>Purchase #</Table.ColumnHeader>
                  <Table.ColumnHeader>Supplier</Table.ColumnHeader>
                  <Table.ColumnHeader>Items</Table.ColumnHeader>
                  <Table.ColumnHeader>Total Cost</Table.ColumnHeader>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shownHistory.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={6}><Text py="8" textAlign="center" color="#77908b">{searchActive ? (searchingPurchases || searchedPurchases === null ? "Searching…" : "No purchase matches your search.") : "No purchases recorded yet."}</Text></Table.Cell></Table.Row>
                ) : (
                  visibleHistory.map((p) => (
                    <Table.Row key={p.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">{p.purchaseNumber}</Table.Cell>
                      <Table.Cell fontSize="sm">{p.supplier}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68">
                        {p.batches
                          .map((b) => `${b.packsReceived ? `${b.medicineName} (${b.packsReceived} ${b.receivedLevelName ?? "unit"} = ${b.quantityReceived})` : `${b.medicineName} (${b.quantityReceived})`} @ PKR ${b.salePrice}/${lower(b.unit)}`)
                          .join(", ")}
                      </Table.Cell>
                      <Table.Cell fontWeight="800" color="#123d3b">PKR {p.totalCost}</Table.Cell>
                      <Table.Cell fontSize="sm">{new Date(p.createdAt).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })}</Table.Cell>
                      <Table.Cell><EditRequestButton pending={editRequests.pendingFor(p.id)} onClick={() => setEditingId(p.id)} /></Table.Cell>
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

        <StoreEditRequestsCard requests={editRequests.requests} myId={editRequests.myId} onChanged={() => void editRequests.reload()} />
        {editingId !== null && (
          <StoreEditRequestDialog kind="PURCHASE_EDIT" entityId={editingId} onClose={() => setEditingId(null)} onSent={() => void editRequests.reload()} />
        )}
      </Box>

      {/* Add supplier: the same fields as the Suppliers page. Closing it (Add or Cancel) leaves the purchase as it was. */}
      {addingSupplier && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faTruckMedical} />
                <Heading size="sm" color="white">Add Supplier</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setAddingSupplier(false)} aria-label="Close">
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box
              as="form"
              p="24px"
              onSubmit={(e: React.FormEvent) => {
                e.preventDefault();
                void saveSupplier();
              }}
            >
              <Text fontSize="sm" fontWeight="700" mb="1">Name (required)</Text>
              <Input mb="3" autoFocus value={supplierForm.name} onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })} placeholder="e.g. City Pharma Distributors" />
              <Text fontSize="sm" fontWeight="700" mb="1">Contact person</Text>
              <Input mb="3" value={supplierForm.contactPerson} onChange={(e) => setSupplierForm({ ...supplierForm, contactPerson: e.target.value })} />
              <Text fontSize="sm" fontWeight="700" mb="1">Phone</Text>
              <Input mb="3" value={supplierForm.phone} onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })} />
              <Text fontSize="sm" fontWeight="700" mb="1">Address</Text>
              <Input mb="5" value={supplierForm.address} onChange={(e) => setSupplierForm({ ...supplierForm, address: e.target.value })} />
              <Flex justify="flex-end" gap="3">
                <Button type="button" variant="outline" borderColor="#cbd5e1" onClick={() => setAddingSupplier(false)}>Cancel</Button>
                <Button type="submit" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={savingSupplier} disabled={!supplierForm.name.trim()}>
                  Add
                </Button>
              </Flex>
            </Box>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
