"use client";

import { guardianLabel } from "../../../lib/guardian";
import { useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Grid, Heading, Input, Link, NativeSelect, Table, Text, Textarea, VStack } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBedPulse, faCashRegister, faCircleCheck, faFileInvoice, faHandHoldingDollar, faPills, faPrint, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../../refresh-button";
import { SearchBox, matchesSearch } from "../../search-box";
import { medicinePurposeLabels } from "../../../lib/admission";

type Summary = { issued: number; owed: number; byPurpose: Record<string, number>; saleCount: number };
// One patient bill the store issues medicine to: an admission, or an OT case outside any admission.
type PatientBill = {
  kind: "ADMISSION" | "OT";
  id: number;
  number: string;
  status: string;
  canIssue: boolean;
  readyToSettle: boolean;
  category: string;
  admittedAt: string;
  roomLabel: string;
  patient: { name: string; mrNumber: string; fatherName?: string; guardianRelation?: string };
  medicines: Summary;
  sales: Sale[];
};
// One credit sale, which is also one line of the store's invoice. `amount` is the list price of the medicine the
// patient kept (returns taken off); `discount` and `net` are what the store gave and what is (or was) owed.
type Sale = {
  id: number;
  saleNumber: string;
  createdAt: string;
  settledAt: string | null;
  purpose: string;
  creditStatus: string | null;
  total: number;
  owed: number;
  items: string;
  invoice: {
    amount: number;
    discount: number;
    net: number;
    maxDiscount: number;
    editable: boolean;
    items: { name: string; quantity: number; returned: number; unitPrice: number; total: number }[];
  };
};

const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const purposeLine = (byPurpose: Record<string, number>) =>
  Object.entries(byPurpose).filter(([, v]) => v > 0).map(([k, v]) => `${medicinePurposeLabels[k] ?? k}: ${pkr(v)}`).join(" · ") || "—";
const round2 = (value: number) => Math.round(value * 100) / 100;
const plain = (value: number) => value.toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const formatDateTime = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "short" });
const billKey = (b: { kind: string; id: number }) => `${b.kind}-${b.id}`;
const lineKey = (s: Sale) => `SALE:${s.id}`;
// The medicine still with the patient, e.g. "Panadol ×8 (2 returned)".
const keptItems = (s: Sale) =>
  s.invoice.items
    .filter((i) => i.quantity - i.returned > 0.0001 || i.returned > 0)
    .map((i) => `${i.name} ×${round2(i.quantity - i.returned)}${i.returned > 0 ? ` (${round2(i.returned)} returned)` : ""}`)
    .join(", ");
const stageLabel = (b: PatientBill) => (b.readyToSettle ? "Ready for discharge" : b.kind === "OT" ? "In OT / ward" : "Still admitted");
const issueLink = (b: PatientBill) => `/medical-store/sell?${b.kind === "ADMISSION" ? "admissionId" : "otCaseId"}=${b.id}`;

export default function InPatientsPage() {
  const [bills, setBills] = useState<PatientBill[]>([]);
  const [loading, setLoading] = useState(true);
  // One search per table: the admitted list and the bills waiting for payment are looked through separately.
  const [currentSearch, setCurrentSearch] = useState("");
  const [owingSearch, setOwingSearch] = useState("");
  const [settling, setSettling] = useState<PatientBill | null>(null);
  const [method, setMethod] = useState("CASH");
  const [saving, setSaving] = useState(false);
  // "View invoice": the bill on screen (by kind and id, so it follows a reload), the discount typed on each
  // sale (by line key) and an optional note kept with the discount.
  const [invoiceKey, setInvoiceKey] = useState<string | null>(null);
  const [discountDraft, setDiscountDraft] = useState<Record<string, string>>({});
  const [discountReason, setDiscountReason] = useState("");
  const [savingDiscount, setSavingDiscount] = useState(false);
  const [clinicName, setClinicName] = useState("Al Qamar General Hospital");
  const [printedBy, setPrintedBy] = useState("");

  async function load(): Promise<PatientBill[] | null> {
    try {
      const res = await fetch("/api/medical-store/inpatients");
      const data = await res.json();
      if (res.ok) {
        setBills(data.bills ?? []);
        return data.bills ?? [];
      }
      toast.error(data.error ?? "Unable to load in-patients.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
    return null;
  }

  useEffect(() => {
    async function loadInitial() {
      await load();
      try {
        const res = await fetch("/api/hospital-settings");
        if (res.ok) setClinicName((await res.json()).settings?.name || "Al Qamar General Hospital");
      } catch { /* the default name is used on the invoice */ }
      try {
        const res = await fetch("/api/auth/me");
        if (res.ok) {
          const me = (await res.json()).user;
          setPrintedBy(me?.name || me?.username || "");
        }
      } catch { /* the invoice is then printed without the "Generated by" line */ }
    }
    void loadInitial();
  }, []);

  // Opens the invoice with each sale's saved discount in its box.
  function openInvoice(b: PatientBill) {
    setDiscountDraft(Object.fromEntries(b.sales.map((s) => [lineKey(s), s.invoice.discount > 0 ? String(s.invoice.discount) : ""])));
    setDiscountReason("");
    setInvoiceKey(billKey(b));
  }

  async function saveDiscounts(b: PatientBill, discounts: { lineKey: string; amount: number }[]) {
    setSavingDiscount(true);
    try {
      const res = await fetch("/api/medical-store/inpatients/discount", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [b.kind === "ADMISSION" ? "admissionId" : "otCaseId"]: b.id, discounts, reason: discountReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to save the discount.");
        return;
      }
      toast.success(data.saved.changed > 0 ? `${data.saved.number}: medicine discount saved.` : "Nothing changed on this invoice.");
      const fresh = await load();
      const updated = fresh?.find((x) => billKey(x) === billKey(b));
      if (updated) openInvoice(updated);
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSavingDiscount(false);
    }
  }

  // The store's 80mm medicine invoice for one patient bill, as saved.
  function printInvoice(b: PatientBill) {
    const lines = b.sales
      .map((s) => `<tr><td><strong>${escapeHtml(s.saleNumber)}</strong> · ${escapeHtml(medicinePurposeLabels[s.purpose] ?? s.purpose)}<br><span class="small">${escapeHtml(keptItems(s))}</span></td><td class="num">${escapeHtml(plain(s.invoice.amount))}</td><td class="num">${s.invoice.discount > 0 ? `-${escapeHtml(plain(s.invoice.discount))}` : "—"}</td><td class="num">${escapeHtml(plain(s.invoice.net))}</td></tr>`)
      .join("");
    const gross = round2(b.sales.reduce((sum, s) => sum + s.invoice.amount, 0));
    const discount = round2(b.sales.reduce((sum, s) => sum + s.invoice.discount, 0));
    const total = round2(b.sales.reduce((sum, s) => sum + s.invoice.net, 0));
    const owed = b.medicines.owed;
    const row = (label: string, value: string, cls = "") => `<div class="row ${cls}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;

    const printWindow = window.open("", "store-invoice", "width=420,height=800");
    if (!printWindow) {
      toast.error("Allow pop-ups to print the invoice.");
      return;
    }
    printWindow.addEventListener("load", () => {
      printWindow.focus();
      printWindow.print();
      printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
    }, { once: true });
    printWindow.document.write(`<!doctype html><html><head><title>Medicine invoice ${escapeHtml(b.number)}</title><style>
      @page { size: 80mm auto; margin: 0; }
      * { box-sizing: border-box; }
      html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
      body { font-family: Arial, sans-serif; font-size: 9.5pt; line-height: 1.3; padding: 4mm; }
      .receipt { width: 72mm; }
      .center { text-align: center; }
      .clinic { font-size: 14pt; font-weight: 800; }
      .subtitle { font-size: 9pt; font-weight: 700; margin-top: 1mm; }
      .meta { font-size: 8pt; margin-top: 2mm; }
      .rule { border-top: 1px dashed #000; margin: 3mm 0; }
      .row { display: flex; justify-content: space-between; gap: 4mm; padding: 0.6mm 0; }
      .total { font-size: 11pt; font-weight: 800; }
      .small { font-size: 7.5pt; }
      .footer { text-align: center; font-size: 8pt; margin-top: 5mm; }
      .generated { font-size: 8pt; margin-top: 2mm; }
      table.lines { width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 1.5mm; }
      table.lines th { text-align: left; border-bottom: 1px solid #000; padding: 0.6mm 0.4mm; font-size: 7.5pt; }
      table.lines td { padding: 0.6mm 0.4mm; vertical-align: top; }
      table.lines .num { text-align: right; white-space: nowrap; }
    </style></head><body><main class="receipt">
      <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
      <div class="center subtitle">MEDICAL STORE — IN-PATIENT MEDICINE INVOICE</div>
      <div class="meta">
        ${b.kind === "OT" ? "OT case" : "Admission"} #: ${escapeHtml(b.number)}<br>
        Patient: ${escapeHtml(b.patient.name)} (MR #: ${escapeHtml(b.patient.mrNumber)})<br>
        ${b.patient.fatherName ? `${guardianLabel(b.patient)} Name: ${escapeHtml(b.patient.fatherName)}<br>` : ""}
        Room: ${escapeHtml(b.roomLabel)} · ${escapeHtml(b.category)}<br>
        Since: ${escapeHtml(formatDateTime(b.admittedAt))}
      </div>
      <div class="rule"></div>
      <table class="lines"><thead><tr><th>Medicine (PKR)</th><th class="num">Amount</th><th class="num">Disc.</th><th class="num">Net</th></tr></thead><tbody>${lines}</tbody></table>
      ${discount > 0 ? `${row("Subtotal", pkr(gross))}${row("Total discount", `-${pkr(discount)}`)}` : ""}
      ${row("MEDICINE TOTAL", pkr(total), "total")}
      ${row("Paid to store", pkr(round2(total - owed)))}
      ${row(owed > 0.005 ? "BALANCE DUE" : "BALANCE", pkr(owed), "total")}
      <div class="footer">Get well soon</div>
      ${printedBy ? `<div class="generated">Generated by: ${escapeHtml(printedBy)}</div>` : ""}
    </main></body></html>`);
    printWindow.document.close();
  }

  async function settle() {
    if (!settling) return;
    setSaving(true);
    try {
      const res = await fetch("/api/medical-store/inpatients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [settling.kind === "ADMISSION" ? "admissionId" : "otCaseId"]: settling.id, method }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to mark the medicine bill paid.");
        return;
      }
      toast.success(`${data.settled.number}: ${pkr(data.settled.amount)} received for medicines. The patient can now be discharged.`);
      setSettling(null);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const billFields = (b: PatientBill) => [b.number, b.patient.name, b.patient.mrNumber, b.kind === "OT" ? "OT" : "Admission"];
  const allCurrent = bills.filter((b) => b.canIssue);
  const current = allCurrent.filter((b) => matchesSearch(currentSearch, [...billFields(b), b.roomLabel, b.category]));
  const invoiceBill = invoiceKey ? bills.find((b) => billKey(b) === invoiceKey) ?? null : null;
  const settlingDiscount = settling ? round2(settling.sales.filter((s) => s.invoice.editable).reduce((sum, s) => sum + s.invoice.discount, 0)) : 0;
  const allOwing = bills.filter((b) => b.medicines.owed > 0.005);
  const owing = allOwing.filter((b) =>
    matchesSearch(owingSearch, [...billFields(b), stageLabel(b), ...b.sales.filter((s) => s.creditStatus === "UNSETTLED").flatMap((s) => [s.saleNumber, s.items])])
  );

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">In-patients</Heading>
        <RefreshButton onRefresh={load} />
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" mb="8" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" align="center" justify="space-between" gap="3" flexWrap="wrap">
            <Flex align="center" gap="3">
              <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center"><FontAwesomeIcon icon={faBedPulse} /></Flex>
              <Heading size="sm">Admitted and OT patients</Heading>
            </Flex>
            <SearchBox value={currentSearch} onChange={setCurrentSearch} placeholder="Search bill #, patient, MR #, room or type" width={{ base: "full", md: "340px" }} />
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Bill #</Table.ColumnHeader>
                  <Table.ColumnHeader>Patient</Table.ColumnHeader>
                  <Table.ColumnHeader>Room / type</Table.ColumnHeader>
                  <Table.ColumnHeader>Since</Table.ColumnHeader>
                  <Table.ColumnHeader>Issued so far</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {current.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={6}><Text py="8" textAlign="center" color="#77908b">{loading ? "Loading…" : allCurrent.length > 0 ? "No patient matches your search." : "No admitted or OT patients right now."}</Text></Table.Cell></Table.Row>
                ) : current.map((b) => (
                  <Table.Row key={`${b.kind}-${b.id}`} _hover={{ bg: "#f9fbfa" }}>
                    <Table.Cell>
                      <Text fontWeight="800" color="#126b68">{b.number}</Text>
                      <Badge borderRadius="full" size="sm" colorPalette={b.kind === "OT" ? "purple" : "blue"}>{b.kind === "OT" ? "OT" : "Admission"}</Badge>
                    </Table.Cell>
                    <Table.Cell><Text fontSize="sm" fontWeight="700">{b.patient.name}</Text><Text fontSize="xs" color="#77908b">{b.patient.mrNumber}</Text></Table.Cell>
                    <Table.Cell fontSize="sm">{b.roomLabel}<Text fontSize="xs" color="#77908b">{b.category}</Text></Table.Cell>
                    <Table.Cell fontSize="xs">{new Date(b.admittedAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "short" })}</Table.Cell>
                    <Table.Cell fontSize="sm">{pkr(b.medicines.issued)}<Text fontSize="10px" color="#77908b">{purposeLine(b.medicines.byPurpose)}</Text></Table.Cell>
                    <Table.Cell textAlign="right">
                      <Flex gap="2" justify="flex-end" wrap="wrap">
                        <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" disabled={b.sales.length === 0} onClick={() => openInvoice(b)}>
                          <FontAwesomeIcon icon={faFileInvoice} />&nbsp; View invoice
                        </Button>
                        <Link href={issueLink(b)} _hover={{ textDecoration: "none" }}>
                          <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }}>
                            <FontAwesomeIcon icon={faPills} />&nbsp; Issue medicine
                          </Button>
                        </Link>
                      </Flex>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" align="center" justify="space-between" gap="3" flexWrap="wrap">
            <Flex align="center" gap="3">
              <Flex w="34px" h="34px" bg="#fdf1e7" color="#b26732" borderRadius="9px" align="center" justify="center"><FontAwesomeIcon icon={faHandHoldingDollar} /></Flex>
              <Heading size="sm">Waiting for payment</Heading>
            </Flex>
            <SearchBox value={owingSearch} onChange={setOwingSearch} placeholder="Search bill #, patient, MR #, sale # or medicine" width={{ base: "full", md: "360px" }} />
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Bill #</Table.ColumnHeader>
                  <Table.ColumnHeader>Patient</Table.ColumnHeader>
                  <Table.ColumnHeader>Stage</Table.ColumnHeader>
                  <Table.ColumnHeader>Medicines</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Owed</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {owing.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={6}><Text py="8" textAlign="center" color="#77908b">{loading ? "Loading…" : allOwing.length > 0 ? "No bill matches your search." : "Nothing is owed to the store."}</Text></Table.Cell></Table.Row>
                ) : owing.map((b) => (
                  <Table.Row key={`${b.kind}-${b.id}`} _hover={{ bg: "#f9fbfa" }}>
                    <Table.Cell fontWeight="800" color="#126b68">{b.number}</Table.Cell>
                    <Table.Cell><Text fontSize="sm" fontWeight="700">{b.patient.name}</Text><Text fontSize="xs" color="#77908b">{b.patient.mrNumber}</Text></Table.Cell>
                    <Table.Cell>
                      <Badge borderRadius="full" colorPalette={b.readyToSettle ? "orange" : "blue"}>{stageLabel(b)}</Badge>
                    </Table.Cell>
                    <Table.Cell fontSize="xs" maxW="420px">
                      {b.sales.filter((s) => s.creditStatus === "UNSETTLED").map((s) => (
                        <Text key={s.id}><strong>{s.saleNumber}</strong> ({medicinePurposeLabels[s.purpose] ?? s.purpose}): {s.items} — {pkr(s.owed)}</Text>
                      ))}
                    </Table.Cell>
                    <Table.Cell textAlign="right" fontWeight="800" color="#a34258">{pkr(b.medicines.owed)}</Table.Cell>
                    <Table.Cell textAlign="right">
                      <Flex gap="2" justify="flex-end" wrap="wrap">
                        <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => openInvoice(b)}>
                          <FontAwesomeIcon icon={faFileInvoice} />&nbsp; View invoice
                        </Button>
                        <Button size="xs" bg="#22633e" color="white" _hover={{ bg: "#1b4f31" }} onClick={() => { setMethod("CASH"); setSettling(b); }}>
                          <FontAwesomeIcon icon={faCashRegister} />&nbsp; Mark paid
                        </Button>
                      </Flex>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Box>
        </Box>
      </Box>

      {settling && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="460px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#123d3b" color="white">
              <Box>
                <Heading size="sm" color="white">Medicine payment received</Heading>
                <Text fontSize="xs" color="#a8c5bd">{settling.number} · {settling.patient.name}</Text>
              </Box>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setSettling(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Text fontSize="sm" mb="1">{purposeLine(settling.medicines.byPurpose)}</Text>
              <Text fontSize="2xl" fontWeight="800" color="#123d3b" mb={settlingDiscount > 0 ? "1" : "4"}>{pkr(settling.medicines.owed)}</Text>
              {settlingDiscount > 0 && <Text fontSize="xs" color="#a34258" mb="4">After a discount of {pkr(settlingDiscount)} (see View invoice).</Text>}
              <Text fontSize="sm" fontWeight="700" mb="2">Paid by</Text>
              <NativeSelect.Root>
                <NativeSelect.Field value={method} onChange={(e) => setMethod(e.target.value)}>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="ONLINE">Online</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
              <Text fontSize="xs" color="#607d76" mt="3">This counts as today&apos;s store income and appears in today&apos;s day closing.</Text>
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
              <Button variant="outline" borderColor="#c8dad5" onClick={() => setSettling(null)}>Close</Button>
              <Button bg="#22633e" color="white" _hover={{ bg: "#1b4f31" }} loading={saving} onClick={settle}>Mark paid</Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {invoiceBill && (() => {
        const b = invoiceBill;
        const draftOf = (s: Sale) => (s.invoice.editable ? Number(discountDraft[lineKey(s)] || 0) : s.invoice.discount);
        const invalidLine = (s: Sale) => {
          const value = draftOf(s);
          return !Number.isFinite(value) || value < 0 || value > s.invoice.maxDiscount + 0.005;
        };
        const anyEditable = b.sales.some((s) => s.invoice.editable);
        const anyInvalid = b.sales.some(invalidLine);
        const changed = b.sales.some((s) => s.invoice.editable && Math.abs(draftOf(s) - s.invoice.discount) > 0.005);
        const gross = round2(b.sales.reduce((sum, s) => sum + s.invoice.amount, 0));
        const discountTotal = anyInvalid ? round2(b.sales.reduce((sum, s) => sum + s.invoice.discount, 0)) : round2(b.sales.reduce((sum, s) => sum + draftOf(s), 0));
        const total = round2(gross - discountTotal);
        const paid = round2(b.sales.filter((s) => !s.invoice.editable).reduce((sum, s) => sum + s.invoice.net, 0));
        const owed = round2(total - paid);
        const discounts = b.sales.map((s) => ({ lineKey: lineKey(s), amount: draftOf(s) }));
        return (
          <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
            <Box bg="white" borderRadius="16px" w="full" maxW="900px" maxH="92vh" display="flex" flexDirection="column" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
              <Flex justify="space-between" align="center" px="24px" py="16px" bg="#123d3b" color="white">
                <Box>
                  <Heading size="sm" color="white">Medicine invoice · {b.number}</Heading>
                  <Text fontSize="xs" color="#a8c5bd">{b.patient.name} · {b.patient.mrNumber} · {b.kind === "OT" ? "OT case" : "Admission"}</Text>
                </Box>
                <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setInvoiceKey(null)}>
                  <FontAwesomeIcon icon={faXmark} size="lg" />
                </Button>
              </Flex>
              <Box p="24px" overflowY="auto">
                <VStack align="stretch" gap="4">
                  <Box overflowX="auto" border="1px solid #e1e9e6" borderRadius="10px">
                    <Table.Root size="sm">
                      <Table.Header>
                        <Table.Row bg="#fafcfb">
                          <Table.ColumnHeader>Medicine issued</Table.ColumnHeader>
                          <Table.ColumnHeader textAlign="right">Amount</Table.ColumnHeader>
                          <Table.ColumnHeader textAlign="right">Discount</Table.ColumnHeader>
                          <Table.ColumnHeader textAlign="right">Net</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {b.sales.length === 0 ? (
                          <Table.Row><Table.Cell colSpan={4}><Text py="6" textAlign="center" color="#77908b">No medicine has been issued to this patient yet.</Text></Table.Cell></Table.Row>
                        ) : b.sales.map((s) => {
                          const invalid = invalidLine(s);
                          const discount = draftOf(s);
                          return (
                            <Table.Row key={s.id}>
                              <Table.Cell fontSize="sm">
                                <Flex gap="2" align="center" wrap="wrap">
                                  <Text fontWeight="800" color="#126b68">{s.saleNumber}</Text>
                                  <Text fontSize="xs" color="#607d76">{medicinePurposeLabels[s.purpose] ?? s.purpose} · {formatDateTime(s.createdAt)}</Text>
                                  <Badge borderRadius="full" size="sm" colorPalette={s.invoice.editable ? "orange" : "green"}>{s.invoice.editable ? "Due" : "Paid"}</Badge>
                                </Flex>
                                <Text fontSize="xs" color="#47625c" mt="1">{keptItems(s) || "All returned"}</Text>
                              </Table.Cell>
                              <Table.Cell textAlign="right" whiteSpace="nowrap">{pkr(s.invoice.amount)}</Table.Cell>
                              <Table.Cell textAlign="right" w="140px">
                                {s.invoice.editable ? (
                                  <Input size="sm" type="number" min="0" step="0.01" textAlign="right" placeholder="0" disabled={s.invoice.maxDiscount <= 0}
                                    value={discountDraft[lineKey(s)] ?? ""} borderColor={invalid ? "#d9534f" : undefined}
                                    title={s.invoice.maxDiscount <= 0 ? "No profit on this medicine to discount." : `At most ${pkr(s.invoice.maxDiscount)}`}
                                    onChange={(e) => setDiscountDraft((draft) => ({ ...draft, [lineKey(s)]: e.target.value }))} />
                                ) : (
                                  <Text color="#a34258">{discount > 0 ? `-${pkr(discount)}` : "—"}</Text>
                                )}
                                {invalid && <Text fontSize="10px" color="#d9534f" mt="1">At most {pkr(s.invoice.maxDiscount)}</Text>}
                              </Table.Cell>
                              <Table.Cell textAlign="right" fontWeight="700" whiteSpace="nowrap">{invalid ? "—" : pkr(round2(s.invoice.amount - discount))}</Table.Cell>
                            </Table.Row>
                          );
                        })}
                        <Table.Row bg="#fafcfb">
                          <Table.Cell fontWeight="800">Subtotal</Table.Cell>
                          <Table.Cell textAlign="right" fontWeight="800" whiteSpace="nowrap">{pkr(gross)}</Table.Cell>
                          <Table.Cell textAlign="right" fontWeight="800" color="#a34258" whiteSpace="nowrap">{discountTotal > 0 ? `-${pkr(discountTotal)}` : "—"}</Table.Cell>
                          <Table.Cell textAlign="right" fontWeight="800" whiteSpace="nowrap">{pkr(total)}</Table.Cell>
                        </Table.Row>
                      </Table.Body>
                    </Table.Root>
                  </Box>
                  <Grid templateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
                    <Box>
                      {anyEditable && (
                        <>
                          <Text fontSize="sm" fontWeight="700" mb="2">Discount note (optional)</Text>
                          <Textarea rows={2} placeholder="e.g. approved by the administrator" value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} />
                          <Text fontSize="xs" color="#607d76" mt="2">The discount comes off what the patient owes the store, and the store&apos;s income is what is then paid. It can be changed until you mark the bill paid, and cannot be more than the store&apos;s profit on the medicine.</Text>
                        </>
                      )}
                    </Box>
                    <VStack align="stretch" gap="1" fontSize="sm">
                      <Flex justify="space-between"><Text>Subtotal</Text><Text fontWeight="700">{pkr(gross)}</Text></Flex>
                      <Flex justify="space-between" color="#a34258"><Text fontWeight="800">Total discount</Text><Text fontWeight="800">{discountTotal > 0 ? `-${pkr(discountTotal)}` : pkr(0)}</Text></Flex>
                      <Flex justify="space-between" borderTop="1px solid #e1e9e6" pt="1"><Text fontWeight="800">Medicine total</Text><Text fontWeight="800">{pkr(total)}</Text></Flex>
                      <Flex justify="space-between"><Text>Paid to store</Text><Text fontWeight="700">{pkr(paid)}</Text></Flex>
                      <Flex justify="space-between" color={owed > 0.005 ? "#a34258" : "#22633e"}>
                        <Text fontWeight="800">Balance due</Text>
                        <Text fontWeight="800">{pkr(owed)}</Text>
                      </Flex>
                    </VStack>
                  </Grid>
                </VStack>
              </Box>
              <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f7faf9" borderTop="1px solid #e2e9e6" wrap="wrap">
                <Button variant="outline" borderColor="#c8dad5" onClick={() => setInvoiceKey(null)}>Close</Button>
                {anyEditable && (
                  <Button variant="outline" borderColor="#e0b38a" color="#b26732" loading={savingDiscount} disabled={!changed || anyInvalid}
                    title={anyInvalid ? "A discount is more than allowed on its medicine." : undefined}
                    onClick={() => void saveDiscounts(b, discounts)}>
                    <FontAwesomeIcon icon={faCircleCheck} />&nbsp; Save discount
                  </Button>
                )}
                <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} disabled={changed || b.sales.length === 0}
                  title={changed ? "Save the discount first, so the printed invoice matches the records." : undefined}
                  onClick={() => printInvoice(b)}>
                  <FontAwesomeIcon icon={faPrint} />&nbsp; Print invoice
                </Button>
              </Flex>
            </Box>
          </Flex>
        );
      })()}
    </Box>
  );
}
