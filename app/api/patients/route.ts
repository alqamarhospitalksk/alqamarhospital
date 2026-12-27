import { joinFamily, mobileInUse, patientsWithMobile } from "../../../lib/patient-family";
import { isGuardianRelation } from "../../../lib/guardian";
import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";

function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCnic(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 13);
  if (digits.length === 13) {
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  return clean(value);
}

function normalizeMobile(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length === 11) {
    return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  }
  return clean(value);
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT", "MEDICAL_STORE"]);
  if (denied) return denied;

  const url = new URL(request.url);
  const checkCnic = url.searchParams.get("checkCnic")?.trim();
  const excludeId = Number(url.searchParams.get("excludeId") || 0);

  if (checkCnic) {
    const existing = await db.patient.findFirst({
      where: {
        cnic: checkCnic,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, mrNumber: true, name: true, cnic: true },
    });
    return NextResponse.json({ exists: Boolean(existing), patient: existing });
  }

  // Everyone already registered with a mobile number, so the form can offer their family (lib/patient-family.ts).
  const checkMobile = url.searchParams.get("checkMobile")?.trim();
  if (checkMobile) {
    return NextResponse.json({ matches: await patientsWithMobile(normalizeMobile(checkMobile), excludeId) });
  }

  const query = url.searchParams.get("q")?.trim() ?? "";
  // MR numbers are stored zero-padded (MR-2026-000045), but the desk often types "MR-2026-45" or
  // "2026 45", which a plain "contains" never finds. Rebuild the stored form for those.
  const mrParts = /^(?:mr[\s-]*)?(\d{4})[\s-]+(\d{1,6})$/i.exec(query);
  const paddedMr = mrParts ? `MR-${mrParts[1]}-${mrParts[2].padStart(6, "0")}` : null;
  try {
  const patients = await db.patient.findMany({
    where: query
      ? {
          OR: [
            ...(paddedMr ? [{ mrNumber: paddedMr }] : []),
            { mrNumber: { contains: query } },
            { cnic: { contains: query } },
            { mobile: { contains: query } },
            { name: { contains: query } },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: 25,
    select: {
      id: true,
      mrNumber: true,
      name: true,
      fatherName: true,
      guardianRelation: true,
      familyId: true,
      cnic: true,
      mobile: true,
      dateOfBirth: true,
      gender: true,
      address: true,
      city: true,
      createdAt: true,
    },
  });

  return NextResponse.json({ patients });
  } catch (error) {
    // Without this a database problem (e.g. a host whose tables were never updated) is a bare 500
    // and the search box simply shows nothing. The code (and a missing column's name) says what to fix.
    console.error("Unable to search patients", error);
    // P2039 is Prisma's catch-all "database error": the database's own code and message are inside it.
    const failure = error as {
      code?: string;
      message?: string;
      meta?: { column?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } };
      cause?: { code?: string };
    } | null;
    const inner = failure?.meta?.driverAdapterError?.cause;
    const fromText = /Code: `([^`]*)`\. Message: `([^`]*)`/.exec(failure?.message ?? "");
    const dbCode = inner?.originalCode ? String(inner.originalCode) : fromText?.[1];
    const dbMessage = typeof inner?.originalMessage === "string" ? inner.originalMessage : fromText?.[2];
    const code = dbCode ? `${failure?.code} / database ${dbCode}` : failure?.cause?.code ?? failure?.code ?? "UNKNOWN";
    const detail = dbMessage
      ? `: ${dbMessage.slice(0, 200)}`
      : typeof failure?.meta?.column === "string" ? `, missing column ${failure.meta.column}` : "";
    return NextResponse.json({ error: `Unable to search patients. (error ${code}${detail})` }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const name = clean(body?.name);
  const fatherName = clean(body?.fatherName);
  const familyPatientId = Number(body?.familyPatientId ?? 0);
  // Father unless the form says otherwise (a screen opened before the choice existed sends nothing).
  const guardianRelation = clean(body?.guardianRelation).toUpperCase() || "FATHER";
  const cnic = normalizeCnic(clean(body?.cnic));
  const rawMobile = clean(body?.mobile);
  const mobile = rawMobile ? normalizeMobile(rawMobile) : "";
  const gender = clean(body?.gender);
  const address = clean(body?.address) || null;
  const city = clean(body?.city);
  const dateOfBirth = clean(body?.dateOfBirth);

  if (!name || !fatherName || !gender) {
    return NextResponse.json({ error: "Name, father/husband/guardian name, and gender are required." }, { status: 400 });
  }
  if (!isGuardianRelation(guardianRelation)) {
    return NextResponse.json({ error: "Select father, husband or guardian." }, { status: 400 });
  }
  if (!city) {
    return NextResponse.json({ error: "Enter the patient's city." }, { status: 400 });
  }
  if (city.length > 100) {
    return NextResponse.json({ error: "City is too long (100 characters at most)." }, { status: 400 });
  }

  if (cnic && !/^\d{5}-\d{7}-\d{1}$/.test(cnic)) {
    return NextResponse.json(
      { error: "Invalid CNIC format. Expected format: 16201-9398413-3." },
      { status: 400 }
    );
  }

  if (mobile) {
    const mobileClean = mobile.replace(/\D/g, "");
    if (!/^03\d{9}$/.test(mobileClean) || mobile.length !== 12) {
      return NextResponse.json(
        { error: "Invalid mobile number. Expected format: 0300-5676121." },
        { status: 400 }
      );
    }
  }

  if (dateOfBirth && Number.isNaN(Date.parse(dateOfBirth))) {
    return NextResponse.json({ error: "Enter a valid date of birth." }, { status: 400 });
  }

  try {
    // A CNIC is one person's; a mobile number may be shared inside a family, once the desk has picked that family.
    const duplicate = cnic ? await db.patient.findFirst({ where: { cnic }, select: { mrNumber: true } }) : null;
    if (duplicate) {
      return NextResponse.json({ error: `A patient with this CNIC already exists (${duplicate.mrNumber}).` }, { status: 409 });
    }
    const sameMobile = await patientsWithMobile(mobile);
    const chosen = sameMobile.find((member) => member.id === familyPatientId);
    if (sameMobile.length > 0 && !chosen) return NextResponse.json(mobileInUse(sameMobile), { status: 409 });

    const patient = await db.$transaction(async (transaction) => {
      const familyId = chosen ? await joinFamily(transaction, chosen, sameMobile) : null;
      const created = await transaction.patient.create({
        data: {
          // Temporary value, replaced with the real MR number just below. Must fit mr_number (30 characters).
          mrNumber: `TMP-${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`,
          name,
          fatherName,
          guardianRelation,
          familyId,
          cnic: cnic || null,
          mobile: mobile || "",
          gender,
          address,
          city,
          dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
          createdById: user.id,
        },
      });

      const mrNumber = `MR-${new Date().getFullYear()}-${String(created.id).padStart(6, "0")}`;
      return transaction.patient.update({ where: { id: created.id }, data: { mrNumber } });
    });

    await db.auditLog.create({
      data: {
        action: "CREATE",
        entity: "Patient",
        entityId: String(patient.id),
        userId: user.id,
        afterJson: JSON.stringify({ mrNumber: patient.mrNumber, name: patient.name, mobile: patient.mobile, guardianRelation, familyId: patient.familyId }),
      },
    });

    return NextResponse.json({ patient }, { status: 201 });
  } catch (error) {
    // Logged in full for the server log; the screen gets only a short code (never a password or address).
    console.error("Unable to save the patient", error);
    const code = (error as { code?: string; cause?: { code?: string } } | null)?.cause?.code ?? (error as { code?: string } | null)?.code ?? "UNKNOWN";
    return NextResponse.json({ error: `Unable to save the patient. Please try again. (error ${code})` }, { status: 500 });
  }
}
