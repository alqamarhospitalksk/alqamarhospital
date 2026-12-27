"use client";
import { LabResultsModal, printLabReport, type HospitalSettings, type ReportItem, type ReportReceipt } from "../lab-report";
import { PageNumbers } from "../page-numbers";
import { DateInput } from "../date-input";

import { useEffect, useRef, useState } from "react";
import { useResultsPolling } from "../use-results-polling";
import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  Input,
  Link,
  NativeSelect,
  Table,
  Text,
  VStack,
} from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft, faEye, faPersonWalking, faPrint, faVial } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { ResultsRefreshSelect } from "../results-refresh-interval";
import { TablePagination } from "../table-pagination";
import { useClinicToday } from "../clinic-clock";
import { clinicDateOf, clinicPeriodRange, type PresetPeriod } from "../../lib/clinic-date";
import { formatDate, formatTime } from "../../lib/format-date";
import { TablePdfButton, pdfCol, pdfDates, pdfFilter, pdfMoney, pdfNum, type ListReport } from "../table-pdf";

type ResultReceipt = {
  id: number;
  receiptNumber: string;
  module: string;
  moduleToken: number;
  total: string;
  status: string;
  resultStatus: "PENDING" | "DONE";
  createdAt: string;
  opdNumber: string | null;
  // Set when the test was ordered for an admitted patient.
  admissionNumber?: string | null;
  printedAt: string | null;
  printedBy: string | null;
  patient: ReportReceipt["patient"];
  doctor: { name: string };
  items: (ReportItem & { price: string })[];
};

type ResultsPeriod = "today" | "yesterday" | "weekly" | "monthly" | "custom";

export default function ResultsPage() {
  const [receipts, setReceipts] = useState<ResultReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchFilter, setSearchFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  // The clinic's day (Pakistan, internet time); it moves on by itself at midnight on a screen left open.
  const today = useClinicToday();
  const [period, setPeriod] = useState<ResultsPeriod>("today");
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const range = period === "custom" ? { start: customStart, end: customEnd } : clinicPeriodRange(period, today);
  const [viewReceipt, setViewReceipt] = useState<ResultReceipt | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [hospitalSettings, setHospitalSettings] = useState<HospitalSettings | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // Walk-in record card: lab customers who came only for tests (no OPD visit, no admission).
  const [walkIns, setWalkIns] = useState<ResultReceipt[]>([]);
  const [walkInsLoading, setWalkInsLoading] = useState(true);
  // null = today (follows the clock) until someone picks dates.
  const [walkInChosen, setWalkInChosen] = useState<{ from: string; to: string } | null>(null);
  const walkInFrom = walkInChosen?.from ?? today;
  const walkInTo = walkInChosen?.to ?? today;
  const [walkInSearch, setWalkInSearch] = useState("");
  const [walkInPage, setWalkInPage] = useState(1);
  const [walkInPageSize, setWalkInPageSize] = useState(10);

  function changePeriod(next: PresetPeriod) {
    const range = clinicPeriodRange(next, today);
    setPeriod(next);
    setCustomStart(range.start);
    setCustomEnd(range.end);
    setPage(1);
  }

  // silent=true is used for the background auto-refresh poll — no loading spinner,
  // no error toast spam, just quietly keep the table current.
  async function load(silent = false) {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/diagnostics/results?module=LABORATORY");
      const data = await res.json();
      if (res.ok) {
        const nextReceipts: ResultReceipt[] = data.receipts ?? [];
        setReceipts(nextReceipts);
        // Keep an open "View Result" modal in sync too, so a Lab upload shows up there live.
        setViewReceipt((prev) => (prev ? nextReceipts.find((r) => r.id === prev.id) ?? prev : prev));
      } else if (!silent) {
        toast.error(data.error ?? "Unable to load laboratory results.");
      }
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  async function loadWalkIns(silent = false, from = walkInFrom, to = walkInTo) {
    // A half-typed date is "", so wait until both ends are real dates.
    if (!from || !to) return;
    if (!silent) setWalkInsLoading(true);
    try {
      const query = new URLSearchParams({ module: "LABORATORY", walkIn: "true", from, to });
      const res = await fetch(`/api/diagnostics/results?${query}`);
      const data = await res.json();
      if (res.ok) setWalkIns(data.receipts ?? []);
      else if (!silent) toast.error(data.error ?? "Unable to load walk-in customers.");
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      if (!silent) setWalkInsLoading(false);
    }
  }

  async function loadHospitalSettings() {
    try {
      const res = await fetch("/api/hospital-settings");
      if (res.ok) setHospitalSettings((await res.json()).settings);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void load();
    void loadWalkIns();
    void loadHospitalSettings();
    // Mount only: later walk-in loads come from changeWalkInRange, the day changing (below) and the poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Walk-ins shown for "today" move to the new day by themselves: at midnight, or once the internet time
  // shows this PC's date was wrong. Picked dates stay as chosen.
  const walkInDayRef = useRef(today);
  useEffect(() => {
    if (walkInDayRef.current === today) return;
    walkInDayRef.current = today;
    if (!walkInChosen) void loadWalkIns(true, today, today);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today]);

  function changeWalkInRange(from: string, to: string) {
    setWalkInChosen({ from, to });
    setWalkInPage(1);
    void loadWalkIns(false, from, to);
  }

  // Checks every 15s whether any result changed and only then reloads the lists; pauses while the tab is hidden.
  useResultsPolling(() => Promise.all([load(true), loadWalkIns(true)]));

  async function handlePrint(r: ResultReceipt) {
    printLabReport(r, hospitalSettings);
    if (r.printedAt) return;
    setPrintingId(r.id);
    try {
      const res = await fetch(`/api/diagnostics/${r.id}/print`, { method: "PATCH" });
      if (res.ok) {
        const data = await res.json();
        const markPrinted = (list: ResultReceipt[]) => list.map((item) => (item.id === r.id ? { ...item, printedAt: data.receipt.printedAt } : item));
        setReceipts(markPrinted);
        setWalkIns(markPrinted);
      }
    } catch {
      /* non-critical: printed marker is best-effort */
    } finally {
      setPrintingId(null);
    }
  }

  const filtered = receipts.filter((r) => {
    if (statusFilter === "UNPRINTED") {
      if (r.printedAt) return false;
    } else if (statusFilter === "PRINTED") {
      if (!r.printedAt) return false;
    } else if (statusFilter !== "ALL" && r.resultStatus !== statusFilter) {
      return false;
    }
    const receiptDateStr = clinicDateOf(r.createdAt);
    if (receiptDateStr < range.start || receiptDateStr > range.end) return false;
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      r.receiptNumber.toLowerCase().includes(q) ||
      (r.opdNumber ?? "").toLowerCase().includes(q) ||
      (r.admissionNumber ?? "").toLowerCase().includes(q) ||
      r.patient.name.toLowerCase().includes(q) ||
      r.patient.mrNumber.toLowerCase().includes(q) ||
      r.doctor.name.toLowerCase().includes(q) ||
      r.items.some((item) => item.name.toLowerCase().includes(q))
    );
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = filtered.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, filtered.length);

  const walkInQuery = walkInSearch.trim().toLowerCase();
  const filteredWalkIns = walkInQuery
    ? walkIns.filter(
        (r) =>
          r.patient.name.toLowerCase().includes(walkInQuery) ||
          r.receiptNumber.toLowerCase().includes(walkInQuery) ||
          r.items.some((item) => item.name.toLowerCase().includes(walkInQuery)),
      )
    : walkIns;
  const visibleWalkIns = filteredWalkIns.slice((walkInPage - 1) * walkInPageSize, walkInPage * walkInPageSize);
  const walkInCollected = filteredWalkIns.reduce((sum, r) => sum + Number(r.total), 0);
  const walkInPending = filteredWalkIns.filter((r) => r.resultStatus !== "DONE").length;

  // A results table as a PDF: the rows it holds on screen, with its filters.
  function resultsPdf(title: string, list: ResultReceipt[], filter: string): ListReport {
    const total = list.reduce((sum, r) => sum + Number(r.total), 0);
    return {
      title,
      landscape: true,
      filter,
      summary: [
        { label: "Receipts", value: String(list.length) },
        { label: "Results pending", value: String(list.filter((r) => r.resultStatus !== "DONE").length) },
        { label: "Total", value: `PKR ${pdfMoney(total)}` },
      ],
      sections: [{
        columns: [pdfCol("Date / time"), pdfCol("Receipt #"), pdfCol("Module"), pdfCol("Patient"), pdfCol("MR #"), pdfCol("From"), pdfCol("Tests"), pdfCol("Result"), pdfCol("Printed"), pdfNum("Amount")],
        rows: list.map((r) => [
          `${formatDate(r.createdAt)} ${formatTime(r.createdAt)}`,
          r.receiptNumber,
          `${r.module} #${r.moduleToken}`,
          r.patient.name,
          r.patient.mrNumber,
          r.admissionNumber ? `Admission ${r.admissionNumber}` : r.opdNumber ? `OPD ${r.opdNumber}` : "Walk-in",
          r.items.map((i) => i.name).join(", "),
          r.resultStatus === "DONE" ? "Done" : `${r.items.filter((i) => i.done).length} of ${r.items.length} done`,
          r.printedAt ? `${formatDate(r.printedAt)}${r.printedBy ? ` by ${r.printedBy}` : ""}` : "",
          pdfMoney(r.total),
        ]),
        totals: ["Total", "", "", "", "", "", "", "", "", pdfMoney(total)],
      }],
    };
  }
  const statusFilterLabel: Record<string, string> = { PENDING: "Pending", DONE: "Done", PRINTED: "Printed", UNPRINTED: "Unprinted" };

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <HStack gap="4">
          <Link href="/diagnostics" color="#2da08b" _hover={{ color: "#1a8070" }} transition="color 0.15s ease">
            <FontAwesomeIcon icon={faArrowLeft} />
          </Link>
          <Box>
            <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em" color="#0e2420">
              Laboratory Results
            </Heading>
          </Box>
        </HStack>
        <HStack gap="2" flexWrap="wrap">
          <ResultsRefreshSelect />
          <RefreshButton onRefresh={() => Promise.all([load(), loadWalkIns()])} />
        </HStack>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <Flex justify="space-between" align="center" direction={{ base: "column", sm: "row" }} gap="4">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faVial} />
                </Flex>
                <Box>
                  <Heading size="sm">Laboratory Receipt History</Heading>
                </Box>
              </HStack>

              <HStack gap="3">
                <NativeSelect.Root size="sm" width="150px">
                  <NativeSelect.Field
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="ALL">All statuses</option>
                    <option value="PENDING">Pending</option>
                    <option value="DONE">Done</option>
                    <option value="PRINTED">Printed</option>
                    <option value="UNPRINTED">Unprinted</option>
                  </NativeSelect.Field>
                </NativeSelect.Root>
                <Input
                  placeholder="Search by receipt #, OPD #, patient, or test..."
                  value={searchFilter}
                  onChange={(event) => {
                    setSearchFilter(event.target.value);
                    setPage(1);
                  }}
                  maxW="320px"
                  size="sm"
                  borderRadius="8px"
                />
                <TablePdfButton
                  build={() =>
                    resultsPdf(
                      "Laboratory receipt history",
                      filtered,
                      pdfFilter([pdfDates(range.start, range.end), statusFilter !== "ALL" && `Status: ${statusFilterLabel[statusFilter] ?? statusFilter}`, searchFilter.trim() && `Search: "${searchFilter.trim()}"`]),
                    )
                  }
                />
              </HStack>
            </Flex>

            <VStack mt="4" align="flex-end" gap="3">
              <HStack gap="2">
                {(["today", "yesterday", "weekly", "monthly"] as const).map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    variant={period === p ? "solid" : "outline"}
                    bg={period === p ? "#123d3b" : undefined}
                    color={period === p ? "white" : "#3e5e58"}
                    borderColor="#c8dad5"
                    onClick={() => changePeriod(p)}
                  >
                    {p === "today" ? "Today" : p.charAt(0).toUpperCase() + p.slice(1)}
                  </Button>
                ))}
                <Button
                  size="sm"
                  variant={period === "custom" ? "solid" : "outline"}
                  bg={period === "custom" ? "#123d3b" : undefined}
                  color={period === "custom" ? "white" : "#3e5e58"}
                  borderColor="#c8dad5"
                  onClick={() => setPeriod("custom")}
                >
                  Custom
                </Button>
              </HStack>

              {period === "custom" && (
                <HStack gap="2" flexWrap="wrap">
                  <DateInput
                    size="sm"
value={customStart}
                    onChange={(event) => {
                      setCustomStart(event.target.value);
                      setPage(1);
                    }}
                    w="150px"
                  />
                  <Text fontSize="sm" color="#77908b">to</Text>
                  <DateInput
                    size="sm"
value={customEnd}
                    onChange={(event) => {
                      setCustomEnd(event.target.value);
                      setPage(1);
                    }}
                    w="150px"
                  />
                </HStack>
              )}
            </VStack>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Receipt #</Table.ColumnHeader>
                  <Table.ColumnHeader>Token #</Table.ColumnHeader>
                  <Table.ColumnHeader>Patient</Table.ColumnHeader>
                  <Table.ColumnHeader>Tests</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader>Print</Table.ColumnHeader>
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {loading ? (
                  <Table.Row>
                    <Table.Cell colSpan={8}>
                      <Text py="8" textAlign="center" color="#77908b">
                        Loading diagnostic results...
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : visible.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={8}>
                      <Text py="8" textAlign="center" color="#77908b">
                        No diagnostic receipts found.
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visible.map((r) => (
                    <Table.Row key={r.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">
                        {r.receiptNumber}
                        {r.admissionNumber && (
                          <Badge display="block" w="fit-content" mt="1" colorPalette="blue" borderRadius="full" fontSize="10px">In-patient {r.admissionNumber}</Badge>
                        )}
                        {!r.admissionNumber && !r.opdNumber && (
                          <Badge display="block" w="fit-content" mt="1" colorPalette="purple" borderRadius="full" fontSize="10px">Walk-in</Badge>
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">
                          #{r.moduleToken}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">
                          {r.patient.name}
                        </Text>
                        <Text fontSize="xs" color="#77908b">
                          {r.patient.mrNumber ? `MR: ${r.patient.mrNumber}` : "No MR (walk-in)"}
                        </Text>
                      </Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="220px">
                        {r.items.map((item) => item.name).join(", ")}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.resultStatus === "DONE" ? "green" : "orange"} borderRadius="full">
                          {r.resultStatus === "DONE" ? "Done" : "Pending"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.printedAt ? "blue" : "gray"} borderRadius="full">
                          {r.printedAt ? "Printed" : "Unprinted"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell fontSize="xs">{new Date(r.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => setViewReceipt(r)}>
                            <FontAwesomeIcon icon={faEye} />
                            &nbsp; View Result
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            loading={printingId === r.id}
                            disabled={r.resultStatus !== "DONE"}
                            onClick={() => void handlePrint(r)}
                          >
                            <FontAwesomeIcon icon={faPrint} />
                            &nbsp; Print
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
              {filtered.length ? `Showing ${firstRecord}-${lastRecord} of ${filtered.length}` : "No records"}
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

        {/* Record of walk-in lab customers: entered at the tests counter by name only, with no OPD visit or admission. */}
        <Box mt="6" bg="white" border="1px solid #e1e9e6" borderRadius="14px" boxShadow="0 2px 12px rgba(14,36,32,0.04)" overflow="hidden">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <Flex justify="space-between" align={{ base: "stretch", md: "center" }} direction={{ base: "column", md: "row" }} gap="4">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#f1ecfb" color="#6b46c1" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faPersonWalking} />
                </Flex>
                <Box>
                  <Heading size="sm">Walk-in Lab Customers</Heading>
                  <Text fontSize="xs" color="#607d76">
                    {filteredWalkIns.length} customer{filteredWalkIns.length === 1 ? "" : "s"} · PKR {walkInCollected.toLocaleString("en-PK")} collected · {walkInPending} pending result{walkInPending === 1 ? "" : "s"}
                  </Text>
                </Box>
              </HStack>

              <HStack gap="2" flexWrap="wrap">
                <DateInput
                  size="sm"
                  value={walkInFrom}
                  onChange={(event) => changeWalkInRange(event.target.value, walkInTo)}
                  w="150px"
                />
                <Text fontSize="sm" color="#77908b">to</Text>
                <DateInput
                  size="sm"
                  value={walkInTo}
                  onChange={(event) => changeWalkInRange(walkInFrom, event.target.value)}
                  w="150px"
                />
                <Input
                  placeholder="Search name, receipt # or test..."
                  value={walkInSearch}
                  onChange={(event) => {
                    setWalkInSearch(event.target.value);
                    setWalkInPage(1);
                  }}
                  maxW="260px"
                  size="sm"
                  borderRadius="8px"
                />
                <TablePdfButton
                  build={() => resultsPdf("Walk-in lab customers", filteredWalkIns, pdfFilter([pdfDates(walkInFrom, walkInTo), walkInSearch.trim() && `Search: "${walkInSearch.trim()}"`]))}
                />
              </HStack>
            </Flex>
          </Box>

          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader>Receipt #</Table.ColumnHeader>
                  <Table.ColumnHeader>Token #</Table.ColumnHeader>
                  <Table.ColumnHeader>Patient name</Table.ColumnHeader>
                  <Table.ColumnHeader>Tests</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Amount</Table.ColumnHeader>
                  <Table.ColumnHeader>Result</Table.ColumnHeader>
                  <Table.ColumnHeader>Print</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {walkInsLoading ? (
                  <Table.Row>
                    <Table.Cell colSpan={9}>
                      <Text py="8" textAlign="center" color="#77908b">Loading walk-in customers...</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : visibleWalkIns.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={9}>
                      <Text py="8" textAlign="center" color="#77908b">No walk-in lab customers for these dates.</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visibleWalkIns.map((r) => (
                    <Table.Row key={r.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontSize="xs" whiteSpace="nowrap">{new Date(r.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
                      <Table.Cell fontWeight="800" color="#126b68">{r.receiptNumber}</Table.Cell>
                      <Table.Cell>
                        <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">
                          #{r.moduleToken}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">{r.patient.name}</Text>
                        {r.patient.mrNumber && <Text fontSize="xs" color="#77908b">MR: {r.patient.mrNumber}</Text>}
                      </Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="220px">
                        {r.items.map((item) => item.name).join(", ")}
                      </Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="700" whiteSpace="nowrap">PKR {Number(r.total).toLocaleString("en-PK")}</Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.resultStatus === "DONE" ? "green" : "orange"} borderRadius="full">
                          {r.resultStatus === "DONE" ? "Done" : "Pending"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.printedAt ? "blue" : "gray"} borderRadius="full">
                          {r.printedAt ? "Printed" : "Unprinted"}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => setViewReceipt(r)}>
                            <FontAwesomeIcon icon={faEye} />
                            &nbsp; View
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            loading={printingId === r.id}
                            disabled={r.resultStatus !== "DONE"}
                            onClick={() => void handlePrint(r)}
                          >
                            <FontAwesomeIcon icon={faPrint} />
                            &nbsp; Print
                          </Button>
                        </HStack>
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>

          <TablePagination
            total={filteredWalkIns.length}
            page={walkInPage}
            pageSize={walkInPageSize}
            onPageChange={setWalkInPage}
            onPageSizeChange={(size) => {
              setWalkInPageSize(size);
              setWalkInPage(1);
            }}
          />
        </Box>
      </Box>

      {viewReceipt && <LabResultsModal receipt={viewReceipt} printing={printingId === viewReceipt.id} onPrint={() => void handlePrint(viewReceipt)} onClose={() => setViewReceipt(null)} />}
    </Box>
  );
}
