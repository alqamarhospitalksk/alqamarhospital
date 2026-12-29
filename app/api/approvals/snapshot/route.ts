import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { roleError } from "../../../../lib/roles";
import { STORE_EDIT_KINDS, isStoreEditKind, snapshotFor } from "../../../../lib/store-approvals";

// The editable values of a store record, to fill in the "Request edit" form. These are the same values a request
// stores as "before" and that approval compares against.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MEDICAL_STORE", "STORE_ADMIN", "MANAGEMENT"]);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const kind = (params.get("kind") ?? "").toUpperCase();
  const entityId = Number(params.get("entityId"));
  if (!isStoreEditKind(kind) || !Number.isInteger(entityId)) return NextResponse.json({ error: "Invalid record." }, { status: 400 });

  const snapshot = await snapshotFor(db, kind, entityId);
  if (!snapshot) return NextResponse.json({ error: "That record was not found." }, { status: 404 });
  const pending = await db.approvalRequest.findFirst({ where: { entityType: STORE_EDIT_KINDS[kind].entityType, entityId, status: "PENDING" }, select: { id: true } });
  return NextResponse.json({ snapshot, pendingRequestId: pending?.id ?? null });
}
