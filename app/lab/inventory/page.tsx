"use client";

import { FormEvent, useState } from "react";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBoxesStacked, faCheck, faClockRotateLeft, faFillDrip, faPen, faPlus, faTriangleExclamation, faTruckMedical } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../../refresh-button";
import { SearchBox } from "../../search-box";
import { StatCard } from "../../stat-card";
import { TablePagination } from "../../table-pagination";
import { usePolling } from "../../use-polling";
import { LAB_INVENTORY_TYPES, labInventoryTypeLabel, labMovementLabels, type LabInventoryData, type LabItem, type LabSupply } from "../../../lib/lab-inventory-types";
import { Dialog, DialogButtons, EmptyRow, Panel, StockCell, stamp } from "../lab-inventory-ui";

// The laboratory's stock. The lab adds the items it needs; management buys them (Inventory page) and they join the
// stock here once the lab confirms what arrived. Tests take what they use off it by themselves (Test & Price Catalog).

const emptyForm = { name: "", type: "REAGENT", unit: "piece", lowStockAt: "", usage: "" };
const emptyData: LabInventoryData = { items: [], supplies: [], movements: [], walletBalance: null };

export default function LabInventoryPage() {
  const [data, setData] = useState<LabInventoryData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [movementPage, setMovementPage] = useState(1);
  const [movementPageSize, setMovementPageSize] = useState(10);
  // The item form is open for a new item ("new") or for the item being edited.
  const [editing, setEditing] = useState<LabItem | "new" | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [receiving, setReceiving] = useState<LabSupply | null>(null);
  const [using, setUsing] = useState<LabItem | null>(null);
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");

  async function load(silent = false) {
    try {
      const response = await fetch("/api/lab-inventory");
      const result = await response.json();
      if (response.ok) setData(result);
      else if (!silent) toast.error(result.error ?? "Unable to load the lab inventory.");
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }
  // Also the first load. Shows a delivery soon after management sends it.
  usePolling(() => load(true), 60000);

  async function send(url: string, method: string, body: object) {
    setSaving(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error ?? "Unable to save.");
        return null;
      }
      await load();
      return result;
    } catch {
      toast.error("Unable to reach the clinic server.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  function openForm(item: LabItem | null) {
    setForm(item ? { name: item.name, type: item.type, unit: item.unit, lowStockAt: String(item.lowStockAt), usage: item.usage ?? "" } : emptyForm);
    setEditing(item ?? "new");
  }

  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const isNew = editing === "new";
    const result = await send(isNew ? "/api/lab-inventory" : `/api/lab-inventory/${editing.id}`, isNew ? "POST" : "PATCH", form);
    if (!result) return;
    toast.success(isNew ? `${result.item.name} added. Management can now buy it for the lab.` : `${result.item.name} updated.`);
    setEditing(null);
  }

  async function toggleItem(item: LabItem) {
    const result = await send(`/api/lab-inventory/${item.id}`, "PATCH", { active: !item.active });
    if (result) toast.success(`${item.name} is now ${item.active ? "inactive" : "active"}.`);
  }

  function openReceive(supply: LabSupply) {
    setReceiving(supply);
    setQuantity(String(supply.quantity));
    setNote("");
  }

  async function confirmReceive(event: FormEvent) {
    event.preventDefault();
    if (!receiving) return;
    const result = await send(`/api/lab-inventory/supplies/${receiving.id}`, "PATCH", { action: "RECEIVE", quantity: Number(quantity), note });
    if (!result) return;
    toast.success(`${result.received} ${result.unit} of ${result.item} added to the lab inventory.`);
    setReceiving(null);
  }

  function openUse(item: LabItem) {
    setUsing(item);
    setQuantity("");
    setNote("");
  }

  async function confirmUse(event: FormEvent) {
    event.preventDefault();
    if (!using) return;
    const result = await send(`/api/lab-inventory/${using.id}/use`, "POST", { quantity: Number(quantity), note });
    if (!result) return;
    toast.success(`${quantity} ${using.unit} of ${using.name} taken off. ${result.item.quantity} ${using.unit} left.`);
    setUsing(null);
  }

  const query = search.trim().toLowerCase();
  const items = query ? data.items.filter((item) => [item.name, labInventoryTypeLabel(item.type), item.usage ?? "", ...item.tests].some((text) => text.toLowerCase().includes(query))) : data.items;
  const waiting = data.supplies.filter((supply) => supply.status === "PENDING");
  const lowCount = data.items.filter((item) => item.low).length;
  const receiveShort = receiving !== null && Number(quantity) < receiving.quantity;

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Lab Inventory</Heading>
        <HStack gap="2" flexWrap="wrap">
          <RefreshButton onRefresh={() => load()} />
          <Button bg="#11695e" color="white" fontWeight="700" _hover={{ bg: "#0d5850" }} onClick={() => openForm(null)}>
            <FontAwesomeIcon icon={faPlus} />
            &nbsp; Add item
          </Button>
        </HStack>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }} gap="4" mb="6">
          <StatCard label="Items" value={String(data.items.filter((item) => item.active).length)} icon={faBoxesStacked} color="#126b68" />
          <StatCard label="Low stock" value={String(lowCount)} icon={faTriangleExclamation} color={lowCount ? "#a34258" : "#1f8a4c"} />
          <StatCard label="Waiting for you to confirm" value={String(waiting.length)} icon={faTruckMedical} color={waiting.length ? "#b26732" : "#1f8a4c"} />
        </Grid>

        {waiting.length > 0 && (
          <Panel title="Sent by management" note="Check what arrived, then confirm it. Only then is it added to the stock." icon={faTruckMedical}>
            <Box overflowX="auto">
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row bg="#fafcfb">
                    <Table.ColumnHeader>Item</Table.ColumnHeader>
                    <Table.ColumnHeader>Quantity sent</Table.ColumnHeader>
                    <Table.ColumnHeader>Sent by</Table.ColumnHeader>
                    <Table.ColumnHeader>Note</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {waiting.map((supply) => (
                    <Table.Row key={supply.id}>
                      <Table.Cell fontWeight="700">{supply.item}</Table.Cell>
                      <Table.Cell fontWeight="800" color="#126b68">{supply.quantity} {supply.unit}</Table.Cell>
                      <Table.Cell fontSize="sm">{supply.sentBy}<Text fontSize="xs" color="#77908b">{stamp(supply.sentAt)}</Text></Table.Cell>
                      <Table.Cell fontSize="sm">{supply.note ?? "—"}</Table.Cell>
                      <Table.Cell textAlign="right">
                        <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => openReceive(supply)}>
                          <FontAwesomeIcon icon={faCheck} />
                          &nbsp; Confirm received
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </Box>
          </Panel>
        )}

        <Panel title="Stock" note="Quantities go up when you confirm a delivery and down when a test's result is entered." icon={faBoxesStacked} action={<SearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search item, type, usage or test" />}>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Item</Table.ColumnHeader>
                  <Table.ColumnHeader>Type</Table.ColumnHeader>
                  <Table.ColumnHeader>In stock</Table.ColumnHeader>
                  <Table.ColumnHeader>Low-stock alert</Table.ColumnHeader>
                  <Table.ColumnHeader>Usage</Table.ColumnHeader>
                  <Table.ColumnHeader>Used by tests</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.length === 0 ? (
                  <EmptyRow span={7} text={loading ? "Loading..." : query ? "No items match this search." : "No items yet. Add the first one."} />
                ) : (
                  items.slice((page - 1) * pageSize, page * pageSize).map((item) => (
                    <Table.Row key={item.id} opacity={item.active ? 1 : 0.6} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="700">{item.name} {!item.active && <Badge borderRadius="full">Inactive</Badge>}</Table.Cell>
                      <Table.Cell fontSize="sm">{labInventoryTypeLabel(item.type)}</Table.Cell>
                      <Table.Cell><StockCell item={item} /></Table.Cell>
                      <Table.Cell fontSize="sm" whiteSpace="nowrap">{item.lowStockAt} {item.unit}</Table.Cell>
                      <Table.Cell fontSize="sm" maxW="220px">{item.usage ?? "—"}</Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="260px">{item.tests.length ? item.tests.join(", ") : "—"}</Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack gap="2" justify="flex-end">
                          <Button size="xs" variant="outline" borderColor="#c9c0ea" color="#5b46a8" disabled={item.quantity <= 0} onClick={() => openUse(item)}>
                            <FontAwesomeIcon icon={faFillDrip} />
                            &nbsp; Use
                          </Button>
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openForm(item)}>
                            <FontAwesomeIcon icon={faPen} />
                            &nbsp; Edit
                          </Button>
                          <Button size="xs" variant="outline" borderColor="#d5dfdc" color={item.active ? "#a34258" : "#22633e"} disabled={saving} onClick={() => void toggleItem(item)}>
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
          <TablePagination total={items.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </Panel>

        <Panel title="Movements" note="The latest 200: received, used by a test, or taken off by hand." icon={faClockRotateLeft}>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Item</Table.ColumnHeader>
                  <Table.ColumnHeader>What</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader>Details</Table.ColumnHeader>
                  <Table.ColumnHeader>By</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.movements.length === 0 ? (
                  <EmptyRow span={6} text={loading ? "Loading..." : "No movements yet."} />
                ) : (
                  data.movements.slice((movementPage - 1) * movementPageSize, movementPage * movementPageSize).map((row) => (
                    <Table.Row key={row.id}>
                      <Table.Cell fontSize="xs" whiteSpace="nowrap">{stamp(row.createdAt)}</Table.Cell>
                      <Table.Cell fontSize="sm" fontWeight="700">{row.item}</Table.Cell>
                      <Table.Cell><Badge colorPalette={row.type === "RECEIVED" ? "green" : row.type === "TEST" ? "blue" : "purple"} borderRadius="full" px="2">{labMovementLabels[row.type] ?? row.type}</Badge></Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm" fontWeight="700" whiteSpace="nowrap" color={row.quantity > 0 ? "#1f8a4c" : "#a34258"}>{row.quantity > 0 ? "+" : "−"} {Math.abs(row.quantity)} {row.unit}</Table.Cell>
                      <Table.Cell fontSize="xs">{row.test ? `${row.test} (${row.receiptNumber})` : row.note ?? "—"}</Table.Cell>
                      <Table.Cell fontSize="xs">{row.by}</Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={data.movements.length} page={movementPage} pageSize={movementPageSize} onPageChange={setMovementPage} onPageSizeChange={setMovementPageSize} />
        </Panel>
      </Box>

      {editing && (
        <Dialog title={editing === "new" ? "Add lab inventory item" : `Edit ${editing.name}`} note="Management buys the quantity; you confirm it when it arrives." icon={faBoxesStacked} onClose={() => setEditing(null)}>
          <form onSubmit={saveItem}>
            <Grid p="28px" templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="5">
              <Field.Root required gridColumn={{ md: "span 2" }}>
                <Field.Label fontWeight="700">Item name</Field.Label>
                <Input maxLength={150} placeholder="e.g. EDTA tube 3ml" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </Field.Root>
              <Field.Root required>
                <Field.Label fontWeight="700">Type</Field.Label>
                <NativeSelect.Root>
                  <NativeSelect.Field value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
                    {LAB_INVENTORY_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </NativeSelect.Field>
                </NativeSelect.Root>
              </Field.Root>
              <Field.Root required>
                <Field.Label fontWeight="700">Unit</Field.Label>
                <Input maxLength={30} placeholder="e.g. piece, ml, strip" value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} />
              </Field.Root>
              <Field.Root>
                <Field.Label fontWeight="700">Low-stock alert</Field.Label>
                <Input type="number" min="0" step="0.01" placeholder="e.g. 20" value={form.lowStockAt} onChange={(event) => setForm({ ...form, lowStockAt: event.target.value })} />
              </Field.Root>
              <Field.Root>
                <Field.Label fontWeight="700">Usage</Field.Label>
                <Input maxLength={255} placeholder="e.g. Blood sample for CBC" value={form.usage} onChange={(event) => setForm({ ...form, usage: event.target.value })} />
              </Field.Root>
            </Grid>
            <DialogButtons onCancel={() => setEditing(null)} saving={saving} label={editing === "new" ? "Add item" : "Save changes"} />
          </form>
        </Dialog>
      )}

      {receiving && (
        <Dialog title={`Confirm ${receiving.item}`} note={`${receiving.quantity} ${receiving.unit} sent by ${receiving.sentBy}`} icon={faTruckMedical} onClose={() => setReceiving(null)}>
          <form onSubmit={confirmReceive}>
            <Grid p="28px" gap="5">
              <Field.Root required>
                <Field.Label fontWeight="700">Quantity received ({receiving.unit})</Field.Label>
                <Input type="number" min="0.01" step="0.01" max={receiving.quantity} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              </Field.Root>
              <Field.Root required={receiveShort}>
                <Field.Label fontWeight="700">{receiveShort ? "Why is it less than was sent?" : "Note (optional)"}</Field.Label>
                <Input maxLength={255} value={note} onChange={(event) => setNote(event.target.value)} placeholder={receiveShort ? "e.g. 2 boxes were broken" : ""} />
              </Field.Root>
            </Grid>
            <DialogButtons onCancel={() => setReceiving(null)} saving={saving} label="Confirm received" />
          </form>
        </Dialog>
      )}

      {using && (
        <Dialog title={`Use ${using.name}`} note={`${using.quantity} ${using.unit} in stock`} icon={faFillDrip} onClose={() => setUsing(null)}>
          <form onSubmit={confirmUse}>
            <Grid p="28px" gap="5">
              <Text fontSize="sm" color="#4b6862">For stock that was broken, expired or used outside a test. Tests take their own items off by themselves.</Text>
              <Field.Root required>
                <Field.Label fontWeight="700">Quantity ({using.unit})</Field.Label>
                <Input type="number" min="0.01" step="0.01" max={using.quantity} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              </Field.Root>
              <Field.Root required>
                <Field.Label fontWeight="700">Reason</Field.Label>
                <Input maxLength={255} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. expired, machine calibration" />
              </Field.Root>
            </Grid>
            <DialogButtons onCancel={() => setUsing(null)} saving={saving} label="Take off stock" />
          </form>
        </Dialog>
      )}
    </Box>
  );
}
