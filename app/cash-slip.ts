import { toast } from "react-toastify";

// The 80mm thermal slip printed for cash that changes hands at a counter: a doctor payout and the end-of-duty
// handover (front desk: app/doctor-payout, medical store: app/medical-store/day-closing).

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

// 80mm thermal slip in a pop-up, like the other receipts.
export function printSlip(title: string, clinicName: string, rows: [string, string][], footer: string[]) {
  const printWindow = window.open("", "payout-slip", "width=420,height=700");
  if (!printWindow) {
    toast.error("Allow pop-ups to print the slip.");
    return;
  }
  printWindow.addEventListener("load", () => {
    printWindow.focus();
    printWindow.print();
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  }, { once: true });
  printWindow.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
    body { font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.35; padding: 4mm; }
    .center { text-align: center; } .clinic { font-weight: 800; font-size: 12pt; } .title { font-weight: 700; margin: 2mm 0; letter-spacing: 0.04em; }
    .row { display: flex; justify-content: space-between; gap: 4mm; padding: 0.6mm 0; } .row b { text-align: right; }
    .rule { border-top: 1px dashed #000; margin: 2.5mm 0; } .sign { margin-top: 9mm; border-top: 1px solid #000; padding-top: 1mm; font-size: 9pt; }
  </style></head><body>
    <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
    <div class="center title">${escapeHtml(title.toUpperCase())}</div>
    <div class="rule"></div>
    ${rows.map(([label, value]) => `<div class="row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join("")}
    <div class="rule"></div>
    ${footer.map((line) => `<div class="sign">${escapeHtml(line)}</div>`).join("")}
  </body></html>`);
  printWindow.document.close();
}
