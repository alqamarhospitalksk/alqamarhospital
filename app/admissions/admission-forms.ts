import { faPhone } from "@fortawesome/free-solid-svg-icons";
import { clinicDateOf, clinicNow } from "../../lib/clinic-date";
import { formatDate } from "../../lib/format-date";
import { escapeHtml } from "./shared";

// The ward's paper forms ("Admission form" on the admission profile), laid out like the hospital's own printed
// stationery on A4. What the system knows (patient, stay, operation, hospital details) is filled in; everything
// the ward writes by hand (medicines, readings, notes, signatures) stays an empty line or box. Plain HTML,
// kept apart from the page so it can be built anywhere.

export type AdmissionFormKind = "TREATMENT_CHART" | "DIAGNOSTIC" | "PERMISSION" | "TREATMENT" | "DISCHARGE";

export const admissionForms: { kind: AdmissionFormKind; label: string }[] = [
  { kind: "TREATMENT_CHART", label: "Treatment chart form" },
  { kind: "DIAGNOSTIC", label: "Diagnostic form" },
  { kind: "PERMISSION", label: "Permission form" },
  { kind: "TREATMENT", label: "Treatment form" },
  { kind: "DISCHARGE", label: "Discharge form" },
];

export type FormHospital = {
  name: string;
  nameUrdu?: string | null;
  address?: string | null;
  addressUrdu?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  logoDataUrl?: string | null;
};

type FormOperation = { id: number; status: string; procedureName: string | null; procedureAt: string | null; doctorName: string };

export type FormAdmission = {
  admissionNumber: string;
  category: string;
  admittedAt: string;
  dischargedAt: string | null;
  diagnosis: string | null;
  attendantName: string | null;
  roomLabel: string;
  patient: { name: string; mrNumber: string; fatherName: string; gender: string; dateOfBirth: string | null; address: string | null; city: string | null };
  operations: FormOperation[];
};

const wardNames: Record<string, string> = { MEDICAL: "Medical", SURGICAL: "Surgical", CRITICAL: "Critical care", NICU: "NICU" };

/** Operations that go on the forms: the cancelled ones never happened. */
export const formOperations = <T extends { status: string }>(operations: T[]) => operations.filter((o) => o.status !== "CANCELLED");

// Age on the day of printing; for a discharged patient, on the day they left, so a reprint shows the same age.
function ageOf(dateOfBirth: string | null, dischargedAt: string | null) {
  if (!dateOfBirth) return "";
  const [by, bm, bd] = dateOfBirth.slice(0, 10).split("-").map(Number);
  const [y, m, d] = clinicDateOf(dischargedAt ?? clinicNow()).split("-").map(Number);
  const months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  if (!Number.isFinite(months)) return "";
  if (months >= 12) return `${Math.floor(months / 12)} Yrs`;
  if (months >= 1) return `${months} Mos`;
  return `${Math.max(0, Math.round((Date.UTC(y, m - 1, d) - Date.UTC(by, bm - 1, bd)) / 86_400_000))} Days`;
}

const css = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { background: #fff; display: flex; flex-direction: column; overflow: hidden; }
  .sheet.portrait { width: 210mm; height: 296mm; padding: 11mm 13mm; }
  .sheet.landscape { width: 297mm; height: 209mm; padding: 10mm 12mm; }
  .sheet + .sheet { break-before: page; }
  .blue { color: #2b4590; --ink: #2b4590; }
  .grey { color: #33373b; --ink: #33373b; }
  .urdu { font-family: "Form Urdu", "Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", serif; direction: rtl; }

  /* A label with a line after it. A long value wraps instead of being cut off. */
  .line { display: flex; align-items: flex-end; gap: 4mm; }
  .field { display: flex; align-items: flex-end; align-items: last baseline; min-width: 0; font-weight: 700; }
  .field > span { white-space: nowrap; flex: none; }
  .field > b { flex: 1; min-width: 0; border-bottom: 1px solid var(--ink); padding: 0 1.5mm 0.4mm; color: #111; font-weight: 600; overflow-wrap: anywhere; }
  .dotted .field > b, .dots { border-bottom: 1.5px dotted var(--ink); }

  .contact { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 0.5mm 3mm; font-weight: 700; }
  .contact span { display: inline-flex; align-items: center; gap: 1mm; }
  .contact svg { width: 4mm; height: 4mm; padding: 0.6mm; border-radius: 0.6mm; background: var(--ink); fill: #fff; flex: none; }

  .who { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1mm 3mm; font-size: 8.5pt; padding-bottom: 2.5mm; }
  .who b { color: #111; }
  .grid { flex: 1; min-height: 0; }
  .grid table { width: 100%; height: 100%; border-collapse: collapse; table-layout: fixed; }
  .grid th, .grid td { border: 1px solid var(--ink); }
  .grid th { height: 9mm; font-size: 12pt; }

  .chart h1 { font-size: 25pt; text-align: center; text-transform: uppercase; letter-spacing: 0.01em; line-height: 1.1; }
  .chart .contact { font-size: 10.5pt; margin: 1mm 0 2mm; }
  .chart h2 { font-size: 23pt; text-align: center; text-transform: uppercase; font-weight: 700; line-height: 1.15; }
  .chart h3 { align-self: center; border: 1.5px solid var(--ink); font-size: 17pt; font-weight: 700; padding: 1mm 4mm; margin: 1.5mm 0 6mm; }
  .chart .line { font-size: 10.5pt; gap: 2mm; margin-bottom: 5mm; }

  .consent h1 { font-size: 27pt; text-align: center; text-transform: uppercase; line-height: 1.15; }
  .double { border-top: 1.5px solid var(--ink); border-bottom: 1.5px solid var(--ink); height: 1.4mm; margin: 1.5mm 0; flex: none; }
  .consent h2 { font-size: 21pt; font-weight: 700; text-align: center; line-height: 2; }
  .consent .urdu .field, .consent .urdu.line { font-size: 13pt; line-height: 1.9; font-weight: 400; }
  .consent .urdu .field > b { font-family: Arial, Helvetica, "Form Urdu", sans-serif; font-size: 11pt; line-height: 1.4; text-align: center; margin: 0 1.5mm; }
  .consent p { font-size: 11.5pt; line-height: 2.15; text-align: justify; margin: 2mm 0; }
  .consent .bar { background: #2b4590; color: #fff; font-size: 25pt; font-weight: 700; text-align: center; padding: 2mm 0; margin: 4mm 0 5mm; }
  .consent .notes .line { font-size: 12pt; margin-bottom: 5mm; }
  .consent .sign { margin-top: auto; align-self: flex-end; width: 62mm; font-size: 12.5pt; font-weight: 700; line-height: 1.4; }

  .halves { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 16mm; }
  .halves > div { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
  .home { flex: 1; min-height: 0; border: 5px double var(--ink); outline: 1px solid var(--ink); outline-offset: 1px; padding: 3mm 5mm; display: flex; flex-direction: column; }
  .home header { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; }
  .home header strong { font-size: 12.5pt; text-decoration: underline; }
  .home header .urdu { font-size: 10pt; line-height: 1.8; }
  .rules { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .rules i { flex: 1; border-bottom: 1px solid var(--ink); }
  .home footer { text-align: right; font-size: 12.5pt; font-weight: 700; text-decoration: underline; padding-top: 5mm; }
  .advice { font-size: 11pt; line-height: 2; padding: 2mm 12mm 0 0; }
  .card .head { display: flex; align-items: center; gap: 3mm; }
  .card .head img { width: 19mm; height: 19mm; object-fit: contain; flex: none; }
  .card .head > div { flex: 1; min-width: 0; }
  .card h1 { font-size: 15.5pt; text-transform: uppercase; line-height: 1.15; }
  .card .contact { font-size: 8.5pt; justify-content: flex-start; margin-top: 1mm; }
  .card .mrn { align-self: flex-end; width: 52mm; font-size: 10pt; margin-top: 4mm; }
  .card h2 { align-self: center; border: 1.5px solid var(--ink); border-bottom-width: 3px; border-radius: 6mm; font-size: 15pt; font-weight: 400; padding: 1mm 4mm; margin: 4mm 0 2mm; }
  .card .fields { flex: 1; display: flex; flex-direction: column; justify-content: space-evenly; font-size: 11pt; min-height: 0; }
  .card .line { gap: 2mm; }
  .notes-page { font-size: 11pt; font-weight: 700; }
  .notes-page h2 { font-size: 14pt; text-decoration: underline; text-align: center; margin-bottom: 4mm; }
  .notes-page .block { display: flex; flex-direction: column; }
  .notes-page .dots { flex: 1; display: flex; align-items: flex-end; min-height: 0; }

  @media screen {
    html { background: #dfe6e3; }
    body { width: max-content; min-width: 100%; padding: 16px; display: flex; flex-direction: column; align-items: center; gap: 16px; }
    .sheet { box-shadow: 0 2px 14px rgba(14, 36, 32, 0.18); flex: none; }
  }
`;

// An empty value still holds an (invisible) character, so its line sits level with the filled ones beside it.
const field = (label: string, value: string | null | undefined, style = "flex:1") =>
  `<div class="field" style="${style}"><span>${escapeHtml(label)}</span><b dir="auto">${escapeHtml(value ?? "") || "&#8203;"}</b></div>`;

const grid = (columns: { label: string; width?: string }[], rows = 20) =>
  `<div class="grid"><table><colgroup>${columns.map((c) => `<col${c.width ? ` style="width:${c.width}"` : ""}>`).join("")}</colgroup>
    <thead><tr>${columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("")}</tr></thead>
    <tbody>${`<tr>${"<td></td>".repeat(columns.length)}</tr>`.repeat(rows)}</tbody></table></div>`;

const whatsappIcon = `<svg viewBox="0 0 448 512"><path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/></svg>`;
const phoneIcon = `<svg viewBox="0 0 ${faPhone.icon[0]} ${faPhone.icon[1]}"><path d="${String(faPhone.icon[4])}"/></svg>`;

function contact(hospital: FormHospital) {
  return `<div class="contact">
    ${hospital.address ? `<span>${escapeHtml(hospital.address)}</span>` : ""}
    ${hospital.whatsapp ? `<span>${whatsappIcon}${escapeHtml(hospital.whatsapp)}</span>` : ""}
    ${hospital.phone ? `<span>${phoneIcon}${escapeHtml(hospital.phone)}</span>` : ""}
  </div>`;
}

// The two sheets that are only a table have no heading on the hospital's stationery (they are the inside pages of
// a booklet). Printed on their own they need the patient's name, or a loose sheet could end up in the wrong file.
function whoLine(a: FormAdmission, hospital: FormHospital) {
  const items = [["Name", a.patient.name], ["MR #", a.patient.mrNumber], ["Admission No.", a.admissionNumber], ["Room No.", a.roomLabel]];
  return `<div class="who"><strong>${escapeHtml(hospital.name)}</strong>${items.map(([label, value]) => `<span>${label}: <b>${escapeHtml(value)}</b></span>`).join("")}</div>`;
}

function treatmentChart(a: FormAdmission, hospital: FormHospital) {
  const p = a.patient;
  return `<section class="sheet portrait blue chart">
    <h1>${escapeHtml(hospital.name)}</h1>
    ${contact(hospital)}
    <h2>${escapeHtml(wardNames[a.category] ?? a.category)} ward</h2>
    <h3>TREATMENT CHART</h3>
    <div class="line">${field("Name", p.name)}${field("Admission No.", a.admissionNumber, "flex:none;width:67mm")}${field("Age", ageOf(p.dateOfBirth, a.dischargedAt), "flex:none;width:24mm")}${field("Sex", p.gender, "flex:none;width:25mm")}</div>
    <div class="line">${field("Date", formatDate(a.admittedAt), "flex:none;width:33mm")}${field("Address", [p.address, p.city].filter((part) => part?.trim()).join(", "))}${field("Room No:", a.roomLabel, "flex:none;width:42mm")}</div>
    <div class="line">${field("Diagnose", a.diagnosis)}${field("Operation", operationNames(a))}</div>
    ${grid([{ label: "S. No.", width: "10.5%" }, { label: "Medicine" }, { label: "Timing", width: "17%" }, { label: "Investigation", width: "33%" }])}
  </section>`;
}

const operationNames = (a: FormAdmission) => formOperations(a.operations).map((o) => o.procedureName).filter(Boolean).join(", ");

function permissionForm(a: FormAdmission, hospital: FormHospital, operation: FormOperation | undefined) {
  const p = a.patient;
  const place = [hospital.nameUrdu || "القمر جنرل ہسپتال", hospital.addressUrdu].filter(Boolean).join(" ");
  return `<section class="sheet portrait blue consent">
    <h1>${escapeHtml(hospital.name)}</h1>
    <div class="double"></div>
    <h2 class="urdu">اجازت نامہ برائے آپریشن</h2>
    <div class="double"></div>
    <div class="line urdu">${field("میں", a.attendantName, "flex:1.2")}${field("ولد", "", "flex:1.2")}${field("عمر", "", "flex:0.6")}</div>
    <div class="line urdu">${field("اپنے مریض / خود", p.name, "flex:1.3")}${field("ولد / زوجہ / بنت", p.fatherName, "flex:1.3")}${field("عمر", ageOf(p.dateOfBirth, a.dischargedAt), "flex:0.6")}</div>
    <p class="urdu">آپریشن اپنی رضا مندی اور مرضی سے ${escapeHtml(place)} میں کروانا چاہتا / چاہتی ہوں۔ مجھ پر کسی قسم کا دباؤ یا زیادتی نہیں ہے۔ مجھے اس ہسپتال پر یہاں کے انتظامات پر اور یہاں کے عملے پر مکمل اعتماد ہے۔ میں اپنے مریض / خود کے ہر قسم آپریشن اور ہر قسم کے نشے کی اجازت دیتا ہوں اور اقرار کرتا / کرتی ہوں کہ آپریشن اور نشہ میں / میرے مریض کے بہتر مفاد میں نیک نیتی سے کیا جا رہا ہے۔ اگر دوران آپریشن میں / میرے مریض کے جسم کا کوئی حصہ عضو کم یا زیادہ کاٹنا علیحدہ کرنا پڑے تو اس کی بھی اجازت دیتا / دیتی ہوں اور یہ بھی اقرار کرتا ہوں / کرتی ہوں کہ آپریشن کے دوران، آپریشن کے بعد اور ہسپتال میں قیام کے دوران تمام ممکنہ اور غیر ممکنہ تکلیفوں / پیچیدگیوں سے باخبر ہوں / کیا گیا ہے اور کسی بھی ممکنہ تکلیف، پیچیدگی یا <bdi>Complication</bdi> کی صورت میں مریض مذکورہ نہ میں خود یا نہ ہمارا کوئی رشتہ داروں، وکیل وغیرہ کسی قسم کی شکایات زبانی یا تحریری یا کوئی قانونی چارہ گوئی کرونگا / کرینگی / کرینگے۔ مندرجہ بالا تحریر میں نے خود پڑھی اور سمجھی، مجھے پڑھوایا اور نیچے دستخط / نشان انگوٹھا ثبت کئے تا کہ سند رہے۔</p>
    <div class="line urdu">${field("دستخط / نشان انگوٹھا", "")}${field("نام", "")}${field("مورخہ", "", "flex:0.7")}</div>
    <div class="line urdu">${field("مریض کے ساتھ رشتہ", "")}${field("شناختی کارڈ نمبر", "")}</div>
    <div class="bar">OPERATION NOTES</div>
    <div class="notes">
      <div class="line">${field("Date", operation?.procedureAt ? formatDate(operation.procedureAt) : "", "flex:none;width:65mm")}</div>
      <div class="line">${field("Surgeon", operation?.doctorName, "flex:1.5")}${field("Asst", "", "flex:0.8")}${field("Anesthesia", "")}</div>
      <div class="line">${field("Incision", "", "flex:none;width:85mm")}</div>
      <div class="line"><strong>Findings / Procedure:</strong></div>
    </div>
    <div class="sign">Signature of<br>Doctor</div>
  </section>`;
}

function dischargeCard(a: FormAdmission, hospital: FormHospital, logoUrl: string) {
  const p = a.patient;
  const operated = formOperations(a.operations).map((o) => (o.procedureAt ? formatDate(o.procedureAt) : "")).filter(Boolean);
  const dots = (count: number) => `<div class="dots"></div>`.repeat(count);
  // A heading and its dotted lines; the space each block gets follows the number of lines it has.
  const block = (label: string, lines: number, labelOnLine: boolean, space = 0) =>
    `<div class="block" style="flex:${lines + (labelOnLine ? 0 : 1)};margin-bottom:${space}mm">${labelOnLine ? `<div class="dots">${label}</div>${dots(lines - 1)}` : `<div>${label}</div>${dots(lines)}`}</div>`;
  return `<section class="sheet landscape grey"><div class="halves">
      <div>
        <div class="home">
          <header><span></span><strong>HOME TREATMENT</strong><span class="urdu">گھر کیلئے علاج</span></header>
          <div class="rules">${"<i></i>".repeat(13)}</div>
          <footer>MEDICAL OFFICER</footer>
        </div>
        <div class="urdu advice">بوقت ضرورت / حسب ہدایت دوبارہ معائنے کیلئے تشریف لائیں۔<br>صبح / شام بروز<br>صحت و تندرستی اللہ کی نعمت ہے اسکی حفاظت کیجئے۔<br>نماز ادا کریں۔<br>قرآن پاک کی تلاوت کریں اور اس پر عمل کریں۔</div>
      </div>
      <div class="card dotted">
        <div class="head"><img src="${escapeHtml(logoUrl)}" alt=""><div><h1>${escapeHtml(hospital.name)}</h1>${contact(hospital)}</div></div>
        <div class="mrn">${field("MRN", p.mrNumber)}</div>
        <h2>DISCHARGE CARD</h2>
        <div class="fields">
          <div class="line">${field("Admission No.", a.admissionNumber, "flex:none;width:69mm")}${field("Ward", wardNames[a.category] ?? a.category)}${field("R/B", a.roomLabel, "flex:0.8")}</div>
          <div class="line">${field("Name", p.name)}</div>
          <div class="line">${field("F/H Name", p.fatherName)}</div>
          <div class="line">${field("Age", ageOf(p.dateOfBirth, a.dischargedAt))}${field("Sex", p.gender)}</div>
          <div class="line">${field("D.A.", formatDate(a.admittedAt))}${field("D.O.", operated.join(", "))}${field("D.D.", formatDate(a.dischargedAt))}</div>
          <div class="line">${field("Diagnosis", a.diagnosis)}</div>
          <div class="line">${field("Operation", operationNames(a))}</div>
          <div class="line">${field("Condition on Discharge", "")}</div>
          <div class="line">${field("", "")}</div>
        </div>
      </div>
    </div></section>
    <section class="sheet landscape grey notes-page"><div class="halves">
      <div>
        <h2>Complaints / Findings / Investigation</h2>
        ${block("COMPLAINTS:", 4, true, 8)}
        ${block("FINDINGS:", 3, true, 5)}
        <div>INVESTIGATION:</div>
        ${block("LAB:", 3, true)}
        ${block("X-Ray:", 3, true)}
      </div>
      <div>
        ${block("Histopathology:", 2, false, 9)}
        ${block("Operative Finding / Details:", 4, false, 9)}
        ${block("Treatment at Hospital:", 5, false)}
      </div>
    </div></section>`;
}

/**
 * The form as a complete page. `operationId` picks the operation the permission form's notes are about (the
 * latest one when not given). `fontUrl` is the Urdu font file and `logoFallback` the logo when none is uploaded.
 */
export function buildAdmissionForm(kind: AdmissionFormKind, a: FormAdmission, hospital: FormHospital, options: { fontUrl: string; logoFallback: string; operationId?: number }) {
  const operations = formOperations(a.operations);
  const operation = operations.find((o) => o.id === options.operationId) ?? operations.at(-1);
  const signed = { label: "Signature", width: "15%" };
  const body = {
    TREATMENT_CHART: () => treatmentChart(a, hospital),
    DIAGNOSTIC: () => `<section class="sheet portrait blue">${whoLine(a, hospital)}${grid([{ label: "Time" }, { label: "B.P" }, { label: "Pulse" }, { label: "Tem. Record", width: "16%" }, { label: "Drain" }, { label: "Date" }, signed])}</section>`,
    PERMISSION: () => permissionForm(a, hospital, operation),
    TREATMENT: () => `<section class="sheet portrait blue">${whoLine(a, hospital)}${grid([{ label: "Injection" }, { label: "Dose" }, { label: "IV / IM" }, { label: "Time" }, { label: "Date" }, signed])}</section>`,
    DISCHARGE: () => dischargeCard(a, hospital, hospital.logoDataUrl || options.logoFallback),
  }[kind]();
  const title = admissionForms.find((f) => f.kind === kind)?.label ?? "Form";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(`${title} ${a.admissionNumber}`)}</title><style>
    @font-face { font-family: "Form Urdu"; src: url("${options.fontUrl}") format("woff2"); }
    @page { size: A4 ${kind === "DISCHARGE" ? "landscape" : "portrait"}; margin: 0; }
    ${css}</style></head><body>${body}</body></html>`;
}
