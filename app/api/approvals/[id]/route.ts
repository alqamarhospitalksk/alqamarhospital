import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth";
import { db } from "../../../../lib/db";
import { roleError } from "../../../../lib/roles";
import { runTransaction } from "../../../../lib/transaction";
import { APPROVAL_SECTIONS, approvalUsers, serializeApproval } from "../../../../lib/approvals";
import { ApprovalError, STORE_SECTION, applyStoreEdit } from "../../../../lib/store-approvals";
import { STORE_SALES_SECTION, applySaleRequest } from "../../../../lib/store-sale-approvals";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// approve / reject: only the role that decides the request's section (APPROVAL_SECTIONS). cancel: whoever asked withdraws a request that is still waiting.
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const denied = roleError(user, ["MANAGEMENT", "MEDICAL_STORE", "STORE_ADMIN"]);
  if (denied) return denied;

  const id = Number((await context.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const body = await request.json().catch(() => null);
  const action = text(body?.action).toLowerCase();
  const note = text(body?.note).slice(0, 500) || null;
  if (!["approve", "reject", "cancel"].includes(action)) return NextResponse.json({ error: "Choose approve, reject or cancel." }, { status: 400 });
  const target = await db.approvalRequest.findUnique({ where: { id }, select: { section: true, requestedById: true } });
  if (!target) return NextResponse.json({ error: "Request not found." }, { status: 404 });
  const rule = APPROVAL_SECTIONS[target.section];
  if (action !== "cancel" && user.role !== rule?.decider) return NextResponse.json({ error: `Only ${rule?.deciderLabel ?? "management"} can approve or reject this request.` }, { status: 403 });
  // An operator made Store Admin later still can't approve their own return.
  if (action === "approve" && target.section === STORE_SALES_SECTION && target.requestedById === user.id) return NextResponse.json({ error: "You asked for this yourself, so another Store Admin has to approve it." }, { status: 403 });
  if (action === "reject" && !note) return NextResponse.json({ error: "Enter why the change is rejected, so the store knows what to fix." }, { status: 400 });

  try {
    const result = await runTransaction(async (tx) => {
      const current = await tx.approvalRequest.findUnique({ where: { id } });
      if (!current) throw new ApprovalError("Request not found.");
      if (current.status !== "PENDING") throw new ApprovalError(`This request was already ${current.status.toLowerCase()}.`);
      if (action === "cancel" && current.requestedById !== user.id) throw new ApprovalError("Only the person who asked can withdraw this request.");

      // Claim the request first: of two managers pressing Approve at once, only one gets to apply it.
      const status = action === "approve" ? "APPROVED" : action === "reject" ? "REJECTED" : "CANCELLED";
      const claimed = await tx.approvalRequest.updateMany({
        where: { id, status: "PENDING" },
        data: { status, reviewedById: user.id, reviewedAt: new Date(), reviewNote: note },
      });
      if (claimed.count !== 1) throw new ApprovalError("This request was just decided by someone else.");

      let applied: unknown = null;
      if (action === "approve") {
        if (current.section === STORE_SECTION) applied = await applyStoreEdit(tx, current, user.id);
        else if (current.section === STORE_SALES_SECTION) applied = await applySaleRequest(tx, current);
        else throw new ApprovalError("This kind of request can't be approved yet.");
      }
      const saved = await tx.approvalRequest.findUniqueOrThrow({ where: { id }, include: approvalUsers });
      return { saved, applied, current };
    });

    const { saved, applied, current } = result;
    await db.auditLog.create({
      data: {
        action: action === "approve" ? "UPDATE" : "CANCEL",
        entity: action === "approve" ? current.entityType : "ApprovalRequest",
        entityId: String(action === "approve" ? current.entityId : current.id),
        userId: user.id,
        reason: action === "approve" ? `Approved request #${current.id}: ${current.reason}` : `${saved.status} request #${current.id}${note ? `: ${note}` : ""}`,
        beforeJson: action === "approve" ? current.beforeJson : null,
        afterJson: JSON.stringify({ requestId: current.id, status: saved.status, changes: JSON.parse(current.changesJson), applied }),
      },
    });
    return NextResponse.json({ request: serializeApproval(saved) });
  } catch (error) {
    if (error instanceof ApprovalError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
