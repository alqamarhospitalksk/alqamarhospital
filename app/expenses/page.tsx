"use client";
import { DateInput } from "../date-input";
import { formatDate } from "../../lib/format-date";

import { FormEvent, useEffect, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Field,
  Flex,
  Grid,
  Heading,
  HStack,
  Input,
  Link,
  NativeSelect,
  Table,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faCoins, faPen, faTags, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { LedgerDateFilter, localDateString } from "../ledger-date-filter";
import { TablePdfButton, pdfCol, pdfDates, pdfMoney, pdfNum } from "../table-pdf";

type ExpenseTransaction = {
  id: number;
  category: string;
  amount: string;
  fromAdminWallet?: boolean;
  method: string;
  expenseDate: string;
  note: string | null;
  doctor: string | null;
  employee: string | null;
  // Corrections made after the expense was recorded, newest first (from the audit log).
  edits?: { at: string; by: string; reason: string | null; before: { amount?: number } | null; after: { amount?: number } | null }[];
};

// Same list as lib/expense-edit.ts: the rows typed in by hand. The rest come from inventory, supplier
// payments or stock pages and are changed there, so their balances stay right.
const editableCategories = ["GENERAL", "LABORATORY", "ECO", "ECG", "X-RAY", "ULTRASOUND", "OT"];

const expenseCategories = ["GENERAL", "INVENTORY", "MEDICAL_STORE_WASTAGE", "SUPPLIER_REFUND", "SUPPLIER_PAYMENT", "LABORATORY", "ECO", "ECG", "X-RAY", "ULTRASOUND", "OT"];
const emptyExpense = {
  category: "GENERAL",
  amount: "",
  method: "CASH",
  expenseDate: localDateString(),
  note: "",
};

// Value of the last entry in the Category list, which opens the "Add new category" window instead of choosing a category.
const ADD_CATEGORY = "__add_new_category__";

export default function ExpensesPage() {
  // Categories management added with "Add new category" (kept in the database, see /api/finance/expense-categories).
  const [customCategories, setCustomCategories] = useState<string[]>([]);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [transactions, setTransactions] = useState<ExpenseTransaction[]>([]);
  // Expenses are paid from the admin wallet; shown where an expense is recorded.
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [expenseForm, setExpenseForm] = useState(emptyExpense);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<ExpenseTransaction | null>(null);
  const [editForm, setEditForm] = useState({ category: "GENERAL", amount: "", method: "CASH", expenseDate: "", note: "", reason: "" });
  const [editSaving, setEditSaving] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [ledgerFrom, setLedgerFrom] = useState(() => localDateString(90));
  const [ledgerTo, setLedgerTo] = useState(() => localDateString(0));

  async function load(from = ledgerFrom, to = ledgerTo) {
    const response = await fetch(`/api/finance?ledger=expenses&ledgerFrom=${from}&ledgerTo=${to}`);
    const data = await response.json();
    if (!response.ok) {
      toast.error(data.error ?? "Unable to load expense data.");
      return;
    }
    const custom = await loadCustomCategories();
    setWalletBalance(typeof data.walletBalance === "number" ? data.walletBalance : null);
    setTransactions((data.expenses ?? []).filter((e: ExpenseTransaction) => expenseCategories.includes(e.category) || e.category === "INVENTORY_SALE" || custom.includes(e.category)));
  }

  async function loadCustomCategories() {
    const response = await fetch("/api/finance/expense-categories").catch(() => null);
    const data = await response?.json().catch(() => ({}));
    const list: string[] = response?.ok && Array.isArray(data?.categories) ? data.categories : [];
    setCustomCategories(list);
    return list;
  }

  async function addCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCategorySaving(true);
    try {
      const response = await fetch("/api/finance/expense-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCategoryName }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(data.error ?? "Unable to add the category.");
        return;
      }
      // Show it in the list straight away and select it for the expense being recorded.
      setCustomCategories((current) => [...current, data.category].sort());
      setExpenseForm((form) => ({ ...form, category: data.category }));
      toast.success(`Category "${data.category.replaceAll("_", " ")}" added.`);
      setShowCategoryModal(false);
      setNewCategoryName("");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setCategorySaving(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function openExpenseModal() {
    setExpenseForm({ ...emptyExpense, expenseDate: localDateString() });
    setShowExpenseModal(true);
  }

  async function submitExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await fetch("/api/finance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resource: "EXPENSE",
          ...expenseForm,
          amount: Number(expenseForm.amount),
          doctorId: null,
          employeeId: null,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to record expense.");
        return;
      }
      toast.success(`${expenseForm.category.replaceAll("_", " ")} expense recorded successfully.`);
      setExpenseForm({ ...emptyExpense, expenseDate: localDateString() });
      setShowExpenseModal(false);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  function openEditModal(expense: ExpenseTransaction) {
    setEditing(expense);
    setEditForm({
      category: expense.category,
      amount: expense.amount,
      method: expense.method,
      expenseDate: expense.expenseDate.slice(0, 10),
      note: expense.note ?? "",
      reason: "",
    });
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    if (!editForm.reason.trim()) {
      toast.error("Enter a reason for the change.");
      return;
    }
    setEditSaving(true);
    try {
      const response = await fetch(`/api/finance/expenses/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editForm, amount: Number(editForm.amount) }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to change the expense.");
        return;
      }
      toast.success(data.unchanged ? "Amount confirmed as recorded. Your reason was saved in the audit log." : "Expense updated.");
      setEditing(null);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setEditSaving(false);
    }
  }

  // What the editor sees: the money that was handed over is the old amount, what is left is the difference.
  const editDifference = editing ? Number(editing.amount) - Number(editForm.amount || 0) : 0;

  const pageCount = Math.max(1, Math.ceil(transactions.length / pageSize));
  const visibleTransactions = transactions.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = transactions.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, transactions.length);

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
              Expenses
            </Heading>
          </Box>
        </HStack>
        <Button
          bg="#11695e"
          color="white"
          fontWeight="700"
          _hover={{ bg: "#0d5850" }}
          onClick={openExpenseModal}
        >
          <FontAwesomeIcon icon={faCoins} />
          &nbsp; Record Expense
        </Button>
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">

        {/* Expense Ledger Table */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <HStack justify="space-between">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#f8e8d8" color="#b26732" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faCoins} />
                </Flex>
                <Box>
                  <Heading size="sm">Expense Ledger</Heading>
                </Box>
              </HStack>
              <LedgerDateFilter
                from={ledgerFrom}
                to={ledgerTo}
                onChange={(from, to) => {
                  setLedgerFrom(from);
                  setLedgerTo(to);
                  setPage(1);
                  if (from && to && from <= to) void load(from, to);
                }}
              />
              {/* The expenses the ledger shows for its dates. */}
              <TablePdfButton
                build={() => {
                  const total = transactions.reduce((sum, e) => sum + Number(e.amount), 0);
                  const byCategory = new Map<string, number>();
                  for (const e of transactions) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + Number(e.amount));
                  return {
                    title: "Expense ledger",
                    landscape: true,
                    filter: pdfDates(ledgerFrom, ledgerTo),
                    summary: [
                      { label: "Entries", value: String(transactions.length) },
                      { label: "Total", value: `PKR ${pdfMoney(total)}` },
                      { label: "From admin wallet", value: `PKR ${pdfMoney(transactions.filter((e) => e.fromAdminWallet).reduce((sum, e) => sum + Number(e.amount), 0))}` },
                      { label: "By category", value: [...byCategory.entries()].map(([k, v]) => `${k.replaceAll("_", " ")} ${pdfMoney(v)}`).join(" · ") },
                    ],
                    sections: [{
                      columns: [pdfCol("Date"), pdfCol("Category"), pdfCol("Linked to"), pdfCol("Method"), pdfCol("Note"), pdfCol("Paid from"), pdfNum("Amount")],
                      rows: transactions.map((e) => [
                        formatDate(e.expenseDate.slice(0, 10)),
                        e.category.replaceAll("_", " "),
                        e.doctor ?? e.employee ?? "",
                        e.method.replaceAll("_", " "),
                        e.note ?? "",
                        e.fromAdminWallet ? "Admin wallet" : "",
                        pdfMoney(e.amount),
                      ]),
                      totals: ["Total", "", "", "", "", "", pdfMoney(total)],
                    }],
                  };
                }}
              />
            </HStack>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Category</Table.ColumnHeader>
                  <Table.ColumnHeader>Note</Table.ColumnHeader>
                  <Table.ColumnHeader>Amount</Table.ColumnHeader>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Payment Method</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {transactions.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <Text py="8" textAlign="center" color="#77908b">
                        No expenses recorded yet.
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visibleTransactions.map((expense) => (
                    <Table.Row key={expense.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell>
                        <Badge colorPalette="purple" borderRadius="full">
                          {expense.category.replaceAll("_", " ")}
                        </Badge>
                        {expense.fromAdminWallet && <Text fontSize="10px" color="#607d76" mt="1">From admin wallet</Text>}
                      </Table.Cell>
                      <Table.Cell fontSize="sm" color="#556e68">
                        {expense.note ?? "No note"}
                      </Table.Cell>
                      <Table.Cell fontWeight="800" color="#123d3b">
                        PKR {expense.amount}
                        {expense.edits && expense.edits.length > 0 && (
                          <Text
                            fontSize="xs"
                            fontWeight="500"
                            color="#b45309"
                            title={expense.edits.map((edit) => `${formatDate(edit.at)} · ${edit.by}: ${edit.reason ?? ""} (PKR ${edit.before?.amount ?? "?"} → PKR ${edit.after?.amount ?? "?"})`).join("\n")}
                          >
                            {Number(expense.edits[expense.edits.length - 1].before?.amount) === Number(expense.amount) && expense.edits.every((edit) => edit.before?.amount === edit.after?.amount)
                              ? "Checked · amount confirmed"
                              : `Edited · was PKR ${expense.edits[expense.edits.length - 1].before?.amount ?? "?"}`}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell fontSize="sm">{formatDate(expense.expenseDate)}</Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette="orange" borderRadius="full">
                          {expense.method.replaceAll("_", " ")}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        {editableCategories.includes(expense.category) || customCategories.includes(expense.category) ? (
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openEditModal(expense)}>
                            <FontAwesomeIcon icon={faPen} />
                            &nbsp; Modify
                          </Button>
                        ) : (
                          <Text fontSize="xs" color="#77908b" title="This expense was created by the inventory, supplier or stock pages. Change it there.">
                            Change on its own page
                          </Text>
                        )}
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
              {transactions.length ? `Showing ${firstRecord}-${lastRecord} of ${transactions.length}` : "No records"}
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

      {/* Record Expense Modal */}
      {showExpenseModal && (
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
          <Box bg="white" borderRadius="16px" w="full" maxW="580px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faCoins} />
                </Flex>
                <Box>
                  <Heading size="sm">Record Clinic Expense</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    Paid from the admin wallet{walletBalance !== null ? ` (now PKR ${walletBalance.toLocaleString("en-PK", { maximumFractionDigits: 2 })})` : ""} and recorded in the expense ledger.
                  </Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setShowExpenseModal(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submitExpense}>
              <Box p="28px" maxH="75vh" overflowY="auto">
                <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="4">
                  <Field.Root required>
                    <Field.Label fontWeight="700">Category</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field
                        value={expenseForm.category}
                        onChange={(event) => {
                          if (event.target.value === ADD_CATEGORY) {
                            setNewCategoryName("");
                            setShowCategoryModal(true);
                            return;
                          }
                          setExpenseForm({ ...expenseForm, category: event.target.value });
                        }}
                      >
                        {[...expenseCategories, ...customCategories].map((cat) => (
                          <option key={cat} value={cat}>
                            {cat.replaceAll("_", " ")}
                          </option>
                        ))}
                        <option value={ADD_CATEGORY}>+ Add new category</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Amount (PKR)</Field.Label>
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="5000"
                      value={expenseForm.amount}
                      onChange={(event) => setExpenseForm({ ...expenseForm, amount: event.target.value })}
                    />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Date</Field.Label>
                    <DateInput value={expenseForm.expenseDate} onChange={(event) => setExpenseForm({ ...expenseForm, expenseDate: event.target.value })} />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Payment Method</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={expenseForm.method} onChange={(event) => setExpenseForm({ ...expenseForm, method: event.target.value })}>
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="BANK_TRANSFER">Bank transfer</option>
                        <option value="ONLINE">Online</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Note / Reference</Field.Label>
                    <Textarea placeholder="e.g. Utility bill payment or vendor receipt #" value={expenseForm.note} onChange={(event) => setExpenseForm({ ...expenseForm, note: event.target.value })} />
                  </Field.Root>
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowExpenseModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saving} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  Record Expense
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
      {/* Add new category: opened from the last entry of the Category list in the Record Expense window */}
      {showCategoryModal && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="120" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="440px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="18px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faTags} />
                </Flex>
                <Heading size="sm">Add new category</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setShowCategoryModal(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <form onSubmit={addCategory}>
              <Box p="24px">
                <Field.Root required>
                  <Field.Label fontWeight="700">Category name</Field.Label>
                  <Input autoFocus maxLength={40} placeholder="e.g. Electricity bill" value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} />
                  <Field.HelperText>It is saved for everyone and appears in the Category list from now on.</Field.HelperText>
                </Field.Root>
              </Box>
              <Flex justify="flex-end" gap="3" px="24px" py="16px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowCategoryModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={categorySaving} disabled={!newCategoryName.trim()} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  Add category
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
      {/* Modify Expense Modal */}
      {editing && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="580px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faPen} />
                </Flex>
                <Box>
                  <Heading size="sm">Modify Expense</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    Recorded as PKR {editing.amount} on {formatDate(editing.expenseDate)}. The change is kept in the audit log.
                  </Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setEditing(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            <form onSubmit={submitEdit}>
              <Box p="28px" maxH="75vh" overflowY="auto">
                <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)" }} gap="4">
                  <Field.Root required>
                    <Field.Label fontWeight="700">Category</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={editForm.category} onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}>
                        {[...editableCategories, ...customCategories].map((cat) => (
                          <option key={cat} value={cat}>
                            {cat.replaceAll("_", " ")}
                          </option>
                        ))}
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Amount actually spent (PKR)</Field.Label>
                    <Input type="number" min="0" step="0.01" value={editForm.amount} onChange={(event) => setEditForm({ ...editForm, amount: event.target.value })} />
                    <Field.HelperText>
                      {editForm.amount === "" ? "Enter 0 if nothing was spent and the money came back." : editDifference > 0 ? `PKR ${editDifference} less than recorded (money came back).` : editDifference < 0 ? `PKR ${-editDifference} more than recorded.` : "Same as recorded."}
                    </Field.HelperText>
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Date</Field.Label>
                    <DateInput value={editForm.expenseDate} onChange={(event) => setEditForm({ ...editForm, expenseDate: event.target.value })} />
                  </Field.Root>

                  <Field.Root required>
                    <Field.Label fontWeight="700">Payment Method</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field value={editForm.method} onChange={(event) => setEditForm({ ...editForm, method: event.target.value })}>
                        <option value="CASH">Cash</option>
                        <option value="CARD">Card</option>
                        <option value="BANK_TRANSFER">Bank transfer</option>
                        <option value="ONLINE">Online</option>
                      </NativeSelect.Field>
                    </NativeSelect.Root>
                  </Field.Root>

                  <Field.Root gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Note / Reference</Field.Label>
                    <Textarea value={editForm.note} onChange={(event) => setEditForm({ ...editForm, note: event.target.value })} />
                  </Field.Root>

                  <Field.Root required gridColumn={{ md: "span 2" }}>
                    <Field.Label fontWeight="700">Reason for the change</Field.Label>
                    <Textarea placeholder="e.g. Gave PKR 1000, spent 800 and PKR 200 came back" value={editForm.reason} onChange={(event) => setEditForm({ ...editForm, reason: event.target.value })} />
                  </Field.Root>
                </Grid>
              </Box>

              <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={editSaving} disabled={!editForm.reason.trim() || editForm.amount === ""} bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                  Save Changes
                </Button>
              </Flex>
            </form>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
