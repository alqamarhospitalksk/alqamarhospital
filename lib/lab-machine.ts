import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { messageSegments, parseMachineMessage, type MachineInfo, type MachineResult, type MachineValue } from "./cbc-machine";
import { receiptPatient } from "./walk-in";

// Server side of the CBC machine link: the connector's key, storing what it sends, and tying a machine result to the
// test it was saved for. Reading the message itself is in lib/cbc-machine.ts.

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export class MachineResultError extends Error {}

// The key is shown once, when it is made; the database keeps only its hash.
export function newMachineKey() {
  const key = `cbc_${randomBytes(24).toString("base64url")}`;
  return { key, keyHash: sha256(key) };
}

export function machineByKey(request: Request) {
  const key = /^Bearer (\S{20,100})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return key ? db.labMachine.findUnique({ where: { keyHash: sha256(key) } }) : null;
}

// The connector reports about once a minute.
const ONLINE_MS = 3 * 60 * 1000;

export async function machineList(): Promise<MachineInfo[]> {
  const machines = await db.labMachine.findMany({ orderBy: { id: "asc" } });
  return machines.map((machine) => ({
    id: machine.id,
    name: machine.name,
    lastSeenAt: machine.lastSeenAt?.toISOString() ?? null,
    statusText: machine.statusText,
    online: machine.lastSeenAt !== null && Date.now() - machine.lastSeenAt.getTime() < ONLINE_MS,
  }));
}

// Pictures (histograms) make a message hundreds of KB and are not used: only their place is kept.
const withoutPictures = (raw: string) => raw.replace(/[^|\r\n\x0b\x1c]{2000,}/g, "[picture removed]");

// Stores one message. The same result sent again (the machine repeats it when it missed our answer) is kept once: the
// header is left out of the comparison because it carries the time of sending.
export async function storeMachineMessage(machineId: number, message: string) {
  // The database cannot hold a NUL character in every setup, and no message needs one.
  const raw = withoutPictures(message.replaceAll("\0", ""));
  const body = messageSegments(raw).filter((line) => !line.startsWith("MSH")).join("\r");
  const messageHash = sha256(`${machineId}\n${body || raw}`);
  const parsed = parseMachineMessage(raw);
  try {
    const saved = await db.labMachineResult.create({
      data: {
        machineId,
        messageHash,
        kind: parsed.kind,
        sampleId: parsed.sampleId,
        patientName: parsed.patientName,
        measuredAt: parsed.measuredAt,
        valuesJson: JSON.stringify(parsed.values),
        raw,
      },
    });
    return { id: saved.id, kind: parsed.kind, duplicate: false };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    return { id: null, kind: parsed.kind, duplicate: true };
  }
}

export const machineResultInclude = {
  machine: { select: { name: true } },
  usedBy: { select: { name: true, username: true } },
  receiptItem: { select: { nameAtSale: true, receipt: { select: { receiptNumber: true, walkInName: true, patient: true } } } },
} as const;

export function serializeMachineResult(row: Prisma.LabMachineResultGetPayload<{ include: typeof machineResultInclude }>): MachineResult {
  let values: MachineValue[] = [];
  try {
    values = JSON.parse(row.valuesJson);
  } catch {
    /* shown as an unread message */
  }
  return {
    id: row.id,
    machine: row.machine.name,
    kind: row.kind,
    status: row.status,
    sampleId: row.sampleId,
    patientName: row.patientName,
    measuredAt: row.measuredAt?.toISOString() ?? null,
    receivedAt: row.receivedAt.toISOString(),
    values,
    usedFor: row.receiptItem
      ? {
          receiptNumber: row.receiptItem.receipt.receiptNumber,
          patient: receiptPatient(row.receiptItem.receipt).name,
          test: row.receiptItem.nameAtSale,
          by: row.usedBy ? row.usedBy.name || row.usedBy.username : "",
        }
      : null,
  };
}

// Marks the machine result as the one saved for this test, inside the transaction that saves the values. One machine
// result belongs to one test: a second patient can never be given it. A test filled again from another machine result
// gives the earlier one back.
export async function linkMachineResult(transaction: Prisma.TransactionClient, id: number, receiptItemId: number, userId: number) {
  const linked = await transaction.labMachineResult.updateMany({
    where: { id, kind: "RESULT", OR: [{ status: "NEW" }, { status: "USED", receiptItemId }] },
    data: { status: "USED", receiptItemId, usedById: userId, usedAt: new Date() },
  });
  if (linked.count !== 1) throw new MachineResultError("That CBC machine result was already used for another test, or was set aside. Choose the machine result again.");
  await transaction.labMachineResult.updateMany({
    where: { receiptItemId, id: { not: id } },
    data: { status: "NEW", receiptItemId: null, usedById: null, usedAt: null },
  });
}
