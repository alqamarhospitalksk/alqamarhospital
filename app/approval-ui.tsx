"use client";

import { Badge, Box, Table, Text } from "@chakra-ui/react";
import { formatDate, formatTime } from "../lib/format-date";

// Shared by the Approvals page (management, Store Admin) and the store pages that ask for changes.

export type ChangeRow = { what: string; from: string; to: string };
export type ApprovalView = {
  id: number;
  section: string;
  kind: string;
  kindLabel: string;
  entityType: string;
  entityId: number;
  entityLabel: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  reason: string;
  requestedBy: string;
  requestedById: number;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  // Which sale a return or sale edit is about; null for the other kinds.
  detail?: string | null;
  changeRows: ChangeRow[];
};

const statusStyle: Record<ApprovalView["status"], { label: string; palette: string }> = {
  PENDING: { label: "Waiting for approval", palette: "orange" },
  APPROVED: { label: "Approved", palette: "green" },
  REJECTED: { label: "Rejected", palette: "red" },
  CANCELLED: { label: "Withdrawn", palette: "gray" },
};

export function ApprovalStatusBadge({ status }: { status: ApprovalView["status"] }) {
  const style = statusStyle[status] ?? { label: status, palette: "gray" };
  return <Badge colorPalette={style.palette} borderRadius="full" whiteSpace="nowrap">{style.label}</Badge>;
}

export const stamp = (value: string | null) => (value ? `${formatDate(value)} ${formatTime(value)}` : "");

// Before -> after, one row per value that changes. A sale return changes nothing on the sale: it shows what was sold
// next to what comes back.
export function ChangeRowsTable({ rows, kind }: { rows: ChangeRow[]; kind?: string }) {
  const isReturn = kind === "SALE_RETURN";
  if (rows.length === 0) return <Text fontSize="xs" color="#77908b">No detail available for this request.</Text>;
  return (
    <Box overflowX="auto" border="1px solid #edf2f0" borderRadius="8px">
      <Table.Root size="sm">
        <Table.Header>
          <Table.Row bg="#fafcfb">
            <Table.ColumnHeader fontSize="xs">What</Table.ColumnHeader>
            <Table.ColumnHeader fontSize="xs">{isReturn ? "Sold" : "Was"}</Table.ColumnHeader>
            <Table.ColumnHeader fontSize="xs">{isReturn ? "To return" : "Change to"}</Table.ColumnHeader>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((row, index) => (
            <Table.Row key={index}>
              <Table.Cell fontSize="xs" fontWeight="700" color="#123d3b">{row.what}</Table.Cell>
              <Table.Cell fontSize="xs" color={isReturn ? "#556e68" : "#a34258"} textDecoration={isReturn ? undefined : "line-through"}>{row.from}</Table.Cell>
              <Table.Cell fontSize="xs" color="#22633e" fontWeight="700">{row.to}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    </Box>
  );
}
