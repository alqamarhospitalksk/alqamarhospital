"use client";

import { use, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, Box, Button, Flex, Heading, HStack, Input, Link, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCashRegister, faChevronDown, faPen, faPlus, faPrint, faTrash, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";

type Patient = { id: number; mrNumber: string; name: string; fatherName?: string; cnic?: string | null };
type PackagingLevel = { level: number; name: string; unitsInLevel: number; cumulativeUnits: number };
type Medicine = {
  id: number;
  name: string;
  unit: string;
  packagingLevels: PackagingLevel[];
  totalQuantity: number;
  // Each batch sells at its own price (set when it was bought in), earliest expiry first, like the sale itself.
  sellableBatches: { id: number; quantity: number; unitCost: number; unitPrice: number }[];
};

// What `units` will cost, drawing from batches the same way the sale does (earliest expiry
// first), so a line that spans two batches with different purchase prices is costed exactly.
function fefoCost(med: Medicine, units: number) {
  let remaining = units;
  let cost = 0;
  for (const batch of med.sellableBatches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.quantity);
    cost += take * batch.unitCost;
    remaining -= take;
  }
  return cost;
}

// What `units` will be charged, batch by batch, exactly as the sale will charge them (same order, same rounding).
function fefoPrice(med: Medicine, units: number) {
  let remaining = units;
  let total = 0;
  const parts: { quantity: number; unitPrice: number; unitCost: number }[] = [];
  for (const batch of med.sellableBatches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.quantity);
    total += Math.round(take * batch.unitPrice * 100) / 100;
    const last = parts[parts.length - 1];
    if (last && last.unitPrice === batch.unitPrice && last.unitCost === batch.unitCost) last.quantity += take;
    else parts.push({ quantity: take, unitPrice: batch.unitPrice, unitCost: batch.unitCost });
    remaining -= take;
  }
  return { total: Math.round(total * 100) / 100, parts };
}

// The price the next unit sells at (the first batch a sale draws from).
const nextPrice = (med: Medicine) => med.sellableBatches[0]?.unitPrice ?? null;
// What the store paid for one unit, as the bare number shown when the seller hovers over the sale price.
const costLabel = (unitCost: number) => String(Number(unitCost.toFixed(2)));

// A line's discount can never be more than its profit, so the choices are whole 5% steps up to the profit margin
// (profit as a share of the sale price): a medicine bought at 40 and sold at 50 has a 20% margin, so 5/10/15/20%.
const DISCOUNT_STEP = 5;
function maxDiscountPercent(med: Medicine, units: number) {
  const total = fefoPrice(med, units).total;
  if (!(total > 0)) return 0;
  const margin = ((total - fefoCost(med, units)) / total) * 100;
  return Math.max(0, Math.floor(margin / DISCOUNT_STEP + 1e-9) * DISCOUNT_STEP);
}
// Rounded down to the paisa so the discount can never creep above the profit.
const discountAmountFor = (lineTotal: number, percent: number) => Math.floor(lineTotal * percent + 1e-9) / 100;
type SaleLine = { medicineItemId: string; quantities: Record<string, string>; search: string; discountPercent: string };
type HospitalSettings = { name: string; logoDataUrl?: string | null };
type Sale = {
  saleNumber: string;
  dailyToken: number;
  subtotal: string;
  discount: string;
  total: string;
  paymentMethod: string;
  customerName: string;
  mrNumber: string | null;
  // Set for medicine issued on credit: the admission or OT case it is charged to.
  billNumber?: string | null;
  purpose?: string | null;
  items: { name: string; quantity: string; unitPrice: string; total: string; costPriceAtSale?: string | null }[];
};
// The patient bill this page is issuing to, when opened from In-patients (?admissionId=… or ?otCaseId=…).
type InPatient = {
  kind: "ADMISSION" | "OT";
  id: number;
  number: string;
  status: string;
  canIssue: boolean;
  category: string;
  roomLabel: string;
  patient: { id: number; name: string; mrNumber: string };
  medicines: { issued: number; owed: number };
};
const purposeLabels: Record<string, string> = { WARD: "Ward medicine", OT: "OT medicine", HOME: "Home (discharge) medicine" };
type SaleHistoryItem = Omit<Sale, "items"> & {
  id: number;
  createdAt: string;
  status: string;
  patientId: number | null;
  discountReason?: string | null;
  creditStatus?: string | null;
  // "Edit sale" cancels the old sale and makes a new one that points back at it.
  editedFrom?: string | null;
  replacedBy?: string | null;
  items: (Sale["items"][number] & { medicineItemId: number })[];
};
type HistoryRange = "ALL" | "TODAY" | "WEEK" | "MONTH";

const emptyLine: SaleLine = { medicineItemId: "", quantities: {}, search: "", discountPercent: "" };

function withinHistoryRange(createdAt: string, range: HistoryRange) {
  if (range === "ALL") return true;
  const date = new Date(createdAt);
  const now = new Date();
  if (range === "TODAY") {
    return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  }
  const cutoff = new Date(now);
  if (range === "WEEK") cutoff.setDate(now.getDate() - 7);
  else cutoff.setMonth(now.getMonth() - 1);
  return date >= cutoff;
}

function levelOptions(medicine: Medicine | undefined) {
  if (!medicine) return [];
  // Sorted by actual pack size (cumulativeUnits), not the stored level index — guarantees
  // the biggest pack (e.g. Carton) always comes first and the base unit always comes last,
  // regardless of what order the levels happened to be entered in on the Catalog page.
  // Each input is keyed by its level, not its name: a pack level can share its name with the
  // base unit (or another level), and name keys would make those boxes share one value.
  const packLevels = medicine.packagingLevels.slice().sort((a, b) => b.cumulativeUnits - a.cumulativeUnits).map((l) => ({ key: `L${l.level}`, name: l.name, cumulativeUnits: l.cumulativeUnits }));
  return [...packLevels, { key: "BASE", name: medicine.unit, cumulativeUnits: 1 }];
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const firstValue = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || null;

export default function SellMedicinePage({ searchParams }: { searchParams: SearchParams }) {
  // "Issue medicine" on the In-patients page opens this page with ?admissionId=… or ?otCaseId=….
  // Reading it from the page props (not after the first paint) means the page is in in-patient mode
  // from its very first render: the counter-sale patient search never shows while the bill loads.
  const query = use(searchParams);
  const admissionParam = firstValue(query.admissionId);
  const otCaseParam = admissionParam ? null : firstValue(query.otCaseId);
  const billQuery = admissionParam ? `admissionId=${encodeURIComponent(admissionParam)}` : otCaseParam ? `otCaseId=${encodeURIComponent(otCaseParam)}` : null;
  const inPatientMode = billQuery !== null;

  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [history, setHistory] = useState<SaleHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  const [historyRange, setHistoryRange] = useState<HistoryRange>("ALL");
  const [showEditedSales, setShowEditedSales] = useState(false);
  const [hospitalSettings, setHospitalSettings] = useState<HospitalSettings | null>(null);

  const [patientId, setPatientId] = useState("");
  const [walkInName, setWalkInName] = useState("");
  const [useWalkIn, setUseWalkIn] = useState(false);
  const [lines, setLines] = useState<SaleLine[]>([{ ...emptyLine }]);
  const [discountReason, setDiscountReason] = useState("");
  // Set while a saved sale is being corrected: saving then replaces it instead of making an extra sale.
  const [editingSale, setEditingSale] = useState<SaleHistoryItem | null>(null);
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  const [saving, setSaving] = useState(false);
  const [inPatient, setInPatient] = useState<InPatient | null>(null);
  const [inPatientError, setInPatientError] = useState<string | null>(null);
  const [purpose, setPurpose] = useState(otCaseParam ? "OT" : "WARD");

  // `query` is "admissionId=…" or "otCaseId=…".
  async function loadInPatient(query: string) {
    try {
      const res = await fetch(`/api/medical-store/inpatients?${query}`);
      const data = await res.json();
      if (res.ok) {
        setInPatient(data.bill);
        setInPatientError(null);
      } else {
        setInPatientError(data.error ?? "Unable to load the admitted patient.");
      }
    } catch {
      setInPatientError("Unable to reach the clinic server.");
    }
  }

  const [sale, setSale] = useState<Sale | null>(null);
  const [showSlipModal, setShowSlipModal] = useState(false);

  const [patientSearch, setPatientSearch] = useState("");
  const [patientResults, setPatientResults] = useState<Patient[]>([]);
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  const [patientHistory, setPatientHistory] = useState<SaleHistoryItem[] | null>(null);

  async function loadPatientHistory(id: number) {
    setPatientHistory(null);
    try {
      const res = await fetch(`/api/medical-store/sales?patientId=${id}`);
      const data = await res.json();
      if (res.ok) setPatientHistory(data.sales ?? []);
    } catch { /* the sale itself doesn't depend on this panel */ }
  }
  const patientSearchRef = useRef<HTMLDivElement>(null);

  // The medicine search dropdown is rendered via a portal (see medicineInputRefs/dropdownRect
  // below) rather than positioned relative to its own input — the input sits inside a
  // horizontally-scrolling table (`overflowX="auto"`), and any `overflow-x` other than
  // `visible` forces the browser to clip the Y axis too, cutting the dropdown off.
  const [openMedicineDropdown, setOpenMedicineDropdown] = useState<number | null>(null);
  const [dropdownRect, setDropdownRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const medicineInputRefs = useRef<Map<number, HTMLInputElement>>(new Map());

  // After the customer is chosen the cashier goes straight to the medicine search: focus the first
  // empty medicine line (focusing it opens its dropdown). Delayed one tick so the patient list has closed.
  const walkInNameRef = useRef<HTMLInputElement>(null);
  function focusMedicineSearch() {
    setTimeout(() => {
      const emptyIndex = lines.findIndex((l) => !l.medicineItemId);
      medicineInputRefs.current.get(emptyIndex === -1 ? 0 : emptyIndex)?.focus();
    }, 0);
  }

  // The discount list is our own dropdown, not the browser's select: a native select opens upward when
  // the row is low on the screen. This one always opens below the box (and scrolls if space is short).
  const [discountMenu, setDiscountMenu] = useState<{ index: number; top: number; left: number; width: number; maxHeight: number } | null>(null);
  const discountMenuRef = useRef<HTMLDivElement>(null);
  function openDiscountMenu(index: number, button: HTMLElement) {
    const rect = button.getBoundingClientRect();
    setDiscountMenu({ index, top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 84), maxHeight: Math.max(110, Math.min(240, window.innerHeight - rect.bottom - 16)) });
  }
  useEffect(() => {
    if (!discountMenu) return;
    const close = (event: Event) => {
      // Scrolling the list itself must not close it.
      if (event.type === "scroll" && discountMenuRef.current?.contains(event.target as Node)) return;
      setDiscountMenu(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [discountMenu]);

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
      const [medRes, saleRes, settingsRes] = await Promise.all([
        fetch("/api/medical-store/medicines"),
        fetch("/api/medical-store/sales"),
        fetch("/api/hospital-settings"),
      ]);
      const medData = await medRes.json();
      const saleData = await saleRes.json();
      if (medRes.ok) setMedicines(medData.items ?? []);
      if (saleRes.ok) setHistory(saleData.sales ?? []);
      if (settingsRes.ok) setHospitalSettings((await settingsRes.json()).settings);
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  useEffect(() => {
    void load();
    if (billQuery) void loadInPatient(billQuery);
  }, [billQuery]);

  useEffect(() => {
    const q = patientSearch.trim();
    if (!q) {
      setPatientResults([]);
      setShowPatientDropdown(false);
      return;
    }
    if (selectedPatient && q === `${selectedPatient.mrNumber} · ${selectedPatient.name}`) return;
    let cancelled = false;
    setIsSearchingPatients(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/patients?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (!cancelled && res.ok) {
          setPatientResults(data.patients ?? []);
          setShowPatientDropdown(true);
        }
      } catch { /* ignore */ } finally {
        if (!cancelled) setIsSearchingPatients(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [patientSearch, selectedPatient]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (patientSearchRef.current && !patientSearchRef.current.contains(e.target as Node)) setShowPatientDropdown(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function updateLine(index: number, patch: Partial<SaleLine>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }
  function selectMedicine(index: number, medicineItemId: string) {
    const medicine = medicines.find((m) => String(m.id) === medicineItemId);
    const options = levelOptions(medicine);
    const baseOption = options[options.length - 1];
    updateLine(index, {
      medicineItemId,
      quantities: baseOption ? { [baseOption.key]: "1" } : {},
      search: medicine?.name ?? "",
      discountPercent: "",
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

  function lineUnits(line: SaleLine, med: Medicine | undefined) {
    const options = levelOptions(med);
    return options.reduce((sum, opt) => sum + Number(line.quantities[opt.key] || 0) * opt.cumulativeUnits, 0);
  }

  const subtotal = lines.reduce((sum, l) => {
    const med = medicines.find((m) => String(m.id) === l.medicineItemId);
    return sum + (med ? fefoPrice(med, lineUnits(l, med)).total : 0);
  }, 0);

  // The discount chosen for one line, held to what the line's profit allows (the quantity can change the
  // margin after a percentage was picked, e.g. when the sale reaches a more expensive batch).
  function lineDiscount(line: SaleLine, med: Medicine | undefined) {
    if (!med) return { percent: 0, max: 0, amount: 0 };
    const units = lineUnits(line, med);
    const max = maxDiscountPercent(med, units);
    const percent = Math.min(Number(line.discountPercent || 0), max);
    return { percent, max, amount: discountAmountFor(fefoPrice(med, units).total, percent) };
  }
  const discount = Math.round(lines.reduce((sum, l) => sum + lineDiscount(l, medicines.find((m) => String(m.id) === l.medicineItemId)).amount, 0) * 100) / 100;
  const total = Math.max(0, Math.round((subtotal - discount) * 100) / 100);

  function resetForm() {
    setPatientId(""); setWalkInName(""); setUseWalkIn(false);
    setLines([{ ...emptyLine }]);
    setDiscountReason(""); setPaymentMethod("CASH");
    setPatientSearch(""); setSelectedPatient(null); setPatientResults([]); setPatientHistory(null);
  }

  // Today's sales that are still a plain, paid counter sale can be edited (the server checks this again).
  function canEditSale(s: SaleHistoryItem) {
    const made = new Date(s.createdAt);
    const now = new Date();
    const today = made.getFullYear() === now.getFullYear() && made.getMonth() === now.getMonth() && made.getDate() === now.getDate();
    return today && s.status === "PAID" && !s.billNumber && !s.creditStatus && !s.replacedBy;
  }

  // Fills the form with the saved sale. The discount is chosen again (it is per medicine and limited by profit).
  function startEdit(s: SaleHistoryItem) {
    resetForm();
    const byMedicine = new Map<number, number>();
    for (const item of s.items) byMedicine.set(item.medicineItemId, (byMedicine.get(item.medicineItemId) ?? 0) + Number(item.quantity));
    setLines([...byMedicine].map(([medicineItemId, quantity]) => {
      const med = medicines.find((m) => m.id === medicineItemId);
      const base = levelOptions(med).at(-1);
      return { medicineItemId: String(medicineItemId), quantities: base ? { [base.key]: String(quantity) } : {}, search: med?.name ?? s.items.find((i) => i.medicineItemId === medicineItemId)?.name ?? "", discountPercent: "" };
    }));
    if (s.patientId) {
      const label = `${s.mrNumber ?? ""} · ${s.customerName}`;
      setSelectedPatient({ id: s.patientId, mrNumber: s.mrNumber ?? "", name: s.customerName });
      setPatientId(String(s.patientId));
      setPatientSearch(label);
      void loadPatientHistory(s.patientId);
    } else {
      setUseWalkIn(true);
      setWalkInName(s.customerName);
    }
    setPaymentMethod(s.paymentMethod === "CREDIT" ? "CASH" : s.paymentMethod);
    setDiscountReason(s.discountReason ?? "");
    setEditingSale(s);
  }

  // The page behind the edit window does not scroll.
  useEffect(() => {
    if (!editingSale) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [editingSale]);

  function cancelEdit() {
    setEditingSale(null);
    resetForm();
  }

  async function submitSale() {
    const validLines = lines.filter((l) => {
      const med = medicines.find((m) => String(m.id) === l.medicineItemId);
      return l.medicineItemId && lineUnits(l, med) > 0;
    });
    if (validLines.length === 0) {
      toast.error("Add at least one medicine to sell.");
      return;
    }
    if (inPatientMode && !inPatient) {
      toast.error("The admitted patient has not loaded yet. Wait a moment or press Retry.");
      return;
    }
    if (!inPatientMode && !useWalkIn && !patientId) {
      toast.error("Select a patient or switch to walk-in customer.");
      return;
    }
    if (!inPatientMode && useWalkIn && !walkInName.trim()) {
      toast.error("Enter the walk-in customer's name.");
      return;
    }
    const saleLines = validLines.map((l) => {
      const med = medicines.find((m) => String(m.id) === l.medicineItemId);
      return { medicineItemId: Number(l.medicineItemId), quantity: lineUnits(l, med) };
    });
    setSaving(true);
    try {
      const res = await fetch(editingSale ? `/api/medical-store/sales/${editingSale.id}/edit` : "/api/medical-store/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          inPatient
            ? { [inPatient.kind === "ADMISSION" ? "admissionId" : "otCaseId"]: inPatient.id, purpose, lines: saleLines }
            : {
                patientId: useWalkIn ? null : Number(patientId),
                customerName: useWalkIn ? walkInName.trim() : null,
                lines: saleLines,
                discount,
                discountReason,
                paymentMethod,
              }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to record sale.");
        return;
      }
      toast.success(inPatient ? `${data.sale.saleNumber} issued to ${inPatient.number} — PKR ${data.sale.total} added to the bill.` : editingSale ? `${editingSale.saleNumber} replaced by ${data.sale.saleNumber} — PKR ${data.sale.total}.` : `Sale ${data.sale.saleNumber} recorded — PKR ${data.sale.total}.`);
      setEditingSale(null);
      setSale(data.sale);
      setShowSlipModal(true);
      if (inPatient) {
        setLines([{ ...emptyLine }]);
        void loadInPatient(`${inPatient.kind === "ADMISSION" ? "admissionId" : "otCaseId"}=${inPatient.id}`);
      } else {
        resetForm();
      }
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  function printReceipt(s: Sale) {
    const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
    const clinicName = hospitalSettings?.name || "Al Qamar General Hospital";
    const date = new Date().toLocaleDateString("en-GB");
    const rows = s.items.map((i) => `<div class="row"><span>${escapeHtml(i.name)} x${escapeHtml(i.quantity)}</span><strong>PKR ${escapeHtml(i.total)}</strong></div>`).join("");
    const discountRow = Number(s.discount) > 0 ? `<div class="row discount"><span>Discount</span><strong>- PKR ${escapeHtml(s.discount)}</strong></div>` : "";

    const printWindow = window.open("", "medicine-sale-receipt", "width=420,height=800");
    if (!printWindow) {
      toast.error("Allow pop-ups to print the receipt.");
      return;
    }
    printWindow.addEventListener("load", () => {
      printWindow.focus();
      printWindow.print();
      printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
    }, { once: true });
    printWindow.document.write(`<!doctype html><html><head><title>Medicine Sale ${escapeHtml(s.saleNumber)}</title><style>
      @page { size: 80mm auto; margin: 0; }
      * { box-sizing: border-box; }
      html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
      body { font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; padding: 0; }
      /* The Sonic SNC-830 driver cuts off the right edge of an 80mm page and shifts the print to the right,
         so the text stays inside a narrower column with a safe gap on both sides. */
      .receipt { width: 64mm; margin: 0 0 0 5mm; padding: 4mm 0; }
      .center { text-align: center; }
      .clinic { font-size: 14pt; font-weight: 800; }
      .subtitle { font-size: 9pt; font-weight: 700; margin-top: 1mm; }
      .meta { font-size: 8pt; margin-top: 2mm; }
      .rule { border-top: 1px dashed #000; margin: 3mm 0; }
      .token { text-align: center; font-size: 13pt; font-weight: 800; margin: 2mm 0; }
      .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 3mm; padding: 1mm 0; }
      /* Long medicine names wrap; the amount never does. */
      .row > :first-child { min-width: 0; overflow-wrap: anywhere; }
      .row > :last-child { flex-shrink: 0; white-space: nowrap; text-align: right; }
      .total { font-size: 12pt; font-weight: 800; }
      .footer { text-align: center; font-size: 8pt; margin-top: 5mm; }
    </style></head><body><main class="receipt">
      <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
      <div class="center subtitle">MEDICAL STORE RECEIPT</div>
      <div class="meta">Sale #: ${escapeHtml(s.saleNumber)}<br>Date: ${escapeHtml(date)}</div>
      <div class="rule"></div>
      <div class="token">TOKEN #${escapeHtml(String(s.dailyToken))}</div>
      <div class="meta"><strong>Customer:</strong> ${escapeHtml(s.customerName)}${s.mrNumber ? ` (MR #: ${escapeHtml(s.mrNumber)})` : ""}</div>
      <div class="rule"></div>
      ${rows}
      <div class="rule"></div>
      ${discountRow}<div class="row total"><span>TOTAL</span><span>PKR ${escapeHtml(s.total)}</span></div>
      ${s.billNumber
        ? `<div class="row"><span>For</span><strong>${escapeHtml(purposeLabels[s.purpose ?? ""] ?? "In-patient")}</strong></div><div class="row"><span>Payment</span><strong>On patient bill ${escapeHtml(s.billNumber)}</strong></div>`
        : `<div class="row"><span>Payment</span><strong>${escapeHtml(s.paymentMethod.replaceAll("_", " "))}</strong></div>`}
      <div class="footer">Thank you</div>
    </main></body></html>`);
    printWindow.document.close();
  }

  // An edited sale is replaced by a new one and kept only for the record, so it is hidden unless asked for.
  const hasEditedSales = history.some((s) => s.status === "CANCELLED");
  const filteredHistory = history.filter((s) => withinHistoryRange(s.createdAt, historyRange) && (showEditedSales || s.status !== "CANCELLED"));
  const historyPageCount = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
  const visibleHistory = filteredHistory.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize);
  const firstHistoryRecord = filteredHistory.length === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const lastHistoryRecord = Math.min(historyPage * historyPageSize, filteredHistory.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            {inPatientMode ? "Issue Medicine — In-patient" : "Sell Medicine"}
          </Heading>
        </Box>
        {inPatientMode && (
          <Link href="/medical-store/sell" fontSize="sm" color="#126b68" fontWeight="700">Back to counter sale</Link>
        )}
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        {inPatientMode && !inPatient && (
          <Flex bg={inPatientError ? "#fdf1e7" : "#eef6f4"} border="1px solid" borderColor={inPatientError ? "#f0d6b8" : "#c8dad5"} borderRadius="12px" p="5" mb="6" justify="space-between" align="center" gap="4" flexWrap="wrap">
            <Text fontSize="sm" fontWeight="700" color={inPatientError ? "#b26732" : "#506c65"}>
              {inPatientError ?? "Loading the admitted patient…"}
            </Text>
            {inPatientError && billQuery && (
              <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => { setInPatientError(null); void loadInPatient(billQuery); }}>
                Retry
              </Button>
            )}
          </Flex>
        )}
        {inPatient && (
          <Box bg={inPatient.canIssue ? "#eef6f4" : "#fdf1e7"} border="1px solid" borderColor={inPatient.canIssue ? "#c8dad5" : "#f0d6b8"} borderRadius="12px" p="5" mb="6">
            <Flex justify="space-between" gap="4" flexWrap="wrap">
              <Box>
                <Text fontSize="xs" fontWeight="800" color="#607d76" textTransform="uppercase" letterSpacing="0.06em">Charged to {inPatient.kind === "OT" ? "OT case" : "admission"} {inPatient.number}</Text>
                <Text fontWeight="800" fontSize="lg" color="#123d3b">{inPatient.patient.name} <Text as="span" fontSize="sm" color="#607d76">({inPatient.patient.mrNumber})</Text></Text>
                <Text fontSize="sm" color="#506c65">{inPatient.category} · {inPatient.roomLabel}</Text>
              </Box>
              <Box textAlign="right">
                <Text fontSize="xs" color="#607d76">Issued so far</Text>
                <Text fontWeight="800" color="#123d3b">PKR {inPatient.medicines.issued.toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Text>
                <Text fontSize="xs" color="#a34258">Unpaid PKR {inPatient.medicines.owed.toLocaleString("en-PK", { maximumFractionDigits: 2 })}</Text>
              </Box>
            </Flex>
            {!inPatient.canIssue && (
              <Text fontSize="sm" color="#b26732" fontWeight="700" mt="3">
                {inPatient.kind === "OT" ? "This OT patient has been discharged" : "This stay has been invoiced"}, so no more medicine can be charged to it.
              </Text>
            )}
          </Box>
        )}
        {/* While a sale is being edited the same form is shown in a pop-up window over the page. */}
        <Box
          position={editingSale ? "fixed" : undefined}
          inset={editingSale ? "0" : undefined}
          zIndex={editingSale ? "100" : undefined}
          bg={editingSale ? "rgba(15, 30, 28, 0.55)" : undefined}
          overflowY={editingSale ? "auto" : undefined}
          p={editingSale ? { base: "3", md: "8" } : undefined}
        >
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p={{ base: "20px", md: "28px" }} mb={editingSale ? "0" : "8"} maxW={editingSale ? "1100px" : undefined} mx={editingSale ? "auto" : undefined} boxShadow={editingSale ? "0 20px 40px rgba(0,0,0,0.2)" : "0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)"} position="relative">
          {editingSale && (
            <Button position="absolute" top="12px" right="12px" size="sm" variant="ghost" color="#607d76" _hover={{ bg: "#eef2f0" }} onClick={cancelEdit} aria-label="Close edit" title="Close without saving">
              <FontAwesomeIcon icon={faXmark} />
            </Button>
          )}
          <HStack mb="5" justify="space-between" pr={editingSale ? "44px" : undefined}>
            <HStack>
              <Flex w="36px" h="36px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                <FontAwesomeIcon icon={faCashRegister} />
              </Flex>
              <Heading size="sm">{editingSale ? `Edit sale ${editingSale.saleNumber}` : inPatientMode ? "Medicine for this patient" : "New Sale"}</Heading>
            </HStack>
            {!inPatientMode && (
              <Button
                size="xs"
                variant="outline"
                borderColor="#c8dad5"
                color="#126b68"
                onClick={() => {
                  // A walk-in needs a name first, so that field gets the cursor; a registered patient search too.
                  setUseWalkIn((v) => !v);
                  setTimeout(() => walkInNameRef.current?.focus(), 0);
                }}
              >
                {useWalkIn ? "Switch to registered patient" : "Switch to walk-in customer"}
              </Button>
            )}
          </HStack>

          {inPatientMode ? (
            // The patient comes with the admission / OT case, so the field is filled in and locked.
            <Box mb="5" maxW="360px">
              <Text fontSize="sm" fontWeight="700" mb="2">Patient</Text>
              <Input
                readOnly
                value={inPatient ? `${inPatient.patient.mrNumber} · ${inPatient.patient.name}` : inPatientError ? "" : "Loading…"}
                placeholder="Patient not loaded"
                bg="#f0faf7"
                borderColor="#126b68"
                fontSize="sm"
                cursor="default"
                title="Set by the admission this medicine is charged to"
              />
            </Box>
          ) : useWalkIn ? (
            <Box mb="5" maxW="360px">
              <Text fontSize="sm" fontWeight="700" mb="2">Walk-in Customer Name</Text>
              <Input
                ref={walkInNameRef}
                placeholder="Customer name (press Enter to pick medicines)"
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (walkInName.trim()) focusMedicineSearch();
                  }
                }}
              />
            </Box>
          ) : (
            <Box position="relative" mb="5" maxW="360px" ref={patientSearchRef}>
              <Text fontSize="sm" fontWeight="700" mb="2">Select Patient</Text>
              <Input
                placeholder="Search by MR number or patient name…"
                value={patientSearch}
                onChange={(e) => {
                  setPatientSearch(e.target.value);
                  if (selectedPatient) { setSelectedPatient(null); setPatientId(""); setPatientHistory(null); }
                }}
                onFocus={() => { if (patientResults.length > 0) setShowPatientDropdown(true); }}
                bg={selectedPatient ? "#f0faf7" : "white"}
                borderColor={selectedPatient ? "#126b68" : undefined}
                fontSize="sm"
              />
              {isSearchingPatients && <Text position="absolute" right="3" top="38px" fontSize="11px" color="#77908b">…</Text>}
              {showPatientDropdown && (
                <Box position="absolute" top="100%" left="0" right="0" mt="1" bg="white" border="1.5px solid #126b68" borderRadius="10px" boxShadow="0 8px 24px rgba(18,59,59,0.15)" zIndex="50" maxH="220px" overflowY="auto">
                  {patientResults.length === 0 ? (
                    <Box px="4" py="3"><Text fontSize="sm" color="#77908b">No patients found.</Text></Box>
                  ) : (
                    patientResults.map((p) => (
                      <Box key={p.id} px="4" py="2.5" cursor="pointer" _hover={{ bg: "#f0faf7" }} borderBottom="1px solid #f0f4f3"
                        onClick={() => { setSelectedPatient(p); setPatientId(String(p.id)); setPatientSearch(`${p.mrNumber} · ${p.name}`); setShowPatientDropdown(false); void loadPatientHistory(p.id); focusMedicineSearch(); }}>
                        <Text fontSize="sm" fontWeight="700" color="#123d3b">{p.mrNumber}</Text>
                        <Text fontSize="xs" color="#506c65">{p.name} · S/O {p.fatherName}</Text>
                      </Box>
                    ))
                  )}
                </Box>
              )}
            </Box>
          )}

          {!inPatientMode && !useWalkIn && selectedPatient && (
            <Box mb="5" bg="#fafcfb" border="1px solid #e1e9e6" borderRadius="10px" p="4" maxW="720px">
              <Text fontSize="xs" fontWeight="700" color="#607d76" textTransform="uppercase" letterSpacing="0.06em" mb="2">
                {selectedPatient.name}&apos;s previous purchases
              </Text>
              {patientHistory == null ? (
                <Text fontSize="sm" color="#77908b">Loading…</Text>
              ) : patientHistory.length === 0 ? (
                <Text fontSize="sm" color="#77908b">No medicines bought before.</Text>
              ) : (
                <Box maxH="200px" overflowY="auto">
                  {patientHistory.map((s) => (
                    <Flex key={s.id} justify="space-between" gap="4" py="1.5" borderBottom="1px solid #edf2f0" fontSize="sm">
                      <Box minW="0">
                        <Text fontSize="xs" color="#77908b">{new Date(s.createdAt).toLocaleDateString("en-GB")} · {s.saleNumber}</Text>
                        <Text>{s.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</Text>
                      </Box>
                      <Text fontWeight="700" whiteSpace="nowrap">PKR {s.total}</Text>
                    </Flex>
                  ))}
                </Box>
              )}
            </Box>
          )}

          <Box overflowX="auto" mb="4">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader>Available</Table.ColumnHeader>
                  <Table.ColumnHeader>Price</Table.ColumnHeader>
                  <Table.ColumnHeader>Quantity (by level)</Table.ColumnHeader>
                  <Table.ColumnHeader>Total Units</Table.ColumnHeader>
                  {!inPatientMode && <Table.ColumnHeader>Discount</Table.ColumnHeader>}
                  <Table.ColumnHeader>Line Total</Table.ColumnHeader>
                  <Table.ColumnHeader></Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {lines.map((line, index) => {
                  const med = medicines.find((m) => String(m.id) === line.medicineItemId);
                  const options = levelOptions(med);
                  const units = lineUnits(line, med);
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
                                    <Text fontSize="xs" color="#77908b">{m.totalQuantity} {m.unit.toLowerCase()} available{nextPrice(m) != null ? ` · PKR ${nextPrice(m)} per ${m.unit.toLowerCase()}` : ""}</Text>
                                  </Box>
                                ))
                              )}
                            </Box>,
                            document.body
                          )}
                        </Box>
                      </Table.Cell>
                      <Table.Cell fontSize="sm">{med ? `${med.totalQuantity} ${med.unit.toLowerCase()}` : "—"}</Table.Cell>
                      <Table.Cell fontSize="sm">
                        {(() => {
                          if (!med) return "—";
                          const priced = fefoPrice(med, units);
                          // Older stock keeps its old price, so a line can draw from two prices: show how it splits.
                          if (priced.parts.length > 1) {
                            return priced.parts.map((part) => (
                              <Text key={`${part.unitPrice}-${part.quantity}`} fontSize="xs" whiteSpace="nowrap" title={costLabel(part.unitCost)}>{part.quantity} × PKR {part.unitPrice}</Text>
                            ));
                          }
                          const price = nextPrice(med);
                          // Hovering shows what the store paid for it: just the number.
                          return price != null ? <span title={costLabel(med.sellableBatches[0].unitCost)}>PKR {price}</span> : "—";
                        })()}
                      </Table.Cell>
                      <Table.Cell minW="220px">
                        <HStack gap="2" flexWrap="wrap">
                          {options.map((opt) => (
                            <Box key={opt.key}>
                              <Input
                                size="xs"
                                type="number"
                                min="0"
                                w="56px"
                                value={line.quantities[opt.key] ?? ""}
                                onChange={(e) => updateLine(index, { quantities: { ...line.quantities, [opt.key]: e.target.value } })}
                              />
                              <Text fontSize="9px" color="#77908b" textAlign="center">{opt.name}{opt.key !== "BASE" && options.some((o) => o.key !== opt.key && o.name === opt.name) ? ` (×${opt.cumulativeUnits})` : ""}</Text>
                            </Box>
                          ))}
                          {options.length === 0 && <Text fontSize="xs" color="#a0aeaa">Select a medicine</Text>}
                        </HStack>
                      </Table.Cell>
                      <Table.Cell fontSize="sm" fontWeight="700" color="#126b68">
                        {units > 0 ? `${units} ${med?.unit.toLowerCase() ?? "units"}` : "—"}
                      </Table.Cell>
                      {!inPatientMode && (
                        <Table.Cell>
                          {(() => {
                            const { percent, max } = lineDiscount(line, med);
                            const choices = Array.from({ length: max / DISCOUNT_STEP }, (_, i) => (i + 1) * DISCOUNT_STEP);
                            return (
                              <>
                                <Button
                                  size="xs"
                                  variant="outline"
                                  w="84px"
                                  justifyContent="space-between"
                                  borderColor="#c8dad5"
                                  bg="white"
                                  color="#17252b"
                                  fontWeight="600"
                                  disabled={!med || choices.length === 0}
                                  onClick={(e) => openDiscountMenu(index, e.currentTarget)}
                                >
                                  {percent}%
                                  <FontAwesomeIcon icon={faChevronDown} size="xs" color="#607d76" />
                                </Button>
                                {discountMenu?.index === index && createPortal(
                                  <>
                                    {/* Click anywhere else to close. */}
                                    <Box position="fixed" inset="0" zIndex="999" onClick={() => setDiscountMenu(null)} />
                                    <Box
                                      ref={discountMenuRef}
                                      position="fixed"
                                      top={`${discountMenu.top}px`}
                                      left={`${discountMenu.left}px`}
                                      width={`${discountMenu.width}px`}
                                      maxH={`${discountMenu.maxHeight}px`}
                                      overflowY="auto"
                                      bg="white"
                                      border="1.5px solid #126b68"
                                      borderRadius="8px"
                                      boxShadow="0 8px 24px rgba(18,59,59,0.15)"
                                      zIndex="1000"
                                    >
                                      {[0, ...choices].map((choice) => (
                                        <Box
                                          key={choice}
                                          px="3"
                                          py="1.5"
                                          fontSize="sm"
                                          cursor="pointer"
                                          fontWeight={choice === percent ? "800" : "500"}
                                          bg={choice === percent ? "#f0faf7" : "white"}
                                          _hover={{ bg: "#f0faf7" }}
                                          onClick={() => { updateLine(index, { discountPercent: String(choice) }); setDiscountMenu(null); }}
                                        >
                                          {choice}%
                                        </Box>
                                      ))}
                                    </Box>
                                  </>,
                                  document.body
                                )}
                              </>
                            );
                          })()}
                        </Table.Cell>
                      )}
                      <Table.Cell fontWeight="700">
                        {med ? `PKR ${(fefoPrice(med, units).total - lineDiscount(line, med).amount).toFixed(2)}` : "—"}
                        {med && lineDiscount(line, med).amount > 0 && <Text fontSize="xs" fontWeight="600" color="#a34258">− PKR {lineDiscount(line, med).amount.toFixed(2)}</Text>}
                      </Table.Cell>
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

          <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={addLine} mb="5">
            <FontAwesomeIcon icon={faPlus} />
            &nbsp; Add Line
          </Button>

          {inPatientMode ? (
            <Box mb="5" maxW="320px">
              <Text fontSize="sm" fontWeight="700" mb="2">Medicine is for</Text>
              <NativeSelect.Root>
                <NativeSelect.Field value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                  {Object.entries(purposeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Box>
          ) : (
          <HStack gap="3" mb="5" flexWrap="wrap" align="end">
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Discount (PKR)</Text>
              <Input w="140px" value={discount.toFixed(2)} readOnly bg="#f5f7f8" title="Chosen per medicine in the Discount column" />
            </Box>
            <Box flex="1" minW="200px">
              <Text fontSize="sm" fontWeight="700" mb="2">Discount Reason</Text>
              <Input value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="Required if discount > 0" />
            </Box>
            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">Payment Method</Text>
              <NativeSelect.Root w="180px">
                <NativeSelect.Field value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="ONLINE">Online</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Box>
          </HStack>
          )}

          <Flex justify="space-between" align="center" bg="#f5f7f8" p="4" borderRadius="8px">
            <Text fontWeight="800" fontSize="lg" color="#123d3b">Total: PKR {(inPatientMode ? subtotal : total).toFixed(2)}</Text>
            <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} onClick={submitSale} disabled={inPatientMode && (!inPatient || !inPatient.canIssue)}>
              <FontAwesomeIcon icon={faCashRegister} />
              &nbsp; {inPatientMode ? "Issue on patient's bill" : editingSale ? "Save edited sale" : "Complete Sale"}
            </Button>
          </Flex>
        </Box>
        </Box>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" flexWrap="wrap" gap="3">
            <Heading size="sm">Recent Sales</Heading>
            <HStack gap="3">
            {hasEditedSales && (
              <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => { setShowEditedSales((v) => !v); setHistoryPage(1); }}>
                {showEditedSales ? "Hide edited sales" : "Show edited sales"}
              </Button>
            )}
            <NativeSelect.Root width="140px" size="sm">
              <NativeSelect.Field
                value={historyRange}
                onChange={(event) => {
                  setHistoryRange(event.target.value as HistoryRange);
                  setHistoryPage(1);
                }}
              >
                <option value="ALL">All time</option>
                <option value="TODAY">Today</option>
                <option value="WEEK">Weekly</option>
                <option value="MONTH">Monthly</option>
              </NativeSelect.Field>
            </NativeSelect.Root>
            </HStack>
          </Flex>
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Sale #</Table.ColumnHeader>
                  <Table.ColumnHeader>Token #</Table.ColumnHeader>
                  <Table.ColumnHeader>Customer</Table.ColumnHeader>
                  <Table.ColumnHeader>Total</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {filteredHistory.length === 0 ? (
                  <Table.Row><Table.Cell colSpan={6}><Text py="8" textAlign="center" color="#77908b">{history.length === 0 ? "No sales recorded yet." : "No sales in this period."}</Text></Table.Cell></Table.Row>
                ) : (
                  visibleHistory.map((s) => (
                    <Table.Row key={s.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">{s.saleNumber}</Table.Cell>
                      <Table.Cell><Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">#{s.dailyToken}</Badge></Table.Cell>
                      <Table.Cell fontSize="sm">{s.customerName}</Table.Cell>
                      <Table.Cell fontWeight="800" color="#123d3b">PKR {s.total}</Table.Cell>
                      <Table.Cell>
                        {s.billNumber ? (
                          <Badge colorPalette={s.paymentMethod === "CREDIT" ? "orange" : "green"} borderRadius="full">
                            {s.billNumber} · {s.paymentMethod === "CREDIT" ? "unpaid" : "paid"}
                          </Badge>
                        ) : s.replacedBy ? (
                          <Badge colorPalette="gray" borderRadius="full">Edited → {s.replacedBy}</Badge>
                        ) : (
                          <>
                            <Badge colorPalette={s.status === "PAID" ? "green" : "red"} borderRadius="full">{s.status}</Badge>
                            {s.editedFrom && <Text fontSize="10px" color="#607d76">Replaces {s.editedFrom}</Text>}
                          </>
                        )}
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => printReceipt(s)} disabled={s.status === "CANCELLED"}>
                            <FontAwesomeIcon icon={faPrint} />
                            &nbsp; Print
                          </Button>
                          {!inPatientMode && canEditSale(s) && (
                            <Button size="xs" variant="outline" borderColor="#fcd9a8" color="#b45309" onClick={() => startEdit(s)}>
                              <FontAwesomeIcon icon={faPen} />
                              &nbsp; Edit
                            </Button>
                          )}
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
              {filteredHistory.length ? `Showing ${firstHistoryRecord}-${lastHistoryRecord} of ${filteredHistory.length}` : "No records"}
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

      {showSlipModal && sale && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="480px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#123d3b" color="white">
              <Heading size="sm" color="white">Sale {sale.saleNumber}</Heading>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setShowSlipModal(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Text fontSize="sm" color="#556e68" mb="2">Token #{sale.dailyToken} · {sale.customerName}</Text>
              {sale.items.map((i, idx) => (
                <Flex key={idx} justify="space-between" fontSize="sm" py="1">
                  <Text>{i.name} x{i.quantity}</Text>
                  <Text fontWeight="700">PKR {i.total}</Text>
                </Flex>
              ))}
              <Flex justify="space-between" borderTop="1px solid #e2e9e6" mt="2" pt="2" fontWeight="800">
                <Text>Total</Text>
                <Text color="#123d3b">PKR {sale.total}</Text>
              </Flex>
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
              <Button variant="outline" borderColor="#c8dad5" onClick={() => setShowSlipModal(false)}>Close</Button>
              <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => printReceipt(sale)}>
                <FontAwesomeIcon icon={faPrint} />
                &nbsp; Print Receipt
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
