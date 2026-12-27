import type { Prisma } from "@prisma/client";
import { db } from "./db";

// A mobile number belongs to one family: children are often registered with their father's number. Registering
// someone with a number already in use therefore needs the desk to pick the family's existing record; "not this
// family" means another number has to be entered. Everyone in a family carries the same Patient.familyId (the id of
// the patient it started from).

type Client = Prisma.TransactionClient | typeof db;

export const familyMemberSelect = { id: true, mrNumber: true, name: true, fatherName: true, guardianRelation: true, gender: true, dateOfBirth: true, familyId: true } as const;

// The patients already registered with this mobile number, oldest first.
export function patientsWithMobile(mobile: string, excludeId = 0, client: Client = db) {
  if (!mobile) return Promise.resolve([]);
  return client.patient.findMany({ where: { mobile, ...(excludeId ? { id: { not: excludeId } } : {}) }, orderBy: { id: "asc" }, take: 50, select: familyMemberSelect });
}

type Member = { id: number; familyId: number | null };

// Puts the family of `chosen` on everyone who shares the number (older records are not linked yet) and returns the
// family number for the patient being saved. Runs inside the caller's transaction.
export async function joinFamily(transaction: Prisma.TransactionClient, chosen: Member, sameMobile: Member[]) {
  const familyId = chosen.familyId ?? chosen.id;
  const unlinked = [chosen, ...sameMobile].filter((member) => member.familyId === null).map((member) => member.id);
  if (unlinked.length) await transaction.patient.updateMany({ where: { id: { in: unlinked }, familyId: null }, data: { familyId } });
  return familyId;
}

// What the desk is told when the number is taken and no family was picked. `code` and `matches` let the form show the choice.
export function mobileInUse(matches: Awaited<ReturnType<typeof patientsWithMobile>>) {
  const first = matches[0];
  return {
    error: `This mobile number is already used by ${first.name} (${first.mrNumber}). Select their family to link this patient, or enter another mobile number.`,
    code: "MOBILE_IN_USE",
    matches,
  };
}
