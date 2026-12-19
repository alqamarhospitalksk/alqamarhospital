"use client";

import { useState } from "react";
import { Button } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFilePdf } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { buildListHtml, type ExportColumn, type ListReport } from "./list-pdf";
import { formatDate } from "../lib/format-date";

// "Download PDF" at a table's top right. It prints exactly the records the table holds on screen (with the
// page's own date range, search and other filters already applied; every page of the table, not just the one
// showing), on A4 with the hospital letterhead. The print window's "Save as PDF" makes the file.
//
//   <TablePdfButton build={() => ({ title: "OPD slips", filter: "12/12/2026", sections: [{ columns, rows }] })} />

export type { ListReport } from "./list-pdf";

// Builders for the pages: a text column, a right-aligned (number) column, and money as "1,234.5".
export const pdfCol = (label: string): ExportColumn => ({ label });
export const pdfNum = (label: string): ExportColumn => ({ label, align: "right" });
export const pdfMoney = (value: number | string | null | undefined) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString("en-PK", { maximumFractionDigits: 2 }) : String(value ?? "");
};

// "12/12/2026" or "01/12/2026 to 20/12/2026" for a page's date filter (yyyy-mm-dd values).
export function pdfDates(from: string, to: string) {
  if (!from && !to) return "";
  if (!to || from === to) return formatDate(from || to);
  return `${formatDate(from)} to ${formatDate(to)}`;
}

// The filter line on the PDF: the parts the page has set, e.g. ["12/12/2026", "Doctor: Dr X", 'Search: "ali"'].
export function pdfFilter(parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" · ");
}

let hospitalCache: { name: string; logo: string } | null = null;
async function hospital() {
  if (hospitalCache) return hospitalCache;
  try {
    const res = await fetch("/api/hospital-settings");
    const settings = res.ok ? (await res.json()).settings : null;
    hospitalCache = { name: settings?.name || "Al Qamar General Hospital", logo: settings?.logoDataUrl || "" };
    return hospitalCache;
  } catch {
    return { name: "Al Qamar General Hospital", logo: "" };
  }
}

// Prints in a hidden frame on this page, so no extra browser window opens.
async function printReport(report: ListReport) {
  const html = buildListHtml(report, await hospital());
  const frame = document.createElement("iframe");
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc) {
    frame.remove();
    throw new Error("no frame");
  }
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return frame.remove();
    win.addEventListener("afterprint", () => frame.remove(), { once: true });
    win.focus();
    win.print();
  };
  doc.open();
  doc.write(html);
  doc.close();
}

export function TablePdfButton({ build, disabled, label = "Download PDF" }: { build: () => ListReport; disabled?: boolean; label?: string }) {
  const [busy, setBusy] = useState(false);

  async function download() {
    const report = build();
    if (report.sections.every((s) => s.rows.length === 0)) {
      toast.info("The table has no records to download.");
      return;
    }
    setBusy(true);
    try {
      await printReport(report);
    } catch {
      toast.error("Unable to prepare the PDF.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" bg="white" loading={busy} disabled={disabled} onClick={() => void download()} title="Download the records in this table as a PDF">
      <FontAwesomeIcon icon={faFilePdf} />&nbsp;{label}
    </Button>
  );
}
