import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { toDateColumnBoundary } from "../../../../lib/date-range";
import { doctorBalancesLifetime } from "../../../../lib/doctor-share";
import { statementBeforePayout } from "../../../../lib/doctor-statement";
import { drawerSummary } from "../../../../lib/operator-drawer";

// The front desk's doctor payout tab. The operator sees only what a doctor has brought in, what was already
// paid to them and what is still owed. Paying records the same DOCTOR_PAYOUT expense the Payouts page
// (management) uses, so both screens always agree on "Paid to date" and "Balance due".

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const [balances, drawer, closings] = await Promise.all([
    doctorBalancesLifetime(),
    drawerSummary(user.id),
    db.operatorDayClosing.findMany({ where: { operatorId: user.id }, orderBy: { closedAt: "desc" }, take: 10 }),
  ]);
  // Payouts this operator made since their last closing, so the drawer figures can be checked against them.
  const payouts = await db.expense.findMany({
    where: { category: "DOCTOR_PAYOUT", createdById: user.id, createdAt: { gt: drawer.since } },
    orderBy: { id: "desc" },
    include: { doctor: { select: { name: true } } },
  });

  return NextResponse.json({
    doctors: balances.byDoctor
      .filter((doc) => doc.totalCollected > 0 || doc.paid > 0 || Math.abs(doc.balance) > 0.005)
      .map((doc) => ({ id: doc.id, name: doc.name, specialization: doc.specialization, totalCollected: round2(doc.totalCollected), paidToDate: round2(doc.paid), balanceDue: round2(doc.balance) }))
      .sort((a, b) => b.balanceDue - a.balanceDue || a.name.localeCompare(b.name)),
    drawer,
    payouts: payouts.map((row) => ({ id: row.id, doctor: row.doctor?.name ?? "", amount: Number(row.amount), at: row.createdAt, note: row.note })),
    closings: closings.map((row) => ({
      id: row.id,
      closedAt: row.closedAt,
      expectedCash: Number(row.expectedCash),
      countedCash: Number(row.countedCash),
      handedOver: Number(row.countedCash) - Number(row.keptCash),
      keptCash: Number(row.keptCash),
      difference: Number(row.difference),
      status: row.status,
      receivedAt: row.receivedAt,
    })),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const doctorId = Number(body?.doctorId);
  const value = round2(Number(body?.amount));
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!Number.isInteger(doctorId) || !Number.isFinite(value) || value <= 0) {
    return NextResponse.json({ error: "Select a doctor and enter an amount above zero." }, { status: 400 });
  }
  if (note.length > 300) return NextResponse.json({ error: "The note can be at most 300 characters." }, { status: 400 });

  const [balances, drawer] = await Promise.all([doctorBalancesLifetime(), drawerSummary(user.id)]);
  const doctor = balances.byDoctor.find((row) => row.id === doctorId);
  if (!doctor) return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
  const balance = round2(doctor.balance);
  if (value > balance + 0.005) {
    return NextResponse.json({ error: `${doctor.name} is owed PKR ${balance.toLocaleString("en-PK")} only. You cannot pay more than the balance due.` }, { status: 400 });
  }
  if (value > drawer.expectedCash + 0.005) {
    return NextResponse.json({ error: `You hold PKR ${Math.max(0, drawer.expectedCash).toLocaleString("en-PK")} in cash. You cannot pay more than the cash in hand.` }, { status: 400 });
  }

  // What is being paid for: the earnings since the previous payout. Read before saving, so this payout does not move its start.
  const statement = await statementBeforePayout(doctorId);

  // expenseDate is a @db.Date column: anchor today's local date to UTC midnight (lib/date-range.ts).
  const today = new Date();
  const expense = await db.expense.create({
    data: {
      category: "DOCTOR_PAYOUT",
      amount: value,
      method: "CASH",
      expenseDate: toDateColumnBoundary(new Date(today.getFullYear(), today.getMonth(), today.getDate())),
      note: note ? `Paid at front desk · ${note}` : "Paid at front desk",
      doctorId,
      createdById: user.id,
    },
  });
  await db.auditLog.create({ data: { action: "CREATE", entity: "Expense", entityId: String(expense.id), userId: user.id, afterJson: JSON.stringify({ category: "DOCTOR_PAYOUT", amount: value, doctorId, source: "front desk" }) } });

  return NextResponse.json({
    payout: { id: expense.id, doctor: doctor.name, specialization: doctor.specialization, amount: value, at: expense.createdAt, balanceAfter: round2(balance - value), by: user.name || user.username },
    statement,
  }, { status: 201 });
}
