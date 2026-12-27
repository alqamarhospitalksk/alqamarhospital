import { NextResponse } from "next/server";
import { db } from "../../../../lib/db";
import { machineByKey, storeMachineMessage } from "../../../../lib/lab-machine";

// Called by the connector on the lab PC (lab-machine/cbc-connector.ps1), not by a person: it signs in with the
// machine's key instead of a session. It may only do two things: say it is alive, and hand over a machine message.
//   { status: "..." }        about once a minute
//   { message: "<base64>" }  one message, exactly as the machine sent it
const MAX_BASE64 = 8 * 1024 * 1024;

export async function POST(request: Request) {
  const machine = await machineByKey(request);
  if (!machine) return NextResponse.json({ error: "This connector's key is not valid. Press New key on the CBC machine page and run the new setup.cmd." }, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BASE64) return NextResponse.json({ error: "The message is too large." }, { status: 413 });
  const body = await request.json().catch(() => null);
  const status = typeof body?.status === "string" ? body.status.slice(0, 255) : null;
  await db.labMachine.update({ where: { id: machine.id }, data: { lastSeenAt: new Date(), ...(status === null ? {} : { statusText: status }) } });

  if (typeof body?.message !== "string") {
    return status === null ? NextResponse.json({ error: "A status or a message is required." }, { status: 400 }) : NextResponse.json({ ok: true, machine: machine.name });
  }
  if (body.message.length > MAX_BASE64) return NextResponse.json({ error: "The message is too large." }, { status: 413 });
  const message = Buffer.from(body.message, "base64").toString("utf8");
  if (!message.trim()) return NextResponse.json({ error: "The message is empty." }, { status: 400 });
  return NextResponse.json({ ok: true, ...(await storeMachineMessage(machine.id, message)) });
}
