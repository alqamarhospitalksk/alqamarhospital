"use client";

import { FormEvent, useState } from "react";
import { Box, Button, Field, Grid, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCartShopping, faFlask, faTruckMedical, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { TablePagination } from "../table-pagination";
import { usePolling } from "../use-polling";
import { labInventoryTypeLabel, type LabInventoryData, type LabItem, type LabSupply } from "../../lib/lab-inventory-types";
import { Dialog, DialogButtons, EmptyRow, Panel, StockCell, SupplyStatus, stamp } from "../lab/lab-inventory-ui";

// Management's side of the lab's stock: what the lab needs, buying it (paid from the admin wallet), and whether the
// lab has confirmed receiving it. The lab adds the items on its own Lab inventory page.

const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

export function LabInventoryCard({ onWalletChange }: { onWalletChange: () => Promise<void> }) {
  const [data, setData] = useState<LabInventoryData>({ items: [], supplies: [], movements: [], walletBalance: null });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [supplyPage, setSupplyPage] = useState(1);
  const [supplyPageSize, setSupplyPageSize] = useState(10);
  const [buying, setBuying] = useState<LabItem | null>(null);
  const [cancelling, setCancelling] = useState<LabSupply | null>(null);
  const [quantity, setQuantity] = useState("");
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");

  async function load() {
    try {
      const response = await fetch("/api/lab-inventory");
      if (response.ok) setData(await response.json());
    } finally {
      setLoading(false);
    }
  }
  usePolling(load, 60000);

  async function send(url: string, method: string, body: object) {
    setSaving(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error ?? "Unable to save.");
        return false;
      }
      // Both the lab list here and the wallet figure of the page have changed.
      await Promise.all([load(), onWalletChange()]);
      return true;
    } catch {
      toast.error("Unable to reach the clinic server.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  function openBuy(item: LabItem) {
    setBuying(item);
    setQuantity("");
    setCost("");
    setNote("");
  }

  async function submitBuy(event: FormEvent) {
    event.preventDefault();
    if (!buying) return;
    if (await send("/api/lab-inventory/supplies", "POST", { itemId: buying.id, quantity: Number(quantity), cost: Number(cost || 0), note })) {
      toast.success(`${quantity} ${buying.unit} of ${buying.name} sent. It joins the lab's stock when the lab confirms it.`);
      setBuying(null);
    }
  }

  async function submitCancel(event: FormEvent) {
    event.preventDefault();
    if (!cancelling) return;
    if (await send(`/api/lab-inventory/supplies/${cancelling.id}`, "PATCH", { action: "CANCEL", note })) {
      toast.success(`Supply of ${cancelling.item} cancelled.${cancelling.cost > 0 ? ` ${money(cancelling.cost)} went back to the admin wallet.` : ""}`);
      setCancelling(null);
    }
  }

  // What is running out comes first.
  const items = data.items.filter((item) => item.active).sort((a, b) => Number(b.low) - Number(a.low) || a.name.localeCompare(b.name));
  const lowCount = items.filter((item) => item.low).length;
  const short = data.walletBalance !== null && Number(cost || 0) > data.walletBalance + 0.005;

  return (
    <>
      <Panel title="Lab inventory" note={`Items the laboratory asked for${lowCount ? ` · ${lowCount} low in stock` : ""}. Buy them here; the lab confirms what it receives.`} icon={faFlask}>
        <Box overflowX="auto">
          <Table.Root size="sm">
            <Table.Header>
              <Table.Row bg="#fafcfb">
                <Table.ColumnHeader>Item</Table.ColumnHeader>
                <Table.ColumnHeader>Type</Table.ColumnHeader>
                <Table.ColumnHeader>Lab stock</Table.ColumnHeader>
                <Table.ColumnHeader>Low-stock alert</Table.ColumnHeader>
                <Table.ColumnHeader>Usage</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {items.length === 0 ? (
                <EmptyRow span={6} text={loading ? "Loading..." : "The lab has not added any items yet."} />
              ) : (
                items.slice((page - 1) * pageSize, page * pageSize).map((item) => (
                  <Table.Row key={item.id} _hover={{ bg: "#f9fbfa" }}>
                    <Table.Cell fontWeight="700">{item.name}</Table.Cell>
                    <Table.Cell fontSize="sm">{labInventoryTypeLabel(item.type)}</Table.Cell>
                    <Table.Cell><StockCell item={item} /></Table.Cell>
                    <Table.Cell fontSize="sm" whiteSpace="nowrap">{item.lowStockAt} {item.unit}</Table.Cell>
                    <Table.Cell fontSize="sm" maxW="260px">{item.usage ?? "—"}</Table.Cell>
                    <Table.Cell textAlign="right">
                      <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openBuy(item)}>
                        <FontAwesomeIcon icon={faCartShopping} />
                        &nbsp; Buy for lab
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))
              )}
            </Table.Body>
          </Table.Root>
        </Box>
        <TablePagination total={items.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
      </Panel>

      {data.supplies.length > 0 && (
        <Panel title="Sent to the lab" note="Everything waiting for the lab, then the latest 50 finished." icon={faTruckMedical}>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Item</Table.ColumnHeader>
                  <Table.ColumnHeader>Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Cost</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader>Note / by</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.supplies.slice((supplyPage - 1) * supplyPageSize, supplyPage * supplyPageSize).map((supply) => (
                  <Table.Row key={supply.id} verticalAlign="top">
                    <Table.Cell fontSize="sm" whiteSpace="nowrap">{stamp(supply.sentAt)}</Table.Cell>
                    <Table.Cell fontSize="sm" fontWeight="700">{supply.item}</Table.Cell>
                    <Table.Cell fontSize="sm" whiteSpace="nowrap">{supply.quantity} {supply.unit}</Table.Cell>
                    <Table.Cell fontSize="sm" textAlign="right" whiteSpace="nowrap">{supply.cost > 0 ? money(supply.cost) : "—"}</Table.Cell>
                    <Table.Cell><SupplyStatus supply={supply} /></Table.Cell>
                    <Table.Cell fontSize="xs">{supply.note && <Text>{supply.note}</Text>}<Text color="#77908b">{supply.sentBy}</Text></Table.Cell>
                    <Table.Cell textAlign="right">
                      {supply.status === "PENDING" && (
                        <Button size="xs" variant="outline" borderColor="#efc4cc" color="#a34258" onClick={() => { setCancelling(supply); setNote(""); }}>
                          <FontAwesomeIcon icon={faXmark} />
                          &nbsp; Cancel
                        </Button>
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={data.supplies.length} page={supplyPage} pageSize={supplyPageSize} onPageChange={setSupplyPage} onPageSizeChange={setSupplyPageSize} />
        </Panel>
      )}

      {buying && (
        <Dialog title={`Buy ${buying.name} for the lab`} note={`Lab stock now: ${buying.quantity} ${buying.unit}`} icon={faCartShopping} onClose={() => setBuying(null)}>
          <form onSubmit={submitBuy}>
            <Grid p="28px" gap="5">
              <Field.Root required>
                <Field.Label fontWeight="700">Quantity ({buying.unit})</Field.Label>
                <Input type="number" min="0.01" step="0.01" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
              </Field.Root>
              <Field.Root>
                <Field.Label fontWeight="700">Total cost paid (PKR)</Field.Label>
                <Input type="number" min="0" step="0.01" placeholder="0" value={cost} onChange={(event) => setCost(event.target.value)} />
                <Text fontSize="xs" mt="1" color={short ? "#c0392b" : "#77908b"}>
                  Paid from the admin wallet{data.walletBalance !== null ? ` (available: ${money(data.walletBalance)})` : ""} and counted as an inventory expense.{short ? " That is more than the wallet holds." : ""} Leave 0 for stock the lab already has.
                </Text>
              </Field.Root>
              <Field.Root>
                <Field.Label fontWeight="700">Note (optional)</Field.Label>
                <Input maxLength={255} placeholder="e.g. vendor invoice #1042" value={note} onChange={(event) => setNote(event.target.value)} />
              </Field.Root>
            </Grid>
            <DialogButtons onCancel={() => setBuying(null)} saving={saving} disabled={short} label="Buy and send to lab" />
          </form>
        </Dialog>
      )}

      {cancelling && (
        <Dialog title={`Cancel supply of ${cancelling.item}`} note={`${cancelling.quantity} ${cancelling.unit}, not yet received by the lab`} icon={faXmark} onClose={() => setCancelling(null)}>
          <form onSubmit={submitCancel}>
            <Grid p="28px" gap="5">
              <Text fontSize="sm" color="#4b6862">Nothing is added to the lab&apos;s stock{cancelling.cost > 0 ? `, and ${money(cancelling.cost)} goes back to the admin wallet` : ""}.</Text>
              <Field.Root required>
                <Field.Label fontWeight="700">Reason</Field.Label>
                <Input maxLength={255} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. wrong quantity typed" />
              </Field.Root>
            </Grid>
            <DialogButtons onCancel={() => setCancelling(null)} saving={saving} label="Cancel this supply" tone="danger" />
          </form>
        </Dialog>
      )}
    </>
  );
}
