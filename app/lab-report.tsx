"use client";

import { Badge, Box, Button, Flex, Heading, HStack, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClockRotateLeft, faPrint, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { qualitativeLabel } from "../lib/lab-results";
import { guardianLabel, guardianText } from "../lib/guardian";
import { formatTime, formatToday } from "../lib/format-date";

// The laboratory report of one receipt: on screen (LabResultsModal) and on paper (printLabReport). Shared by the
// front desk's Lab results page and the Lab's Upload tests page, so both show and print exactly the same thing.

type ResultValue = {
  id: number;
  kind: string;
  name: string;
  unit: string | null;
  altUnit: string | null;
  altValue: string | null;
  referenceText: string | null;
  value: string;
  flag: string | null;
};
export type ReportItem = {
  id: number;
  name: string;
  result: string | null;
  remarks: string | null;
  done: boolean;
  values: ResultValue[];
  resultUploadedAt: string | null;
  resultUploadedBy: string | null;
};

const displayValue = (v: ResultValue) => (v.kind === "QUALITATIVE" ? qualitativeLabel(v.value) : v.value);
export type HospitalSettings = { name: string; address?: string | null; phone?: string | null; logoDataUrl?: string | null };
export type ReportReceipt = {
  receiptNumber: string;
  module: string;
  moduleToken: number;
  resultStatus: "PENDING" | "DONE";
  patient: { name: string; mrNumber: string; gender: string; fatherName?: string; guardianRelation?: string };
  doctor: { name: string };
  items: ReportItem[];
};

// Prints the filled-in template(s) laid out like the clinic's old result form: patient block,
// then Test | Result | Units | Reference Range per test, section headings, and the remarks line.
export function printLabReport(r: ReportReceipt, hospitalSettings: HospitalSettings | null) {
  const escapeHtml = (value: string) =>
    value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
  const clinicName = hospitalSettings?.name || "Al Qamar General Hospital";
  // The report opens in a blank pop-up, so a file under public/ needs the full address to load there.
  const logoSrc = hospitalSettings?.logoDataUrl || `${window.location.origin}/images/logo.jpg`;
  const contactLine = [hospitalSettings?.address, hospitalSettings?.phone ? `Phone: ${hospitalSettings.phone}` : ""].filter(Boolean).join("  |  ");
  const stamp = `${formatToday()} ${formatTime()}`;

  const sections = r.items
    .map((item) => {
      const realValues = item.values.filter((v) => v.kind !== "HEADING");
      const hasAlt = realValues.some((v) => v.altValue);
      const altUnits = [...new Set(realValues.map((v) => v.altUnit).filter(Boolean))].join(" / ");
      let body: string;
      if (realValues.length > 0) {
        const rows = item.values
          .map((v) => {
            if (v.kind === "HEADING") return `<tr><td colspan="${hasAlt ? 5 : 4}" class="heading">${escapeHtml(v.name)}</td></tr>`;
            const abnormal = v.flag === "HIGH" || v.flag === "LOW" || v.flag === "ABNORMAL";
            const marker = v.flag === "HIGH" ? " (H)" : v.flag === "LOW" ? " (L)" : "";
            return `<tr>
              <td>${escapeHtml(v.name)}</td>
              <td class="result${abnormal ? " abn" : ""}">${escapeHtml(displayValue(v))}${marker}${abnormal ? " *" : ""}</td>
              <td>${escapeHtml(v.unit ?? "")}</td>
              ${hasAlt ? `<td>${escapeHtml(v.altValue ?? "")}</td>` : ""}
              <td>${escapeHtml(v.referenceText ?? "")}</td>
            </tr>`;
          })
          .join("");
        body = `<table><thead><tr><th>Test</th><th>Result</th><th>Units</th>${hasAlt ? `<th>${escapeHtml(altUnits)}</th>` : ""}<th>Reference Range</th></tr></thead><tbody>${rows}</tbody></table>`;
      } else if (item.result) {
        body = `<div class="free">${escapeHtml(item.result).replaceAll("\n", "<br>")}</div>`;
      } else {
        body = `<div class="free"><em>Pending</em></div>`;
      }
      const remarks = item.remarks ? `<div class="remarks"><strong>Remarks:</strong> ${escapeHtml(item.remarks)}</div>` : "";
      return `<div class="test"><div class="test-name">${escapeHtml(item.name)}</div>${body}${remarks}</div>`;
    })
    .join("");

  const printWindow = window.open("", "diagnostic-result-report", "width=900,height=800");
  if (!printWindow) {
    toast.error("Allow pop-ups to print the result report.");
    return;
  }
  printWindow.addEventListener("load", () => {
    printWindow.focus();
    printWindow.print();
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  }, { once: true });
  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(r.module)} Result Report ${escapeHtml(r.receiptNumber)}</title><style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    /* Keep the header colours when printing (browsers drop backgrounds by default). */
    html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Arial, sans-serif; font-size: 10.5pt; color: #000; margin: 0; }
    @media screen { body { padding: 8mm; } }
    /* Letterhead: logo on the left, name and title centred; the empty right cell keeps them centred on the page. */
    /* Same blue as the OPD doctor slip (#1f3a8a), so the hospital's printouts match. */
    .letterhead { display: grid; grid-template-columns: 26mm 1fr 26mm; align-items: center; gap: 4mm; padding-bottom: 3mm; border-bottom: 3px solid #1f3a8a; }
    .logo { width: 26mm; height: 26mm; object-fit: contain; }
    .head { text-align: center; }
    .clinic { font-size: 21pt; font-weight: 900; color: #1f3a8a; letter-spacing: 1.5px; line-height: 1.1; }
    .contact { font-size: 8.5pt; color: #475569; margin-top: 1.2mm; }
    .subtitle { display: inline-block; margin-top: 2.5mm; padding: 1.4mm 7mm; border-radius: 999px; background: #1f3a8a; color: #fff; font-size: 10.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; }
    .accent { height: 1.2mm; background: #93c5fd; margin-bottom: 4mm; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5mm 8mm; font-size: 10pt; padding: 3mm 4mm; border: 1px solid #c7d2fe; border-radius: 2mm; background: #f5f8ff; }
    .grid strong { color: #1f3a8a; }
    .rule { border-top: 1px solid #c7d2fe; margin: 4mm 0; }
    .test { margin-bottom: 7mm; page-break-inside: avoid; }
    .test-name { font-size: 12pt; font-weight: 800; text-align: center; text-decoration: underline; margin-bottom: 2mm; color: #1f3a8a; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 10pt; border-bottom: 1.5px solid #1f3a8a; padding: 1.5mm 2mm; background: #e8eefc; color: #1f3a8a; }
    td { padding: 1.4mm 2mm; vertical-align: top; }
    td.heading { font-weight: 700; text-decoration: underline; padding-top: 3mm; }
    /* Normal results print plain black; only out-of-range ones (H, L or abnormal) are red and bold. */
    td.result { color: #000; }
    td.abn { color: #dc2626; font-weight: 800; }
    .free em { color: #64748b; }
    .free { white-space: pre-wrap; padding: 2mm; }
    .remarks { margin-top: 3mm; font-size: 10pt; }
    .footer { text-align: center; font-size: 8pt; margin-top: 8mm; color: #444; }
  </style></head><body>
    <div class="letterhead">
      <img class="logo" src="${escapeHtml(logoSrc)}" alt="" onerror="this.style.visibility='hidden'">
      <div class="head">
        <div class="clinic">${escapeHtml(clinicName.toUpperCase())}</div>
        ${contactLine ? `<div class="contact">${escapeHtml(contactLine)}</div>` : ""}
        <div class="subtitle">Laboratory - Test Result</div>
      </div>
      <div></div>
    </div>
    <div class="accent"></div>
    <div class="grid">
      <span><strong>Name:</strong> ${escapeHtml(r.patient.name)}${r.patient.mrNumber ? ` (MR # ${escapeHtml(r.patient.mrNumber)})` : " (Walk-in)"}</span>
      ${r.patient.fatherName ? `<span><strong>${guardianLabel(r.patient)} Name:</strong> ${escapeHtml(r.patient.fatherName)}</span>` : ""}
      <span><strong>Date/Time:</strong> ${escapeHtml(stamp)}</span>
      <span><strong>Sex:</strong> ${escapeHtml(r.patient.gender || "-")}</span>
      <span><strong>Referred By:</strong> ${escapeHtml(r.doctor.name)}</span>
      <span><strong>Receipt #:</strong> ${escapeHtml(r.receiptNumber)}</span>
      <span><strong>Lab No:</strong> ${escapeHtml(String(r.moduleToken))}</span>
    </div>
    <div class="rule"></div>
    ${sections}
    <div class="footer">This report is computer-generated and requires no signature unless stated otherwise.</div>
  </body></html>`);
  printWindow.document.close();
}

export function LabResultsModal({ receipt, printing, onPrint, onClose }: { receipt: ReportReceipt; printing: boolean; onPrint: () => void; onClose: () => void }) {
  return (
    <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
      <Box bg="white" borderRadius="16px" w="full" maxW="900px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
        <Flex justify="space-between" align="center" px="28px" py="18px" bg="#123d3b" color="white">
          <HStack gap="3">
            <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
              <FontAwesomeIcon icon={faClockRotateLeft} />
            </Flex>
            <Box>
              <Heading size="sm">Test Results</Heading>
              <Text fontSize="xs" color="#a8c5bd">
                {receipt.receiptNumber} · {receipt.patient.name} ({receipt.patient.mrNumber || "walk-in"}){receipt.patient.fatherName ? ` · ${guardianText(receipt.patient)}` : ""}
              </Text>
            </Box>
          </HStack>
          <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" onClick={onClose}>
            <FontAwesomeIcon icon={faXmark} size="lg" />
          </Button>
        </Flex>
        <Box p="24px" maxH="65vh" overflowY="auto">
          {receipt.items.map((item) => {
            const realValues = item.values.filter((v) => v.kind !== "HEADING");
            return (
              <Box key={item.id} mb="4" pb="4" borderBottom="1px solid #edf2f0">
                <HStack justify="space-between" mb="2">
                  <Text fontWeight="800" color="#123d3b">
                    {item.name}
                  </Text>
                  <Badge colorPalette={item.done ? "green" : "orange"} borderRadius="full">
                    {item.done ? "Done" : "Pending"}
                  </Badge>
                </HStack>
                {realValues.length > 0 && (
                  <Box border="1px solid #e1e9e6" borderRadius="10px" overflow="hidden">
                    <Table.Root size="sm">
                      <Table.Header>
                        <Table.Row bg="#fafcfb">
                          <Table.ColumnHeader>Test</Table.ColumnHeader>
                          <Table.ColumnHeader>Result</Table.ColumnHeader>
                          <Table.ColumnHeader>Units</Table.ColumnHeader>
                          <Table.ColumnHeader>Reference Range</Table.ColumnHeader>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {item.values.map((v) =>
                          v.kind === "HEADING" ? (
                            <Table.Row key={v.id} bg="#f3f7f6">
                              <Table.Cell colSpan={4} fontWeight="800" fontSize="xs" color="#126b68" textDecoration="underline">
                                {v.name}
                              </Table.Cell>
                            </Table.Row>
                          ) : (
                            <Table.Row key={v.id}>
                              <Table.Cell fontSize="sm">{v.name}</Table.Cell>
                              <Table.Cell fontSize="sm" fontWeight="800" color={v.flag === "HIGH" || v.flag === "LOW" || v.flag === "ABNORMAL" ? "#b3261e" : "#17252b"}>
                                {displayValue(v)}
                                {v.flag === "HIGH" ? " (H)" : v.flag === "LOW" ? " (L)" : ""}
                                {(v.flag === "HIGH" || v.flag === "LOW" || v.flag === "ABNORMAL") && " *"}
                              </Table.Cell>
                              <Table.Cell fontSize="xs" color="#556e68">
                                {v.unit ?? ""}
                                {v.altValue && v.altUnit ? `  |  ${v.altValue} ${v.altUnit}` : ""}
                              </Table.Cell>
                              <Table.Cell fontSize="xs" color="#556e68">{v.referenceText ?? ""}</Table.Cell>
                            </Table.Row>
                          ),
                        )}
                      </Table.Body>
                    </Table.Root>
                  </Box>
                )}
                {realValues.length === 0 && item.result && (
                  <Text fontSize="sm" color="#334155" whiteSpace="pre-wrap">
                    {item.result}
                  </Text>
                )}
                {item.remarks && (
                  <Text fontSize="sm" color="#334155" mt="2">
                    <strong>Remarks:</strong> {item.remarks}
                  </Text>
                )}
                {!item.done && (
                  <Text fontSize="sm" color="#94a3b8" fontStyle="italic">
                    Awaiting result from the Lab.
                  </Text>
                )}
                {item.resultUploadedAt && (
                  <Text fontSize="10px" color="#94a3b8" mt="1">
                    Entered {new Date(item.resultUploadedAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}
                    {item.resultUploadedBy ? ` by ${item.resultUploadedBy}` : ""}
                  </Text>
                )}
              </Box>
            );
          })}
        </Box>
        <Flex justify="flex-end" gap="3" px="28px" py="16px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
          <Button variant="outline" borderColor="#c8dad5" onClick={onClose}>
            Close
          </Button>
          <Button
            bg="#11695e"
            color="white"
            _hover={{ bg: "#0d5850" }}
            disabled={receipt.resultStatus !== "DONE"}
            loading={printing}
            onClick={onPrint}
          >
            <FontAwesomeIcon icon={faPrint} />
            &nbsp; Print Report
          </Button>
        </Flex>
      </Box>
    </Flex>
  );
}
