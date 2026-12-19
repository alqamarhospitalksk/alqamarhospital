import type { ApprovalRequest } from "@prisma/client";
import { STORE_EDIT_KINDS, STORE_SECTION, describeChanges, isStoreEditKind } from "./store-approvals";

// The Approvals page (management) has one tab per section. Store record corrections are the first; a new
// section adds its kinds here and its own "apply" step next to lib/store-approvals.ts.
export const APPROVAL_SECTIONS = [{ key: STORE_SECTION, label: "Store modifications" }] as const;
export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;

export function approvalKindLabel(kind: string) {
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
    changeRows: describeChanges(request.kind, request.beforeJson, request.changesJson),
    before,
    changes,
  };
}

export const approvalUsers = {
  requestedBy: { select: { name: true, username: true } },
  reviewedBy: { select: { name: true, username: true } },
} as const;
