// Results sent by the laboratory's CBC (blood count) machine: reading its HL7 message, and matching its values to the
// rows of a test's template. No database and no server-only code here: the pages use it too.
//
// The machine is on a cable to the lab PC, where the connector (lab-machine/) receives its messages and passes them on
// to /api/lab-machine/ingest. Nothing becomes a patient's result by itself: the lab picks the machine result for a
// test, sees the filled-in form, and saves it (app/lab/upload).

export type MachineValue = { name: string; key: string | null; value: string; unit: string; range: string; flag: string };
export type ParsedMessage = {
  // RESULT = a patient's blood count, QC = the machine's own control run, UNREAD = kept, but not understood.
  kind: "RESULT" | "QC" | "UNREAD";
  sampleId: string | null;
  patientName: string | null;
  measuredAt: Date | null;
  values: MachineValue[];
};
export type MachineResult = {
  id: number;
  machine: string;
  kind: string;
  status: string;
  sampleId: string | null;
  patientName: string | null;
  measuredAt: string | null;
  receivedAt: string;
  values: MachineValue[];
  usedFor: { receiptNumber: string; patient: string; test: string; by: string } | null;
};
export type MachineInfo = { id: number; name: string; lastSeenAt: string | null; statusText: string | null; online: boolean };

// The unit is the one on the machine's own printout, used only when a message leaves the unit out.
const PARAMETERS: { key: string; unit: string; names: string[] }[] = [
  { key: "WBC", unit: "10^9/L", names: ["WBC", "Total WBC Count", "WBC Count", "White Blood Cells", "Total Leucocyte Count", "Total Leukocyte Count", "TLC", "6690-2"] },
  { key: "LYM#", unit: "10^9/L", names: ["LYM#", "LYMPH#", "LY#", "731-0"] },
  { key: "MID#", unit: "10^9/L", names: ["MID#", "MXD#"] },
  { key: "GRA#", unit: "10^9/L", names: ["GRA#", "GRAN#", "GR#"] },
  { key: "LYM%", unit: "%", names: ["LYM%", "LYMPH%", "LY%", "736-9"] },
  { key: "MID%", unit: "%", names: ["MID%", "MXD%"] },
  { key: "GRA%", unit: "%", names: ["GRA%", "GRAN%", "GR%"] },
  { key: "RBC", unit: "10^12/L", names: ["RBC", "Total RBC Count", "RBC Count", "Red Blood Cells", "789-8"] },
  { key: "HGB", unit: "g/dL", names: ["HGB", "HB", "Hemoglobin", "Haemoglobin", "Hemoglobin (Hb)", "718-7"] },
  { key: "HCT", unit: "%", names: ["HCT", "PCV", "Hematocrit", "Haematocrit", "PCV / Hematocrit", "HCT / PCV", "4544-3"] },
  { key: "MCV", unit: "fL", names: ["MCV", "787-2"] },
  { key: "MCH", unit: "pg", names: ["MCH", "785-6"] },
  { key: "MCHC", unit: "g/dL", names: ["MCHC", "786-4"] },
  { key: "RDWC", unit: "%", names: ["RDWc", "RDW-CV", "788-0"] },
  { key: "RDWS", unit: "fL", names: ["RDWs", "RDW-SD", "21000-5"] },
  { key: "PLT", unit: "10^9/L", names: ["PLT", "Platelet Count", "Platelets", "Platelets Count", "777-3"] },
  { key: "MPV", unit: "fL", names: ["MPV", "32623-1"] },
  { key: "PDW", unit: "%", names: ["PDW"] },
  { key: "PCT", unit: "%", names: ["PCT"] },
  { key: "PLCC", unit: "10^9/L", names: ["PLCC", "P-LCC"] },
  { key: "PLCR", unit: "%", names: ["PLCR", "P-LCR"] },
];

// # and % tell two different values apart, so they stay.
const plain = (text: string) => text.toUpperCase().replace(/[^A-Z0-9#%]/g, "");
const keyByName = new Map(PARAMETERS.flatMap((p) => p.names.map((name) => [plain(name), p.key] as const)));
const printoutUnit = new Map(PARAMETERS.map((p) => [p.key, p.unit]));

// Which value of the machine a name stands for. A 3-part machine counts granulocytes and "mid" cells: those are never
// offered as neutrophils, monocytes, eosinophils or basophils, which are not the same thing.
export function machineKey(name: string, unit = "") {
  const text = plain(name);
  const known = keyByName.get(text);
  if (known) return known;
  // Named without # or %: the unit says whether it is the percentage or the count.
  const percent = unit.trim() === "%";
  if (["LYMPHOCYTES", "LYMPHOCYTE", "LYM"].includes(text)) return percent ? "LYM%" : "LYM#";
  if (["GRANULOCYTES", "GRANULOCYTE", "GRAN", "GRA"].includes(text)) return percent ? "GRA%" : "GRA#";
  if (["MID", "MIDCELLS"].includes(text)) return percent ? "MID%" : "MID#";
  if (text === "RDW") return /^fl$/i.test(unit.trim()) ? "RDWS" : "RDWC";
  return null;
}

// What a unit measures, and how many of the base unit one of it is: "10^9/L" and "10^3/uL" are both 1e9 cells per litre,
// "/cmm" is 1e6 of them.
export function unitScale(unit: string): { measures: string; factor: number } | null {
  const text = unit.toLowerCase().replace(/[µμ]/g, "u").replace(/\s+/g, "").replace(/³/g, "3").replace(/⁹/g, "^9");
  if (text === "%") return { measures: "fraction", factor: 1 };
  if (text === "l/l") return { measures: "fraction", factor: 100 };
  if (text === "ml/l") return { measures: "fraction", factor: 0.1 };
  if (text === "g/dl" || text === "g/100ml" || text === "gm/dl") return { measures: "g/dl", factor: 1 };
  if (text === "g/l") return { measures: "g/dl", factor: 0.1 };
  if (text === "fl" || text === "um3" || text === "um^3") return { measures: "fl", factor: 1 };
  if (text === "pg") return { measures: "pg", factor: 1 };
  const count = /^(?:x|\*)?(?:10(?:\^|\*\*?|e)(\d{1,2})|(million|millions|mill|mil|m)|(thousand|thousands|k)|(lakh|lac)|(?:cells?)?)\/(l|ul|cmm|cumm|mm3|mm\^3|ml)$/.exec(text);
  if (!count) return null;
  const amount = count[1] ? 10 ** Number(count[1]) : count[2] ? 1e6 : count[3] ? 1e3 : count[4] ? 1e5 : 1;
  const perLitre = count[5] === "l" ? 1 : count[5] === "ml" ? 1e3 : 1e6;
  return { measures: "cells/l", factor: amount * perLitre };
}

// The machine's value in the template's unit, or null when the two units cannot be compared.
export function convertValue(value: string, from: string, to: string): string | null {
  const number = Number(value);
  const a = unitScale(from);
  const b = unitScale(to);
  if (!a || !b || a.measures !== b.measures || !Number.isFinite(number)) return null;
  if (a.factor === b.factor) return value;
  return String(Number(((number * a.factor) / b.factor).toPrecision(8)));
}

type Row = { id: number; kind: string; name: string; unit: string | null };

// How many of a template's rows a CBC machine can fill. Used to tell a blood count from other tests: a single "PCT"
// (procalcitonin) or "Hemoglobin" row does not make one.
export const machineRowCount = (rows: Row[]) => rows.filter((row) => row.kind === "NUMERIC" && machineKey(row.name, row.unit ?? "")).length;
export const isBloodCount = (rows: Row[]) => machineRowCount(rows) >= 3;

// The template rows this result fills, and what the lab has to look at itself.
export function fillFromMachine(rows: Row[], values: MachineValue[]) {
  const filled: Record<number, string> = {};
  const notes: string[] = [];
  const empty: string[] = [];
  for (const row of rows) {
    if (row.kind === "HEADING") continue;
    const key = row.kind === "NUMERIC" ? machineKey(row.name, row.unit ?? "") : null;
    const sent = key ? values.find((value) => value.key === key) : undefined;
    if (!sent) {
      empty.push(row.name);
      continue;
    }
    const number = sent.value.trim();
    if (number === "" || !Number.isFinite(Number(number))) {
      notes.push(`${row.name}: the machine gave no number (${number || "empty"})`);
      continue;
    }
    const unit = sent.unit || printoutUnit.get(key!) || "";
    const converted = row.unit ? convertValue(number, unit, row.unit) : null;
    if (converted === null) {
      notes.push(`${row.name}: the machine sent ${number} ${unit}, which cannot be turned into ${row.unit || "a unit (this row has none)"}`);
      continue;
    }
    if (!sent.unit) notes.push(`${row.name}: the machine sent no unit, taken as ${unit}`);
    filled[row.id] = converted;
  }
  return { filled, notes, empty };
}

// ---- HL7 ----

const unescape = (text: string, separators: string) =>
  text
    .replace(/\\F\\/g, separators[0])
    .replace(/\\S\\/g, separators[1])
    .replace(/\\R\\/g, separators[2])
    .replace(/\\T\\/g, separators[4] ?? "&")
    .replace(/\\E\\/g, "\\");

// "20261227103015" in the machine's clock, which runs on Pakistan time.
function hl7Date(text: string) {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?/.exec(text.trim());
  if (!parts) return null;
  const date = new Date(`${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:${parts[6] ?? "00"}+05:00`);
  return Number.isNaN(date.getTime()) || date.getFullYear() < 2015 ? null : date;
}

export const messageSegments = (raw: string) => raw.replace(/[\x0b\x1c]/g, "\r").split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);

export function parseMachineMessage(raw: string): ParsedMessage {
  const unread: ParsedMessage = { kind: "UNREAD", sampleId: null, patientName: null, measuredAt: null, values: [] };
  const segments = messageSegments(raw);
  const header = segments.find((line) => line.startsWith("MSH"));
  if (!header || header.length < 8) return unread;
  const field = header[3];
  const component = header[4];
  const separators = header.slice(3, 8);
  const split = (line: string) => line.split(field);
  const text = (value: string | undefined) => unescape((value ?? "").trim(), separators).trim();
  const first = (name: string) => split(segments.find((line) => line.startsWith(name + field)) ?? "");

  const msh = split(header); // msh[n - 1] is MSH-n, because MSH-1 is the separator itself.
  const pid = first("PID");
  const obr = first("OBR");

  const values: MachineValue[] = [];
  for (const line of segments) {
    if (!line.startsWith("OBX" + field)) continue;
    const obx = split(line);
    // Only numbers and short texts: ED is a picture (histogram).
    if (obx[2] === "ED" || (obx[5] ?? "").length > 100) continue;
    const names = [...(obx[3] ?? "").split(component), ...(obx[4] ?? "").split(component)].map(text).filter(Boolean);
    const unit = text(obx[6]).split(component)[0];
    const matched = names.find((name) => machineKey(name, unit));
    // Shown to the lab: the name, not its code ("718-7^HGB^LN").
    const name = names.find((text) => !/^[\d-]+$/.test(text)) ?? matched ?? names[0] ?? "";
    const value = text(obx[5]);
    if (!name || !value) continue;
    values.push({ name, key: matched ? machineKey(matched, unit) : null, value, unit, range: text(obx[7]), flag: text(obx[8]).split("~")[0] });
  }
  const known = new Set(values.map((value) => value.key).filter(Boolean)).size;
  return {
    kind: known < 3 ? "UNREAD" : text(msh[10]).startsWith("Q") ? "QC" : "RESULT",
    sampleId: (text(obr[3]).split(component)[0] || text(obr[2]).split(component)[0]).slice(0, 60) || null,
    patientName: text(pid[5]).split(component).filter(Boolean).join(" ").slice(0, 150) || null,
    measuredAt: hl7Date(obr[7] ?? "") ?? hl7Date(obr[22] ?? "") ?? hl7Date(msh[6] ?? ""),
    values,
  };
}
