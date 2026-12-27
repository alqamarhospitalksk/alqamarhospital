"use client";

import { LabInventoryCard } from "./lab-inventory-card";
import { PageNumbers } from "../page-numbers";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Box, Button, Field, Flex, Grid, Heading, HStack, Input, Link, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faBoxOpen, faCoins, faFillDrip, faPlus, faRotate, faScrewdriverWrench, faTrashCan, faTriangleExclamation, faWallet, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { StatCard } from "../stat-card";
import { useConfirm } from "../confirm-dialog";
import { INVENTORY_KINDS, INVENTORY_TYPES, inventoryTypeLabel, isConsumableKind } from "../../lib/inventory";

// Hospital inventory: stuff the hospital buys and uses (disposables, instruments, linen ...), separate from the fixed
// assets. Buying (add / restock) is paid from the admin wallet and is an expense (it lowers the hospital net profit). A
// unit of a non-consumable item can be declared faulty or sold (the money goes back into the admin wallet, comes off the
// expenses and raises the net profit); a consumable item is used up with Consume. Either can be disposed (written off,
// no money).

type InventoryItem = {
  id: number;
  name: string;
  category: string;
  kind: string;
  unit: string;
  quantity: string;
  faultyQuantity: string;
  lowStockAt: string;
  unitPrice: string;
};
type Activity = { id: number; type: string; item: string; unit: string; quantity: number; amount: number; reason: string | null; by: string; createdAt: string };
type ActionMode = "faulty" | "sell" | "dispose" | "consume";

const emptyForm = { name: "", kind: "NON_CONSUMABLE", category: "OTHER", unit: "piece", quantity: "", lowStockAt: "", unitPrice: "" };
const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};
const round2 = (value: number) => Math.round(value * 100) / 100;

const activityStyle: Record<string, { label: string; palette: string }> = {
  RESTOCK: { label: "Bought", palette: "blue" },
  FAULTY: { label: "Faulty", palette: "orange" },
  SELL: { label: "Sold", palette: "green" },
  DISPOSE: { label: "Disposed", palette: "red" },
  CONSUME: { label: "Consumed", palette: "purple" },
};

const actionCopy: Record<ActionMode, { title: string; subtitle: string; button: string; icon: typeof faRotate }> = {
  faulty: { title: "Declare faulty", subtitle: "Moves units out of the usable stock. They stay owned, so they can still be sold or disposed.", button: "Declare faulty", icon: faTriangleExclamation },
  sell: { title: "Sell", subtitle: "The money received is added to the admin wallet and deducted from the expense amount, so the hospital net profit goes up by the same amount.", button: "Sell and add to wallet", icon: faCoins },
  consume: { title: "Consume", subtitle: "Enter how much was used. It is taken off the stock. No money moves.", button: "Consume", icon: faFillDrip },
  dispose: { title: "Dispose", subtitle: "Writes the units off the stock. No money moves.", button: "Dispose", icon: faTrashCan },
};

export default function InventoryPage() {
  const router = useRouter();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [wallet, setWallet] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [form, setForm] = useState(emptyForm);
  const [showAddModal, setShowAddModal] = useState(false);
  const [restockItem, setRestockItem] = useState<InventoryItem | null>(null);
  const [restock, setRestock] = useState("");
  const [reason, setReason] = useState("");
  const [costPaid, setCostPaid] = useState("");
  const [costPaidTouched, setCostPaidTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  // Faulty / sell / dispose share one dialog.
  const [action, setAction] = useState<{ mode: ActionMode; item: InventoryItem } | null>(null);
  const [actionQty, setActionQty] = useState("");
  const [actionFrom, setActionFrom] = useState<"GOOD" | "FAULTY">("GOOD");
  const [actionReason, setActionReason] = useState("");
  const [saleAmount, setSaleAmount] = useState("");
  const [saleAmountTouched, setSaleAmountTouched] = useState(false);
  const [buyer, setBuyer] = useState("");
  const [confirm, confirmDialog] = useConfirm();

  async function loadItems() {
    const response = await fetch("/api/inventory");
    const data = await response.json();
    if (response.ok) {
      setItems(data.items);
      setActivity(data.activity ?? []);
      setWallet(data.walletBalance ?? 0);
    } else toast.error(data.error ?? "Unable to load inventory.");
  }

  useEffect(() => {
    async function loadInitial() {
      const userRes = await fetch("/api/auth/me");
      if (userRes.ok) {
        const userData = await userRes.json();
        if (userData.user?.role !== "MANAGEMENT") {
          router.replace("/");
          return;
        }
      }
      await loadItems();
    }
    void loadInitial();
  }, [router]);

  function openAddModal() {
    setForm(emptyForm);
    setShowAddModal(true);
  }

  function openRestockModal(item: InventoryItem) {
    setRestockItem(item);
    setRestock("");
    setReason("");
    setCostPaid("");
    setCostPaidTouched(false);
  }

  // Defaults the cost to qty × unit price, but only until the user manually edits it —
  // after that, their typed value is left alone even if the quantity changes again.
  function updateRestockQuantity(value: string) {
    setRestock(value);
    if (!costPaidTouched && restockItem) {
      const estimated = round2(Number(value || 0) * Number(restockItem.unitPrice));
      setCostPaid(estimated > 0 ? String(estimated) : "");
    }
  }

  function openAction(mode: ActionMode, item: InventoryItem) {
    setAction({ mode, item });
    setActionQty("");
    // Faulty units are what usually gets sold or disposed, so they are the default when there are any.
    setActionFrom(mode !== "faulty" && Number(item.faultyQuantity) > 0 ? "FAULTY" : "GOOD");
    setActionReason("");
    setSaleAmount("");
    setSaleAmountTouched(false);
    setBuyer("");
  }

  function updateActionQuantity(value: string) {
    setActionQty(value);
    if (!saleAmountTouched && action) {
      const estimated = round2(Number(value || 0) * Number(action.item.unitPrice));
      setSaleAmount(estimated > 0 ? String(estimated) : "");
    }
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, quantity: Number(form.quantity || 0), lowStockAt: Number(form.lowStockAt || 0), unitPrice: Number(form.unitPrice || 0) }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to add inventory item.");
        return;
      }
      toast.success(`${data.item.name} added to inventory.`);
      setForm(emptyForm);
      setShowAddModal(false);
      await loadItems();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  async function submitRestock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!restockItem) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/inventory/${restockItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restock: Number(restock), reason, costPaid }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to restock item.");
        return;
      }
      toast.success(`${restockItem.name} restocked. New quantity: ${data.item.quantity} ${data.item.unit}.`);
      setRestockItem(null);
      setRestock("");
      setReason("");
      setCostPaid("");
      setCostPaidTouched(false);
      await loadItems();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  async function submitAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    const { mode, item } = action;
    if (mode === "dispose") {
      const ok = await confirm({
        title: `Dispose ${item.name}?`,
        message: `${actionQty} ${item.unit} will be written off the ${actionFrom === "FAULTY" ? "faulty" : "usable"} stock. This cannot be undone.`,
        confirmLabel: "Dispose",
        tone: "danger",
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/inventory/${item.id}/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: Number(actionQty), from: actionFrom, reason: actionReason, amount: Number(saleAmount), buyer, note: actionReason }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to save.");
        return;
      }
      toast.success(
        mode === "faulty"
          ? `${actionQty} ${item.unit} of ${item.name} declared faulty.`
          : mode === "consume"
            ? `${actionQty} ${item.unit} of ${item.name} consumed. ${data.item.quantity} ${item.unit} left.`
          : mode === "sell"
            ? `Sold ${actionQty} ${item.unit} of ${item.name} for ${money(Number(saleAmount))}. Added to the admin wallet.`
            : `${actionQty} ${item.unit} of ${item.name} disposed.`
      );
      setAction(null);
      await loadItems();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const lowStockCount = items.filter((item) => Number(item.quantity) <= Number(item.lowStockAt)).length;
  const faultyUnits = items.reduce((sum, item) => sum + Number(item.faultyQuantity), 0);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const visibleItems = items.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = items.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, items.length);

  const addCost = round2(Number(form.quantity || 0) * Number(form.unitPrice || 0));
  const restockCost = Number(costPaid || 0);
  const walletShort = (cost: number) => wallet !== null && cost > wallet + 0.005;

  const actionGood = action ? Number(action.item.quantity) : 0;
  const actionFaulty = action ? Number(action.item.faultyQuantity) : 0;
  const actionAvailable = action ? (action.mode === "faulty" || action.mode === "consume" || actionFrom === "GOOD" ? actionGood : actionFaulty) : 0;
  const qtyNumber = Number(actionQty);
  const qtyBad = !Number.isFinite(qtyNumber) || qtyNumber <= 0 || qtyNumber > actionAvailable + 0.0001;
  const saleNumber = Number(saleAmount);
  const actionInvalid = !action || qtyBad || (action.mode === "sell" && !(saleNumber > 0)) || (action.mode === "dispose" && !actionReason.trim());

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
              Inventory Catalog
            </Heading>
          </Box>
        </HStack>
        <Button bg="#11695e" color="white" fontWeight="700" _hover={{ bg: "#0d5850" }} onClick={openAddModal}>
          <FontAwesomeIcon icon={faPlus} />
          &nbsp; Add Inventory Item
        </Button>
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", xl: "repeat(4, minmax(0, 1fr))" }} gap="4" mb="6">
          <StatCard label="Items" value={String(items.length)} icon={faBoxOpen} color="#126b68" />
          <StatCard label="Low-stock items" value={String(lowStockCount)} icon={faTriangleExclamation} color={lowStockCount ? "#a34258" : "#1f8a4c"} />
          <StatCard label="Faulty units" value={String(round2(faultyUnits))} icon={faScrewdriverWrench} color="#b26732" />
          <StatCard label="Admin wallet" value={wallet === null ? "…" : money(wallet)} icon={faWallet} color="#1f8a4c" footnote="Purchases are paid from it" />
        </Grid>

        {/* Stock Register Table */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)" mb="6">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <HStack gap="3">
              <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                <FontAwesomeIcon icon={faBoxOpen} />
              </Flex>
              <Box>
                <Heading size="sm">Stock Register</Heading>
              </Box>
            </HStack>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Item Name</Table.ColumnHeader>
                  <Table.ColumnHeader>Type</Table.ColumnHeader>
                  <Table.ColumnHeader>On Hand</Table.ColumnHeader>
                  <Table.ColumnHeader>Faulty</Table.ColumnHeader>
                  <Table.ColumnHeader>Low-Stock Threshold</Table.ColumnHeader>
                  <Table.ColumnHeader>Unit Price</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
                      <Text py="8" textAlign="center" color="#77908b">
                        No inventory items configured.
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visibleItems.map((item) => {
                    const low = Number(item.quantity) <= Number(item.lowStockAt);
                    const good = Number(item.quantity);
                    const faulty = Number(item.faultyQuantity);
                    const consumable = isConsumableKind(item.kind);
                    return (
                      <Table.Row key={item.id} _hover={{ bg: "#f9fbfa" }}>
                        <Table.Cell fontWeight="700">{item.name}</Table.Cell>
                        <Table.Cell fontSize="sm">
                          {inventoryTypeLabel(item.category)}
                          <Text fontSize="xs" color="#77908b">{consumable ? "Consumable" : "Non-consumable"}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text fontWeight="800" color={low ? "#a34258" : "#126b68"}>
                            {item.quantity} {item.unit}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {faulty > 0 ? <Badge colorPalette="orange" borderRadius="full" px="2">{item.faultyQuantity} {item.unit}</Badge> : <Text color="#a0aeaa">—</Text>}
                        </Table.Cell>
                        <Table.Cell fontSize="sm">
                          {item.lowStockAt} {item.unit}
                        </Table.Cell>
                        <Table.Cell fontWeight="700">PKR {item.unitPrice}</Table.Cell>
                        <Table.Cell textAlign="right">
                          <HStack gap="2" justify="flex-end" flexWrap="wrap">
                            <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openRestockModal(item)}>
                              <FontAwesomeIcon icon={faRotate} />
                              &nbsp; Restock
                            </Button>
                            {consumable ? (
                              <Button size="xs" variant="outline" borderColor="#c9c0ea" color="#5b46a8" disabled={good <= 0} title={good <= 0 ? "Nothing in stock to consume." : undefined} onClick={() => openAction("consume", item)}>
                                <FontAwesomeIcon icon={faFillDrip} />
                                &nbsp; Consume
                              </Button>
                            ) : (
                              <>
                                <Button size="xs" variant="outline" borderColor="#f0d3b0" color="#b26732" disabled={good <= 0} title={good <= 0 ? "No usable units to declare faulty." : undefined} onClick={() => openAction("faulty", item)}>
                                  <FontAwesomeIcon icon={faTriangleExclamation} />
                                  &nbsp; Faulty
                                </Button>
                                <Button size="xs" variant="outline" borderColor="#bfe0cb" color="#1f8a4c" disabled={good + faulty <= 0} title={good + faulty <= 0 ? "Nothing in stock to sell." : undefined} onClick={() => openAction("sell", item)}>
                                  <FontAwesomeIcon icon={faCoins} />
                                  &nbsp; Sell
                                </Button>
                              </>
                            )}
                            <Button size="xs" variant="outline" borderColor="#efc4cc" color="#a34258" disabled={good + faulty <= 0} title={good + faulty <= 0 ? "Nothing in stock to dispose." : undefined} onClick={() => openAction("dispose", item)}>
                              <FontAwesomeIcon icon={faTrashCan} />
                              &nbsp; Dispose
                            </Button>
                          </HStack>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <Flex px="5" py="4" borderTop="1px solid #edf2f0" justify="space-between" align={{ base: "stretch", md: "center" }} direction={{ base: "column", md: "row" }} gap="3">
            <Text fontSize="sm" color="#607d76">
              {items.length ? `Showing ${firstRecord}-${lastRecord} of ${items.length}` : "No records"}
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

        {/* The laboratory's own stock: the lab names the items, management buys them here, the lab confirms receipt. */}
        <LabInventoryCard onWalletChange={loadItems} />

        {/* Recent activity */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <HStack gap="3">
              <Flex w="34px" h="34px" bg="#f8e8d8" color="#b26732" borderRadius="9px" align="center" justify="center">
                <FontAwesomeIcon icon={faCoins} />
              </Flex>
              <Box>
                <Heading size="sm">Recent activity</Heading>
                <Text fontSize="xs" color="#77908b">Purchases, faulty declarations, sales and disposals (latest 50).</Text>
              </Box>
            </HStack>
          </Box>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Item</Table.ColumnHeader>
                  <Table.ColumnHeader>Action</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Amount</Table.ColumnHeader>
                  <Table.ColumnHeader>Note / by</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {activity.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <Text py="6" textAlign="center" color="#77908b" fontSize="sm">No activity yet.</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  activity.map((row) => {
                    const style = activityStyle[row.type] ?? { label: row.type, palette: "gray" };
                    return (
                      <Table.Row key={row.id} verticalAlign="top">
                        <Table.Cell fontSize="sm" whiteSpace="nowrap">{stamp(row.createdAt)}</Table.Cell>
                        <Table.Cell fontWeight="700" fontSize="sm">{row.item}</Table.Cell>
                        <Table.Cell><Badge colorPalette={style.palette} borderRadius="full" px="2">{style.label}</Badge></Table.Cell>
                        <Table.Cell textAlign="right" fontSize="sm" whiteSpace="nowrap">{row.quantity} {row.unit}</Table.Cell>
                        <Table.Cell textAlign="right" fontSize="sm" fontWeight="700" whiteSpace="nowrap" color={row.type === "SELL" ? "#1f8a4c" : row.type === "RESTOCK" && row.amount > 0 ? "#a34258" : undefined}>
                          {row.amount > 0 ? `${row.type === "SELL" ? "+" : "−"} ${money(row.amount)}` : "—"}
                        </Table.Cell>
                        <Table.Cell fontSize="xs" color="#4b6862">
                          {row.reason && <Text maxW="320px">{row.reason}</Text>}
                          <Text color="#77908b">{row.by}</Text>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Box>
      </Box>

      {/* Add Inventory Item Modal */}
      {showAddModal && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="620px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faBoxOpen} />
                </Flex>
                <Box>
                  <Heading size="sm">Add New Inventory Item</Heading>
                  <Text fontSize="xs" color="#a8c5bd">A purchase: the cost is paid from the admin wallet.</Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setShowAddModal(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={addItem}>
              <Box p="28px" maxH="75vh" overflowY="auto">
                <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="5">
                  <Field.Root required gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Item Name</Field.Label>
                    <Input placeholder="e.g. Disposable syringe 5ml" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Consumable or not</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
                        {INVENTORY_KINDS.map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                    <Text fontSize="xs" color="#77908b" mt="1">{form.kind === "CONSUMABLE" ? "Used up: staff record how much is consumed." : "Kept and reused: can be declared faulty or sold."}</Text>
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Type</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
                        {INVENTORY_TYPES.map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Unit</Field.Label>
                    <Input placeholder="e.g. box, piece, pack" value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Quantity Bought</Field.Label>
                    <Input type="number" min="0" step="0.01" placeholder="100" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Unit Price (PKR)</Field.Label>
                    <Input type="number" min="0" step="0.01" placeholder="450" value={form.unitPrice} onChange={(event) => setForm({ ...form, unitPrice: event.target.value })} />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Low-Stock Alert Level</Field.Label>
                    <Input type="number" min="0" step="0.01" placeholder="15" value={form.lowStockAt} onChange={(event) => setForm({ ...form, lowStockAt: event.target.value })} />
                  </Field.Root>

                  {addCost > 0 && (
                    <Text fontSize="sm" fontWeight="700" gridColumn={{ md: "span 2" }} color={walletShort(addCost) ? "#c0392b" : "#4b6862"}>
                      {money(addCost)} will be deducted from the admin wallet{wallet !== null ? ` (available: ${money(wallet)})` : ""}.{walletShort(addCost) ? " That is more than the wallet holds." : ""}
                    </Text>
                  )}
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowAddModal(false)}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={walletShort(addCost)} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  Save Item
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}

      {/* Restock Item Modal */}
      {restockItem && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="520px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faRotate} />
                </Flex>
                <Box>
                  <Heading size="sm">Restock {restockItem.name}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">Current stock: {restockItem.quantity} {restockItem.unit}</Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setRestockItem(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submitRestock}>
              <Box p="28px">
                <Grid templateColumns="1fr" gap="5">
                  <Field.Root required>
                    <Field.Label fontWeight="700">Quantity to Add ({restockItem.unit})</Field.Label>
                    <Input type="number" min="0.01" step="0.01" placeholder="e.g. 50" value={restock} onChange={(event) => updateRestockQuantity(event.target.value)} />
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Cost Paid (PKR, total)</Field.Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="0"
                      value={costPaid}
                      onChange={(event) => {
                        setCostPaid(event.target.value);
                        setCostPaidTouched(true);
                      }}
                    />
                    <Text fontSize="xs" color={walletShort(restockCost) ? "#c0392b" : "#77908b"} mt="1">
                      Defaults to quantity × unit price (PKR {restockItem.unitPrice}); deducted from the admin wallet{wallet !== null ? ` (available: ${money(wallet)})` : ""}.{walletShort(restockCost) ? " That is more than the wallet holds." : ""}
                    </Text>
                  </Field.Root>

                  <Field.Root>
                    <Field.Label fontWeight="700">Reason / Reference Note</Field.Label>
                    <Input placeholder="e.g. Vendor delivery invoice #1042" value={reason} onChange={(event) => setReason(event.target.value)} />
                  </Field.Root>
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setRestockItem(null)}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={walletShort(restockCost)} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  Confirm Restock
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}

      {/* Faulty / Sell / Dispose dialog */}
      {action && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="520px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={actionCopy[action.mode].icon} />
                </Flex>
                <Box>
                  <Heading size="sm">{actionCopy[action.mode].title}: {action.item.name}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">Usable: {action.item.quantity} {action.item.unit} · Faulty: {action.item.faultyQuantity} {action.item.unit}</Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setAction(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submitAction}>
              <Box p="28px">
                <Text fontSize="sm" color="#4b6862" mb="4">{actionCopy[action.mode].subtitle}</Text>
                <Grid templateColumns="1fr" gap="5">
                  {action.mode !== "faulty" && action.mode !== "consume" && (
                    <Field.Root>
                      <Field.Label fontWeight="700">From</Field.Label>
                      <NativeSelect.Root>
                        <NativeSelect.Field value={actionFrom} onChange={(event) => setActionFrom(event.target.value as "GOOD" | "FAULTY")}>
                          <option value="GOOD" disabled={actionGood <= 0}>Usable stock ({actionGood} {action.item.unit})</option>
                          <option value="FAULTY" disabled={actionFaulty <= 0}>Faulty stock ({actionFaulty} {action.item.unit})</option>
                        </NativeSelect.Field>
                      </NativeSelect.Root>
                    </Field.Root>
                  )}

                  <Field.Root required>
                    <Field.Label fontWeight="700">Quantity ({action.item.unit})</Field.Label>
                    <Input type="number" min="0.01" step="0.01" max={actionAvailable} placeholder={`up to ${actionAvailable}`} value={actionQty} onChange={(event) => updateActionQuantity(event.target.value)} />
                    {actionQty !== "" && qtyNumber > actionAvailable + 0.0001 && <Text fontSize="xs" color="#c0392b" mt="1">Only {actionAvailable} {action.item.unit} available.</Text>}
                  </Field.Root>

                  {action.mode === "sell" && (
                    <>
                      <Field.Root required>
                        <Field.Label fontWeight="700">Amount received (PKR, total)</Field.Label>
                        <Input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={saleAmount}
                          onChange={(event) => {
                            setSaleAmount(event.target.value);
                            setSaleAmountTouched(true);
                          }}
                        />
                        <Text fontSize="xs" color="#77908b" mt="1">Defaults to quantity × unit price (PKR {action.item.unitPrice}); change it to what the buyer really paid.</Text>
                      </Field.Root>
                      <Field.Root>
                        <Field.Label fontWeight="700">Buyer (optional)</Field.Label>
                        <Input maxLength={120} value={buyer} onChange={(event) => setBuyer(event.target.value)} placeholder="e.g. scrap dealer" />
                      </Field.Root>
                    </>
                  )}

                  <Field.Root required={action.mode === "dispose"}>
                    <Field.Label fontWeight="700">{action.mode === "dispose" ? "Reason (required)" : "Note (optional)"}</Field.Label>
                    <Input maxLength={300} value={actionReason} onChange={(event) => setActionReason(event.target.value)} placeholder={action.mode === "faulty" ? "e.g. cracked, not working" : action.mode === "consume" ? "e.g. used in ward 2" : action.mode === "dispose" ? "e.g. expired, beyond repair" : "e.g. sold as scrap"} />
                  </Field.Root>

                  {action.mode === "sell" && saleNumber > 0 && (
                    <Text fontSize="sm" fontWeight="700" color="#1f6a3d">{money(saleNumber)} will be added to the admin wallet, deducted from the expenses and added to the hospital net profit.</Text>
                  )}
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setAction(null)}>Cancel</Button>
                <Button type="submit" loading={saving} disabled={actionInvalid} bg={action.mode === "dispose" ? "#a34258" : "#11695e"} color="white" _hover={{ bg: action.mode === "dispose" ? "#8a3447" : "#0d5850" }}>
                  {actionCopy[action.mode].button}
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
      {confirmDialog}
    </Box>
  );
}
