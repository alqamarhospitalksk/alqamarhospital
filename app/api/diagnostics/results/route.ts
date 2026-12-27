import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { roleError } from "../../../../lib/roles";
import { db } from "../../../../lib/db";
import { WALK_IN_DOCTOR_LABEL, receiptPatient } from "../../../../lib/walk-in";
import { serializeResultItem } from "../../../../lib/lab-catalog";

function money(value: { toString(): string }) {
  return value.toString();
}

// "YYYY-MM-DD" -> local (Asia/Karachi) midnight of that day, or null when it is not a real date.
function parseDay(value: string | null) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(day.getTime()) ? null : day;
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["OPERATOR", "MANAGEMENT", "LAB"]);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const moduleFilter = params.get("module")?.trim().toUpperCase();
  // from..to (YYYY-MM-DD, clinic time): only the receipts of those days. walkIn=true: the walk-in record
  // (no OPD visit, no admission), which always needs a range.
  const walkInOnly = params.get("walkIn") === "true";
  const ranged = walkInOnly || params.has("from") || params.has("to");
  let createdAt: { gte: Date; lt: Date } | undefined;
  if (ranged) {
    const from = parseDay(params.get("from"));
    const to = parseDay(params.get("to"));
    if (!from || !to || to < from) {
      return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
    }
    createdAt = { gte: from, lt: new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1) };
  }

  const receipts = await db.diagnosticReceipt.findMany({
    where: {
      status: { not: "CANCELLED" },
      ...(moduleFilter ? { module: moduleFilter } : {}),
      ...(ranged ? { createdAt } : {}),
      ...(walkInOnly ? { opdVisitId: null, admissionId: null } : {}),
    },
    orderBy: { id: "desc" },
    // Without a range the list only needs recent receipts; a chosen range is covered whole.
    take: ranged ? 2000 : 200,
    include: {
      patient: true,
      doctor: true,
      opdVisit: true,
      admission: { select: { admissionNumber: true, roomLabel: true } },
      printedBy: { select: { username: true } },
      items: {
        orderBy: { id: "asc" },
        include: {
          resultUploadedBy: { select: { username: true } },
          resultValues: { orderBy: { sortOrder: "asc" } },
        },
      },
      payments: { select: { amount: true, method: true, status: true } },
    },
  });

  return NextResponse.json({
    receipts: receipts
      .map((r) => {
        const items = r.items.map((item) => ({
          ...serializeResultItem(item),
          price: money(item.priceAtSale),
          resultUploadedBy: item.resultUploadedBy?.username ?? null,
        }));
        const resultStatus = items.length > 0 && items.every((i) => i.done) ? "DONE" : "PENDING";
        return {
          id: r.id,
          receiptNumber: r.receiptNumber,
          module: r.module,
          moduleToken: r.moduleToken,
          total: money(r.total),
          status: r.status,
          resultStatus,
          createdAt: r.createdAt,
          opdNumber: r.opdVisit?.opdNumber ?? null,
          // Set for tests ordered for an admitted patient (billed on the admission, not paid at the counter).
          admissionNumber: r.admission?.admissionNumber ?? null,
          roomLabel: r.admission?.roomLabel ?? null,
          printedAt: r.printedAt,
          printedBy: r.printedBy?.username ?? null,
          patient: receiptPatient(r),
          doctor: { name: r.doctor?.name ?? WALK_IN_DOCTOR_LABEL },
          items,
          payments: r.payments.map((p) => ({ amount: money(p.amount), method: p.method, status: p.status })),
        };
      }),
  });
}
