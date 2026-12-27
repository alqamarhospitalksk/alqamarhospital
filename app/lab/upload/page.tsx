"use client";
import { LabResultsModal, printLabReport, type HospitalSettings, type ReportReceipt } from "../../lab-report";
import { PageNumbers } from "../../page-numbers";
import { DateInput } from "../../date-input";
import { fillFromMachine, isBloodCount, machineKey, type MachineResult } from "../../../lib/cbc-machine";
import { MachineResultPicker } from "../machine-result-picker";

import { useEffect, useRef, useState } from "react";
import { useResultsPolling } from "../../use-results-polling";
import { Badge, Box, Button, Flex, Heading, HStack, Input, NativeSelect, Table, Text, Textarea, VStack } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClipboardCheck, faEye, faMicroscope, faPenToSquare, faPrint, faVial, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../../refresh-button";
import { ResultsRefreshSelect } from "../../results-refresh-interval";
import { useClinicToday } from "../../clinic-clock";
import { clinicDateOf, clinicPeriodRange, type PresetPeriod } from "../../../lib/clinic-date";
import { formatDate, formatTime } from "../../../lib/format-date";
import { TablePdfButton, pdfCol, pdfDates, pdfFilter } from "../../table-pdf";

type ResultReceipt = ReportReceipt & {
  id: number;
  createdAt: string;
  opdNumber: string | null;
  // Set when the test was ordered for an admitted patient.
  admissionNumber?: string | null;
  roomLabel?: string | null;
  printedAt: string | null;
};
type TemplateRow = {
  id: number;
  kind: "HEADING" | "NUMERIC" | "QUALITATIVE" | "TEXT";
  name: string;
  unit: string | null;
  altUnit: string | null;
  altFactor: string | null;
  referenceText: string | null;
};
type SavedValue = { parameterId: number | null; value: string };
type EntryItem = {
  id: number;
  name: string;
  done: boolean;
  result: string | null;
  remarks: string | null;
  defaultRemarks: string | null;
  template: TemplateRow[];
  values: SavedValue[];
};
type EntryReceipt = {
  receiptId: number;
  receiptNumber: string;
  moduleToken: number;
  patient: { name: string; mrNumber: string; gender: string };
  doctor: { name: string };
  items: EntryItem[];
};
// One draft per test: a value for each template row (keyed by row id), or free text for a test without a template.
// machine: the CBC machine's result the values were filled from, and what the lab has to check itself.
type Draft = { values: Record<number, string>; result: string; remarks: string; machine?: { id: number; label: string; notes: string[]; empty: string[] } };
type Period = "today" | "yesterday" | "weekly" | "monthly" | "custom";

const NO_CBC_TEMPLATE = "This receipt has no blood count test with a result template. Open Test & Price Catalog, edit the CBC test and choose the ready-made CBC template.";

// The draft with the machine's values typed in. What was typed in rows the machine does not measure stays.
function filledDraft(draft: Draft, item: EntryItem, result: MachineResult): Draft {
  const { filled, notes, empty } = fillFromMachine(item.template, result.values);
  // A row the machine measures but could not give this time must not keep an older sample's number.
  const values = { ...draft.values };
  for (const row of item.template) if (row.kind === "NUMERIC" && machineKey(row.name, row.unit ?? "")) delete values[row.id];
  const label = [`sample ${result.sampleId ?? "without a number"}`, result.patientName && `"${result.patientName}"`, `${formatDate(result.measuredAt ?? result.receivedAt)} ${formatTime(result.measuredAt ?? result.receivedAt)}`].filter(Boolean).join(", ");
  return { ...draft, values: { ...values, ...filled }, machine: { id: result.id, label, notes, empty: empty.filter((name) => !item.template.some((row) => row.name === name && values[row.id])) } };
}

export default function LabUploadPage() {
  const [receipts, setReceipts] = useState<ResultReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchFilter, setSearchFilter] = useState("");
  const [entryReceipt, setEntryReceipt] = useState<EntryReceipt | null>(null);
  const [viewReceipt, setViewReceipt] = useState<ResultReceipt | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  const [hospitalSettings, setHospitalSettings] = useState<HospitalSettings | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [draftResults, setDraftResults] = useState<Record<number, Draft>>({});
  const [saving, setSaving] = useState(false);
  // The test a CBC machine result is being chosen for.
  const [pickingFor, setPickingFor] = useState<EntryItem | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // "Today" is the clinic's day in Pakistan by internet time, and moves on by itself at midnight: the queue is
  // left open all day, and a range fixed when the page was opened (or a PC on the wrong date) hid new receipts.
  const today = useClinicToday();
  const [period, setPeriod] = useState<Period>("today");
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const { start: rangeStart, end: rangeEnd } = period === "custom" ? { start: customStart, end: customEnd } : clinicPeriodRange(period, today);

  function changePeriod(next: PresetPeriod) {
    const range = clinicPeriodRange(next, today);
    setPeriod(next);
    setCustomStart(range.start);
    setCustomEnd(range.end);
    setPage(1);
  }

  // silent=true is used for the background auto-refresh poll — no loading spinner,
  // no error toast spam, just quietly keep the queue current as new receipts come in.
  // The server is asked for the chosen days only, so finished tests of a busy week or month are all listed.
  async function load(silent = false) {
    // A half-typed custom date is "", so wait until both ends are real dates.
    if (!rangeStart || !rangeEnd) return;
    const range = `${rangeStart}|${rangeEnd}`;
    if (!silent) setLoading(true);
    try {
      const query = new URLSearchParams({ module: "LABORATORY", from: rangeStart, to: rangeEnd });
      const res = await fetch(`/api/diagnostics/results?${query}`);
      const data = await res.json();
      // The days may have been changed while this was on its way: drop the old answer.
      if (currentRange.current !== range) return;
      if (res.ok) {
        const next: ResultReceipt[] = data.receipts ?? [];
        setReceipts(next);
        setViewReceipt((open) => (open ? next.find((r) => r.id === open.id) ?? open : open));
      } else if (!silent) toast.error(data.error ?? "Unable to load the laboratory queue.");
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      if (!silent) setLoading(false);
    }
  }

  const currentRange = useRef("");
  useEffect(() => {
    currentRange.current = `${rangeStart}|${rangeEnd}`;
    void load();
    // Reloads when the chosen days change (also at midnight, when "today" moves on).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeStart, rangeEnd]);

  // The hospital's name and logo for the printed report.
  useEffect(() => {
    fetch("/api/hospital-settings")
      .then(async (res) => {
        if (res.ok) setHospitalSettings((await res.json()).settings);
      })
      .catch(() => undefined);
  }, []);

  async function handlePrint(r: ResultReceipt) {
    printLabReport(r, hospitalSettings);
    if (r.printedAt) return;
    setPrintingId(r.id);
    try {
      const res = await fetch(`/api/diagnostics/${r.id}/print`, { method: "PATCH" });
      if (res.ok) {
        const data = await res.json();
        setReceipts((list) => list.map((item) => (item.id === r.id ? { ...item, printedAt: data.receipt.printedAt } : item)));
      }
    } catch {
      /* non-critical: the printed marker is best-effort */
    } finally {
      setPrintingId(null);
    }
  }

  // Checks every 15s whether any result changed and only then reloads the list; pauses while the tab is hidden.
  useResultsPolling(() => load(true));

  // machineResultId: a result chosen on the CBC machine page, to fill in straight away.
  async function openEntryModal(receiptId: number, machineResultId?: number) {
    setOpeningId(receiptId);
    try {
      const res = await fetch(`/api/diagnostics/${receiptId}/results`);
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to open this receipt.");
        return;
      }
      const receipt = data as EntryReceipt;
      const draft: Record<number, Draft> = {};
      receipt.items.forEach((item) => {
        const values: Record<number, string> = {};
        item.values.forEach((v) => { if (v.parameterId !== null && v.value) values[v.parameterId] = v.value; });
        draft[item.id] = { values, result: item.result ?? "", remarks: item.remarks ?? item.defaultRemarks ?? "" };
      });
      if (machineResultId) {
        const machineRes = await fetch(`/api/lab-machine/results/${machineResultId}`);
        const machineData = await machineRes.json();
        // The first blood count still without a result, or else the first one.
        const counts = receipt.items.filter((item) => isBloodCount(item.template));
        const test = counts.find((item) => !item.done) ?? counts[0];
        if (!machineRes.ok) toast.error(machineData.error ?? "Unable to load the CBC machine's result.");
        else if (!test) toast.error(NO_CBC_TEMPLATE);
        else draft[test.id] = filledDraft(draft[test.id], test, machineData.result);
      }
      setDraftResults(draft);
      setEntryReceipt(receipt);
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setOpeningId(null);
    }
  }

  // Opened from the CBC machine page: ?receipt=..&machineResult=..
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const receiptId = Number(params.get("receipt"));
    const machineResultId = Number(params.get("machineResult"));
    if (!receiptId || !machineResultId) return;
    // Taken off the address, so a reload does not fill the form again.
    window.history.replaceState(null, "", window.location.pathname);
    void openEntryModal(receiptId, machineResultId);
    // Once, when the page opens.
  }, []);

  function pickMachineResult(item: EntryItem, result: MachineResult) {
    setDraftResults((prev) => ({ ...prev, [item.id]: filledDraft(prev[item.id], item, result) }));
    setPickingFor(null);
  }

  function setValue(itemId: number, rowId: number, value: string) {
    setDraftResults((prev) => ({ ...prev, [itemId]: { ...prev[itemId], values: { ...prev[itemId].values, [rowId]: value } } }));
  }

  async function submitResults() {
    if (!entryReceipt) return;
    let badNumber: string | null = null;
    const results = entryReceipt.items
      .map((item) => {
        const draft = draftResults[item.id];
        if (!draft) return null;
        const values = Object.entries(draft.values)
          .filter(([, value]) => value.trim() !== "")
          .map(([parameterId, value]) => ({ parameterId: Number(parameterId), value }));
        const hasTemplate = item.template.some((row) => row.kind !== "HEADING");
        // A number field never silently loses what was typed (e.g. "2-3" for pus cells): say which row is wrong.
        for (const v of values) {
          const row = item.template.find((r) => r.id === v.parameterId);
          if (row?.kind === "NUMERIC" && !Number.isFinite(Number(v.value))) {
            badNumber ??= `"${row.name}" in ${item.name} must be a number (e.g. 3). It cannot hold a range like "2-3" or words.`;
          }
        }
        if (hasTemplate ? values.length === 0 : !draft.result.trim()) return null;
        return { itemId: item.id, values, result: draft.result, remarks: draft.remarks, machineResultId: draft.machine?.id };
      })
      .filter((entry) => entry !== null);

    if (badNumber) {
      toast.error(badNumber);
      return;
    }
    if (results.length === 0) {
      toast.error("Enter a result for at least one test before saving.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/diagnostics/${entryReceipt.receiptId}/results`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ results }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to save test results.");
        return;
      }
      toast.success(`${data.updatedTests.join(", ")} saved for ${entryReceipt.patient.name} (${entryReceipt.patient.mrNumber || "walk-in"}).`);
      // What the tests used came off the lab stock; say what is running out.
      if (data.stockWarnings?.length) toast.warning(`Lab stock is low. ${data.stockWarnings.join("; ")}.`);
      setEntryReceipt(null);
      setDraftResults({});
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setSaving(false);
    }
  }

  const filtered = receipts.filter((r) => {
    const created = clinicDateOf(r.createdAt);
    if (created < rangeStart || created > rangeEnd) return false;
    if (statusFilter !== "ALL" && r.resultStatus !== statusFilter) return false;
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      r.receiptNumber.toLowerCase().includes(q) ||
      r.patient.name.toLowerCase().includes(q) ||
      r.patient.mrNumber.toLowerCase().includes(q) ||
      r.items.some((item) => item.name.toLowerCase().includes(q))
    );
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const firstRecord = filtered.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRecord = Math.min(page * pageSize, filtered.length);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Box>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">
            Enter Laboratory Results
          </Heading>
        </Box>
        <HStack gap="2" flexWrap="wrap">
          <ResultsRefreshSelect />
          <RefreshButton onRefresh={() => load()} />
        </HStack>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Box p="5" borderBottom="1px solid #edf2f0">
            <Flex justify="space-between" align="center" direction={{ base: "column", lg: "row" }} gap="4">
              <HStack gap="3">
                <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
                  <FontAwesomeIcon icon={faVial} />
                </Flex>
                <Box>
                  <Heading size="sm">Laboratory Receipts</Heading>
                </Box>
              </HStack>

              <HStack gap="3" flexWrap="nowwrap">
                <NativeSelect.Root size="sm" width="150px">
                  <NativeSelect.Field
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="PENDING">Pending</option>
                    <option value="DONE">Done</option>
                    <option value="ALL">All statuses</option>
                  </NativeSelect.Field>
                </NativeSelect.Root>
                <Input
                  placeholder="Search receipt #, patient, test..."
                  value={searchFilter}
                  onChange={(event) => {
                    setSearchFilter(event.target.value);
                    setPage(1);
                  }}
                  maxW="260px"
                  size="sm"
                  borderRadius="8px"
                />
                {/* The receipts the table shows, with its days, status and search. */}
                <TablePdfButton
                  build={() => ({
                    title: "Laboratory receipts",
                    landscape: true,
                    filter: pdfFilter([pdfDates(rangeStart, rangeEnd), statusFilter !== "ALL" && `Status: ${statusFilter === "DONE" ? "Done" : "Pending"}`, searchFilter.trim() && `Search: "${searchFilter.trim()}"`]),
                    summary: [
                      { label: "Receipts", value: String(filtered.length) },
                      { label: "Results pending", value: String(filtered.filter((r) => r.resultStatus !== "DONE").length) },
                    ],
                    sections: [{
                      columns: [pdfCol("Date / time"), pdfCol("Receipt #"), pdfCol("Module"), pdfCol("Patient"), pdfCol("MR #"), pdfCol("Doctor"), pdfCol("Tests"), pdfCol("Result")],
                      rows: filtered.map((r) => [
                        `${formatDate(r.createdAt)} ${formatTime(r.createdAt)}`,
                        r.receiptNumber,
                        `${r.module} #${r.moduleToken}`,
                        r.patient.name,
                        r.patient.mrNumber,
                        r.doctor.name,
                        r.items.map((i) => i.name).join(", "),
                        r.resultStatus === "DONE" ? "Done" : `${r.items.filter((i) => i.done).length} of ${r.items.length} done`,
                      ]),
                    }],
                  })}
                />
              </HStack>
            </Flex>

            <Flex justify="flex-end" mt="4">
              <VStack gap="2" align="flex-end">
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
value={rangeStart}
                      onChange={(event) => {
                        setCustomStart(event.target.value);
                        setPage(1);
                      }}
                      w="150px"
                    />
                    <Text fontSize="sm" color="#77908b">to</Text>
                    <DateInput
                      size="sm"
value={rangeEnd}
                      onChange={(event) => {
                        setCustomEnd(event.target.value);
                        setPage(1);
                      }}
                      w="150px"
                    />
                  </HStack>
                )}
              </VStack>
            </Flex>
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
                  <Table.ColumnHeader>Date</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {loading ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
                      <Text py="8" textAlign="center" color="#77908b">Loading receipts...</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : filtered.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
                      <Text py="8" textAlign="center" color="#77908b">No receipts match this filter.</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visible.map((r) => (
                    <Table.Row key={r.id} _hover={{ bg: "#f9fbfa" }}>
                      <Table.Cell fontWeight="800" color="#126b68">
                        {r.receiptNumber}
                        {r.admissionNumber && (
                          <Badge display="block" w="fit-content" mt="1" colorPalette="blue" borderRadius="full" fontSize="10px" title={r.roomLabel ?? undefined}>In-patient {r.admissionNumber}</Badge>
                        )}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">#{r.moduleToken}</Badge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text fontWeight="700" fontSize="sm">{r.patient.name}</Text>
                        <Text fontSize="xs" color="#77908b">{r.patient.mrNumber ? `MR: ${r.patient.mrNumber}` : "Walk-in (no MR)"}</Text>
                      </Table.Cell>
                      <Table.Cell fontSize="xs" color="#556e68" maxW="220px">
                        {r.items.map((item) => item.name).join(", ")}
                      </Table.Cell>
                      <Table.Cell>
                        <Badge colorPalette={r.resultStatus === "DONE" ? "green" : "orange"} borderRadius="full">
                          {r.resultStatus === "DONE" ? "Done" : r.items.some((i) => i.done) ? `${r.items.filter((i) => i.done).length} of ${r.items.length} done` : "Pending"}
                        </Badge>
                        {r.printedAt && <Badge colorPalette="blue" borderRadius="full" ml="1">Printed</Badge>}
                      </Table.Cell>
                      <Table.Cell fontSize="xs">{new Date(r.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack justify="flex-end" gap="2">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" disabled={!r.items.some((i) => i.done)} onClick={() => setViewReceipt(r)}>
                            <FontAwesomeIcon icon={faEye} />
                            &nbsp; View
                          </Button>
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" loading={printingId === r.id} disabled={r.resultStatus !== "DONE"} title={r.resultStatus !== "DONE" ? "Enter all results first." : undefined} onClick={() => void handlePrint(r)}>
                            <FontAwesomeIcon icon={faPrint} />
                            &nbsp; Print
                          </Button>
                          <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={openingId === r.id} onClick={() => void openEntryModal(r.id)}>
                            <FontAwesomeIcon icon={faPenToSquare} />
                            &nbsp; {r.resultStatus === "DONE" ? "Edit Results" : "Enter Results"}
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
      </Box>

      {viewReceipt && <LabResultsModal receipt={viewReceipt} printing={printingId === viewReceipt.id} onPrint={() => void handlePrint(viewReceipt)} onClose={() => setViewReceipt(null)} />}

      {/* Result Entry Modal */}
      {entryReceipt && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="860px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="28px" py="18px" bg="#123d3b" color="white">
              <HStack gap="3">
                <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
                  <FontAwesomeIcon icon={faClipboardCheck} />
                </Flex>
                <Box>
                  <Heading size="sm">Enter Test Results</Heading>
                  <Text fontSize="xs" color="#a8c5bd">
                    {[
                      entryReceipt.receiptNumber,
                      `${entryReceipt.patient.name} (${entryReceipt.patient.mrNumber || "walk-in"})`,
                      entryReceipt.patient.gender,
                      `Referred by ${entryReceipt.doctor.name}`,
                    ].filter(Boolean).join(" · ")}
                  </Text>
                </Box>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={() => setEntryReceipt(null)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px" maxH="68vh" overflowY="auto">
              <Text fontSize="xs" color="#77908b" mb="4">
                Fill in the results you have. Empty rows are left out of the report, and you can come back to finish the rest later.
              </Text>
              <VStack align="stretch" gap="7">
                {entryReceipt.items.map((item) => {
                  const draft = draftResults[item.id] ?? { values: {}, result: "", remarks: "" };
                  const hasTemplate = item.template.some((row) => row.kind !== "HEADING");
                  return (
                    <Box key={item.id}>
                      <HStack justify="space-between" mb="2">
                        <Text fontWeight="800" color="#123d3b">{item.name}</Text>
                        <HStack gap="2">
                          {isBloodCount(item.template) && (
                            <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => setPickingFor(item)}>
                              <FontAwesomeIcon icon={faMicroscope} />
                              &nbsp; {draft.machine ? "Choose another machine result" : "Fill from CBC machine"}
                            </Button>
                          )}
                          <Badge colorPalette={item.done ? "green" : "orange"} borderRadius="full">
                            {item.done ? "Result saved" : "Pending"}
                          </Badge>
                        </HStack>
                      </HStack>
                      {draft.machine && (
                        <Box bg="#f3f9e4" border="1px solid #dce9b4" borderRadius="10px" px="3" py="2" mb="2" fontSize="xs" color="#3d5230">
                          <Text fontWeight="700">Filled from the CBC machine: {draft.machine.label}. Check it is this patient&apos;s sample, then save.</Text>
                          {draft.machine.empty.length > 0 && <Text mt="1">Not in the machine&apos;s result: {draft.machine.empty.join(", ")}. Type these yourself or leave them empty.</Text>}
                          {draft.machine.notes.map((note) => <Text key={note} mt="1" color="#a34258" fontWeight="600">{note}</Text>)}
                        </Box>
                      )}

                      {hasTemplate ? (
                        <Box border="1px solid #e1e9e6" borderRadius="10px" overflow="hidden">
                          <Table.Root size="sm">
                            <Table.Header>
                              <Table.Row bg="#fafcfb">
                                <Table.ColumnHeader>Test</Table.ColumnHeader>
                                <Table.ColumnHeader w="170px">Result</Table.ColumnHeader>
                                <Table.ColumnHeader>Units</Table.ColumnHeader>
                                <Table.ColumnHeader>Reference Range</Table.ColumnHeader>
                              </Table.Row>
                            </Table.Header>
                            <Table.Body>
                              {item.template.map((row) => {
                                if (row.kind === "HEADING") {
                                  return (
                                    <Table.Row key={row.id} bg="#f3f7f6">
                                      <Table.Cell colSpan={4} fontWeight="800" fontSize="xs" color="#126b68" textDecoration="underline">
                                        {row.name}
                                      </Table.Cell>
                                    </Table.Row>
                                  );
                                }
                                const value = draft.values[row.id] ?? "";
                                const alt = row.kind === "NUMERIC" && row.altFactor && value.trim() !== "" && Number.isFinite(Number(value))
                                  ? Number((Number(value) * Number(row.altFactor)).toFixed(3))
                                  : null;
                                return (
                                  <Table.Row key={row.id}>
                                    <Table.Cell fontSize="sm" fontWeight="600">{row.name}</Table.Cell>
                                    <Table.Cell>
                                      {row.kind === "QUALITATIVE" ? (
                                        <NativeSelect.Root size="sm">
                                          <NativeSelect.Field value={value} onChange={(event) => setValue(item.id, row.id, event.target.value)}>
                                            <option value="">-</option>
                                            <option value="NEGATIVE">Negative (-Ve)</option>
                                            <option value="POSITIVE">Positive (+Ve)</option>
                                          </NativeSelect.Field>
                                        </NativeSelect.Root>
                                      ) : (
                                        <Input
                                          size="sm"
                                          type="text"
                                          inputMode={row.kind === "NUMERIC" ? "decimal" : undefined}
                                          value={value}
                                          onChange={(event) => setValue(item.id, row.id, event.target.value)}
                                        />
                                      )}
                                    </Table.Cell>
                                    <Table.Cell fontSize="xs" color="#556e68">
                                      {row.unit ?? ""}
                                      {alt !== null && row.altUnit ? `  |  ${alt} ${row.altUnit}` : ""}
                                    </Table.Cell>
                                    <Table.Cell fontSize="xs" color="#556e68">{row.referenceText ?? ""}</Table.Cell>
                                  </Table.Row>
                                );
                              })}
                            </Table.Body>
                          </Table.Root>
                        </Box>
                      ) : (
                        <Textarea
                          placeholder={`Result for ${item.name}...`}
                          value={draft.result}
                          onChange={(event) =>
                            setDraftResults((prev) => ({ ...prev, [item.id]: { ...prev[item.id], result: event.target.value } }))
                          }
                          rows={3}
                        />
                      )}

                      <Input
                        mt="2"
                        size="sm"
                        placeholder="Remarks (optional)"
                        value={draft.remarks}
                        onChange={(event) =>
                          setDraftResults((prev) => ({ ...prev, [item.id]: { ...prev[item.id], remarks: event.target.value } }))
                        }
                      />
                    </Box>
                  );
                })}
              </VStack>
            </Box>
            <Flex justify="flex-end" gap="3" px="28px" py="16px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
              <Button variant="outline" borderColor="#c8dad5" onClick={() => setEntryReceipt(null)}>
                Cancel
              </Button>
              <Button bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} loading={saving} onClick={submitResults}>
                <FontAwesomeIcon icon={faClipboardCheck} />
                &nbsp; Save Results
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {entryReceipt && pickingFor && (
        <MachineResultPicker
          patient={`${entryReceipt.patient.name} (${entryReceipt.receiptNumber})`}
          onPick={(result) => pickMachineResult(pickingFor, result)}
          onClose={() => setPickingFor(null)}
        />
      )}
    </Box>
  );
}
