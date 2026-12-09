import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { runTransaction } from "../../../lib/transaction";
import { toDateColumnBoundary } from "../../../lib/date-range";
import { doctorSchedule, parseAvailabilityDays } from "../../../lib/doctor-availability";

// "2026-12-09" -> that calendar day as a `@db.Date` boundary (see lib/date-range.ts), or null when it is not a date.
function dayBoundary(value: string | null, plusDays = 0) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = new Date(`${value}T00:00:00`);
  if (isNaN(day.getTime())) return null;
  day.setDate(day.getDate() + plusDays);
  return toDateColumnBoundary(day);
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  // The desk's history shows one day (today) unless it asks for a range (?from=&to=, yyyy-mm-dd, both days
  // included), optionally for one doctor (?doctorId=). Without a range it keeps the old "latest 40 visits".
  const params = new URL(request.url).searchParams;
  const from = dayBoundary(params.get("from"));
  const until = dayBoundary(params.get("to") ?? params.get("from"), 1);
  const doctorId = Number(params.get("doctorId"));
  const ranged = from && until;
  if (ranged && from >= until) return NextResponse.json({ error: "The 'to' date must not be before the 'from' date." }, { status: 400 });

  const visits = await db.opdVisit.findMany({
    where: {
      ...(ranged ? { visitDate: { gte: from, lt: until } } : {}),
      ...(Number.isInteger(doctorId) && doctorId > 0 ? { doctorId } : {}),
    },
    orderBy: { id: "desc" },
    take: ranged ? 2000 : 40,
    include: {
      patient: true,
      doctor: true,
      payments: { orderBy: { id: "asc" }, take: 1 },
    },
  });

  return NextResponse.json({
    visits: visits.filter((v) => v.patient != null && v.doctor != null).map((v) => ({
      id: v.id,
      opdNumber: v.opdNumber,
      dailyToken: v.dailyToken,
      opdSerial: v.opdSerial,
      createdAt: v.createdAt,
      consultationFee: v.consultationFee.toString(),
      discountAmount: v.discountAmount.toString(),
      discountReason: v.discountReason,
      // The fee before any discount, for the slip: what was charged plus what was waived.
      listFee: v.consultationFee.add(v.discountAmount).toString(),
      status: v.status,
      returnedAt: v.returnedAt,
      returnReason: v.returnReason,
      paymentMethod: v.payments[0]?.method ?? "CASH",
      freeReason: v.payments[0]?.method === "FREE" ? v.payments[0]?.note ?? null : null,
      visitDate: v.visitDate,
      patient: {
        id: v.patient.id,
        name: v.patient.name,
        mrNumber: v.patient.mrNumber,
        fatherName: v.patient.fatherName,
        gender: v.patient.gender,
        cnic: v.patient.cnic,
        dateOfBirth: v.patient.dateOfBirth,
        mobile: v.patient.mobile,
        address: v.patient.address,
        city: v.patient.city,
      },
      doctor: {
        id: v.doctor.id,
        name: v.doctor.name,
        specialization: v.doctor.specialization,
        nameUrdu: v.doctor.nameUrdu,
        specializationUrdu: v.doctor.specializationUrdu,
        qualifications: v.doctor.qualifications,
        qualificationsUrdu: v.doctor.qualificationsUrdu,
        remarks: v.doctor.remarks,
        availability: v.doctor.availability,
        availabilityDays: parseAvailabilityDays(v.doctor.availabilityDays),
        availabilityFrom: v.doctor.availabilityFrom,
        availabilityTo: v.doctor.availabilityTo,
        availabilitySchedule: doctorSchedule(v.doctor),
      },
    })),
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const patientId = Number(body?.patientId);
  const doctorId = Number(body?.doctorId);
  const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod : "CASH";
  const freeReason = typeof body?.freeReason === "string" ? body.freeReason.trim() : "";
  // Part of the fee the desk waives (the doctor asked for it). A discount equal to the whole fee is a free visit.
  const requestedDiscount = body?.discount === undefined || body?.discount === null || body?.discount === "" ? 0 : Number(body.discount);
  const discountReasonText = (typeof body?.discountReason === "string" ? body.discountReason.trim() : "") || freeReason;

  if (!Number.isInteger(patientId) || !Number.isInteger(doctorId) || !["CASH", "CARD", "BANK_TRANSFER", "ONLINE", "FREE"].includes(paymentMethod)) {
    return NextResponse.json({ error: "Select a valid patient, doctor, and payment method." }, { status: 400 });
  }
  if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0) {
    return NextResponse.json({ error: "Enter a valid discount amount." }, { status: 400 });
  }
  if ((paymentMethod === "FREE" || requestedDiscount > 0) && !discountReasonText) {
    return NextResponse.json({ error: "Enter a reason for the discount or for waiving the consultation fee." }, { status: 400 });
  }
  if (discountReasonText.length > 255) {
    return NextResponse.json({ error: "The discount reason can be at most 255 characters." }, { status: 400 });
  }

  const currentDoctor = await db.doctor.findFirst({ where: { id: doctorId, active: true } });
  if (!currentDoctor) return NextResponse.json({ error: "Doctor not found." }, { status: 404 });

  try {
    const visit = await runTransaction(async (transaction) => {
      const [patient, doctor] = await Promise.all([
        transaction.patient.findUnique({ where: { id: patientId } }),
        transaction.doctor.findFirst({ where: { id: doctorId, active: true } }),
      ]);
      if (!patient || !doctor) throw new Error("Patient or doctor not found.");

      const now = new Date();
      const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      // visitDate is a `@db.Date` column: local midnight would be stored as the previous day
      // (see lib/date-range.ts), so anchor it to UTC midnight of today's local date.
      const visitDate = toDateColumnBoundary(new Date(`${dateKey}T00:00:00`));
      const sequenceKey = `OPD:${doctorId}:${dateKey}`;

      const sequence = await transaction.dailySequence.upsert({
        where: { sequenceKey },
        create: { sequenceKey, nextValue: 2 },
        update: { nextValue: { increment: 1 } },
      });
      let dailyToken = sequence.nextValue - 1;

      // Guard against stale sequence (e.g. from a previously rolled-back transaction):
      // find the highest existing token for this doctor today and use max+1 if needed.
      const lastVisit = await transaction.opdVisit.findFirst({
        where: { doctorId, visitDate },
        orderBy: { dailyToken: "desc" },
        select: { dailyToken: true },
      });
      if (lastVisit && lastVisit.dailyToken >= dailyToken) {
        dailyToken = lastVisit.dailyToken + 1;
        // Sync the sequence forward so future calls start from the right place
        await transaction.dailySequence.update({
          where: { sequenceKey },
          data: { nextValue: dailyToken + 1 },
        });
      }

      // The doctor's running "OPD No": the key has no date in it, so the count carries on from day to day.
      // The first time a doctor is counted it starts from the visits already on record, so doctors who
      // were using the system before this existed do not go back to 1. The row lock taken by the
      // increment makes two desks serve different numbers.
      const serialKey = `OPDSERIAL:${doctorId}`;
      const serialRow = await transaction.dailySequence.findUnique({ where: { sequenceKey: serialKey } });
      const serialStart = serialRow ? 0 : await transaction.opdVisit.count({ where: { doctorId } });
      const serialSequence = await transaction.dailySequence.upsert({
        where: { sequenceKey: serialKey },
        create: { sequenceKey: serialKey, nextValue: serialStart + 2 },
        update: { nextValue: { increment: 1 } },
      });
      let opdSerial = serialSequence.nextValue - 1;
      // Same stale-counter guard as the daily token above: never reuse a number that is already printed.
      const lastSerial = await transaction.opdVisit.aggregate({ where: { doctorId }, _max: { opdSerial: true } });
      if (lastSerial._max.opdSerial != null && lastSerial._max.opdSerial >= opdSerial) {
        opdSerial = lastSerial._max.opdSerial + 1;
        await transaction.dailySequence.update({ where: { sequenceKey: serialKey }, data: { nextValue: opdSerial + 1 } });
      }

      // Hospital-wide running count for the calendar year (all doctors together): 1 on the first OPD visit
      // of the year, then +1 for every slip. The yearly key makes it start again at 1 each January.
      const yearKey = `OPDYEAR:${now.getFullYear()}`;
      const yearSequence = await transaction.dailySequence.upsert({
        where: { sequenceKey: yearKey },
        create: { sequenceKey: yearKey, nextValue: 2 },
        update: { nextValue: { increment: 1 } },
      });
      const yearSerial = yearSequence.nextValue - 1;

      // OPD-DDMMYY-<year count>-<doctor ID, 3 digits>-<doctor's token today, 3 digits>, e.g. OPD-191126-1-007-001.
      const slipDate = `${dateKey.slice(8, 10)}${dateKey.slice(5, 7)}${dateKey.slice(2, 4)}`;
      const opdNumber = `OPD-${slipDate}-${yearSerial}-${String(doctorId).padStart(3, "0")}-${String(dailyToken).padStart(3, "0")}`;
      const listFee = Number(doctor.consultationFee);
      if (requestedDiscount > listFee) throw new Error(`The discount cannot be more than the consultation fee (PKR ${listFee}).`);
      // The whole fee waived, however it was asked for, is stored as a FREE visit so the free-visit counts keep working.
      const discount = paymentMethod === "FREE" ? listFee : Math.round(requestedDiscount * 100) / 100;
      const storedMethod = discount > 0 && discount >= listFee ? "FREE" : paymentMethod;
      const discountReason = discount > 0 ? discountReasonText : null;
      const chargedFee = Math.max(0, Math.round((listFee - discount) * 100) / 100);

      const createdVisit = await transaction.opdVisit.create({ data: { opdNumber, visitDate, dailyToken, opdSerial, patientId, doctorId, consultationFee: chargedFee, discountAmount: discount, discountReason, createdById: user.id } });
      await transaction.payment.create({
        data: {
          amount: chargedFee,
          method: storedMethod as "CASH",
          note: discountReason ?? undefined,
          opdVisitId: createdVisit.id,
          createdById: user.id,
        },
      });
      return { ...createdVisit, patient, doctor, storedMethod, discount, discountReason, listFee };
    });

    await db.auditLog.create({ data: { action: visit.discount > 0 ? "DISCOUNT" : "CREATE", entity: "OpdVisit", entityId: String(visit.id), userId: user.id, reason: visit.discountReason, afterJson: JSON.stringify({ opdNumber: visit.opdNumber, dailyToken: visit.dailyToken, opdSerial: visit.opdSerial, patientId, doctorId, paymentMethod: visit.storedMethod, listFee: visit.listFee, discount: visit.discount, charged: visit.consultationFee.toString() }) } });

    return NextResponse.json(
      {
      visit: {
        opdNumber: visit.opdNumber,
        dailyToken: visit.dailyToken,
        opdSerial: visit.opdSerial,
        createdAt: visit.createdAt,
        consultationFee: visit.consultationFee.toString(),
        discountAmount: String(visit.discount),
        discountReason: visit.discountReason,
        listFee: String(visit.listFee),
        status: "ACTIVE",
        paymentMethod: visit.storedMethod,
        freeReason: visit.storedMethod === "FREE" ? visit.discountReason : null,
        patient: {
          name: visit.patient.name,
          mrNumber: visit.patient.mrNumber,
          fatherName: visit.patient.fatherName,
          gender: visit.patient.gender,
          cnic: visit.patient.cnic,
          dateOfBirth: visit.patient.dateOfBirth,
          address: visit.patient.address,
          city: visit.patient.city,
        },
        doctor: {
          name: visit.doctor.name,
          specialization: visit.doctor.specialization,
          nameUrdu: visit.doctor.nameUrdu,
          specializationUrdu: visit.doctor.specializationUrdu,
          qualifications: visit.doctor.qualifications,
          qualificationsUrdu: visit.doctor.qualificationsUrdu,
          remarks: visit.doctor.remarks,
          availability: visit.doctor.availability,
          availabilityDays: parseAvailabilityDays(visit.doctor.availabilityDays),
          availabilityFrom: visit.doctor.availabilityFrom,
          availabilityTo: visit.doctor.availabilityTo,
          availabilitySchedule: doctorSchedule(visit.doctor),
        },
      },
    },
      { status: 201 }
    );
  } catch (error) {
    console.error("Unable to create OPD visit", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to create the OPD visit. Please try again." }, { status: 409 });
  }
}
