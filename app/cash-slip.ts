import { toast } from "react-toastify";

// The 80mm thermal slip printed for cash that changes hands at a counter: a doctor payout and the end-of-duty
// handover (front desk: app/doctor-payout, medical store: app/medical-store/day-closing), and its reprint.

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

const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};

export type HandoverSlipData = {
  id: number;
  operator: string;
  // Who receives (or received) it; management when left out, as at the front desk.
  handoverTo?: "STORE_ADMIN" | "MANAGEMENT";
  periodStart: string;
  closedAt: string;
  openingCash: number;
  cashCollected: number;
  cashRefunds: number;
  // Front desk.
  doctorPayouts?: number;
  // Medical store: at closing the two parts are known; a reprint has only the net (supplierCashPaid).
  supplierPaid?: number;
  supplierCashBack?: number;
  supplierCashPaid?: number;
  nonCashCollected: number;
  expectedCash: number;
  handedOver: number;
  keptCash: number;
  note: string | null;
  // Only on a reprint from the history: what management did with it.
  status?: string;
  receivedAt?: string | null;
  receivedAmount?: number | null;
  receivedNote?: string | null;
  receivedBy?: string | null;
};

// The end-of-duty cash handover slip, printed when the day is closed and again ("Print slip") from the closer's
// handover history if the first one is lost. A reprint is marked COPY and adds management's side: received, with
// any shortage, or cancelled.
export function printHandoverSlip(clinicName: string, counter: "FRONT_DESK" | "STORE", slip: HandoverSlipData, reprint = false) {
  const optional = (show: boolean, row: [string, string]) => (show ? [row] : []);
  const store = counter === "STORE";
  const receiver = slip.handoverTo === "STORE_ADMIN" ? "store admin" : "management";
  const supplierRows: [string, string][] = slip.supplierPaid !== undefined
    ? [["Paid to suppliers", pkr(slip.supplierPaid)], ...optional((slip.supplierCashBack ?? 0) > 0, ["Cash back from suppliers", pkr(slip.supplierCashBack ?? 0)])]
    : [["Paid to suppliers (net)", pkr(slip.supplierCashPaid ?? 0)]];
  const rows: [string, string][] = [
    [store ? "Medical store" : "Operator", slip.operator],
    ["From", stamp(slip.periodStart)],
    ["To", stamp(slip.closedAt)],
    ...optional(slip.openingCash > 0, ["Opening cash", pkr(slip.openingCash)]),
    ["Cash collected", pkr(slip.cashCollected)],
    ["Cash handed back", pkr(slip.cashRefunds)],
    ...(store ? supplierRows : ([["Paid to doctors", pkr(slip.doctorPayouts ?? 0)]] as [string, string][])),
    ["Cash in hand", pkr(slip.expectedCash)],
    // More was handed back or paid out than the drawer held; the closing is taken as 0 cash.
    ...optional(slip.expectedCash < -0.005, ["Drawer below zero by", pkr(-slip.expectedCash)]),
    ["Handed over", pkr(slip.handedOver)],
    ...optional(slip.keptCash > 0, ["Kept in drawer", pkr(slip.keptCash)]),
    ...optional(slip.nonCashCollected > 0, ["Card / bank (not cash)", pkr(slip.nonCashCollected)]),
    ...optional(Boolean(slip.note), ["Note", slip.note ?? ""]),
  ];
  if (reprint) {
    if (slip.status === "RECEIVED") {
      const received = slip.receivedAmount ?? 0;
      const short = Math.round((slip.handedOver - received) * 100) / 100;
      rows.push(
        ["Status", `Received by ${receiver}`],
        ["Received", pkr(received)],
        ...optional(short > 0.005, ["Short received", pkr(short)]),
        ...optional(Boolean(slip.receivedBy), ["Received by", slip.receivedBy ?? ""]),
        ...optional(Boolean(slip.receivedAt), ["Received at", slip.receivedAt ? stamp(slip.receivedAt) : ""]),
        ...optional(Boolean(slip.receivedNote), ["Receiver's note", slip.receivedNote ?? ""]),
      );
    } else if (slip.status === "CANCELLED") {
      rows.push(
        ["Status", "Cancelled, cash back in drawer"],
        ...optional(Boolean(slip.receivedBy), ["Cancelled by", slip.receivedBy ?? ""]),
        ...optional(Boolean(slip.receivedAt), ["Cancelled at", slip.receivedAt ? stamp(slip.receivedAt) : ""]),
        ...optional(Boolean(slip.receivedNote), ["Reason", slip.receivedNote ?? ""]),
      );
    } else {
      rows.push(["Status", `Waiting for ${receiver}`]);
    }
  }
  const title = `${store ? "Store cash handover" : "Cash handover"} #${slip.id}${reprint ? " (copy)" : ""}`;
  printSlip(title, clinicName, rows, [store ? "Store staff signature" : "Operator's signature", `Received by (${receiver})`]);
}
