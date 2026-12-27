"use client";

import { PageNumbers } from "../page-numbers";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, Link, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowDown, faArrowLeft, faArrowUp, faFlask, faPlus, faPen, faTrash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { LAB_TEMPLATE_CATEGORIES, LAB_TEMPLATE_LIBRARY } from "../../lib/lab-template-library";

const moduleOptions = ["LABORATORY", "ECO", "X-RAY", "ECG", "ULTRASOUND"];

type RowKind = "HEADING" | "NUMERIC" | "QUALITATIVE" | "TEXT";
// Template rows are edited as plain strings and converted to numbers by the server.
type TemplateRow = {
  kind: RowKind;
  name: string;
  unit: string;
  altUnit: string;
  altFactor: string;
  refLow: string;
  refHigh: string;
  refText: string;
};
type CatalogItem = {
  id: number;
  module: string;
  name: string;
  price: string;
  active: boolean;
  defaultRemarks: string | null;
  labInventory: { itemId: number; quantity: string }[];
  parameters: { kind: RowKind; name: string; unit: string | null; altUnit: string | null; altFactor: string | null; refLow: string | null; refHigh: string | null; refText: string | null }[];
};

// What one test uses up of the lab's stock; taken off by itself when the test's result is saved.
type UsedRow = { itemId: string; quantity: string };
type LabStockItem = { id: number; name: string; unit: string; active: boolean };

const rowKindLabel: Record<RowKind, string> = {
  HEADING: "Section heading",
  NUMERIC: "Number",
  QUALITATIVE: "Positive / Negative",
  TEXT: "Text",
};
const templateRowsOf = (item: CatalogItem): TemplateRow[] =>
  item.parameters.map((p) => ({
    kind: p.kind,
    name: p.name,
    unit: p.unit ?? "",
    altUnit: p.altUnit ?? "",
    altFactor: p.altFactor ?? "",
    refLow: p.refLow ?? "",
    refHigh: p.refHigh ?? "",
    refText: p.refText ?? "",
  }));
const blankRow = (kind: RowKind = "NUMERIC"): TemplateRow => ({ kind, name: "", unit: "", altUnit: "", altFactor: "", refLow: "", refHigh: "", refText: "" });

export default function ConfigurationPage() {
  const router = useRouter();
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [module, setModule] = useState("LABORATORY");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [remarks, setRemarks] = useState("");
  const [rows, setRows] = useState<TemplateRow[]>([]);
  const [used, setUsed] = useState<UsedRow[]>([]);
  const [labStock, setLabStock] = useState<LabStockItem[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  async function loadItems() {
    const response = await fetch("/api/catalog");
    const data = await response.json();
    if (response.ok) {
      setItems(data.items);
      setLabStock(data.labInventory ?? []);
    } else toast.error(data.error ?? "Unable to load catalog.");
  }

  useEffect(() => {
    async function loadInitial() {
      await loadItems();
    }
    void loadInitial();
  }, []);

  function openAddModal() {
    setEditing(null);
    setName("");
    setPrice("");
    setRemarks("");
    setRows([]);
    setUsed([]);
    setShowModal(true);
  }

  function openEditModal(item: CatalogItem) {
    setEditing(item.id);
    setModule(item.module);
    setName(item.name);
    setPrice(item.price);
    setRemarks(item.defaultRemarks ?? "");
    setRows(templateRowsOf(item));
    setUsed(item.labInventory.map((row) => ({ itemId: String(row.itemId), quantity: row.quantity })));
    setShowModal(true);
  }

  // Fills the editor from a built-in ready-made template. Nothing is saved until "Add Test"/"Save Test".
  function applyLibraryTemplate(templateName: string) {
    const template = LAB_TEMPLATE_LIBRARY.find((t) => t.name === templateName);
    if (!template) return;
    setRows(
      template.rows.map((row) => ({
        kind: row.kind,
        name: row.name,
        unit: row.unit ?? "",
        altUnit: row.altUnit ?? "",
        altFactor: row.altFactor === undefined ? "" : String(row.altFactor),
        refLow: row.refLow === undefined ? "" : String(row.refLow),
        refHigh: row.refHigh === undefined ? "" : String(row.refHigh),
        refText: row.refText ?? "",
      })),
    );
    setRemarks(template.remarks ?? "");
    if (!name.trim()) setName(template.name);
    toast.info(`Loaded the ${template.name} template (${template.rows.length} rows). Check the ranges, then save.`);
  }

  function updateRow(index: number, patch: Partial<TemplateRow>) {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function updateUsed(index: number, patch: Partial<UsedRow>) {
    setUsed((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function moveRow(index: number, direction: -1 | 1) {
    setRows((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const endpoint = editing ? `/api/catalog/${editing}` : "/api/catalog";
      const response = await fetch(endpoint, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        // Only laboratory tests have a result template.
        body: JSON.stringify({
          ...(editing ? {} : { module }),
          name,
          price,
          ...(module === "LABORATORY" ? { defaultRemarks: remarks, parameters: rows, inventory: used } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to save test.");
        return;
      }
      toast.success(editing ? "Test updated successfully." : "Test added to the catalog successfully.");
      setName("");
      setPrice("");
      setRemarks("");
      setRows([]);
      setUsed([]);
      setEditing(null);
      setShowModal(false);
      await loadItems();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  async function toggle(item: CatalogItem) {
    await fetch(`/api/catalog/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !item.active }),
    });
    await loadItems();
  }

  const moduleItems = items.filter((item) => item.module === module);
  // Search matches any part of the test name, in any case; it only narrows the list on screen.
  const searchQuery = search.trim().toLowerCase();
  const visible = searchQuery ? moduleItems.filter((item) => item.name.toLowerCase().includes(searchQuery)) : moduleItems;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const pagedVisible = visible.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = visible.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, visible.length);

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      {/* Header */}
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <HStack gap="4">
          <Link href="/" color="#2da08b" _hover={{ color: "#1a8070" }} transition="color 0.15s ease">
            <FontAwesomeIcon icon={faArrowLeft} />
          </Link>
          <Box>
            <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em" color="#0e2420">
              Test & Price Catalog
            </Heading>
          </Box>
        </HStack>
        <Button
          bg="#11695e"
          color="white"
          fontWeight="700"
          _hover={{ bg: "#0d5850" }}
          onClick={openAddModal}
        >
          <FontAwesomeIcon icon={faPlus} />
          &nbsp; Add New Test
        </Button>
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">

        <Flex gap="3" mb="5" align="center" justify="space-between" direction={{ base: "column", md: "row" }}>
        <HStack gap="2" overflowX="auto" w={{ base: "full", md: "auto" }}>
          {moduleOptions.map((option) => (
            <Button
              key={option}
              size="sm"
              variant={module === option ? "solid" : "outline"}
              bg={module === option ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
              color={module === option ? "white" : "#506c65"}
              borderColor={module === option ? "transparent" : "#c8dad5"}
              borderRadius="8px"
              fontWeight="700"
              boxShadow={module === option ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
              onClick={() => {
                setModule(option);
                setEditing(null);
                setSearch("");
                setPage(1);
              }}
            >
              {option.replace("LABORATORY", "LAB")}
            </Button>
          ))}
        </HStack>

        <Flex gap="2" align="center" w={{ base: "full", md: "320px" }} flexShrink="0">
          <Input
            placeholder={`Search ${module === "LABORATORY" ? "lab" : module.toLowerCase()} tests by name…`}
            value={search}
            autoComplete="off"
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setSearch("");
                setPage(1);
              }
            }}
            bg="white"
            fontSize="sm"
          />
          {search && (
            <Button
              size="sm"
              variant="outline"
              borderColor="#c8dad5"
              color="#126b68"
              flexShrink="0"
              onClick={() => {
                setSearch("");
                setPage(1);
              }}
            >
              Clear
            </Button>
          )}
        </Flex>
        </Flex>



        {/* Catalog Table */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Box px="24px" py="20px" borderBottom="1px solid #edf2f0">
            <HStack justify="space-between">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faFlask} />
                </Flex>
                <Box>
                  <Heading size="sm">{module.replace("LABORATORY", "Laboratory")} Tests</Heading>
                </Box>
              </HStack>
            </HStack>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Test Name</Table.ColumnHeader>
                  <Table.ColumnHeader>Price</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {visible.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={4}>
                      <Text py="8" textAlign="center" color="#77908b">
                        {moduleItems.length > 0 ? `No tests found for "${search.trim()}".` : "No tests configured for this module."}
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  pagedVisible.map((item) => (
                    <Table.Row key={item.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="700">
                        {item.name}
                        {item.labInventory.length > 0 && (
                          <Text fontSize="xs" fontWeight="500" color="#77908b">
                            Uses {item.labInventory.map((row) => {
                              const stock = labStock.find((s) => s.id === row.itemId);
                              return `${stock?.name ?? "item"} (${Number(row.quantity)} ${stock?.unit ?? ""})`;
                            }).join(", ")}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell fontWeight="700" color="#126b68">
                        PKR {item.price}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={item.active ? "green" : "gray"} borderRadius="full">
                          {item.active ? "Active" : "Inactive"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openEditModal(item)}>
                            <FontAwesomeIcon icon={faPen} />
                            &nbsp; Edit
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#d5dfdc"
                            color={item.active ? "#a34258" : "#22633e"}
                            onClick={() => void toggle(item)}
                          >
                            {item.active ? "Deactivate" : "Activate"}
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
              {visible.length ? `Showing ${firstRecord}-${lastRecord} of ${visible.length}` : "No records"}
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
              <PageNumbers page={page} pageCount={pageCount} onPageChange={setPage} />
              <Button size="sm" variant="outline" disabled={page === pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                Next
              </Button>
            </HStack>
          </Flex>
        </Box>
      </Box>

      {/* Test Add / Edit Modal */}
      {showModal && (
        <Flex
          position="fixed"
          inset="0"
          bg="rgba(15, 30, 28, 0.55)"
          backdropFilter="blur(3px)"
          zIndex="100"
          align="center"
          justify="center"
          p="4"
        >
          <Box
            bg="white"
            borderRadius="16px"
            w="full"
            maxW="1200px"
            boxShadow="0 20px 40px rgba(0,0,0,0.2)"
            overflow="hidden"
          >
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={editing ? faPen : faFlask} />
                </Flex>
                <Box>
                  <Heading size="sm">{editing ? "Edit Test Entry" : `Add New Test to ${module}`}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    Pricing takes effect immediately; the result template is used by the Lab when entering results.
                  </Text>
                </Box>
              </HStack>
              <Button
                variant="ghost"
                color="white"
                _hover={{ bg: "#255d58" }}
                p="2"
                minW="auto"
                onClick={() => setShowModal(false)}
              >
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submit}>
              <Box p="28px" maxH="75vh" overflowY="auto">


                <Grid templateColumns="1fr" gap="5">
                  {!editing && (
                    <Field.Root required>
                      <Field.Label fontWeight="700">Diagnostic Module</Field.Label>
                      <NativeSelect.Root>
                        <NativeSelect.Field value={module} onChange={(event) => setModule(event.target.value)}>
                          {moduleOptions.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </NativeSelect.Field>
                      </NativeSelect.Root>
                    </Field.Root>
                  )}

                  <Field.Root required>
                    <Field.Label fontWeight="700">Test Name</Field.Label>
                    <Input
                      placeholder="e.g. Complete Blood Count (CBC)"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Price (PKR)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="800"
                      value={price}
                      onChange={(event) => setPrice(event.target.value)}
                    />
                  </Field.Root>

                  {module === "LABORATORY" && (
                    <Box>
                      <HStack justify="space-between" mb="1">
                        <Text fontWeight="700">Result Template</Text>
                        <HStack gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => setRows((prev) => [...prev, blankRow("HEADING")])}>
                            <FontAwesomeIcon icon={faPlus} />
                            &nbsp; Section heading
                          </Button>
                          <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => setRows((prev) => [...prev, blankRow()])}>
                            <FontAwesomeIcon icon={faPlus} />
                            &nbsp; Add row
                          </Button>
                        </HStack>
                      </HStack>
                      <NativeSelect.Root size="sm" mb="2">
                        <NativeSelect.Field
                          value=""
                          onChange={(event) => {
                            if (event.target.value) applyLibraryTemplate(event.target.value);
                          }}
                        >
                          <option value="">Use a ready-made template... (replaces the rows below)</option>
                          {LAB_TEMPLATE_CATEGORIES.map((category) => (
                            <optgroup key={category} label={category}>
                              {LAB_TEMPLATE_LIBRARY.filter((t) => t.category === category).map((t) => (
                                <option key={t.name} value={t.name}>
                                  {t.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </NativeSelect.Field>
                      </NativeSelect.Root>
                      <Text fontSize="xs" color="#77908b" mb="3">
                        Pick a ready-made template to fill the rows, then adjust anything you need. The ranges are typical adult values, so
                        check them against your lab&apos;s own before use. You can also build rows by hand: leave the rows empty to let the Lab
                        type a plain text result. Number rows are flagged High/Low automatically from the low and high limits, and a second
                        unit with a factor shows a converted value (e.g. mg/dl x 0.0555 = mmol/l).
                      </Text>

                      <Table.ScrollArea border="1px solid #e1e9e6" borderRadius="10px">
                        <Table.Root size="sm" css={{ "& td, & th": { px: "1.5", py: "1.5" } }}>
                          <Table.Header>
                            <Table.Row bg="#f7faf9">
                              <Table.ColumnHeader minW="150px">Type</Table.ColumnHeader>
                              <Table.ColumnHeader minW="200px">Name</Table.ColumnHeader>
                              <Table.ColumnHeader minW="90px">Unit</Table.ColumnHeader>
                              <Table.ColumnHeader minW="90px">2nd unit</Table.ColumnHeader>
                              <Table.ColumnHeader minW="80px">Factor</Table.ColumnHeader>
                              <Table.ColumnHeader minW="75px">Low</Table.ColumnHeader>
                              <Table.ColumnHeader minW="75px">High</Table.ColumnHeader>
                              <Table.ColumnHeader minW="170px">Reference</Table.ColumnHeader>
                              <Table.ColumnHeader w="1%" />
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {rows.map((row, index) => (
                              <Table.Row key={index} bg={row.kind === "HEADING" ? "#f3f7f6" : "white"}>
                                <Table.Cell>
                                  <NativeSelect.Root size="sm">
                                    <NativeSelect.Field value={row.kind} onChange={(event) => updateRow(index, { kind: event.target.value as RowKind })}>
                                      {(Object.keys(rowKindLabel) as RowKind[]).map((kind) => (
                                        <option key={kind} value={kind}>{rowKindLabel[kind]}</option>
                                      ))}
                                    </NativeSelect.Field>
                                  </NativeSelect.Root>
                                </Table.Cell>
                                {/* A section heading spans the whole row; it has no unit or limits. */}
                                <Table.Cell colSpan={row.kind === "HEADING" ? 7 : 1}>
                                  <Input
                                    size="sm"
                                    placeholder={row.kind === "HEADING" ? "e.g. After 30 Minutes. 75gm Glucose Orally Given" : "e.g. Fasting Blood Glucose"}
                                    value={row.name}
                                    onChange={(event) => updateRow(index, { name: event.target.value })}
                                  />
                                </Table.Cell>
                                {row.kind !== "HEADING" && (
                                  <>
                                    <Table.Cell>
                                      <Input size="sm" placeholder="mg/dl" value={row.unit} onChange={(event) => updateRow(index, { unit: event.target.value })} />
                                    </Table.Cell>
                                    {row.kind === "NUMERIC" ? (
                                      <>
                                        <Table.Cell>
                                          <Input size="sm" placeholder="mmol" value={row.altUnit} onChange={(event) => updateRow(index, { altUnit: event.target.value })} />
                                        </Table.Cell>
                                        <Table.Cell>
                                          <Input size="sm" type="number" step="any" placeholder="0.0555" value={row.altFactor} onChange={(event) => updateRow(index, { altFactor: event.target.value })} />
                                        </Table.Cell>
                                        <Table.Cell>
                                          <Input size="sm" type="number" step="any" placeholder="Low" value={row.refLow} onChange={(event) => updateRow(index, { refLow: event.target.value })} />
                                        </Table.Cell>
                                        <Table.Cell>
                                          <Input size="sm" type="number" step="any" placeholder="High" value={row.refHigh} onChange={(event) => updateRow(index, { refHigh: event.target.value })} />
                                        </Table.Cell>
                                      </>
                                    ) : (
                                      <Table.Cell colSpan={4} color="#a3b5b1" textAlign="center">—</Table.Cell>
                                    )}
                                    <Table.Cell>
                                      <Input
                                        size="sm"
                                        placeholder={row.kind === "QUALITATIVE" ? "Negative (-Ve)" : "Optional"}
                                        value={row.refText}
                                        onChange={(event) => updateRow(index, { refText: event.target.value })}
                                      />
                                    </Table.Cell>
                                  </>
                                )}
                                <Table.Cell>
                                  <HStack gap="0">
                                    <Button size="xs" variant="ghost" disabled={index === 0} onClick={() => moveRow(index, -1)} aria-label="Move up">
                                      <FontAwesomeIcon icon={faArrowUp} />
                                    </Button>
                                    <Button size="xs" variant="ghost" disabled={index === rows.length - 1} onClick={() => moveRow(index, 1)} aria-label="Move down">
                                      <FontAwesomeIcon icon={faArrowDown} />
                                    </Button>
                                    <Button size="xs" variant="ghost" color="#a34258" onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))} aria-label="Remove row">
                                      <FontAwesomeIcon icon={faTrash} />
                                    </Button>
                                  </HStack>
                                </Table.Cell>
                              </Table.Row>
                            ))}
                            {rows.length === 0 && (
                              <Table.Row>
                                <Table.Cell colSpan={9}>
                                  <Text fontSize="sm" color="#77908b" textAlign="center" py="3">
                                    No template rows yet. The Lab will type a plain text result for this test.
                                  </Text>
                                </Table.Cell>
                              </Table.Row>
                            )}
                          </Table.Body>
                        </Table.Root>
                      </Table.ScrollArea>

                      <Field.Root mt="4">
                        <Field.Label fontWeight="700">Default Remarks</Field.Label>
                        <Input
                          placeholder="e.g. Test Performed By Chromatography Method"
                          value={remarks}
                          onChange={(event) => setRemarks(event.target.value)}
                        />
                      </Field.Root>

                      <Box mt="5" border="1px solid #e1e9e6" borderRadius="10px" p="4">
                        <HStack justify="space-between" mb="1" flexWrap="wrap">
                          <Text fontWeight="700">Inventory used by one test</Text>
                          <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} disabled={!labStock.some((s) => s.active)} onClick={() => setUsed((prev) => [...prev, { itemId: "", quantity: "1" }])}>
                            <FontAwesomeIcon icon={faPlus} />
                            &nbsp; Add item
                          </Button>
                        </HStack>
                        <Text fontSize="xs" color="#77908b" mb="3">
                          {labStock.some((s) => s.active)
                            ? "These quantities come off the lab inventory by themselves each time this test's result is entered."
                            : "Add items on the Lab inventory page first, then choose here what this test uses."}
                        </Text>
                        {used.map((row, index) => {
                          const stock = labStock.find((s) => String(s.id) === row.itemId);
                          return (
                            <HStack key={index} gap="2" mb="2">
                              <NativeSelect.Root size="sm" flex="1">
                                <NativeSelect.Field aria-label="Inventory item" value={row.itemId} onChange={(event) => updateUsed(index, { itemId: event.target.value })}>
                                  <option value="">Select item</option>
                                  {labStock
                                    .filter((s) => (s.active || String(s.id) === row.itemId) && !used.some((other, i) => i !== index && other.itemId === String(s.id)))
                                    .map((s) => (
                                      <option key={s.id} value={s.id}>{s.name}{s.active ? "" : " (inactive)"}</option>
                                    ))}
                                </NativeSelect.Field>
                              </NativeSelect.Root>
                              <Input aria-label="Quantity per test" size="sm" w="100px" type="number" min="0.01" step="0.01" value={row.quantity} onChange={(event) => updateUsed(index, { quantity: event.target.value })} />
                              <Text fontSize="sm" color="#556e68" w="80px" lineClamp={1}>{stock?.unit ?? ""}</Text>
                              <Button size="xs" variant="ghost" color="#a34258" onClick={() => setUsed((prev) => prev.filter((_, i) => i !== index))} aria-label="Remove item">
                                <FontAwesomeIcon icon={faTrash} />
                              </Button>
                            </HStack>
                          );
                        })}
                      </Box>
                    </Box>
                  )}
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  {editing ? "Save Test" : "Add Test"}
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
