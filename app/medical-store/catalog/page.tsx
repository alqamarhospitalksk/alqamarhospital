"use client";

import { FormEvent, useEffect, useState } from "react";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMagnifyingGlass, faPen, faPlus, faPrescriptionBottleMedical, faTag, faTrash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { TablePdfButton, pdfCol, pdfFilter, pdfNum } from "../../table-pdf";
import { clinicNow, clinicToday } from "../../../lib/clinic-date";
import { MEDICINE_CATEGORIES, baseUnitsFor } from "../../../lib/medical-store-packaging";
import { formatDate } from "../../../lib/format-date";

const categories = MEDICINE_CATEGORIES;
// Value of the last entry in the Category and Base Unit lists: it opens the "Add new" window instead of choosing a value.
const ADD_NEW = "__add_new__";

type PackagingLevel = { level: number; name: string; unitsInLevel: number; cumulativeUnits: number };

// Stock on the shelf with what each batch sells for (per base unit), earliest expiry first.
type StockBatch = { id: number; batchNumber: string | null; expiryDate: string; receivedAt: string; quantity: number; unitPrice: number };

type MedicineItem = {
  id: number;
  name: string;
  genericName: string | null;
  category: string;
  unit: string;
  packagingLevels: PackagingLevel[];
  // The latest purchase's price per base unit. Prices are set at Purchase, per batch.
  salePrice: string;
  stockBatches: StockBatch[];
  reorderLevel: string;
  active: boolean;
  totalQuantity: number;
  nearestExpiry: string | null;
  neverStocked: boolean;
  lowStock: boolean;
  expired: boolean;
  expiringSoon: boolean;
};

type LevelRow = { name: string; unitsInLevel: string };

const emptyForm = { name: "", genericName: "", category: "TABLET", unit: "TABLET", reorderLevel: "" };

// Pack sizes a price can be typed for, biggest first, ending with the base unit.
function priceLevels(item: MedicineItem) {
  const packs = item.packagingLevels.slice().sort((a, b) => b.cumulativeUnits - a.cumulativeUnits).map((l) => ({ name: l.name, units: l.cumulativeUnits }));
  return [...packs, { name: item.unit, units: 1 }];
}

function daysUntil(dateStr: string) {
  // Compare pure calendar dates in UTC on both sides — the expiry date is stored as
  // UTC midnight, so mixing it with a local-midnight "today" can round a day off
  // depending on the timezone (e.g. UTC+5 turned "9 days" into "10 days").
  // "Today" is the clinic's date (Pakistan, internet time), not the PC's own clock.
  const target = new Date(dateStr);
  const todayUTC = Date.parse(`${clinicToday()}T00:00:00Z`);
  const targetUTC = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  return Math.max(0, Math.round((targetUTC - todayUTC) / (24 * 60 * 60 * 1000)));
}

function cumulativePreview(unit: string, rows: LevelRow[]) {
  let cumulative = 1;
  return rows.map((row) => {
    const n = Number(row.unitsInLevel || 0);
    cumulative *= n > 0 ? n : 0;
    return { name: row.name || "(level)", cumulative };
  });
}

// Rough size order of common pack names, so the form can catch a level list typed upside down
// (e.g. "BOX contains 100 CARTONs"). Unknown names are never flagged for order.
// Single items (0) come in the small packs that hold them (1): a STRIP of 10 TABLETs, a BOTTLE of tablets.
const packSize: Record<string, number> = {
  TABLET: 0, CAPSULE: 0, PIECE: 0, VIAL: 0, AMPOULE: 0,
  STRIP: 1, BOTTLE: 1, TUBE: 1, SACHET: 1,
  PACK: 2, BOX: 3, CARTON: 4, CASE: 5,
};
// Tablets and capsules usually go strip -> box -> carton; other units straight into a box.
const levelPlaceholdersFor = (unit: string) =>
  ["TABLET", "CAPSULE"].includes(unit.trim().toUpperCase()) ? ["e.g. STRIP", "e.g. BOX", "e.g. CARTON"] : ["e.g. BOX", "e.g. CARTON", "e.g. CASE"];

// One message per row (null = fine), checked live while typing so mistakes show before saving.
function levelRowProblems(unit: string, rows: LevelRow[]): (string | null)[] {
  const base = unit.trim().toUpperCase();
  return rows.map((row, index) => {
    const name = row.name.trim().toUpperCase();
    if (!name) return null;
    if (/\d/.test(name)) return `Write only the pack name (like BOX), without numbers. The quantity goes in the next box.`;
    if (name === base) return `${name} is already the base unit. Give this pack a different name (e.g. BOX or PACK).`;
    if (rows.slice(0, index).some((r) => r.name.trim().toUpperCase() === name)) return `${name} is used twice. Each level needs its own name.`;
    const below = index === 0 ? base : rows[index - 1].name.trim().toUpperCase();
    if (packSize[name] && packSize[below] && packSize[name] <= packSize[below]) {
      return `A ${name} is not bigger than a ${below}. Start with the smallest pack and go bigger in each row.`;
    }
    return null;
  });
}

export default function MedicineCatalogPage() {
  const [items, setItems] = useState<MedicineItem[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [levelRows, setLevelRows] = useState<LevelRow[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  // Categories and base units added with "Add new" (kept in the database, see /api/medical-store/medicine-options).
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [customUnits, setCustomUnits] = useState<string[]>([]);
  const [addingOption, setAddingOption] = useState<"CATEGORY" | "UNIT" | null>(null);
  const [optionName, setOptionName] = useState("");
  const [optionSaving, setOptionSaving] = useState(false);
  // "Sale Prices" window: what each batch on the shelf sells for, with a way to correct it.
  const [priceItemId, setPriceItemId] = useState<number | null>(null);
  const [priceEdits, setPriceEdits] = useState<Record<number, { price: string; level: string }>>({});
  const [savingBatchId, setSavingBatchId] = useState<number | null>(null);

  async function loadOptions() {
    const res = await fetch("/api/medical-store/medicine-options").catch(() => null);
    const data = await res?.json().catch(() => ({}));
    if (res?.ok) {
      setCustomCategories(data.categories ?? []);
      setCustomUnits(data.units ?? []);
    }
  }

  async function saveOption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!addingOption) return;
    setOptionSaving(true);
    try {
      const res = await fetch("/api/medical-store/medicine-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: addingOption, name: optionName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Unable to save.");
        return;
      }
      // Show it in the list straight away and select it on the medicine being edited.
      if (addingOption === "CATEGORY") {
        setCustomCategories((current) => [...current, data.name].sort());
        const allowed = baseUnitsFor(data.name, customUnits);
        setForm((current) => ({ ...current, category: data.name, unit: allowed.includes(current.unit) ? current.unit : allowed[0] }));
      } else {
        setCustomUnits((current) => [...current, data.name].sort());
        setForm((current) => ({ ...current, unit: data.name }));
      }
      toast.success(`${addingOption === "CATEGORY" ? "Category" : "Base unit"} "${data.name}" added.`);
      setAddingOption(null);
      setOptionName("");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setOptionSaving(false);
    }
  }

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/medical-store/medicines");
      const data = await res.json();
      if (res.ok) setItems(data.items ?? []);
      else toast.error(data.error ?? "Unable to load the medicine catalog.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    void loadOptions();
  }, []);

  function openAddModal() {
    setEditingId(null);
    setForm(emptyForm);
    setLevelRows([]);
    setShowModal(true);
  }

  function openEditModal(item: MedicineItem) {
    setEditingId(item.id);
    setForm({
      name: item.name,
      genericName: item.genericName ?? "",
      category: item.category,
      unit: item.unit,
      reorderLevel: item.reorderLevel,
    });
    setLevelRows(
      item.packagingLevels
        .slice()
        .sort((a, b) => a.level - b.level)
        .map((l) => ({ name: l.name, unitsInLevel: String(l.unitsInLevel) }))
    );
    setShowModal(true);
  }

  function openPriceModal(item: MedicineItem) {
    setPriceItemId(item.id);
    setPriceEdits({});
  }

  async function saveBatchPrice(item: MedicineItem, batch: StockBatch) {
    const edit = priceEdits[batch.id];
    const price = Number(edit?.price);
    if (!edit || !Number.isFinite(price) || price <= 0) {
      toast.error("Enter a sale price greater than 0.");
      return;
    }
    setSavingBatchId(batch.id);
    try {
      const res = await fetch(`/api/medical-store/batches/${batch.id}/price`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price, level: edit.level || item.unit }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Unable to change the sale price.");
        return;
      }
      toast.success(`${item.name}${batch.batchNumber ? ` (batch ${batch.batchNumber})` : ""} now sells at PKR ${data.batch.unitPrice} per ${item.unit.toLowerCase()}.`);
      setPriceEdits((current) => {
        const next = { ...current };
        delete next[batch.id];
        return next;
      });
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSavingBatchId(null);
    }
  }

  function addLevelRow() {
    setLevelRows((prev) => [...prev, { name: "", unitsInLevel: "" }]);
  }
  function updateLevelRow(index: number, patch: Partial<LevelRow>) {
    setLevelRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }
  function removeLevelRow(index: number) {
    setLevelRows((prev) => prev.filter((_, i) => i !== index));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    for (const row of levelRows) {
      if (!row.name.trim() || !Number(row.unitsInLevel) || Number(row.unitsInLevel) <= 0) {
        toast.error("Each packaging level needs a name and a quantity greater than zero.");
        return;
      }
    }
    const levelProblem = levelRowProblems(form.unit, levelRows).find(Boolean);
    if (levelProblem) {
      toast.error(levelProblem);
      return;
    }
    setSaving(true);
    try {
      const url = editingId ? `/api/medical-store/medicines/${editingId}` : "/api/medical-store/medicines";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          packagingLevels: levelRows.map((r) => ({ name: r.name.trim().toUpperCase(), unitsInLevel: Number(r.unitsInLevel) })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to save medicine.");
        return;
      }
      toast.success(editingId ? "Medicine updated." : "Medicine added to catalog.");
      setShowModal(false);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const preview = cumulativePreview(form.unit, levelRows);
  const rowProblems = levelRowProblems(form.unit, levelRows);
  // Search narrows the catalog by medicine name, generic name or category.
  const needle = search.trim().toLowerCase();
  const filteredItems = needle
    ? items.filter((item) => [item.name, item.genericName ?? "", item.category].some((value) => value.toLowerCase().includes(needle)))
    : items;
  const pageCount = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const visibleItems = filteredItems.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = filteredItems.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, filteredItems.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Medicine Catalog
          </Heading>
        </Box>
        <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={openAddModal}>
          <FontAwesomeIcon icon={faPlus} />
          &nbsp; Add Medicine
        </Button>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex px="24px" py="20px" borderBottom="1px solid #edf2f0" gap="3" flexWrap="wrap" align="center" justify="space-between">
            <HStack gap="3">
              <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                <FontAwesomeIcon icon={faPrescriptionBottleMedical} />
              </Flex>
              <Heading size="sm">Medicines in Catalog</Heading>
            </HStack>
            <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" px="3" h="40px" w={{ base: "full", md: "340px" }} ml={{ base: "0", md: "auto" }}>
              <FontAwesomeIcon icon={faMagnifyingGlass} color="#77908b" />
              <Input
                variant="flushed"
                placeholder="Search medicine, generic name or category"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
              />
            </HStack>
            {/* The medicines the table shows, with its search: stock on hand. */}
            <TablePdfButton
              build={() => ({
                title: "Medicine catalog and stock",
                landscape: true,
                filter: pdfFilter([`As of ${formatDate(clinicNow())}`, needle && `Search: "${search.trim()}"`]),
                summary: [
                  { label: "Medicines", value: String(filteredItems.length) },
                  { label: "Out of stock", value: String(filteredItems.filter((i) => i.totalQuantity <= 0).length) },
                  { label: "Low stock", value: String(filteredItems.filter((i) => i.lowStock).length) },
                ],
                sections: [{
                  columns: [pdfCol("Medicine"), pdfCol("Generic"), pdfCol("Category"), pdfCol("Packaging"), pdfNum("Stock"), pdfCol("Nearest expiry"), pdfCol("Sale price"), pdfCol("Status")],
                  rows: filteredItems.map((item) => {
                    const unit = item.unit.toLowerCase();
                    const prices = [...new Set(item.stockBatches.map((b) => b.unitPrice))];
                    return [
                      item.name,
                      item.genericName ?? "",
                      item.category,
                      item.packagingLevels.slice().sort((a, b) => a.level - b.level).map((l) => `1 ${l.name} = ${l.cumulativeUnits} ${unit}`).join(" · "),
                      `${item.totalQuantity} ${unit}`,
                      item.nearestExpiry ? formatDate(item.nearestExpiry.slice(0, 10)) : "",
                      prices.length ? prices.map((p) => `PKR ${p}/${unit}`).join(", then ") : Number(item.salePrice) > 0 ? `Last: PKR ${item.salePrice}/${unit}` : "",
                      [!item.active && "Inactive", item.expired && "Expired", !item.expired && item.expiringSoon && "Expiring soon", item.neverStocked ? "Never purchased" : item.lowStock && "Low stock"].filter(Boolean).join(", "),
                    ];
                  }),
                }],
              })}
            />
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Name</Table.ColumnHeader>
                  <Table.ColumnHeader>Category</Table.ColumnHeader>
                  <Table.ColumnHeader>Packaging</Table.ColumnHeader>
                  <Table.ColumnHeader>Stock</Table.ColumnHeader>
                  <Table.ColumnHeader>Nearest Expiry</Table.ColumnHeader>
                  <Table.ColumnHeader>Sale Price</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {loading ? (
                  <Table.Row><Table.Cell colSpan={8}><Text py="8" textAlign="center" color="#77908b">Loading catalog...</Text></Table.Cell></Table.Row>
                ) : filteredItems.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={8}><Text py="8" textAlign="center" color="#77908b">{items.length === 0 ? "No medicines added yet." : "No medicine matches your search."}</Text></Table.Cell></Table.Row>
                ) : (
                  visibleItems.map((item) => (
                    <Table.Row key={item.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">{item.name}</Text>
                        {item.genericName && <Text fontSize="xs" color="#77908b">{item.genericName}</Text>}
                      </Table.Cell>
                      <Table.Cell fontSize="xs">
                        <Badge colorPalette="purple" borderRadius="full">{item.category}</Badge>
                      </Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68">
                        {item.packagingLevels.length === 0
                          ? "—"
                          : item.packagingLevels
                              .slice()
                              .sort((a, b) => a.level - b.level)
                              .map((l) => `1 ${l.name} = ${l.cumulativeUnits} ${item.unit.toLowerCase()}`)
                              .join(" · ")}
                      </Table.Cell>
                      <Table.Cell>{item.totalQuantity} {item.unit.toLowerCase()}</Table.Cell>
                      <Table.Cell fontSize="sm">{item.nearestExpiry ? new Date(item.nearestExpiry).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" }) : "—"}</Table.Cell>
                      <Table.Cell fontSize="sm">
                        {(() => {
                          const unit = item.unit.toLowerCase();
                          // Prices of the stock on the shelf, in the order it sells (older stock keeps its old price).
                          const prices = [...new Set(item.stockBatches.map((b) => b.unitPrice))];
                          if (prices.length === 0) {
                            return Number(item.salePrice) > 0
                              ? <Text fontSize="xs" color="#77908b">Last: PKR {item.salePrice}/{unit}</Text>
                              : <Text fontSize="xs" color="#a0aeaa">Set at purchase</Text>;
                          }
                          if (prices.some((p) => !(p > 0))) return <Badge colorPalette="red" borderRadius="full">No price</Badge>;
                          return (
                            <>
                              <Text fontWeight="700" color="#126b68">PKR {prices[0]}/{unit}</Text>
                              {prices.length > 1 && <Text fontSize="xs" color="#b45309">then {prices.slice(1).map((p) => `PKR ${p}`).join(", ")}</Text>}
                            </>
                          );
                        })()}
                      </Table.Cell>
                      <Table.Cell>
                        <HStack gap="1" flexWrap="wrap">
                          {item.expired && <Badge colorPalette="red" borderRadius="full">Expired</Badge>}
                          {!item.expired && item.expiringSoon && item.nearestExpiry && (
                            <Badge colorPalette="orange" borderRadius="full">
                              Expiring soon ({daysUntil(item.nearestExpiry)} day{daysUntil(item.nearestExpiry) === 1 ? "" : "s"})
                            </Badge>
                          )}
                          {item.neverStocked && <Badge colorPalette="gray" borderRadius="full">No stock yet</Badge>}
                          {item.lowStock && <Badge colorPalette="yellow" borderRadius="full">Low stock</Badge>}
                          {!item.neverStocked && !item.expired && !item.expiringSoon && !item.lowStock && <Badge colorPalette="green" borderRadius="full">OK</Badge>}
                        </HStack>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#fcd9a8" color="#b45309" disabled={item.stockBatches.length === 0} onClick={() => openPriceModal(item)}>
                            <FontAwesomeIcon icon={faTag} />
                            &nbsp; Sale Prices
                          </Button>
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openEditModal(item)}>
                            <FontAwesomeIcon icon={faPen} />
                            &nbsp; Edit
                          </Button>
                        </HStack>
                      </Table.Cell>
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
              {filteredItems.length ? `Showing ${firstRecord}-${lastRecord} of ${filteredItems.length}` : "No records"}
            </Text>
            <HStack gap="2" flexWrap="wrap">
              <Text fontSize="sm" color="#607d76">Rows per page</Text>
              <NativeSelect.Root width="90px" size="sm">
                <NativeSelect.Field
                  value={String(pageSize)}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                  <option value="100">100</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
              <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              {Array.from({ length: pageCount }, (_, index) => index + 1).map((p) => (
                <Button
                  key={p}
                  size="sm"
                  variant={p === page ? "solid" : "outline"}
                  bg={p === page ? "#123d3b" : undefined}
                  color={p === page ? "white" : undefined}
                  onClick={() => setPage(p)}
                >
                  {p}
                </Button>
              ))}
              <Button size="sm" variant="outline" disabled={page === pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                Next
              </Button>
            </HStack>
          </Flex>
        </Box>
      </Box>

      {showModal && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="640px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <Heading size="sm" color="white">{editingId ? "Edit Medicine" : "Add Medicine"}</Heading>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setShowModal(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <form onSubmit={submit}>
              <Box p="28px" maxH="70vh" overflowY="auto">
                <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="5" mb="6">
                  <Field.Root required>
                    <Field.Label fontWeight="700">Medicine Name</Field.Label>
                    <Input placeholder="e.g. Amoxicillin 500mg" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </Field.Root>
                  <Field.Root>
                    <Field.Label fontWeight="700">Generic Name</Field.Label>
                    <Input placeholder="e.g. Amoxicillin" value={form.genericName} onChange={(e) => setForm({ ...form, genericName: e.target.value })} />
                  </Field.Root>
                  <Field.Root required>
                    <Field.Label fontWeight="700">Category</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={form.category} onChange={(e) => {
                        if (e.target.value === ADD_NEW) {
                          setOptionName("");
                          setAddingOption("CATEGORY");
                          return;
                        }
                        // A new category offers its own units; keep the chosen one if it still fits, else take the default.
                        const category = e.target.value;
                        const allowed = baseUnitsFor(category, customUnits);
                        setForm({ ...form, category, unit: allowed.includes(form.unit) ? form.unit : allowed[0] });
                      }}>
                        {[...categories, ...customCategories].map((c) => <option key={c} value={c}>{c}</option>)}
                        <option value={ADD_NEW}>+ Add new category</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>
                  <Field.Root required>
                    <Field.Label fontWeight="700">Base (Smallest) Unit</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={form.unit} onChange={(e) => {
                        if (e.target.value === ADD_NEW) {
                          setOptionName("");
                          setAddingOption("UNIT");
                          return;
                        }
                        setForm({ ...form, unit: e.target.value });
                      }}>
                        {/* A medicine saved before the category rule may have another unit: keep it listed so editing does not change it. */}
                        {(baseUnitsFor(form.category, customUnits).includes(form.unit) || !form.unit ? baseUnitsFor(form.category, customUnits) : [form.unit, ...baseUnitsFor(form.category, customUnits)]).map((u) => <option key={u} value={u}>{u}</option>)}
                        <option value={ADD_NEW}>+ Add new unit</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>
                  <Box gridColumn={{ md: "span 2" }} order={{ md: 1 }} fontSize="xs" color="#556e68" bg="#fffbeb" border="1px solid #fcd9a8" borderRadius="8px" p="3">
                    <b>Sale price</b> is entered when the stock is bought in (Purchase), for each batch. Each batch sells at its own price until it runs out. To correct a price, use <b>Sale Prices</b> in the list.
                  </Box>
                  <Field.Root required>
                    <Field.Label fontWeight="700">Low Stock</Field.Label>
                    <Input type="number" min="0" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
                  </Field.Root>
                </Grid>

                <Box borderTop="1px solid #edf2f0" pt="5">
                  <HStack justify="space-between" mb="2">
                    <Text fontWeight="700" fontSize="sm">Packaging Levels</Text>
                    <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={addLevelRow} type="button">
                      <FontAwesomeIcon icon={faPlus} />
                      &nbsp; Add Level
                    </Button>
                  </HStack>
                  <Box fontSize="xs" color="#556e68" mb="3" bg="#f5f9f8" borderRadius="8px" p="3">
                    <Text mb="1">
                      The <b>base unit</b> is the smallest thing you sell ({form.unit.toLowerCase() || "unit"}). Add bigger packs here, <b>smallest first</b>:
                    </Text>
                    <Text>Row 1: <b>STRIP</b> contains <b>10</b> tablets</Text>
                    <Text>Row 2: <b>BOX</b> contains <b>10</b> strips <Text as="span" color="#77908b">(= 100 tablets)</Text></Text>
                    <Text mt="1" color="#77908b">Leave empty if this medicine is only sold loose.</Text>
                  </Box>

                  {levelRows.length === 0 && (
                    <Text fontSize="sm" color="#a0aeaa" mb="3">No packaging levels configured — sold as loose {form.unit.toLowerCase() || "units"} only.</Text>
                  )}

                  {levelRows.map((row, index) => (
                    <Box key={index} mb="2">
                    <HStack gap="2" align="center">
                      <Input size="sm" placeholder={levelPlaceholdersFor(form.unit)[index] ?? "e.g. CASE"} value={row.name} borderColor={rowProblems[index] ? "#d9534f" : undefined} onChange={(e) => updateLevelRow(index, { name: e.target.value })} maxW="160px" />
                      <Text fontSize="sm" color="#556e68">contains</Text>
                      <Input size="sm" type="number" min="1" step="1" placeholder="10" value={row.unitsInLevel} onChange={(e) => updateLevelRow(index, { unitsInLevel: e.target.value })} maxW="90px" />
                      <Text fontSize="sm" color="#556e68">
                        {index === 0 ? (form.unit.toLowerCase() || "units") : `${levelRows[index - 1]?.name || "(level below)"}${row.unitsInLevel && Number(row.unitsInLevel) === 1 ? "" : "s"}`}
                      </Text>
                      <Button size="xs" variant="ghost" color="#a34258" onClick={() => removeLevelRow(index)} type="button">
                        <FontAwesomeIcon icon={faTrash} />
                      </Button>
                    </HStack>
                    {rowProblems[index] && <Text fontSize="xs" color="#c0392b" mt="1">{rowProblems[index]}</Text>}
                    </Box>
                  ))}

                  {preview.length > 0 && (
                    <Box bg="#f5f7f8" borderRadius="8px" p="3" mt="3">
                      <Text fontSize="10px" fontWeight="700" color="#77908b" mb="1" textTransform="uppercase">Calculated</Text>
                      {preview.map((p, i) => (
                        <Text key={i} fontSize="sm" color="#123d3b">
                          1 {p.name.toUpperCase()}
                          {i > 0 && ` = ${levelRows[i].unitsInLevel || 0} ${levelRows[i - 1].name.toUpperCase() || "(level)"}`}
                          {` = ${p.cumulative || 0} ${form.unit.toLowerCase() || "units"}`}
                        </Text>
                      ))}
                    </Box>
                  )}
                </Box>
              </Box>
              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowModal(false)}>Cancel</Button>
                <Button type="submit" loading={saving} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  {editingId ? "Save Changes" : "Add Medicine"}
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}

      {/* Sale Prices: what each batch on the shelf sells for, and a way to correct one */}
      {(() => {
        const item = items.find((i) => i.id === priceItemId);
        if (!item) return null;
        const unit = item.unit.toLowerCase();
        const levels = priceLevels(item);
        return (
          <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
            <Box bg="white" borderRadius="16px" w="full" maxW="760px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
              <Flex justify="space-between" align="center" px="24px" py="18px" bg="#b45309" color="white">
                <Box>
                  <Heading size="sm" color="white">Sale Prices · {item.name}</Heading>
                  <Text fontSize="xs" color="#fde7c7">Each batch sells at its own price, earliest expiry first.</Text>
                </Box>
                <Button variant="ghost" color="white" _hover={{ bg: "#92400e" }} p="2" minW="auto" onClick={() => setPriceItemId(null)}>
                  <FontAwesomeIcon icon={faXmark} size="lg" />
                </Button>
              </Flex>
              <Box p="20px" maxH="70vh" overflowY="auto">
                {item.stockBatches.length === 0 ? (
                  <Text py="6" textAlign="center" color="#77908b">No stock on the shelf.</Text>
                ) : (
                  <Box overflowX="auto">
                    <Table.Root size="sm">
                      <Table.Header>
                        <Table.Row bg="#fafcfb">
                          <Table.ColumnHeader>Batch</Table.ColumnHeader>
                          <Table.ColumnHeader>Expiry</Table.ColumnHeader>
                          <Table.ColumnHeader>In Stock</Table.ColumnHeader>
                          <Table.ColumnHeader>Sells At</Table.ColumnHeader>
                          <Table.ColumnHeader>New Price</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {item.stockBatches.map((batch) => {
                          const edit = priceEdits[batch.id] ?? { price: "", level: item.unit };
                          const editUnits = levels.find((l) => l.name === edit.level)?.units ?? 1;
                          const typed = Number(edit.price);
                          const perUnit = edit.price !== "" && typed > 0 ? Math.round((typed / editUnits) * 100) / 100 : null;
                          return (
                            <Table.Row key={batch.id}>
                              <Table.Cell fontSize="sm">
                                {batch.batchNumber || "—"}
                                <Text fontSize="10px" color="#77908b">Bought {formatDate(batch.receivedAt)}</Text>
                              </Table.Cell>
                              <Table.Cell fontSize="sm">{formatDate(batch.expiryDate)}</Table.Cell>
                              <Table.Cell fontSize="sm">{batch.quantity} {unit}</Table.Cell>
                              <Table.Cell fontWeight="700" color={batch.unitPrice > 0 ? "#126b68" : "#dc2626"}>
                                {batch.unitPrice > 0 ? `PKR ${batch.unitPrice}/${unit}` : "No price"}
                              </Table.Cell>
                              <Table.Cell minW="300px">
                                <HStack gap="1">
                                  <Input size="sm" w="90px" type="number" min="0" step="0.01" placeholder="PKR" value={edit.price} onChange={(e) => setPriceEdits((c) => ({ ...c, [batch.id]: { ...edit, price: e.target.value } }))} />
                                  <NativeSelect.Root size="sm" w="110px">
                                    <NativeSelect.Field value={edit.level} onChange={(e) => setPriceEdits((c) => ({ ...c, [batch.id]: { ...edit, level: e.target.value } }))}>
                                      {levels.map((l) => <option key={l.name} value={l.name}>per {l.name.toLowerCase()}</option>)}
                                    </NativeSelect.Field>
                                  </NativeSelect.Root>
                                  <Button size="sm" bg="#b45309" color="white" _hover={{ bg: "#92400e" }} loading={savingBatchId === batch.id} disabled={perUnit == null} onClick={() => saveBatchPrice(item, batch)}>
                                    Save
                                  </Button>
                                </HStack>
                                {perUnit != null && edit.level !== item.unit && <Text fontSize="10px" fontWeight="700" color="#126b68" mt="1">= PKR {perUnit} per {unit}</Text>}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table.Root>
                  </Box>
                )}
                <Text fontSize="xs" color="#64748b" mt="3">Changing a price does not change sales already made. New stock gets its price when it is bought in (Purchase).</Text>
              </Box>
            </Box>
          </Flex>
        );
      })()}

      {/* "Add new category" / "Add new unit": opened from the last entry of those lists in the medicine window */}
      {addingOption && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="120" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="18px" bg="#123d3b" color="white">
              <Heading size="sm" color="white">{addingOption === "CATEGORY" ? "Add new category" : "Add new base unit"}</Heading>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setAddingOption(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <form onSubmit={saveOption}>
              <Box p="24px">
                <Field.Root required>
                  <Field.Label fontWeight="700">{addingOption === "CATEGORY" ? "Category name" : "Unit name"}</Field.Label>
                  <Input autoFocus maxLength={30} placeholder={addingOption === "CATEGORY" ? "e.g. Drops" : "e.g. Sachet"} value={optionName} onChange={(e) => setOptionName(e.target.value)} />
                  <Field.HelperText>
                    {addingOption === "CATEGORY" ? "It is saved for everyone and appears in the Category list from now on." : "It is saved for everyone and appears in the Base Unit list of every category from now on."}
                  </Field.HelperText>
                </Field.Root>
              </Box>
              <Flex justify="flex-end" gap="3" px="24px" py="16px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setAddingOption(null)}>Cancel</Button>
                <Button type="submit" loading={optionSaving} disabled={!optionName.trim()} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  {addingOption === "CATEGORY" ? "Add category" : "Add unit"}
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
