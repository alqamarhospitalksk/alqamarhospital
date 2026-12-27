import type { Prisma } from "@prisma/client";
import { toDateColumnBoundary } from "./date-range";
import { serializeResultItem } from "./lab-catalog";
import { OPERATION_DISCOUNT_KEY, checkDiscounts, otBill, refreshOtTotal, type BillLine, type DiscountInput } from "./bill-discount";

// In-patient admissions: the rules shared by the operator's Admissions pages, the medical store's
// In-patients page and the reports.

export const ADMISSION_CATEGORIES = ["MEDICAL", "SURGICAL", "CRITICAL", "NICU"] as const;
export const admissionCategoryLabels: Record<string, string> = {
  MEDICAL: "Medical treatment",
  SURGICAL: "Surgical (operation)",
  // The client asked for "suspicious" patients to be admitted as critical, for both the room and the treatment.
  CRITICAL: "Critical / suspicious",
  NICU: "NICU (newborn)",
};

export const ROOM_CATEGORIES = ["PRIVATE", "WARD", "CRITICAL", "NICU"] as const;
export const roomCategoryLabels: Record<string, string> = {
  PRIVATE: "Private room",
  WARD: "Ward",
  CRITICAL: "Critical care",
  NICU: "NICU",
};

// Which configured rooms/beds each kind of admission may be placed in. A manually entered room
// is always allowed (for a custom arrangement or price).
export const allowedRoomCategories: Record<string, readonly string[]> = {
  MEDICAL: ["PRIVATE", "WARD"],
  SURGICAL: ["PRIVATE", "WARD"],
  CRITICAL: ["CRITICAL"],
  NICU: ["NICU"],
};

export const MEDICINE_PURPOSES = ["WARD", "OT", "HOME"] as const;
export const medicinePurposeLabels: Record<string, string> = {
  WARD: "Ward medicine",
  OT: "OT medicine",
  HOME: "Home (discharge) medicine",
};

// A bed stays taken until the patient is discharged (or the admission is cancelled).
export const ACTIVE_STATUSES = ["ADMITTED", "INVOICED"];
// An OT case (not part of an admission) can receive store medicine until it is discharged.
export const OPEN_OT_STATUSES = ["BOOKED", "IN_PROGRESS", "READY_FOR_DISCHARGE"];

type CreditSaleLike = { total: { toString(): string }; creditStatus: string | null; returns: { totalRefund: { toString(): string }; refundMode: string }[] };
// A credit sale after medicine returned before payment (CREDIT returns only lower the bill).
export const creditNet = (sale: CreditSaleLike) =>
  Math.round((Number(sale.total) - sale.returns.filter((r) => r.refundMode === "CREDIT").reduce((sum, r) => sum + Number(r.totalRefund), 0)) * 100) / 100;
// What the patient still owes the store on one credit sale (0 once the store has marked it paid).
export const creditOwed = (sale: CreditSaleLike) => (sale.creditStatus === "UNSETTLED" ? creditNet(sale) : 0);

export const round2 = (value: number) => Math.round(value * 100) / 100;

// A doctor's admission visit fee has its own hospital/doctor split, independent of the OPD one.
// PERCENTAGE = % of each day's fee kept by the hospital; FIXED = PKR kept per day.
export function admissionFeeProblem(fee: number, splitType: string, splitValue: number) {
  if (!Number.isFinite(fee) || fee < 0) return "Enter a valid admission daily fee (zero or more).";
  if (!["PERCENTAGE", "FIXED"].includes(splitType)) return "Invalid admission split type.";
  if (!Number.isFinite(splitValue) || splitValue < 0 || (splitType === "PERCENTAGE" && splitValue > 100)) return "The admission split must be zero or more (and at most 100%).";
  return null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// The clinic's rule for counting days: a stay shorter than 24 hours is charged as one day. Once it
// reaches 24 hours, every calendar date from the admission date to the end date is charged
// (admitted on the 1st at 10:00, still here on the 2nd at 14:00 = 2 days).
export function chargeDateKeys(admittedAt: Date, end: Date): string[] {
  const first = localDateKey(admittedAt);
  if (end.getTime() - admittedAt.getTime() < DAY_MS) return [first];
  const keys: string[] = [];
  const cursor = new Date(admittedAt.getFullYear(), admittedAt.getMonth(), admittedAt.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  while (cursor <= last) {
    keys.push(localDateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

// chargeDate is a `@db.Date` column, so it is stored and compared as UTC midnight of the local date
// (see lib/date-range.ts). Reading it back, the UTC date is therefore the local calendar date.
const dateColumn = (key: string) => toDateColumnBoundary(new Date(`${key}T00:00:00`));
export const dayKeyOf = (chargeDate: Date) => chargeDate.toISOString().slice(0, 10);

type AccrualAdmission = {
  id: number;
  status: string;
  admittedAt: Date;
  invoicedAt: Date | null;
  roomLabel: string;
  dailyRoomRate: Prisma.Decimal | number;
  doctorId: number;
  dailyDoctorFee: Prisma.Decimal | number;
  dailyTechnicianFee: Prisma.Decimal | number;
};

// There is no scheduler on the hosting, so the daily room / doctor / technician rows are added
// whenever an admission is listed, opened or changed. It only ever adds the days that are missing,
// at the admission's current rates, and never changes a day that already exists, so running it
// any number of times charges each day once. After the invoice it stops at the invoice time.
export async function accrueAdmissionDays(client: Prisma.TransactionClient, admission: AccrualAdmission) {
  return accrueAdmissionDaysForAll(client, [admission]);
}

// The day rows an admission is missing, given the dates it already has.
function missingDayRows(admission: AccrualAdmission, have: Set<string>) {
  return chargeDateKeys(admission.admittedAt, admission.invoicedAt ?? new Date())
    .filter((key) => !have.has(key))
    .map((key) => ({
      admissionId: admission.id,
      chargeDate: dateColumn(key),
      roomLabel: admission.roomLabel,
      roomRate: admission.dailyRoomRate,
      doctorId: admission.doctorId,
      doctorFee: admission.dailyDoctorFee,
      technicianFee: admission.dailyTechnicianFee,
    }));
}

// The same for many admissions at once (the Admissions list): one read and at most one insert,
// instead of a round trip to the database per admission on every list load.
export async function accrueAdmissionDaysForAll(client: Prisma.TransactionClient, admissions: AccrualAdmission[]) {
  const active = admissions.filter((admission) => ACTIVE_STATUSES.includes(admission.status));
  if (active.length === 0) return 0;
  const existing = await client.admissionDay.findMany({ where: { admissionId: { in: active.map((a) => a.id) } }, select: { admissionId: true, chargeDate: true } });
  const have = new Map<number, Set<string>>();
  for (const day of existing) {
    if (!have.has(day.admissionId)) have.set(day.admissionId, new Set());
    have.get(day.admissionId)!.add(dayKeyOf(day.chargeDate));
  }
  const missing = active.flatMap((admission) => missingDayRows(admission, have.get(admission.id) ?? new Set()));
  if (missing.length === 0) return 0;
  // Two screens opening the same admission at the same moment must not fail on the unique key.
  await client.admissionDay.createMany({ data: missing, skipDuplicates: true });
  return missing.length;
}

// Everything needed to work out an admission's bill, for findUnique/findMany `include`.
export const admissionBillInclude = {
  patient: true,
  doctor: true,
  roomBed: true,
  days: { orderBy: { chargeDate: "asc" }, include: { doctor: { select: { name: true } } } },
  charges: { orderBy: { createdAt: "asc" } },
  payments: { orderBy: { createdAt: "asc" } },
  otCases: { orderBy: { createdAt: "asc" }, include: { doctor: { select: { name: true } }, payments: true, lineItems: true, discounts: true } },
  medicineSales: {
    orderBy: { createdAt: "asc" },
    include: { items: { include: { medicineItem: { select: { name: true } } } }, returns: { select: { totalRefund: true, refundMode: true } } },
  },
  diagnosticReceipts: {
    orderBy: { createdAt: "asc" },
    include: { items: { orderBy: { id: "asc" }, include: { resultValues: { orderBy: { sortOrder: "asc" } } } } },
  },
  discounts: true,
} satisfies Prisma.AdmissionInclude;

// Cancelled or refunded test receipts are not on the bill.
export const BILLED_TEST_STATUSES = ["PAID"];

export type AdmissionWithBill = Prisma.AdmissionGetPayload<{ include: typeof admissionBillInclude }>;

const paid = (payments: { amount: Prisma.Decimal; status: string }[]) =>
  payments.filter((p) => p.status === "PAID").reduce((sum, p) => sum + Number(p.amount), 0);

const testModuleLabels: Record<string, string> = { LABORATORY: "Laboratory", "X-RAY": "X-Ray", ULTRASOUND: "Ultrasound", ECG: "ECG", ECO: "ECO" };
const operationLineKey = (otCaseId: number) => `${OPERATION_DISCOUNT_KEY}:${otCaseId}`;

// The hospital bill's lines (the invoice statement), each with the discount given on it. A linked
// operation's discount lives on its OT case (so its own total and the OT income stay right); every
// other line's lives on the admission. A discount never exceeds its line, even after the line shrank
// (a doctor day unticked, a rate corrected).
function admissionLines(admission: AdmissionWithBill): BillLine[] {
  const days = admission.days.length;
  const visited = admission.days.filter((d) => d.doctorVisited).length;
  const stored = new Map<string, number>();
  for (const d of admission.discounts) stored.set(d.lineKey, round2((stored.get(d.lineKey) ?? 0) + Number(d.amount)));
  const own = (key: string, label: string, amount: number): BillLine => ({ key, label, amount: round2(amount), discount: Math.min(stored.get(key) ?? 0, round2(amount)) });
  return [
    own("ROOM", `Room (${days} day${days === 1 ? "" : "s"})`, admission.days.reduce((sum, d) => sum + Number(d.roomRate), 0)),
    own("DOCTOR", `Doctor visits (${visited} of ${days} days)`, admission.days.filter((d) => d.doctorVisited).reduce((sum, d) => sum + Number(d.doctorFee), 0)),
    own("TECHNICIAN", "Technician", admission.days.reduce((sum, d) => sum + Number(d.technicianFee), 0)),
    ...admission.charges.map((c) => own(`CHARGE:${c.id}`, c.description, Number(c.amount))),
    ...admission.otCases.filter((c) => c.status !== "CANCELLED").map((c) => {
      const discount = otBill(c).discount;
      return { key: operationLineKey(c.id), label: `Operation ${c.caseNumber}${c.procedureName ? ` — ${c.procedureName}` : ""}`, amount: round2(Number(c.total) + discount), discount };
    }),
    ...admission.diagnosticReceipts
      .filter((r) => BILLED_TEST_STATUSES.includes(r.status))
      .map((r) => own(`TEST:${r.id}`, `${testModuleLabels[r.module] ?? r.module} ${r.receiptNumber}: ${r.items.map((i) => i.nameAtSale).join(", ")}`, Number(r.total))),
  ];
}

// The bill has two independent parts, kept apart so both sets of books stay right:
//  - hospital: room, doctor visits (days the doctor came), technician, extra charges and linked
//    operations, paid through the operator (Payment.admissionId / the operation's own payments),
//    less the discounts given on its lines;
//  - medical store: medicine issued on credit, which becomes store income only when the store
//    marks it paid. Medicine returned before that only lowers what is owed.
export function admissionBill(admission: AdmissionWithBill) {
  const roomTotal = admission.days.reduce((sum, d) => sum + Number(d.roomRate), 0);
  const doctorTotal = admission.days.filter((d) => d.doctorVisited).reduce((sum, d) => sum + Number(d.doctorFee), 0);
  const technicianTotal = admission.days.reduce((sum, d) => sum + Number(d.technicianFee), 0);
  const extrasTotal = admission.charges.reduce((sum, c) => sum + Number(c.amount), 0);
  const operations = admission.otCases.filter((c) => c.status !== "CANCELLED");
  // An operation's total is already after its discount.
  const operationsTotal = operations.reduce((sum, c) => sum + Number(c.total), 0);
  // Lab and other diagnostic tests ordered during the stay (no payment at the counter; billed here).
  const testsTotal = admission.diagnosticReceipts.filter((r) => BILLED_TEST_STATUSES.includes(r.status)).reduce((sum, r) => sum + Number(r.total), 0);
  const lines = admissionLines(admission);
  const discountTotal = round2(lines.reduce((sum, l) => sum + l.discount, 0));
  const grossTotal = round2(lines.reduce((sum, l) => sum + l.amount, 0));
  const ownDiscount = round2(lines.filter((l) => !l.key.startsWith(`${OPERATION_DISCOUNT_KEY}:`)).reduce((sum, l) => sum + l.discount, 0));
  const hospitalTotal = round2(roomTotal + doctorTotal + technicianTotal + extrasTotal + operationsTotal + testsTotal - ownDiscount);
  // Admission payments include a negative row when an excess advance was handed back.
  const hospitalPaid = round2(paid(admission.payments) + operations.reduce((sum, c) => sum + paid(c.payments), 0));

  const medicines = admission.medicineSales.map((sale) => ({ sale, net: creditNet(sale), owed: creditOwed(sale) }));
  const byPurpose: Record<string, number> = { WARD: 0, OT: 0, HOME: 0 };
  for (const m of medicines) byPurpose[m.sale.purpose ?? "WARD"] = round2((byPurpose[m.sale.purpose ?? "WARD"] ?? 0) + m.net);

  return {
    days: admission.days.length,
    roomTotal: round2(roomTotal),
    doctorTotal: round2(doctorTotal),
    technicianTotal: round2(technicianTotal),
    extrasTotal: round2(extrasTotal),
    operationsTotal: round2(operationsTotal),
    testsTotal: round2(testsTotal),
    lines,
    // The hospital bill before discounts, and all discounts on it (the operations' included).
    grossTotal,
    discountTotal,
    hospitalTotal,
    hospitalPaid,
    // Negative = the patient paid more than the bill (an advance), to be handed back before discharge.
    hospitalBalance: round2(hospitalTotal - hospitalPaid),
    medicines,
    storeTotal: round2(medicines.reduce((sum, m) => sum + m.net, 0)),
    storeOwed: round2(medicines.reduce((sum, m) => sum + m.owed, 0)),
    storeByPurpose: byPurpose,
  };
}

const money = (value: { toString(): string } | number) => Number(value.toString());
const toPaisa = (value: { toString(): string } | number) => Math.round(Number(value.toString()) * 100);

// At discharge the money collected on the admission is split by what it paid for: each operation's
// fee moves onto that operation (so "Operation theater" income and the OT invoice show it as paid)
// and the rest (room, doctor, technician, extras, tests) stays on the admission. Only the label of the
// money changes: a row is moved whole, or cut in two with the same method, time and cashier, so the
// day's cash and total income never change. Payments are taken oldest first. Runs once, at discharge,
// when the balance is exactly 0, so the admission's payments always cover the operations.
export async function moveOperationPayments(client: Prisma.TransactionClient, admission: AdmissionWithBill) {
  const operations = admission.otCases.filter((c) => c.status !== "CANCELLED");
  if (operations.length === 0) return [];
  const rows = admission.payments
    .filter((p) => p.status === "PAID" && toPaisa(p.amount) > 0)
    .map((p) => ({ payment: p, left: toPaisa(p.amount) }));
  const moves: { caseNumber: string; paymentId: number; amount: number }[] = [];
  let index = 0;
  for (const operation of operations) {
    let need = toPaisa(operation.total) - toPaisa(paid(operation.payments));
    while (need > 0 && index < rows.length) {
      const row = rows[index];
      const take = Math.min(row.left, need);
      if (take === row.left) {
        // The whole row (or what is left of it) belongs to the operation.
        await client.payment.update({ where: { id: row.payment.id }, data: { otCaseId: operation.id, admissionId: null } });
        index += 1;
      } else {
        row.left -= take;
        await client.payment.update({ where: { id: row.payment.id }, data: { amount: row.left / 100 } });
        await client.payment.create({
          data: {
            amount: take / 100,
            method: row.payment.method,
            status: "PAID",
            reference: row.payment.reference,
            note: `${row.payment.note ?? "Admission payment"} · operation ${operation.caseNumber}`.slice(0, 500),
            otCaseId: operation.id,
            createdById: row.payment.createdById,
            createdAt: row.payment.createdAt,
          },
        });
      }
      moves.push({ caseNumber: operation.caseNumber, paymentId: row.payment.id, amount: take / 100 });
      need -= take;
    }
  }
  return moves;
}

// Operations of admissions discharged before payments were split carry no payment of their own,
// although the admission bill that included them was cleared in full at discharge. This is what the
// admission paid for the operation, so its invoice and balance agree with the admission.
export function operationPaidByAdmission(operation: { total: { toString(): string } | number; payments: { amount: { toString(): string } | number; status: string }[]; admission?: { status: string } | null }) {
  if (!operation.admission || operation.admission.status !== "DISCHARGED") return 0;
  const own = operation.payments.filter((p) => p.status === "PAID").reduce((sum, p) => sum + toPaisa(p.amount), 0);
  return Math.max(0, toPaisa(operation.total) - own) / 100;
}

// The JSON the Admissions pages work with.
export function serializeAdmission(admission: AdmissionWithBill) {
  const bill = admissionBill(admission);
  return {
    id: admission.id,
    admissionNumber: admission.admissionNumber,
    status: admission.status,
    category: admission.category,
    categoryLabel: admissionCategoryLabels[admission.category] ?? admission.category,
    admittedAt: admission.admittedAt,
    invoicedAt: admission.invoicedAt,
    dischargedAt: admission.dischargedAt,
    diagnosis: admission.diagnosis,
    notes: admission.notes,
    attendantName: admission.attendantName,
    attendantMobile: admission.attendantMobile,
    patient: {
      id: admission.patient.id,
      name: admission.patient.name,
      mrNumber: admission.patient.mrNumber,
      fatherName: admission.patient.fatherName,
      guardianRelation: admission.patient.guardianRelation,
      gender: admission.patient.gender,
      dateOfBirth: admission.patient.dateOfBirth,
      mobile: admission.patient.mobile,
      // Printed on the ward's treatment chart.
      address: admission.patient.address,
      city: admission.patient.city,
    },
    doctor: { id: admission.doctor.id, name: admission.doctor.name, specialization: admission.doctor.specialization },
    roomBedId: admission.roomBedId,
    roomLabel: admission.roomLabel,
    roomCategory: admission.roomBed?.category ?? null,
    dailyRoomRate: money(admission.dailyRoomRate),
    dailyDoctorFee: money(admission.dailyDoctorFee),
    dailyTechnicianFee: money(admission.dailyTechnicianFee),
    days: admission.days.map((d) => ({
      id: d.id,
      date: dayKeyOf(d.chargeDate),
      roomLabel: d.roomLabel,
      roomRate: money(d.roomRate),
      doctorName: d.doctor.name,
      doctorFee: money(d.doctorFee),
      doctorVisited: d.doctorVisited,
      technicianFee: money(d.technicianFee),
    })),
    charges: admission.charges.map((c) => ({ id: c.id, description: c.description, amount: money(c.amount), createdAt: c.createdAt })),
    operations: admission.otCases.map((c) => ({
      id: c.id,
      caseNumber: c.caseNumber,
      status: c.status,
      procedureName: c.procedureName,
      procedureAt: c.procedureAt,
      doctorName: c.doctor.name,
      total: money(c.total),
      // Given on this admission's invoice; `total` is already after it.
      discount: otBill(c).discount,
      breakdown: {
        theaterFee: money(c.theaterFee),
        doctorFee: money(c.doctorFee),
        anesthesiaFee: money(c.anesthesiaFee),
        hospitalFee: money(c.hospitalFee),
        items: c.lineItems.reduce((sum, item) => sum + Number(item.total), 0),
      },
    })),
    tests: admission.diagnosticReceipts.map((r) => ({
      id: r.id,
      receiptNumber: r.receiptNumber,
      module: r.module,
      status: r.status,
      createdAt: r.createdAt,
      total: money(r.total),
      items: r.items.map((item) => ({ ...serializeResultItem(item), price: money(item.priceAtSale) })),
    })),
    // Money moved onto an operation at discharge is still part of what this admission was paid.
    payments: [
      ...admission.payments.map((p) => ({ id: p.id, amount: money(p.amount), method: p.method, status: p.status, note: p.note, createdAt: p.createdAt })),
      ...admission.otCases
        .filter((c) => c.status !== "CANCELLED")
        .flatMap((c) => c.payments.map((p) => ({ id: p.id, amount: money(p.amount), method: p.method, status: p.status, note: `${p.note ?? "Payment"} (operation ${c.caseNumber})`, createdAt: p.createdAt }))),
    ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id),
    medicines: bill.medicines.map(({ sale, net, owed }) => ({
      id: sale.id,
      saleNumber: sale.saleNumber,
      purpose: sale.purpose ?? "WARD",
      creditStatus: sale.creditStatus,
      createdAt: sale.createdAt,
      settledAt: sale.settledAt,
      total: money(sale.total),
      net,
      owed,
      items: sale.items.map((i) => ({ name: i.medicineItem.name, quantity: money(i.quantity), total: money(i.total) })),
    })),
    bill: {
      days: bill.days,
      roomTotal: bill.roomTotal,
      doctorTotal: bill.doctorTotal,
      technicianTotal: bill.technicianTotal,
      extrasTotal: bill.extrasTotal,
      operationsTotal: bill.operationsTotal,
      testsTotal: bill.testsTotal,
      lines: bill.lines,
      grossTotal: bill.grossTotal,
      discountTotal: bill.discountTotal,
      hospitalTotal: bill.hospitalTotal,
      hospitalPaid: bill.hospitalPaid,
      hospitalBalance: bill.hospitalBalance,
      storeTotal: bill.storeTotal,
      storeOwed: bill.storeOwed,
      storeByPurpose: bill.storeByPurpose,
    },
  };
}

// Saves the discounts typed against the hospital bill's lines (all of them: a line left out gets no
// discount). An operation's discount goes on its OT case, whose total is then recomputed. Returns
// what was given, for the audit log.
export async function saveAdmissionDiscounts(client: Prisma.TransactionClient, admissionId: number, inputs: DiscountInput[], userId: number) {
  const full = await client.admission.findUniqueOrThrow({ where: { id: admissionId }, include: admissionBillInclude });
  const lines = admissionBill(full).lines;
  const rows = checkDiscounts(inputs, lines);
  const operationPrefix = `${OPERATION_DISCOUNT_KEY}:`;
  await client.billDiscount.deleteMany({ where: { admissionId } });
  const own = rows.filter((r) => !r.lineKey.startsWith(operationPrefix));
  if (own.length) await client.billDiscount.createMany({ data: own.map((r) => ({ ...r, admissionId, createdById: userId })) });
  for (const operation of full.otCases.filter((c) => c.status !== "CANCELLED")) {
    const row = rows.find((r) => r.lineKey === operationLineKey(operation.id));
    await client.billDiscount.deleteMany({ where: { otCaseId: operation.id, lineKey: OPERATION_DISCOUNT_KEY } });
    if (row) await client.billDiscount.create({ data: { otCaseId: operation.id, lineKey: OPERATION_DISCOUNT_KEY, label: row.label, amount: row.amount, createdById: userId } });
    await refreshOtTotal(client, operation.id);
  }
  return { discounts: rows.map((r) => ({ line: r.label, amount: r.amount })), discountTotal: round2(rows.reduce((sum, r) => sum + r.amount, 0)) };
}
