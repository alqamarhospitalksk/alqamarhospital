import { db } from "./db";
import { toDateColumnBoundary } from "./date-range";
import { doctorTotals, shareFromTotals } from "./doctor-share";
import { receiptPatient } from "./walk-in";

// A doctor's statement: what each patient and service earned the doctor in a date range, the payouts
// made in it and the balance. The totals come from the same functions as the Payouts page
// (doctorTotals / shareFromTotals), so a statement can never disagree with "Balance due" there; the
// rows are the detail behind those totals. Dates follow the Payouts page: OPD by visit date, OT and
// admissions by discharge date, tests by receipt date.

const round2 = (value: number) => Math.round(value * 100) / 100;
const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
// @db.Date columns come back as UTC midnight of the calendar date.
const columnDay = (date: Date) => date.toISOString().slice(0, 10);
const localMidnight = (key: string) => new Date(`${key}T00:00:00`);
const nextDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);

export type StatementRow = {
  date: string; // YYYY-MM-DD, the clinic day
  kind: "OPD" | "OT" | "TEST" | "ADMISSION";
  reference: string;
  patient: string;
  detail: string;
  // What the patient was charged for it, and the part of that which is the doctor's.
  amount: number;
  doctorShare: number;
};

export type DoctorStatement = {
  doctor: { id: number; name: string; specialization: string };
  from: string | null; // YYYY-MM-DD; null = since the beginning
  to: string; // YYYY-MM-DD
  // The day of the doctor's latest payout; the default start of a statement ("what is unpaid since").
  lastPayoutDate: string | null;
  rows: StatementRow[];
  payments: { id: number; date: string; amount: number; method: string; note: string | null }[];
  opening: number;
  earned: number;
  paid: number;
  closing: number;
};

// The day the doctor was last paid, if ever. Used as the default start of the statement.
export async function lastDoctorPayoutDate(doctorId: number) {
  const last = await db.expense.findFirst({ where: { category: "DOCTOR_PAYOUT", doctorId }, orderBy: [{ expenseDate: "desc" }, { id: "desc" }], select: { expenseDate: true } });
  return last ? columnDay(last.expenseDate) : null;
}

const isDayKey = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

// `from` / `to` are inclusive clinic days (YYYY-MM-DD). `from` null means from the beginning.
export async function buildDoctorStatement(doctorId: number, fromKey: string | null, toKey: string): Promise<DoctorStatement | null> {
  if ((fromKey !== null && !isDayKey(fromKey)) || !isDayKey(toKey)) return null;
  const doctor = await db.doctor.findUnique({ where: { id: doctorId } });
  if (!doctor) return null;
  const since = fromKey ? localMidnight(fromKey) : null;
  const until = nextDay(localMidnight(toKey));
  const between = { ...(since ? { gte: since } : {}), lt: until };
  const visitBetween = { ...(since ? { gte: toDateColumnBoundary(since) } : {}), lt: toDateColumnBoundary(until) };

  const [visits, cases, receipts, admissions, payouts, lastPayoutDate, rangeTotals, beforeTotals, paidBefore] = await Promise.all([
    db.opdVisit.findMany({
      where: { doctorId, status: "ACTIVE", visitDate: visitBetween },
      orderBy: [{ visitDate: "asc" }, { dailyToken: "asc" }],
      select: { opdNumber: true, visitDate: true, consultationFee: true, patient: { select: { name: true, mrNumber: true } } },
    }),
    db.otCase.findMany({
      where: { doctorId, status: "DISCHARGED", dischargeDate: between },
      orderBy: { dischargeDate: "asc" },
      select: { caseNumber: true, dischargeDate: true, doctorFee: true, procedureName: true, patient: { select: { name: true, mrNumber: true } } },
    }),
    db.diagnosticReceipt.findMany({
      where: { doctorId, status: "PAID", createdAt: between },
      orderBy: { createdAt: "asc" },
      select: { receiptNumber: true, module: true, total: true, createdAt: true, walkInName: true, patient: { select: { name: true, mrNumber: true } } },
    }),
    db.admission.findMany({
      where: { status: "DISCHARGED", dischargedAt: between, days: { some: { doctorId, doctorVisited: true } } },
      orderBy: { dischargedAt: "asc" },
      select: {
        admissionNumber: true,
        dischargedAt: true,
        patient: { select: { name: true, mrNumber: true } },
        days: { where: { doctorId, doctorVisited: true }, select: { doctorFee: true } },
      },
    }),
    db.expense.findMany({
      where: { category: "DOCTOR_PAYOUT", doctorId, expenseDate: { ...(since ? { gte: toDateColumnBoundary(since) } : {}), lt: toDateColumnBoundary(until) } },
      orderBy: [{ expenseDate: "asc" }, { id: "asc" }],
    }),
    lastDoctorPayoutDate(doctorId),
    doctorTotals({ since, until }),
    since ? doctorTotals({ since: null, until: since }) : null,
    since
      ? db.expense.aggregate({ where: { category: "DOCTOR_PAYOUT", doctorId, expenseDate: { lt: toDateColumnBoundary(since) } }, _sum: { amount: true } })
      : null,
  ]);

  // The doctor's part of one consultation-type fee, using the doctor's own split.
  const splitValue = Number(doctor.hospitalSplitValue);
  const consultationShare = (fee: number) =>
    doctor.hospitalSplitType === "PERCENTAGE" ? fee * (1 - splitValue / 100) : Math.max(0, fee - splitValue);
  const admissionSplit = Number(doctor.admissionSplitValue);
  const admissionShare = (fee: number) =>
    doctor.admissionSplitType === "PERCENTAGE" ? fee * (1 - admissionSplit / 100) : Math.max(0, fee - Math.min(fee, admissionSplit));
  const modulePercent: Record<string, number> = {
    LABORATORY: Number(doctor.labSharePercent),
    "X-RAY": Number(doctor.xraySharePercent),
    ULTRASOUND: Number(doctor.ultrasoundSharePercent),
    ECG: Number(doctor.ecgSharePercent),
    ECO: Number(doctor.ecoSharePercent),
  };

  const rows: StatementRow[] = [
    ...visits.map((v): StatementRow => ({
      date: columnDay(v.visitDate),
      kind: "OPD",
      reference: v.opdNumber,
      patient: v.patient.name,
      detail: "OPD consultation",
      amount: Number(v.consultationFee),
      doctorShare: round2(consultationShare(Number(v.consultationFee))),
    })),
    ...cases.map((c): StatementRow => ({
      date: dayOf(c.dischargeDate ?? new Date()),
      kind: "OT",
      reference: c.caseNumber,
      patient: c.patient.name,
      detail: c.procedureName ? `Operation: ${c.procedureName}` : "Operation",
      amount: Number(c.doctorFee),
      doctorShare: round2(consultationShare(Number(c.doctorFee))),
    })),
    ...receipts
      .filter((r) => (modulePercent[r.module] ?? 0) > 0)
      .map((r): StatementRow => ({
        date: dayOf(r.createdAt),
        kind: "TEST",
        reference: r.receiptNumber,
        patient: receiptPatient(r).name,
        detail: `${r.module} referral (${modulePercent[r.module]}%)`,
        amount: Number(r.total),
        doctorShare: round2(Number(r.total) * (modulePercent[r.module] / 100)),
      })),
    ...admissions.map((a): StatementRow => {
      const fee = a.days.reduce((sum, d) => sum + Number(d.doctorFee), 0);
      return {
        date: dayOf(a.dischargedAt ?? new Date()),
        kind: "ADMISSION",
        reference: a.admissionNumber,
        patient: a.patient.name,
        detail: `Ward visits (${a.days.length} day${a.days.length === 1 ? "" : "s"})`,
        amount: fee,
        doctorShare: round2(a.days.reduce((sum, d) => sum + admissionShare(Number(d.doctorFee)), 0)),
      };
    }),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.reference.localeCompare(b.reference));

  // The totals use the Payouts page's own formula, so they match it to the paisa.
  const earned = round2(shareFromTotals(doctor, rangeTotals(doctorId)).doctorShare);
  const earnedBefore = beforeTotals ? shareFromTotals(doctor, beforeTotals(doctorId)).doctorShare : 0;
  const opening = round2(earnedBefore - Number(paidBefore?._sum.amount ?? 0));
  const paid = round2(payouts.reduce((sum, p) => sum + Number(p.amount), 0));

  return {
    doctor: { id: doctor.id, name: doctor.name, specialization: doctor.specialization },
    from: fromKey,
    to: toKey,
    lastPayoutDate,
    rows,
    payments: payouts.map((p) => ({ id: p.id, date: columnDay(p.expenseDate), amount: Number(p.amount), method: p.method, note: p.note })),
    opening,
    earned,
    paid,
    closing: round2(opening + earned - paid),
  };
}

// The statement a payout slip prints: everything unpaid so far, i.e. from the doctor's previous
// payout day (or the beginning) to today. Built BEFORE the new payout is saved so that it does not
// move the start date; the slip then adds the amount being paid.
export async function statementBeforePayout(doctorId: number): Promise<DoctorStatement | null> {
  const lastPayoutDate = await lastDoctorPayoutDate(doctorId);
  return buildDoctorStatement(doctorId, lastPayoutDate, dayOf(new Date()));
}

export { dayOf as clinicDayKey, isDayKey };
