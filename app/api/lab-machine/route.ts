import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth";
import { roleError } from "../../../lib/roles";
import { db } from "../../../lib/db";
import { newMachineKey } from "../../../lib/lab-machine";

// Makes the key the connector on the lab PC signs in with: for a new machine ({ name }), or a new key for one that is
// already here ({ id }), after which its old key stops working. The key is in this answer only.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB", "MANAGEMENT"]);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const id = body?.id === undefined ? null : Number(body.id);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const { key, keyHash } = newMachineKey();

  if (id !== null) {
    const existing = Number.isInteger(id) ? await db.labMachine.findUnique({ where: { id } }) : null;
    if (!existing) return NextResponse.json({ error: "Machine not found." }, { status: 404 });
    await db.labMachine.update({ where: { id: existing.id }, data: { keyHash, lastSeenAt: null, statusText: null } });
    await db.auditLog.create({ data: { action: "UPDATE", entity: "LabMachine", entityId: String(existing.id), userId: user.id, afterJson: JSON.stringify({ newKey: true }) } });
    return NextResponse.json({ machine: { id: existing.id, name: existing.name }, key });
  }
  if (!name || name.length > 100) return NextResponse.json({ error: "Enter the machine's name (at most 100 characters)." }, { status: 400 });
  const machine = await db.labMachine.create({ data: { name, keyHash, createdById: user.id } });
  await db.auditLog.create({ data: { action: "CREATE", entity: "LabMachine", entityId: String(machine.id), userId: user.id, afterJson: JSON.stringify({ name }) } });
  return NextResponse.json({ machine: { id: machine.id, name: machine.name }, key }, { status: 201 });
}
