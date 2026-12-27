import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { machineList, machineResultInclude, serializeMachineResult } from "../../../../lib/lab-machine";

const day = (text: string | null) => (text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00+05:00`) : null);

// What the machine sent on the days from..to (Pakistan days, by the time it arrived here), newest first, and whether the
// connector is running. ?waiting=1: every patient result not used yet, whatever its day.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["LAB", "MANAGEMENT"]);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const waiting = params.get("waiting") === "1";
  const from = day(params.get("from"));
  const to = day(params.get("to"));
  if (!waiting && (!from || !to || to < from)) return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });

  const [rows, machines] = await Promise.all([
    db.labMachineResult.findMany({
      where: waiting ? { kind: "RESULT", status: "NEW" } : { receivedAt: { gte: from!, lt: new Date(to!.getTime() + 86_400_000) } },
      orderBy: { id: "desc" },
      take: waiting ? 200 : 1000,
      // The raw message can be long; it is read one at a time (results/[id]).
      omit: { raw: true },
      include: machineResultInclude,
    }),
    machineList(),
  ]);
  return NextResponse.json({ results: rows.map((row) => serializeMachineResult({ ...row, raw: "" })), machines });
}
