import type { ApprovalRequest } from "@prisma/client";
import type { AppRole } from "./roles";
import { STORE_EDIT_KINDS, STORE_SECTION, describeChanges, isStoreEditKind } from "./store-approvals";
import { STORE_SALES_SECTION, STORE_SALE_KINDS, describeSale, describeSaleRequest, isStoreSaleKind } from "./store-sale-approvals";

// The Approvals page has one section per kind of decision, and each section has one role that decides it:
//  - STORE (management): corrections to purchases, purchase returns and supplier payments, lib/store-approvals.ts.
//  - STORE_SALES (Store Admin only, management neither sees nor decides it): sale returns and sale edits by store
//    operators, lib/store-sale-approvals.ts.
// `viewers` can list a section's requests. A new section adds its line here, its kinds, and its own "apply" step.
export const APPROVAL_SECTIONS: Record<string, { decider: AppRole; deciderLabel: string; viewers: AppRole[] }> = {
  [STORE_SECTION]: { decider: "MANAGEMENT", deciderLabel: "management", viewers: ["MANAGEMENT", "MEDICAL_STORE", "STORE_ADMIN"] },
  [STORE_SALES_SECTION]: { decider: "STORE_ADMIN", deciderLabel: "the Store Admin", viewers: ["STORE_ADMIN", "MEDICAL_STORE"] },
};
export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;

export function approvalKindLabel(kind: string) {
  if (isStoreSaleKind(kind)) return STORE_SALE_KINDS[kind].label;
  return isStoreEditKind(kind) ? STORE_EDIT_KINDS[kind].label : kind.replaceAll("_", " ").toLowerCase();
}

type WithUsers = ApprovalRequest & {
  requestedBy: { name: string | null; username: string };
  reviewedBy: { name: string | null; username: string } | null;
};

const who = (user: { name: string | null; username: string } | null) => (user ? user.name || user.username : null);

export function serializeApproval(request: WithUsers) {
  let before: unknown = null;
  let changes: unknown = null;
  try {
    before = JSON.parse(request.beforeJson);
    changes = JSON.parse(request.changesJson);
  } catch {
    // Shown without detail rather than failing the whole list.
  }
  return {
    id: request.id,
    section: request.section,
    kind: request.kind,
    kindLabel: approvalKindLabel(request.kind),
    entityType: request.entityType,
    entityId: request.entityId,
    entityLabel: request.entityLabel,
    status: request.status,
    reason: request.reason,
    requestedBy: who(request.requestedBy),
    requestedById: request.requestedById,
    requestedAt: request.requestedAt,
    reviewedBy: who(request.reviewedBy),
    reviewedAt: request.reviewedAt,
    reviewNote: request.reviewNote,
    // A sale return or edit also says which sale it is about.
    detail: isStoreSaleKind(request.kind) ? describeSale(request.beforeJson) : null,
    changeRows: isStoreSaleKind(request.kind) ? describeSaleRequest(request.kind, request.beforeJson, request.changesJson) : describeChanges(request.kind, request.beforeJson, request.changesJson),
    before,
    changes,
  };
}

export const approvalUsers = {
  requestedBy: { select: { name: true, username: true } },
  reviewedBy: { select: { name: true, username: true } },
} as const;
