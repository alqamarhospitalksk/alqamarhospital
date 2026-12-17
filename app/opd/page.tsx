"use client";

import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Checkbox,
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
  VStack,
} from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faCheck,
  faClockRotateLeft,
  faNotesMedical,
  faPrint,
  faRotateLeft,
  faTag,
  faUser,
  faUserDoctor,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { LedgerDateFilter, localDateString } from "../ledger-date-filter";
import { type DaySchedule, formatScheduleLines } from "../../lib/doctor-availability";
import { formatTime } from "../../lib/format-date";

type Patient = {
  id: number;
  mrNumber: string;
  name: string;
  fatherName: string;
  mobile?: string | null;
  gender?: string;
  cnic?: string | null;
  dateOfBirth?: string | null;
};
type Doctor = {
  id: number;
  name: string;
  specialization: string;
  nameUrdu?: string | null;
  specializationUrdu?: string | null;
  qualifications?: string | null;
  qualificationsUrdu?: string | null;
  remarks?: string | null;
  consultationFee: string;
  availability: string | null;
  availabilityDays: number[];
  availabilityFrom: string | null;
  availabilityTo: string | null;
};
type VisitDoctor = {
  id?: number;
  name: string;
  specialization: string;
  nameUrdu?: string | null;
  specializationUrdu?: string | null;
  qualifications?: string | null;
  qualificationsUrdu?: string | null;
  remarks?: string | null;
  availability?: string | null;
  availabilityDays?: number[];
  availabilityFrom?: string | null;
  availabilityTo?: string | null;
  availabilitySchedule?: DaySchedule[];
};
type Visit = {
  id?: number;
  opdNumber: string;
  dailyToken: number;
  opdSerial?: number | null;
  createdAt?: string;
  consultationFee: string;
  discountAmount?: string;
  discountReason?: string | null;
  listFee?: string;
  status?: string;
  returnedAt?: string | null;
  returnReason?: string | null;
  paymentMethod?: string;
  freeReason?: string | null;
  visitDate?: string;
  patient: {
    name: string;
    mrNumber: string;
    fatherName?: string;
    gender?: string;
    cnic?: string | null;
    dateOfBirth?: string | null;
    address?: string | null;
    city?: string | null;
  };
  doctor: VisitDoctor;
};
type HospitalSettings = {
  name: string;
  nameUrdu: string | null;
  address: string | null;
  addressUrdu: string | null;
  phone: string | null;
  whatsapp?: string | null;
  email: string | null;
  logoDataUrl: string | null;
};

function computeAge(dob?: string | null) {
  if (!dob) return "";
  const birthDate = new Date(dob);
  const now = new Date();
  if (isNaN(birthDate.getTime())) return "";
  let years = now.getFullYear() - birthDate.getFullYear();
  const monthDiff = now.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < birthDate.getDate())) {
    years--;
  }
  if (years >= 1) return `${years} Yrs`;
  // Under 1 year: compute months
  let months = now.getMonth() - birthDate.getMonth() + (now.getFullYear() - birthDate.getFullYear()) * 12;
  if (now.getDate() < birthDate.getDate()) months--;
  if (months >= 1) return `${months} Mos`;
  // Under 1 month: compute days
  const days = Math.floor((now.getTime() - birthDate.getTime()) / (1000 * 60 * 60 * 24));
  return `${days} Days`;
}

// Date and time the visit was registered, as printed on the slip (dd/mm/yyyy, hh:mm am/pm).
function formatSlipDateTime(value?: string) {
  const when = value ? new Date(value) : new Date();
  const at = isNaN(when.getTime()) ? new Date() : when;
  return `${at.toLocaleDateString("en-GB")}  ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: true })}`;
}

// Duty hours for the slip, one line per set of hours: ["Mon - Fri: 9:00 AM - 5:00 PM", "Sat & Sun: 10:00 AM - 2:00 PM"].
// Doctors with no weekly schedule show their old free-text availability, if any.
function availabilityLines(doctor: VisitDoctor): string[] {
  if (doctor.availabilitySchedule?.length) return formatScheduleLines(doctor.availabilitySchedule);
  return doctor.availability?.trim() ? [doctor.availability.trim()] : [];
}

export default function OpdPage() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [historyVisits, setHistoryVisits] = useState<Visit[]>([]);
  const [hospitalSettings, setHospitalSettings] = useState<HospitalSettings | null>(null);
  const [patientId, setPatientId] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("CASH");
  // Part of the doctor's fee the desk waives (the doctor asked for it). The whole fee = a free visit.
  const [discount, setDiscount] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [visit, setVisit] = useState<Visit | null>(null);
  const [showSlipModal, setShowSlipModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  // The history shows today by default; the desk can widen the dates or pick one doctor.
  const [historyFrom, setHistoryFrom] = useState(() => localDateString());
  const [historyTo, setHistoryTo] = useState(() => localDateString());
  const [historyDoctorId, setHistoryDoctorId] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  const [returnVisitItem, setReturnVisitItem] = useState<Visit | null>(null);
  const [isReturning, setIsReturning] = useState(false);
  const [returnReason, setReturnReason] = useState("");
  const [returnedMainSlip, setReturnedMainSlip] = useState(false);
  const [returnedDoctorReceipt, setReturnedDoctorReceipt] = useState(false);
  const [returnedPatientReceipt, setReturnedPatientReceipt] = useState(false);
  // Discount on a slip that was already paid: part of the fee handed back with a reason.
  const [discountVisitItem, setDiscountVisitItem] = useState<Visit | null>(null);
  const [paidDiscountAmount, setPaidDiscountAmount] = useState("");
  const [paidDiscountReason, setPaidDiscountReason] = useState("");
  const [isDiscounting, setIsDiscounting] = useState(false);

  // Patient search combobox state
  const [patientSearch, setPatientSearch] = useState("");
  const [patientResults, setPatientResults] = useState<Patient[]>([]);
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [isSearchingPatients, setIsSearchingPatients] = useState(false);
  // Why the last patient search failed (expired session, server down...). Shown in the dropdown,
  // because a failed search that shows nothing looks to the desk like "search does not work".
  const [patientSearchError, setPatientSearchError] = useState("");
  const patientSearchRef = useRef<HTMLDivElement>(null);

  // Doctor search combobox state (the doctor list is already loaded, so it is filtered on the page)
  const [doctorSearch, setDoctorSearch] = useState("");
  const [showDoctorDropdown, setShowDoctorDropdown] = useState(false);
  const doctorSearchRef = useRef<HTMLDivElement>(null);

  // Visits registered between two dates (both included). Called with the new dates when a picker changes,
  // because the state has not updated yet at that moment.
  async function loadHistory(from = historyFrom, to = historyTo) {
    try {
      const response = await fetch(`/api/opd?from=${from}&to=${to}`);
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(result.error ?? "Unable to load the OPD history.");
        return;
      }
      setHistoryVisits(result.visits ?? []);
    } catch {
      toast.error("Unable to load the OPD history.");
    }
  }

  async function loadInitialData() {
    try {
      const [patientRes, doctorRes, settingsRes] = await Promise.all([
        fetch("/api/patients?q="),
        fetch("/api/doctors"),
        fetch("/api/hospital-settings"),
      ]);
      const patientResult = await patientRes.json();
      const doctorResult = await doctorRes.json();
      void loadHistory();
      if (doctorRes.ok) setDoctors(doctorResult.doctors);
      if (settingsRes.ok) {
        const settingsResult = await settingsRes.json();
        setHospitalSettings(settingsResult.settings);
      }
      // Don't populate patients list — we use on-demand search instead
      void patientRes; void patientResult;
    } catch {
      toast.error("Unable to load doctor and history registers.");
    }
  }

  useEffect(() => {
    void loadInitialData();
  }, []);

  // Patient search handler — debounced partial search
  useEffect(() => {
    const q = patientSearch.trim();
    if (!q) {
      setPatientResults([]);
      setPatientSearchError("");
      setShowPatientDropdown(false);
      return;
    }
    // Skip re-searching when the box just got filled with the selected patient's own
    // display text (set on click below) — otherwise this effect re-fires on that change,
    // searches for the literal "MR-... · Name" string, finds nothing, and reopens the
    // dropdown with a false "No patients found" right after a successful selection.
    if (selectedPatient && q === `${selectedPatient.mrNumber} · ${selectedPatient.name}`) {
      return;
    }
    let cancelled = false;
    setIsSearchingPatients(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/patients?q=${encodeURIComponent(q)}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok) {
          setPatientResults(data.patients ?? []);
          setPatientSearchError("");
        } else {
          // An operator's session ends after 8 hours, often while this page is still open.
          setPatientResults([]);
          setPatientSearchError(
            res.status === 401
              ? "Your login has expired. Log in again to search patients."
              : data.error ?? `Patient search failed (error ${res.status}).`,
          );
        }
        setShowPatientDropdown(true);
      } catch {
        if (!cancelled) {
          setPatientResults([]);
          setPatientSearchError("Unable to reach the clinic server. Check the connection and try again.");
          setShowPatientDropdown(true);
        }
      } finally {
        if (!cancelled) setIsSearchingPatients(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [patientSearch, selectedPatient]);

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (patientSearchRef.current && !patientSearchRef.current.contains(e.target as Node)) {
        setShowPatientDropdown(false);
      }
      if (doctorSearchRef.current && !doctorSearchRef.current.contains(e.target as Node)) {
        setShowDoctorDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  async function createVisit() {
    const discountValue = Number(discount || 0);
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      toast.error("Enter a valid discount amount.");
      return;
    }
    if (discountValue > 0 && !discountReason.trim()) {
      toast.error("Enter a reason for the discount.");
      return;
    }
    setVisit(null);
    setSaving(true);
    try {
      const response = await fetch("/api/opd", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patientId, doctorId, paymentMethod, discount: discountValue, discountReason: discountReason.trim() }),
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(result.error ?? "Unable to create OPD visit.");
        return;
      }
      setVisit(result.visit);
      setShowSlipModal(true);
      setPatientId("");
      setDoctorId("");
      setDoctorSearch("");
      setShowDoctorDropdown(false);
      setPaymentMethod("CASH");
      setDiscount("");
      setDiscountReason("");
      setPatientSearch("");
      setSelectedPatient(null);
      setPatientResults([]);
      await loadInitialData();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  function openVisitSlipModal(selectedVisit: Visit) {
    setVisit(selectedVisit);
    setShowSlipModal(true);
  }

  // Thermal-style receipt copies (Doctor Copy / Patient Copy) — separate pop-up print,
  // does not touch the existing "Print Doctor Slip" flow above.
  function printCopy(copyType: "DOCTOR" | "PATIENT") {
    if (!visit) return;
    const escapeHtml = (value: string) =>
      value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);

    const clinicName = hospitalSettings?.name || "Al Qamar General Hospital";
    // Same registration date and time as the slip itself, not the moment of printing.
    const slipDate = visit.createdAt && !isNaN(new Date(visit.createdAt).getTime()) ? new Date(visit.createdAt).toLocaleDateString("en-GB") : new Date().toLocaleDateString("en-GB");
    const slipTime = formatTime(visit.createdAt);
    const age = computeAge(visit.patient.dateOfBirth);
    const copyLabel = copyType === "DOCTOR" ? "Doctor Copy" : "Patient Copy";
    const availability = availabilityLines(visit.doctor);
    const availabilityLine = availability.length ? `<br><strong>Available:</strong> ${availability.map(escapeHtml).join("<br>")}` : "";

    const method = visit.paymentMethod || "CASH";
    const isFree = method === "FREE";
    const paymentLabels: Record<string, string> = { CASH: "Cash", CARD: "Card", BANK_TRANSFER: "Bank Transfer", ONLINE: "Online", FREE: "Free" };
    const paymentLabel = paymentLabels[method] ?? method;
    const discountValue = Number(visit.discountAmount || 0);
    const paymentRow = `<div class="row"><span>Payment</span><strong>${escapeHtml(paymentLabel)}</strong></div>${
      discountValue > 0 && visit.discountReason ? `<div class="row"><span>Reason</span><strong>${escapeHtml(visit.discountReason)}</strong></div>` : isFree && visit.freeReason ? `<div class="row"><span>Reason</span><strong>${escapeHtml(visit.freeReason)}</strong></div>` : ""
    }`;

    // A partly discounted slip shows the fee, the discount and what was actually paid.
    const discountRows = !isFree && discountValue > 0
      ? `<div class="row"><span>Consultation fee</span><span>PKR ${escapeHtml(visit.listFee ?? String(Number(visit.consultationFee) + discountValue))}</span></div><div class="row"><span>Discount</span><span>- PKR ${escapeHtml(String(discountValue))}</span></div>`
      : "";
    const feeRow = `<div class="rule"></div>${discountRows}<div class="row total"><span>${discountRows ? "AMOUNT PAID" : "CONSULTATION FEE"}</span><span>${isFree ? "FREE" : `PKR ${escapeHtml(visit.consultationFee)}`}</span></div>${paymentRow}`;

    const printWindow = window.open("", `opd-${copyType.toLowerCase()}-copy`, "width=420,height=800");
    if (!printWindow) {
      toast.error("Allow pop-ups to print the OPD receipt.");
      return;
    }
    printWindow.addEventListener("load", () => {
      printWindow.focus();
      printWindow.print();
      printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
    }, { once: true });
    printWindow.document.write(`<!doctype html><html><head><title>OPD ${escapeHtml(copyLabel)} ${escapeHtml(visit.opdNumber)}</title><style>
      @page { size: 80mm auto; margin: 0; }
      * { box-sizing: border-box; }
      html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
      body { font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.3; padding: 4mm; }
      .receipt { width: 72mm; }
      .center { text-align: center; }
      .clinic { font-size: 14pt; font-weight: 800; }
      .subtitle { font-size: 9pt; font-weight: 700; margin-top: 1mm; }
      .copy-label { font-size: 9pt; font-weight: 700; margin-top: 1mm; text-decoration: underline; }
      .meta { font-size: 8pt; margin-top: 2mm; }
      .rule { border-top: 1px dashed #000; margin: 3mm 0; }
      .token { text-align: center; font-size: 13pt; font-weight: 800; margin: 2mm 0; }
      .patient { font-size: 10pt; margin: 2mm 0; }
      .row { display: flex; justify-content: space-between; gap: 4mm; padding: 1mm 0; }
      .row span { overflow-wrap: anywhere; }
      .total { font-size: 9pt; font-weight: 700; letter-spacing: 0.04em; }
      .footer { text-align: center; font-size: 8pt; margin-top: 5mm; }
    </style></head><body><main class="receipt">
      <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
      <div class="center subtitle">OPD CONSULTATION SLIP</div>
      <div class="center copy-label">${escapeHtml(copyLabel.toUpperCase())}</div>
      <div class="meta">OPD No: ${escapeHtml(visit.opdNumber)}<br>Date: ${escapeHtml(slipDate)}<br>Time: ${escapeHtml(slipTime)}</div>
      <div class="rule"></div>
      <div class="token">TOKEN #${escapeHtml(String(visit.dailyToken))}</div>
      <div class="patient"><strong>Patient:</strong> ${escapeHtml(visit.patient.name)}<br><strong>MR #:</strong> ${escapeHtml(visit.patient.mrNumber)}<br><strong>Father Name:</strong> ${escapeHtml(visit.patient.fatherName || "-")}<br><strong>Age:</strong> ${escapeHtml(age || "-")} &nbsp; <strong>Gender:</strong> ${escapeHtml(visit.patient.gender || "-")}</div>
      <div class="rule"></div>
      <div class="patient"><strong>Doctor:</strong> ${escapeHtml(visit.doctor.name)}<br><strong>Specialization:</strong> ${escapeHtml(visit.doctor.specialization)}${availabilityLine}</div>
      ${feeRow}
      <div class="footer">Thank you</div>
    </main></body></html>`);
    printWindow.document.close();
  }

  function openReturnModal(item: Visit) {
    setReturnVisitItem(item);
    setReturnReason("");
    setReturnedMainSlip(false);
    setReturnedDoctorReceipt(false);
    setReturnedPatientReceipt(false);
  }

  function closeReturnModal() {
    setReturnVisitItem(null);
    setReturnReason("");
    setReturnedMainSlip(false);
    setReturnedDoctorReceipt(false);
    setReturnedPatientReceipt(false);
  }

  async function handleReturnVisit() {
    if (!returnVisitItem?.id) return;
    if (!returnReason.trim()) {
      toast.error("Enter a reason for returning this OPD slip.");
      return;
    }
    setIsReturning(true);
    try {
      const res = await fetch(`/api/opd/${returnVisitItem.id}/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: returnReason.trim(),
          returnedMainSlip,
          returnedDoctorReceipt,
          returnedPatientReceipt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Failed to return the OPD slip.");
        return;
      }
      toast.success(`OPD slip returned.${Number(data.refunded) > 0 ? ` Hand back PKR ${data.refunded} to the patient.` : ""}`);
      closeReturnModal();
      await loadInitialData();
    } catch {
      toast.error("Network error while returning the OPD slip.");
    } finally {
      setIsReturning(false);
    }
  }

  function openDiscountModal(item: Visit) {
    setDiscountVisitItem(item);
    setPaidDiscountAmount("");
    setPaidDiscountReason("");
  }

  function closeDiscountModal() {
    setDiscountVisitItem(null);
    setPaidDiscountAmount("");
    setPaidDiscountReason("");
  }

  async function handleDiscountVisit() {
    if (!discountVisitItem?.id) return;
    const value = Number(paidDiscountAmount || 0);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter a discount amount greater than 0.");
      return;
    }
    if (value > Number(discountVisitItem.consultationFee)) {
      toast.error(`The discount cannot be more than what was paid (PKR ${discountVisitItem.consultationFee}).`);
      return;
    }
    if (!paidDiscountReason.trim()) {
      toast.error("Enter a reason for the discount.");
      return;
    }
    setIsDiscounting(true);
    try {
      const res = await fetch(`/api/opd/${discountVisitItem.id}/discount`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: value, reason: paidDiscountReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Failed to discount the OPD slip.");
        return;
      }
      toast.success(`Discount saved. Hand back PKR ${data.refunded} to the patient.`);
      closeDiscountModal();
      await loadInitialData();
    } catch {
      toast.error("Network error while discounting the OPD slip.");
    } finally {
      setIsDiscounting(false);
    }
  }

  const selectedDoctor = doctors.find((doctor) => String(doctor.id) === doctorId);
  const listFee = Number(selectedDoctor?.consultationFee ?? 0);
  const discountValue = Number(discount || 0);
  const feeToPay = Math.max(0, Math.round((listFee - discountValue) * 100) / 100);
  // Matches any part of the name or specialization, ignoring case ("sul", "card"...).
  const doctorQuery = doctorSearch.trim().toLowerCase();
  const filteredDoctors = selectedDoctor
    ? doctors
    : doctors.filter((doctor) => !doctorQuery || `${doctor.name} ${doctor.specialization}`.toLowerCase().includes(doctorQuery));
  function chooseDoctor(doctor: Doctor) {
    setDoctorId(String(doctor.id));
    setDoctorSearch(`${doctor.name} · ${doctor.specialization}`);
    setShowDoctorDropdown(false);
  }

  // Patients each doctor saw in the chosen dates. A returned slip is not a patient seen, so it is left out.
  const seenByDoctor = new Map<number, { name: string; patients: number }>();
  for (const v of historyVisits) {
    if (v.status === "RETURNED" || v.doctor.id === undefined) continue;
    const row = seenByDoctor.get(v.doctor.id) ?? { name: v.doctor.name, patients: 0 };
    row.patients += 1;
    seenByDoctor.set(v.doctor.id, row);
  }
  const doctorCounts = [...seenByDoctor.entries()].map(([id, row]) => ({ id, ...row })).sort((a, b) => b.patients - a.patients || a.name.localeCompare(b.name));
  const patientsSeen = doctorCounts.reduce((sum, row) => sum + row.patients, 0);
  const returnedSlips = historyVisits.filter((v) => v.status === "RETURNED").length;
  const rangeLabel = historyFrom === historyTo ? (historyFrom === localDateString() ? "today" : new Date(`${historyFrom}T00:00:00`).toLocaleDateString("en-GB")) : "in these dates";

  const filteredHistory = historyVisits.filter((v) => {
    if (historyDoctorId && String(v.doctor.id) !== historyDoctorId) return false;
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      v.opdNumber.toLowerCase().includes(q) ||
      String(v.opdSerial ?? "") === q ||
      v.patient.name.toLowerCase().includes(q) ||
      v.patient.mrNumber.toLowerCase().includes(q) ||
      v.doctor.name.toLowerCase().includes(q)
    );
  });
  const historyPageCount = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
  const visibleHistory = filteredHistory.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize);
  const firstHistoryRecord = filteredHistory.length === 0 ? 0 : (historyPage - 1) * historyPageSize + 1;
  const lastHistoryRecord = Math.min(historyPage * historyPageSize, filteredHistory.length);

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
              OPD Desk & Visit History
            </Heading>
          </Box>
        </HStack>
        <RefreshButton onRefresh={loadInitialData} />
      </Flex>

      {/* Main Content */}
      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        {/* Create Slip Form Container */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" p={{ base: "20px", md: "28px" }} mb="8">
          <HStack mb="2">
            <Flex w="36px" h="36px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
              <FontAwesomeIcon icon={faNotesMedical} />
            </Flex>
            <Heading size="sm">Create Doctor Slip</Heading>
          </HStack>

          <Grid templateColumns={{ base: "1fr", md: "repeat(3, 1fr)" }} gap="5" mb="5">
            <Box position="relative" ref={patientSearchRef}>
              <Text fontSize="sm" fontWeight="700" mb="2">
                Select Patient
              </Text>
              <Box position="relative">
                <Input
                  placeholder="Search by MR number or patient name…"
                  value={patientSearch}
                  onChange={(e) => {
                    setPatientSearch(e.target.value);
                    if (selectedPatient) {
                      setSelectedPatient(null);
                      setPatientId("");
                    }
                  }}
                  onFocus={() => {
                    if (patientResults.length > 0 || patientSearchError) setShowPatientDropdown(true);
                  }}
                  bg={selectedPatient ? "#f0faf7" : "white"}
                  borderColor={selectedPatient ? "#126b68" : undefined}
                  fontSize="sm"
                />
                {isSearchingPatients && (
                  <Box position="absolute" right="12px" top="50%" transform="translateY(-50%)" fontSize="11px" color="#77908b">
                    …
                  </Box>
                )}
              </Box>

              {/* Dropdown Results */}
              {showPatientDropdown && (
                <Box
                  position="absolute"
                  top="100%"
                  left="0"
                  right="0"
                  mt="1"
                  bg="white"
                  border="1.5px solid #126b68"
                  borderRadius="10px"
                  boxShadow="0 8px 24px rgba(18,59,59,0.15)"
                  zIndex="50"
                  maxH="240px"
                  overflowY="auto"
                >
                  {patientSearchError ? (
                    <Box px="4" py="3">
                      <Text fontSize="sm" color="#b42318" fontWeight="600">{patientSearchError}</Text>
                      {patientSearchError.startsWith("Your login has expired") && (
                        <Link href="/login" fontSize="sm" color="#126b68" fontWeight="700">Go to login</Link>
                      )}
                    </Box>
                  ) : patientResults.length === 0 ? (
                    <Box px="4" py="3">
                      <Text fontSize="sm" color="#77908b">No patients found for &ldquo;{patientSearch}&rdquo;</Text>
                    </Box>
                  ) : (
                    patientResults.map((p) => (
                      <Box
                        key={p.id}
                        px="4"
                        py="2.5"
                        cursor="pointer"
                        _hover={{ bg: "#f0faf7" }}
                        borderBottom="1px solid #f0f4f3"
                        onClick={() => {
                          setSelectedPatient(p);
                          setPatientId(String(p.id));
                          setPatientSearch(`${p.mrNumber} · ${p.name}`);
                          setShowPatientDropdown(false);
                        }}
                      >
                        <Text fontSize="sm" fontWeight="700" color="#123d3b">
                          {p.mrNumber}
                        </Text>
                        <Text fontSize="xs" color="#506c65">
                          {p.name} &nbsp;·&nbsp; S/O {p.fatherName}
                          {p.cnic ? <> &nbsp;·&nbsp; {p.cnic}</> : null}
                        </Text>
                      </Box>
                    ))
                  )}
                </Box>
              )}

              {/* No search yet hint */}
              {!patientSearch && (
                <Text fontSize="10px" color="#77908b" mt="1">
                  Type MR number or patient name to search
                </Text>
              )}
            </Box>

            <Box position="relative" ref={doctorSearchRef}>
              <Text fontSize="sm" fontWeight="700" mb="2">
                Select Attending Doctor
              </Text>
              <Input
                placeholder="Search doctor by name or specialization…"
                value={doctorSearch}
                autoComplete="off"
                onChange={(e) => {
                  setDoctorSearch(e.target.value);
                  setShowDoctorDropdown(true);
                  if (doctorId) setDoctorId("");
                }}
                onFocus={() => setShowDoctorDropdown(true)}
                onClick={() => setShowDoctorDropdown(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setShowDoctorDropdown(false);
                  if (e.key === "Enter" && showDoctorDropdown && filteredDoctors.length > 0 && !doctorId) {
                    e.preventDefault();
                    chooseDoctor(filteredDoctors[0]);
                  }
                }}
                bg={selectedDoctor ? "#f0faf7" : "white"}
                borderColor={selectedDoctor ? "#126b68" : undefined}
                fontSize="sm"
              />

              {showDoctorDropdown && (
                <Box
                  position="absolute"
                  top="100%"
                  left="0"
                  right="0"
                  mt="1"
                  bg="white"
                  border="1.5px solid #126b68"
                  borderRadius="10px"
                  boxShadow="0 8px 24px rgba(18,59,59,0.15)"
                  zIndex="50"
                  maxH="240px"
                  overflowY="auto"
                >
                  {filteredDoctors.length === 0 ? (
                    <Box px="4" py="3">
                      <Text fontSize="sm" color="#77908b">No doctors found for &ldquo;{doctorSearch}&rdquo;</Text>
                    </Box>
                  ) : (
                    filteredDoctors.map((doctor) => (
                      <Box
                        key={doctor.id}
                        px="4"
                        py="2.5"
                        cursor="pointer"
                        bg={String(doctor.id) === doctorId ? "#f0faf7" : undefined}
                        _hover={{ bg: "#f0faf7" }}
                        borderBottom="1px solid #f0f4f3"
                        onClick={() => chooseDoctor(doctor)}
                      >
                        <Text fontSize="sm" fontWeight="700" color="#123d3b">
                          {doctor.name}
                        </Text>
                        <Text fontSize="xs" color="#506c65">
                          {doctor.specialization} &nbsp;·&nbsp; PKR {doctor.consultationFee}
                        </Text>
                      </Box>
                    ))
                  )}
                </Box>
              )}

              {!doctorSearch && (
                <Text fontSize="10px" color="#77908b" mt="1">
                  Click to see all doctors, or type to search
                </Text>
              )}
            </Box>

            <Box>
              <Text fontSize="sm" fontWeight="700" mb="2">
                Payment Method
              </Text>
              <NativeSelect.Root>
                <NativeSelect.Field
                  value={paymentMethod}
                  onChange={(event) => {
                    setPaymentMethod(event.target.value);
                  }}
                >
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="ONLINE">Online</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
            </Box>
          </Grid>

          {selectedDoctor && (
            <Box mb="5">
              <Text fontSize="sm" fontWeight="700" mb="2">
                Discount (PKR)
              </Text>
              <Flex gap="2" flexWrap="wrap">
                <Input
                  type="number"
                  min="0"
                  max={listFee}
                  maxW="200px"
                  placeholder="0"
                  value={discount}
                  onChange={(event) => setDiscount(event.target.value)}
                />
                <Button
                  variant="outline"
                  borderColor="#c8dad5"
                  color="#126b68"
                  onClick={() => setDiscount(String(listFee))}
                >
                  Completely free
                </Button>
                {discountValue > 0 && (
                  <Button variant="ghost" color="#607d76" onClick={() => { setDiscount(""); setDiscountReason(""); }}>
                    Clear
                  </Button>
                )}
              </Flex>
              {discountValue > listFee && (
                <Text fontSize="xs" color="#dc2626" mt="1">
                  The discount cannot be more than the consultation fee (PKR {listFee}).
                </Text>
              )}
            </Box>
          )}

          {selectedDoctor && discountValue > 0 && (
            <Box mb="5">
              <Text fontSize="sm" fontWeight="700" mb="2">
                Reason for discount <Box as="span" color="#dc2626">*</Box>
              </Text>
              <Textarea
                placeholder="e.g. Doctor asked for it, poor patient, staff family, charity case…"
                value={discountReason}
                onChange={(event) => setDiscountReason(event.target.value)}
              />
            </Box>
          )}

          {selectedDoctor && (
            <Box bg="#f5f7f8" borderRadius="8px" p="4" mb="5">
              <Flex justify="space-between">
                <Text fontSize="sm" color="#607d76">
                  Consultation Fee for {selectedDoctor.name} ({selectedDoctor.specialization})
                </Text>
                <Text fontWeight={discountValue > 0 ? "600" : "800"} color={discountValue > 0 ? "#607d76" : "#126b68"} fontSize="md" textDecoration={discountValue > 0 ? "line-through" : undefined}>
                  PKR {listFee}
                </Text>
              </Flex>
              {discountValue > 0 && discountValue <= listFee && (
                <>
                  <Flex justify="space-between" mt="2">
                    <Text fontSize="sm" color="#607d76">Discount</Text>
                    <Text fontSize="sm" fontWeight="700" color="#b45309">- PKR {discountValue}</Text>
                  </Flex>
                  <Flex justify="space-between" mt="2" pt="2" borderTop="1px dashed #c8dad5">
                    <Text fontSize="sm" fontWeight="700" color="#123d3b">To pay</Text>
                    {feeToPay === 0 ? (
                      <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="3" py="1">
                        FREE
                      </Badge>
                    ) : (
                      <Text fontWeight="800" color="#126b68" fontSize="md">PKR {feeToPay}</Text>
                    )}
                  </Flex>
                </>
              )}
            </Box>
          )}



          <Flex justify="flex-end">
            <Button
              onClick={createVisit}
              loading={saving}
              disabled={!patientId || !doctorId || discountValue > listFee || (discountValue > 0 && !discountReason.trim())}
              bg="#11695e"
              color="white"
              h="46px"
              px="28px"
              fontWeight="700"
              _hover={{ bg: "#0d5850" }}
            >
              <FontAwesomeIcon icon={faCheck} />
              &nbsp; Generate & View Slip
            </Button>
          </Flex>
        </Box>

        {/* OPD Visit History Table Section */}
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <Flex justify="space-between" align="center" direction={{ base: "column", sm: "row" }} gap="4">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faClockRotateLeft} />
                </Flex>
                <Box>
                  <Heading size="sm">OPD Visit History</Heading>
                </Box>
              </HStack>

              <Input
                placeholder="Search history by patient, MR, OPD #, or doctor..."
                value={searchFilter}
                onChange={(event) => {
                  setSearchFilter(event.target.value);
                  setHistoryPage(1);
                }}
                maxW="340px"
                size="sm"
                borderRadius="8px"
              />
            </Flex>

            {/* Dates and doctor: how many patients each doctor saw. Today unless the desk picks other dates. */}
            <Flex mt="4" gap="3" align="center" flexWrap="wrap">
              <LedgerDateFilter
                from={historyFrom}
                to={historyTo}
                onChange={(from, to) => {
                  setHistoryFrom(from);
                  setHistoryTo(to);
                  setHistoryPage(1);
                  if (from && to) void loadHistory(from, to);
                }}
              />
              <NativeSelect.Root width="230px" size="sm">
                <NativeSelect.Field
                  value={historyDoctorId}
                  onChange={(event) => {
                    setHistoryDoctorId(event.target.value);
                    setHistoryPage(1);
                  }}
                >
                  <option value="">All doctors</option>
                  {doctors.map((doctor) => (
                    <option key={doctor.id} value={String(doctor.id)}>{doctor.name}</option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
              {(historyFrom !== localDateString() || historyTo !== localDateString() || historyDoctorId) && (
                <Button
                  size="xs"
                  variant="ghost"
                  color="#126b68"
                  onClick={() => {
                    const today = localDateString();
                    setHistoryFrom(today);
                    setHistoryTo(today);
                    setHistoryDoctorId("");
                    setHistoryPage(1);
                    void loadHistory(today, today);
                  }}
                >
                  Back to today
                </Button>
              )}
            </Flex>

            <Flex mt="3" gap="2" flexWrap="wrap" align="center">
              <Badge bg="#126b68" color="white" fontWeight="800" borderRadius="full" px="3" py="1">
                {patientsSeen} patient{patientsSeen === 1 ? "" : "s"} seen {rangeLabel}
              </Badge>
              {doctorCounts.map((row) => (
                <Button
                  key={row.id}
                  size="xs"
                  variant="outline"
                  borderRadius="full"
                  borderColor={String(row.id) === historyDoctorId ? "#126b68" : "#c8dad5"}
                  bg={String(row.id) === historyDoctorId ? "#e9f1ef" : "white"}
                  color="#123d3b"
                  title="Show only this doctor's patients"
                  onClick={() => {
                    setHistoryDoctorId(String(row.id) === historyDoctorId ? "" : String(row.id));
                    setHistoryPage(1);
                  }}
                >
                  {row.name}: <Box as="span" fontWeight="800">{row.patients}</Box>
                </Button>
              ))}
              {returnedSlips > 0 && (
                <Text fontSize="xs" color="#77908b">{returnedSlips} returned slip{returnedSlips === 1 ? "" : "s"} not counted</Text>
              )}
            </Flex>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>OPD Number</Table.ColumnHeader>
                  <Table.ColumnHeader>Date &amp; Time</Table.ColumnHeader>
                  <Table.ColumnHeader>Token #</Table.ColumnHeader>
                  <Table.ColumnHeader>Patient Details</Table.ColumnHeader>
                  <Table.ColumnHeader>Consultant Doctor</Table.ColumnHeader>
                  <Table.ColumnHeader>Fee Paid</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {filteredHistory.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
                      <Text py="8" textAlign="center" color="#77908b">
                        No OPD visits found for these dates.
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visibleHistory.map((item) => (
                    <Table.Row key={item.opdNumber} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">
                        {item.opdNumber}
                      </Table.Cell>
                      <Table.Cell whiteSpace="nowrap">
                        <Text fontSize="sm" fontWeight="600">
                          {item.createdAt ? new Date(item.createdAt).toLocaleDateString("en-GB") : ""}
                        </Text>
                        <Text fontSize="xs" color="#607d76">
                          {item.createdAt ? formatTime(item.createdAt) : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">
                          #{item.dailyToken}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">
                          {item.patient.name}
                        </Text>
                        <Text fontSize="xs" color="#77908b">
                          MR: {item.patient.mrNumber}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text fontWeight="600" fontSize="sm">
                          {item.doctor.name}
                        </Text>
                        <Text fontSize="xs" color="#607d76">
                          {item.doctor.specialization}
                        </Text>
                      </Table.Cell>
                      <Table.Cell fontWeight="800" color="#123d3b">
                        {item.status === "RETURNED" ? (
                          <Box>
                            <Badge bg="#e5e7eb" color="#374151" fontWeight="800" borderRadius="full" px="2">
                              RETURNED
                            </Badge>
                            <Text fontSize="xs" fontWeight="500" color="#77908b" mt="1" maxW="180px">
                              Refunded PKR {item.consultationFee}{item.returnReason ? ` · ${item.returnReason}` : ""}
                            </Text>
                          </Box>
                        ) : item.paymentMethod === "FREE" ? (
                          <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">
                            FREE
                          </Badge>
                        ) : (
                          <Box>
                            PKR {item.consultationFee}
                            {Number(item.discountAmount ?? 0) > 0 && (
                              <Text fontSize="xs" fontWeight="500" color="#b45309">
                                after PKR {item.discountAmount} discount
                              </Text>
                            )}
                          </Box>
                        )}
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            disabled={item.status === "RETURNED"}
                            onClick={() => openVisitSlipModal(item)}
                          >
                            <FontAwesomeIcon icon={faPrint} />
                            &nbsp; View / Print
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#fcd9a8"
                            color="#b45309"
                            _hover={{ bg: "#fffbeb" }}
                            disabled={item.status === "RETURNED" || item.paymentMethod === "FREE" || Number(item.consultationFee) <= 0}
                            onClick={() => openDiscountModal(item)}
                          >
                            <FontAwesomeIcon icon={faTag} />
                            &nbsp; Discount
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#fecaca"
                            color="#dc2626"
                            _hover={{ bg: "#fef2f2" }}
                            disabled={item.status === "RETURNED"}
                            onClick={() => openReturnModal(item)}
                          >
                            <FontAwesomeIcon icon={faRotateLeft} />
                            &nbsp; Return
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
              <Button
                size="sm"
                variant="outline"
                disabled={historyPage === 1}
                onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}
              >
                Previous
              </Button>
              {Array.from({ length: historyPageCount }, (_, index) => index + 1).map((page) => (
                <Button
                  key={page}
                  size="sm"
                  variant={page === historyPage ? "solid" : "outline"}
                  bg={page === historyPage ? "#123d3b" : undefined}
                  color={page === historyPage ? "white" : undefined}
                  onClick={() => setHistoryPage(page)}
                >
                  {page}
                </Button>
              ))}
              <Button
                size="sm"
                variant="outline"
                disabled={historyPage === historyPageCount}
                onClick={() => setHistoryPage((page) => Math.min(historyPageCount, page + 1))}
              >
                Next
              </Button>
            </HStack>
          </Flex>
        </Box>
      </Box>

      {/* OPD Consultation Slip Modal (Compliant with requirement.md FR-3.2) */}
      {showSlipModal && visit && (
        <Flex
          className="print-modal-overlay"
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
            className="print-modal-card"
            bg="white"
            borderRadius="16px"
            w="full"
            maxW="760px"
            boxShadow="0 20px 40px rgba(0,0,0,0.2)"
            overflow="hidden"
          >
            {/* Modal Header Controls */}
            <Flex justify="space-between" align="center" px="28px" py="14px" bg="#123d3b" color="white" className="no-print">
              <HStack gap="3">
                <Flex w="32px" h="32px" bg="#d6e66c" color="#123d3b" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faNotesMedical} size="sm" />
                </Flex>
                <Heading size="sm">Doctor Slip Preview</Heading>
              </HStack>
              <Button
                variant="ghost"
                color="white"
                _hover={{ bg: "#255d58" }}
                p="2"
                minW="auto"
                onClick={() => setShowSlipModal(false)}
              >
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>

            {/* Page margin for printing THIS slip only: this style exists only while the slip is open on the
                OPD desk, so no other page or slip is affected. Zero margin also keeps the browser from
                printing its own title/date header and footer. */}
            <style>{`@media print { @page { margin: 0; } }`}</style>

            {/* Modal Body: letterhead-style doctor slip (doctor left, logo centre, hospital right) */}
            <Box className="print-modal-body" p={{ base: "20px", md: "28px" }} maxH="80vh" overflowY="auto">
              <Box
                className="printable-slip opd-doctor-slip opd-letterhead"
                p="4"
                bg="white"
                display="flex"
                flexDirection="column"
                minH={{ base: "auto", md: "760px" }}
                color="#111"
              >
                {/* Header: doctor details (left) · logo (centre) · hospital details (right) */}
                {/* Top-aligned: when the doctor's side runs long, the logo and hospital details stay at the top
                    instead of drifting down to the middle of the header. */}
                <Grid templateColumns="minmax(0, 1fr) auto minmax(0, 1fr)" gap="5" alignItems="start" pb="2" className="slip-letterhead-header">
                  <Box textAlign="left">
                    <Text fontSize="22px" fontWeight="900" lineHeight="1.15" color="#111">
                      {visit.doctor.name}
                    </Text>
                    {/* Specialization sits right under the name, above the degrees. */}
                    <Text fontSize="11px" fontWeight="800" mt="1" lineHeight="1.25">
                      {visit.doctor.specialization}
                    </Text>
                    {visit.doctor.qualifications && (
                      <Text fontSize="11px" fontWeight="700" whiteSpace="pre-line" mt="0.5" lineHeight="1.25">
                        {visit.doctor.qualifications}
                      </Text>
                    )}
                    {visit.doctor.remarks?.trim() && (
                      <Text fontSize="11px" fontWeight="700" whiteSpace="pre-line" mt="0.5" lineHeight="1.25">
                        {visit.doctor.remarks}
                      </Text>
                    )}
                    {availabilityLines(visit.doctor).length > 0 && (
                      // Each set of hours on its own line, lined up after the label.
                      <Flex fontSize="11px" fontWeight="700" mt="0.5" lineHeight="1.25" gap="1">
                        <Text as="span" flexShrink="0">Duty Timing:</Text>
                        <Box>
                          {availabilityLines(visit.doctor).map((line) => (
                            <Text key={line}>{line}</Text>
                          ))}
                        </Box>
                      </Flex>
                    )}
                  </Box>

                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={hospitalSettings?.logoDataUrl || "/images/logo.jpeg"}
                    alt="Hospital logo"
                    style={{ width: 112, height: 112, objectFit: "contain" }}
                  />

                  {/* Pushed to the right edge so the logo has equal space on both sides and reads as centred. */}
                  <Box textAlign="left" justifySelf="end" maxW="100%">
                    <Text fontSize="20px" fontWeight="900" lineHeight="1.15" color="#1f3a8a" className="slip-hospital-name">
                      {hospitalSettings?.name || "Al Qamar General Hospital"}
                    </Text>
                    {hospitalSettings?.address && (
                      <Text fontSize="11px" fontWeight="600" mt="1.5" lineHeight="1.3">
                        {hospitalSettings.address}
                      </Text>
                    )}
                    {hospitalSettings?.email && (
                      <Text fontSize="11px" fontWeight="600" mt="1" lineHeight="1.3">
                        Email: {hospitalSettings.email}
                      </Text>
                    )}
                    {hospitalSettings?.phone && (
                      <Text fontSize="11px" fontWeight="600" lineHeight="1.3">
                        Phone: {hospitalSettings.phone}
                      </Text>
                    )}
                    {hospitalSettings?.whatsapp && (
                      <Text fontSize="11px" fontWeight="600" lineHeight="1.3">
                        WhatsApp: {hospitalSettings.whatsapp}
                      </Text>
                    )}
                  </Box>
                </Grid>
                <Box borderTop="1px solid #444" />

                {/* Patient details: kept small and tight (same size and weight as the doctor's lines above)
                    so the letterhead stays the focus and the writing area below gets the room. */}
                <Grid
                  templateColumns="minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)"
                  columnGap="4"
                  rowGap="0.5"
                  py="2.5"
                  px="1"
                  fontSize="11px"
                  fontWeight="600"
                  lineHeight="1.3"
                  color="#111"
                  className="slip-patient-grid"
                >
                  <Text>Name: <Box as="span" fontWeight="800">{visit.patient.name}</Box></Text>
                  <Text>MR No: <Box as="span" fontWeight="800">{visit.patient.mrNumber}</Box></Text>
                  <Text>OPD No: <Box as="span" fontWeight="800" whiteSpace="nowrap">{visit.opdNumber}</Box></Text>
                  <Text>Age / Gender: <Box as="span" fontWeight="800">{computeAge(visit.patient.dateOfBirth) || "—"} / {visit.patient.gender || "—"}</Box></Text>
                  <Text>CNIC: <Box as="span" fontWeight="800">{visit.patient.cnic || "—"}</Box></Text>
                  <Text>Token No: <Box as="span" fontWeight="800">{visit.dailyToken}</Box></Text>
                  <Text>Address: <Box as="span" fontWeight="800">{[visit.patient.address, visit.patient.city].filter((part) => part?.trim()).join(", ") || "—"}</Box></Text>
                  <Text gridColumn="span 2">Date/Time: <Box as="span" fontWeight="800">{formatSlipDateTime(visit.createdAt)}</Box></Text>
                </Grid>

                {/* Writing area: narrow clinical records column + wide prescription area */}
                <Grid templateColumns="27% 1fr" flex="1" borderTop="1px solid #444" borderBottom="1px solid #444" className="slip-writing-area">
                  <Flex direction="column">
                    <Text className="slip-blue-bar" bg="#1f3a8a" color="white" fontSize="10px" fontWeight="700" letterSpacing="0.06em" textAlign="center" py="1.5">
                      CLINICAL RECORDS
                    </Text>
                    <Box flex="1" />
                    <Box p="2">
                      <Text as="span" className="slip-red-tag" display="inline-block" bg="#b3262d" color="white" fontSize="10px" fontWeight="800" px="2.5" py="1" borderRadius="3px">
                        NOT VALID FOR COURT
                      </Text>
                    </Box>
                  </Flex>
                  <Flex direction="column" borderLeft="1px solid #444">
                    <Text fontSize="10px" fontWeight="700" px="2" py="1.5">
                      Rx / PRESCRIPTION
                    </Text>
                    <Box flex="1" />
                  </Flex>
                </Grid>
              </Box>
            </Box>

            {/* Modal Footer Controls */}
            <Flex justify="flex-end" gap="2" px="28px" py="16px" bg="#f7faf9" borderTop="1px solid #e2e9e6" className="no-print" wrap="nowrap" overflowX="auto">
              <Button size="sm" flexShrink="0" variant="outline" borderColor="#c8dad5" onClick={() => setShowSlipModal(false)}>
                Close
              </Button>
              <Button size="sm" flexShrink="0" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => printCopy("DOCTOR")}>
                <FontAwesomeIcon icon={faUserDoctor} />
                &nbsp; Print Doctor Receipt
              </Button>
              <Button size="sm" flexShrink="0" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => printCopy("PATIENT")}>
                <FontAwesomeIcon icon={faUser} />
                &nbsp; Print Patient Receipt
              </Button>
              <Button size="sm" flexShrink="0" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => window.print()}>
                <FontAwesomeIcon icon={faPrint} />
                &nbsp; Print Doctor Slip
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {/* Return slip modal */}
      {returnVisitItem && (
        <Flex
          position="fixed"
          inset="0"
          bg="rgba(15, 30, 28, 0.55)"
          backdropFilter="blur(3px)"
          zIndex="110"
          align="center"
          justify="center"
          p="4"
        >
          <Box
            bg="white"
            borderRadius="16px"
            w="full"
            maxW="480px"
            boxShadow="0 20px 40px rgba(0,0,0,0.2)"
            overflow="hidden"
          >
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#dc2626" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faRotateLeft} />
                <Heading size="sm">Return OPD Slip</Heading>
              </HStack>
              <Button
                variant="ghost"
                color="white"
                _hover={{ bg: "#b91c1c" }}
                p="2"
                minW="auto"
                onClick={closeReturnModal}
              >
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px" maxH="70vh" overflowY="auto">
              <Text fontSize="sm" color="#334155" mb="3">
                The patient did not see the doctor. The consultation fee is refunded and the slip is marked as returned.
              </Text>
              <Box bg="#fef2f2" border="1px solid #fecaca" borderRadius="8px" p="3" mb="4">
                <Text fontSize="xs" fontWeight="700" color="#991b1b">
                  OPD Number: {returnVisitItem.opdNumber}
                </Text>
                <Text fontSize="xs" color="#991b1b">
                  Token: #{returnVisitItem.dailyToken} &nbsp;•&nbsp; Patient: {returnVisitItem.patient.name} ({returnVisitItem.patient.mrNumber})
                </Text>
                <Text fontSize="xs" color="#991b1b">
                  Doctor: {returnVisitItem.doctor.name}
                </Text>
              </Box>

              <Text fontSize="sm" fontWeight="700" mb="2">
                Reason for return <Box as="span" color="#dc2626">*</Box>
              </Text>
              <Textarea
                placeholder="e.g. Doctor did not come, doctor is late, patient cannot wait, patient unwell…"
                value={returnReason}
                onChange={(event) => setReturnReason(event.target.value)}
                mb="4"
              />

              <Text fontSize="sm" fontWeight="700" mb="2">
                Printed slips collected back from patient
              </Text>
              <VStack align="stretch" gap="2" mb="1">
                <Checkbox.Root checked={returnedMainSlip} onCheckedChange={(details) => setReturnedMainSlip(Boolean(details.checked))}>
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>Main doctor slip returned</Checkbox.Label>
                </Checkbox.Root>
                <Checkbox.Root checked={returnedDoctorReceipt} onCheckedChange={(details) => setReturnedDoctorReceipt(Boolean(details.checked))}>
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>Doctor receipt returned</Checkbox.Label>
                </Checkbox.Root>
                <Checkbox.Root checked={returnedPatientReceipt} onCheckedChange={(details) => setReturnedPatientReceipt(Boolean(details.checked))}>
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>Patient receipt returned</Checkbox.Label>
                </Checkbox.Root>
              </VStack>

              <Text fontSize="xs" color="#64748b" mt="3">
                {Number(returnVisitItem.consultationFee) > 0
                  ? `Hand back PKR ${returnVisitItem.consultationFee} to the patient. The token number stays on record as returned.`
                  : "This slip was free, so no money is handed back. The token number stays on record as returned."}
              </Text>
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={closeReturnModal}>
                Cancel
              </Button>
              <Button
                bg="#dc2626"
                color="white"
                _hover={{ bg: "#b91c1c" }}
                loading={isReturning}
                disabled={!returnReason.trim()}
                onClick={handleReturnVisit}
              >
                <FontAwesomeIcon icon={faRotateLeft} />
                &nbsp; Confirm Return
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {/* Discount on an already-paid slip */}
      {discountVisitItem && (
        <Flex
          position="fixed"
          inset="0"
          bg="rgba(15, 30, 28, 0.55)"
          backdropFilter="blur(3px)"
          zIndex="110"
          align="center"
          justify="center"
          p="4"
        >
          <Box bg="white" borderRadius="16px" w="full" maxW="480px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#b45309" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faTag} />
                <Heading size="sm">Discount OPD Slip</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#92400e" }} p="2" minW="auto" onClick={closeDiscountModal}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px" maxH="70vh" overflowY="auto">
              <Text fontSize="sm" color="#334155" mb="3">
                The patient has already paid. Part of the fee is handed back and the slip stays active.
              </Text>
              <Box bg="#fffbeb" border="1px solid #fcd9a8" borderRadius="8px" p="3" mb="4">
                <Text fontSize="xs" fontWeight="700" color="#92400e">
                  OPD Number: {discountVisitItem.opdNumber}
                </Text>
                <Text fontSize="xs" color="#92400e">
                  Token: #{discountVisitItem.dailyToken} &nbsp;•&nbsp; Patient: {discountVisitItem.patient.name} ({discountVisitItem.patient.mrNumber})
                </Text>
                <Text fontSize="xs" color="#92400e">
                  Doctor: {discountVisitItem.doctor.name} &nbsp;•&nbsp; Paid: PKR {discountVisitItem.consultationFee}
                </Text>
              </Box>

              <Text fontSize="sm" fontWeight="700" mb="2">
                Amount to hand back (PKR) <Box as="span" color="#dc2626">*</Box>
              </Text>
              <HStack mb="1">
                <Input
                  type="number"
                  min="0"
                  max={discountVisitItem.consultationFee}
                  placeholder="0"
                  value={paidDiscountAmount}
                  onChange={(event) => setPaidDiscountAmount(event.target.value)}
                />
                <Button variant="outline" borderColor="#fcd9a8" color="#b45309" onClick={() => setPaidDiscountAmount(String(discountVisitItem.consultationFee))}>
                  Full fee
                </Button>
              </HStack>
              {Number(paidDiscountAmount || 0) > Number(discountVisitItem.consultationFee) && (
                <Text fontSize="xs" color="#dc2626" mb="2">
                  The discount cannot be more than what was paid (PKR {discountVisitItem.consultationFee}).
                </Text>
              )}

              <Text fontSize="sm" fontWeight="700" mb="2" mt="3">
                Reason for discount <Box as="span" color="#dc2626">*</Box>
              </Text>
              <Textarea
                placeholder="e.g. Doctor allowed a discount, follow-up visit, staff family…"
                value={paidDiscountReason}
                maxLength={200}
                onChange={(event) => setPaidDiscountReason(event.target.value)}
              />

              {Number(paidDiscountAmount || 0) > 0 && Number(paidDiscountAmount) <= Number(discountVisitItem.consultationFee) && (
                <Text fontSize="xs" color="#64748b" mt="3">
                  Hand back PKR {Number(paidDiscountAmount)} to the patient. The slip will show PKR{" "}
                  {Math.round((Number(discountVisitItem.consultationFee) - Number(paidDiscountAmount)) * 100) / 100} as paid.
                </Text>
              )}
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={closeDiscountModal}>
                Cancel
              </Button>
              <Button
                bg="#b45309"
                color="white"
                _hover={{ bg: "#92400e" }}
                loading={isDiscounting}
                disabled={
                  !paidDiscountReason.trim() ||
                  !(Number(paidDiscountAmount) > 0) ||
                  Number(paidDiscountAmount) > Number(discountVisitItem.consultationFee)
                }
                onClick={handleDiscountVisit}
              >
                <FontAwesomeIcon icon={faTag} />
                &nbsp; Confirm Discount
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
