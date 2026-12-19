import { clinicNow } from "../lib/clinic-date";
import { formatDate } from "../lib/format-date";

// The A4 page a table is downloaded on ("Download PDF" at a table's top right, app/table-pdf.tsx). Plain HTML,
// kept apart from the React component so it can be built anywhere.

export type ExportColumn = { label: string; align?: "right" };
export type ExportSection = { title?: string; columns: ExportColumn[]; rows: string[][]; totals?: string[]; note?: string };
export type ListReport = {
  title: string;
  // What the table on screen was showing: its dates, search and other filters, e.g. "12/12/2026 · Doctor: Dr X".
  filter?: string;
  summary?: { label: string; value: string }[];
  sections: ExportSection[];
  landscape?: boolean;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

export function buildListHtml(report: ListReport, clinic: { name: string; logo: string }) {
  const period = report.filter || `As shown on ${formatDate(clinicNow())}`;
  const count = report.sections.reduce((n, s) => n + s.rows.length, 0);
  const summary = report.summary ?? [];
  const css = [
    `@page{size:A4 ${report.landscape ? "landscape" : "portrait"};margin:12mm 10mm}`,
    "*{box-sizing:border-box;margin:0;padding:0}",
    "body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;color:#1a1a1a;background:white}",
    ".letterhead{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:2px solid #333;padding-bottom:10px;margin-bottom:12px}",
    ".id{display:flex;align-items:center;gap:12px}",
    ".id img{width:42px;height:42px;object-fit:contain;border-radius:8px}",
    ".id h1{font-size:17px;font-weight:800;color:#111}",
    ".id p{font-size:12px;color:#333;margin-top:2px;font-weight:700}",
    ".meta{text-align:right;font-size:10.5px;color:#333;line-height:1.6}",
    ".summary{display:flex;flex-wrap:wrap;gap:6px 18px;margin-bottom:12px;padding:8px 10px;background:#f5f5f5;border:1px solid #ddd;border-radius:6px}",
    ".summary div{font-size:10.5px;color:#444}.summary b{color:#111}",
    "h2{font-size:12.5px;font-weight:700;margin:14px 0 6px;color:#111}",
    "table{width:100%;border-collapse:collapse}",
    "thead{display:table-header-group}",
    "th{padding:5px 6px;text-align:left;font-size:9.5px;font-weight:700;color:#333;text-transform:uppercase;background:#f0f0f0;border-bottom:1px solid #ccc}",
    "td{padding:5px 6px;border-bottom:1px solid #e8e8e8;font-size:10.5px;vertical-align:top}",
    "tr{page-break-inside:avoid}",
    ".r{text-align:right;white-space:nowrap}",
    ".total td{border-top:2px solid #333;font-weight:800;background:#f5f5f5}",
    ".empty{padding:14px;text-align:center;color:#777;border:1px solid #eee}",
    ".note{font-size:10px;color:#a34258;margin-top:4px}",
    ".footer{margin-top:16px;font-size:9.5px;color:#999;text-align:center;border-top:1px solid #ddd;padding-top:8px}",
    "@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}",
  ].join("");
  const cell = (value: string, column?: ExportColumn) => `<td${column?.align === "right" ? " class='r'" : ""}>${escapeHtml(value)}</td>`;
  const sections = report.sections
    .map((section) => {
      const head = section.title ? `<h2>${escapeHtml(section.title)}</h2>` : "";
      if (section.rows.length === 0) return head + "<div class='empty'>No records.</div>";
      const header = "<thead><tr>" + section.columns.map((c) => `<th${c.align === "right" ? " class='r'" : ""}>${escapeHtml(c.label)}</th>`).join("") + "</tr></thead>";
      const body = section.rows.map((row) => "<tr>" + row.map((v, i) => cell(v, section.columns[i])).join("") + "</tr>").join("");
      const totals = section.totals ? "<tr class='total'>" + section.totals.map((v, i) => cell(v, section.columns[i])).join("") + "</tr>" : "";
      return head + "<table>" + header + "<tbody>" + body + totals + "</tbody></table>" + (section.note ? `<div class='note'>${escapeHtml(section.note)}</div>` : "");
    })
    .join("");
  const generated = clinicNow().toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true });
  const logo = clinic.logo ? `<img src="${escapeHtml(clinic.logo)}" alt="logo" />` : "";
  return [
    "<!DOCTYPE html><html lang='en'><head><meta charset='UTF-8'>",
    // The title is the file name the "Save as PDF" dialog suggests.
    `<title>${escapeHtml(`${report.title} ${formatDate(clinicNow()).replaceAll("/", "-")}`)}</title>`,
    `<style>${css}</style></head><body>`,
    `<div class='letterhead'><div class='id'>${logo}<div><h1>${escapeHtml(clinic.name)}</h1><p>${escapeHtml(report.title)}</p></div></div>`,
    `<div class='meta'><b>${escapeHtml(period)}</b><br>Generated: ${escapeHtml(generated)}<br>${count} record${count === 1 ? "" : "s"}</div></div>`,
    summary.length ? "<div class='summary'>" + summary.map((s) => `<div>${escapeHtml(s.label)}: <b>${escapeHtml(s.value)}</b></div>`).join("") + "</div>" : "",
    sections,
    `<div class='footer'>${escapeHtml(clinic.name)} · ${escapeHtml(report.title)} · ${escapeHtml(period)}</div>`,
    "</body></html>",
  ].join("");
}

