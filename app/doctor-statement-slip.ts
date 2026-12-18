import { toast } from "react-toastify";
import { formatDate } from "../lib/format-date";
import type { DoctorStatement } from "../lib/doctor-statement";

// The doctor's statement as an 80mm thermal slip. Used by the Doctors page ("View statement" > Print)
// and by both doctor-payout screens (management's Payouts and the front desk's Payout): with
// `payment` it is the payout slip, with the list of what the payment settles.

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const pkr = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const kindLabels: Record<string, string> = { OPD: "OPD", OT: "Operation", TEST: "Test", ADMISSION: "Ward" };

export type PayoutSlipPayment = { amount: number; balanceAfter: number; at: string; by: string };

export function printDoctorStatement(clinicName: string, statement: DoctorStatement, payment?: PayoutSlipPayment) {
  const printWindow = window.open("", "doctor-statement-slip", "width=420,height=760");
  if (!printWindow) {
    toast.error("Allow pop-ups to print the slip.");
    return;
  }
  printWindow.addEventListener("load", () => {
    printWindow.focus();
    printWindow.print();
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  }, { once: true });

  const row = (label: string, value: string, bold = false) => `<div class="row${bold ? " strong" : ""}"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
  const period = `${statement.from ? formatDate(statement.from) : "Beginning"} to ${formatDate(statement.to)}`;
  const title = payment ? "Doctor payment" : "Doctor statement";
  const lines = statement.rows.map((r) => `<div class="item"><div class="row"><span>${escapeHtml(formatDate(r.date))} · ${escapeHtml(kindLabels[r.kind] ?? r.kind)} ${escapeHtml(r.reference)}</span><b>${escapeHtml(r.doctorShare.toLocaleString("en-PK", { maximumFractionDigits: 2 }))}</b></div><div class="sub">${escapeHtml(r.patient)} · ${escapeHtml(r.detail)}${r.doctorShare !== r.amount ? ` · billed ${escapeHtml(r.amount.toLocaleString("en-PK", { maximumFractionDigits: 2 }))}` : ""}</div></div>`).join("");
  const payments = statement.payments.map((p) => row(`${formatDate(p.date)} paid`, `- ${pkr(p.amount)}`)).join("");

  printWindow.document.write(`<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
    @page { size: 80mm auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body { width: 80mm; margin: 0; padding: 0; background: #fff; color: #000; }
    body { font-family: Arial, sans-serif; font-size: 9.5pt; line-height: 1.3; padding: 4mm; }
    .center { text-align: center; } .clinic { font-weight: 800; font-size: 12pt; } .title { font-weight: 700; margin: 2mm 0; letter-spacing: 0.04em; }
    .row { display: flex; justify-content: space-between; gap: 3mm; padding: 0.5mm 0; } .row b { text-align: right; white-space: nowrap; }
    .strong { font-weight: 800; font-size: 10.5pt; }
    .item { padding: 0.8mm 0; border-bottom: 1px dotted #999; } .sub { font-size: 8pt; color: #333; }
    .head { font-weight: 800; margin-top: 2mm; text-transform: uppercase; font-size: 8.5pt; letter-spacing: 0.04em; }
    .rule { border-top: 1px dashed #000; margin: 2.5mm 0; } .sign { margin-top: 9mm; border-top: 1px solid #000; padding-top: 1mm; font-size: 9pt; }
  </style></head><body>
    <div class="center clinic">${escapeHtml(clinicName.toUpperCase())}</div>
    <div class="center title">${escapeHtml(title.toUpperCase())}</div>
    <div class="rule"></div>
    ${row("Doctor", statement.doctor.name)}
    ${payment ? row("Paid", pkr(payment.amount), true) + row("Balance left", pkr(payment.balanceAfter)) + row("Date / time", `${formatDate(payment.at)} ${new Date(payment.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`) + row("Paid by", payment.by) : ""}
    <div class="rule"></div>
    <div class="head">Statement · ${escapeHtml(period)}</div>
    ${lines || '<div class="sub">No earnings in this period.</div>'}
    <div class="rule"></div>
    ${row("Balance brought forward", pkr(statement.opening))}
    ${row("Earned in period", pkr(statement.earned))}
    ${payments}
    ${row(payment ? "Due before this payment" : "Balance due", pkr(statement.closing), true)}
    ${payment ? row("This payment", `- ${pkr(payment.amount)}`) + row("Balance left", pkr(payment.balanceAfter), true) : ""}
    <div class="rule"></div>
    ${payment ? '<div class="sign">Doctor\'s signature</div>' : ""}
  </body></html>`);
  printWindow.document.close();
}
