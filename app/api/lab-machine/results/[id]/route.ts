import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth";
import { roleError } from "../../../../../lib/roles";
import { db } from "../../../../../lib/db";
import { messageSegments } from "../../../../../lib/cbc-machine";
import { machineResultInclude, serializeMachineResult } from "../../../../../lib/lab-machine";

async function authorize(context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  const denied = roleError(user, ["LAB", "MANAGEMENT"]);
  if (denied) return { error: denied };
  const id = Number((await context.params).id);
  const row = Number.isInteger(id) ? await db.labMachineResult.findUnique({ where: { id }, include: machineResultInclude }) : null;
  return row ? { user, row } : { error: NextResponse.json({ error: "Machine result not found." }, { status: 404 }) };
}

// One result with the message exactly as the machine sent it, a segment per line.
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorize(context);
  if ("error" in auth) return auth.error;
  return NextResponse.json({ result: serializeMachineResult(auth.row), raw: messageSegments(auth.row.raw).join("\n").slice(0, 50_000) });
}

// Sets a result aside (a test run, a repeat) so it is no longer offered, or brings it back. Never one that is in use.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorize(context);
  if ("error" in auth) return auth.error;
  const body = await request.json().catch(() => null);
  if (typeof body?.ignored !== "boolean") return NextResponse.json({ error: "Choose to set this result aside or bring it back." }, { status: 400 });
  const changed = await db.labMachineResult.updateMany({
    where: { id: auth.row.id, status: body.ignored ? "NEW" : "IGNORED" },
    data: { status: body.ignored ? "IGNORED" : "NEW" },
  });
  if (changed.count !== 1) return NextResponse.json({ error: "This result was changed by someone else. Refresh the page." }, { status: 409 });
  await db.auditLog.create({ data: { action: "UPDATE", entity: "LabMachineResult", entityId: String(auth.row.id), userId: auth.user.id, afterJson: JSON.stringify({ status: body.ignored ? "IGNORED" : "NEW" }) } });
  return NextResponse.json({ ok: true });
}
