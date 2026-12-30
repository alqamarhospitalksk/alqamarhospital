import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "../../../lib/auth";
import { db } from "../../../lib/db";
import { roleError } from "../../../lib/roles";
import { runTransaction } from "../../../lib/transaction";
import { APPROVAL_SECTIONS, APPROVAL_STATUSES, approvalUsers, serializeApproval } from "../../../lib/approvals";
import { ApprovalError, STORE_EDIT_KINDS, STORE_SECTION, entityLabelOf, isStoreEditKind, readChanges, snapshotFor } from "../../../lib/store-approvals";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// Lists one section's approval requests, for the roles that may see it (APPROVAL_SECTIONS): the one that decides,
// and the store, so its pages can mark records with a request waiting and show what happened to earlier ones.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "MEDICAL_STORE", "STORE_ADMIN"]);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const section = text(params.get("section")).toUpperCase() || STORE_SECTION;
  const status = text(params.get("status")).toUpperCase();
  const kind = text(params.get("kind")).toUpperCase();
  const take = Math.min(500, Math.max(1, Number(params.get("take")) || 200));
  if (!APPROVAL_SECTIONS[section]?.viewers.some((role) => role === user.role)) return NextResponse.json({ error: "You do not have access to this." }, { status: 403 });

  const where: Prisma.ApprovalRequestWhereInput = { section };
  // "DONE" = everything already decided (the history list).
  if (status === "DONE") where.status = { not: "PENDING" };
  else if ((APPROVAL_STATUSES as readonly string[]).includes(status)) where.status = status;
  if (kind) where.kind = kind;

  const [requests, pending] = await Promise.all([
    db.approvalRequest.findMany({ where, orderBy: { id: "desc" }, take, include: approvalUsers }),
    db.approvalRequest.count({ where: { section, status: "PENDING" } }),
  ]);
  return NextResponse.json({ requests: requests.map(serializeApproval), pending });
}

// A store operator asks for a correction. Nothing changes until management approves it.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE", "STORE_ADMIN", "MANAGEMENT"]);
  if (denied) return denied;

  const body = await request.json().catch(() => null);
  const kind = text(body?.kind).toUpperCase();
  const entityId = Number(body?.entityId);
  const reason = text(body?.reason).slice(0, 500);
  if (!isStoreEditKind(kind)) return NextResponse.json({ error: "Unknown kind of change." }, { status: 400 });
  if (!Number.isInteger(entityId) || entityId <= 0) return NextResponse.json({ error: "Select the record to change." }, { status: 400 });
  if (!reason) return NextResponse.json({ error: "Enter the reason for the change, for management." }, { status: 400 });
  const entityType = STORE_EDIT_KINDS[kind].entityType;

  try {
    const created = await runTransaction(async (tx) => {
      const before = await snapshotFor(tx, kind, entityId);
      if (!before) throw new ApprovalError("That record was not found.");
      // One open request per record, so management never has to choose between two versions.
      const open = await tx.approvalRequest.findFirst({ where: { entityType, entityId, status: "PENDING" }, select: { id: true } });
      if (open) throw new ApprovalError(`A change to this record is already waiting for approval (request #${open.id}).`);
      const changes = readChanges(kind, body?.changes, before);
      return tx.approvalRequest.create({
        data: {
          section: STORE_SECTION,
          kind,
          entityType,
          entityId,
          entityLabel: entityLabelOf(kind, before, entityId),
          reason,
          beforeJson: JSON.stringify(before),
          changesJson: JSON.stringify(changes),
          requestedById: user.id,
        },
        include: approvalUsers,
      });
    });

    await db.auditLog.create({
      data: { action: "CREATE", entity: "ApprovalRequest", entityId: String(created.id), userId: user.id, reason, afterJson: JSON.stringify({ kind, entityType, entityId, changes: JSON.parse(created.changesJson) }) },
    });
    return NextResponse.json({ request: serializeApproval(created) }, { status: 201 });
  } catch (error) {
    if (error instanceof ApprovalError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
