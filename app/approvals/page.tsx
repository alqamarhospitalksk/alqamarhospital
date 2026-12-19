"use client";

import { useState } from "react";
import { Badge, Box, Button, Flex, HStack, Input, NativeSelect, Stack, Text, Textarea } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck, faClockRotateLeft, faHourglassHalf, faMagnifyingGlass, faStore, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { usePolling } from "../use-polling";
import { useConfirm } from "../confirm-dialog";
import { TablePagination } from "../table-pagination";
import { DashboardBody, DashboardHeader, EmptyState, Panel, Segmented, ink, series, status as statusColors } from "../dashboard-ui";
import { ApprovalStatusBadge, ChangeRowsTable, stamp, type ApprovalView } from "../approval-ui";

// Management's Approvals page. One tab per section; "Store modifications" (corrections to the medical store's
// purchases, purchase returns and supplier payments) is the first. Each tab lists what is waiting, and the
// history of every decision with the record as it was, the values asked for, who asked, why, and who decided.
// More sections are added to SECTIONS (and lib/approvals.ts) later.

const SECTIONS = [{ key: "STORE", label: "Store modifications", icon: faStore }] as const;
type SectionKey = (typeof SECTIONS)[number]["key"];

const STORE_KINDS = [
  { value: "", label: "All kinds" },
  { value: "PURCHASE_EDIT", label: "Purchases (stock in)" },
  { value: "PURCHASE_RETURN_EDIT", label: "Purchase returns" },
  { value: "SUPPLIER_PAYMENT_EDIT", label: "Supplier payments" },
];

type View = "PENDING" | "DONE";

export default function ApprovalsPage() {
  const [section, setSection] = useState<SectionKey>("STORE");
  const [view, setView] = useState<View>("PENDING");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [requests, setRequests] = useState<ApprovalView[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [confirm, confirmDialog] = useConfirm();

  async function load(which: View = view, whichSection: SectionKey = section) {
    const res = await fetch(`/api/approvals?section=${whichSection}&status=${which}&take=500`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "Unable to load the approvals.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setRequests(data.requests ?? []);
    setPendingCount(data.pending ?? 0);
    setLoaded(true);
  }
  const reload = (which?: View) => load(which).catch(() => undefined);

  // New requests from the store show up without a manual refresh.
  usePolling(() => load(), 60000);

  async function decide(request: ApprovalView, action: "approve" | "reject") {
    const note = (notes[request.id] ?? "").trim();
    if (action === "reject" && !note) {
      toast.error("Enter why the change is rejected, so the store knows what to fix.");
      return;
    }
    const ok = await confirm(
      action === "approve"
        ? { title: `Approve request #${request.id}?`, message: `${request.entityLabel} will be changed now, as listed. Stock and supplier balances follow the corrected values.`, confirmLabel: "Approve and apply" }
        : { title: `Reject request #${request.id}?`, message: `${request.entityLabel} stays as it is. The store sees your note.`, confirmLabel: "Reject", tone: "danger" },
    );
    if (!ok) return;
    setBusyId(request.id);
    try {
      const res = await fetch(`/api/approvals/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Unable to save the decision.");
        return;
      }
      toast.success(action === "approve" ? `Request #${request.id} approved. ${request.entityLabel} has been changed.` : `Request #${request.id} rejected.`);
      setNotes((prev) => ({ ...prev, [request.id]: "" }));
      await reload();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setBusyId(null);
    }
  }

  const needle = search.trim().toLowerCase();
  const filtered = requests.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      (!needle || `${r.id} ${r.entityLabel} ${r.requestedBy} ${r.reviewedBy ?? ""} ${r.reason}`.toLowerCase().includes(needle)),
  );
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      {confirmDialog}
      <DashboardHeader
        eyebrow="Control"
        title="Approvals"
        subtitle="Changes staff have asked for. Nothing changes until you approve it, and every decision is kept here for later checking."
        actions={<RefreshButton onRefresh={() => reload()} />}
      />
      <DashboardBody>
        {/* One tab per section; more sections will be added here. */}
        <HStack gap="2" flexWrap="wrap">
          {SECTIONS.map((s) => (
            <Button
              key={s.key}
              size="sm"
              variant={section === s.key ? "solid" : "outline"}
              bg={section === s.key ? "#123d3b" : "white"}
              color={section === s.key ? "white" : "#123d3b"}
              borderColor="#c8dad5"
              onClick={() => {
                setSection(s.key);
                setPage(1);
                void load(view, s.key).catch(() => undefined);
              }}
            >
              <FontAwesomeIcon icon={s.icon} />&nbsp;{s.label}
              {pendingCount > 0 && section === s.key && <Badge ml="2" colorPalette="orange" borderRadius="full">{pendingCount}</Badge>}
            </Button>
          ))}
        </HStack>

        <Panel
          title={view === "PENDING" ? "Waiting for approval" : "History"}
          subtitle={view === "PENDING" ? "Check each change against the supplier's bill or receipt before approving." : "Every request and what was decided, newest first."}
          icon={view === "PENDING" ? faHourglassHalf : faClockRotateLeft}
          iconColor={view === "PENDING" ? statusColors.warning : series.teal}
          action={
            <Segmented
              options={[
                { value: "PENDING" as View, label: `Waiting (${pendingCount})` },
                { value: "DONE" as View, label: "History" },
              ]}
              value={view}
              onChange={(next) => {
                setView(next);
                setPage(1);
                void reload(next);
              }}
            />
          }
          bodyPadding={false}
        >
          <Flex px="5" py="3" gap="3" flexWrap="wrap" borderBottom="1px solid #edf2f0">
            <NativeSelect.Root size="sm" w="220px">
              <NativeSelect.Field value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}>
                {STORE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </NativeSelect.Field>
            </NativeSelect.Root>
            <HStack bg="white" border="1px solid #dbe5e1" borderRadius="8px" px="3" h="32px" w={{ base: "full", md: "320px" }}>
              <FontAwesomeIcon icon={faMagnifyingGlass} color="#77908b" />
              <Input size="sm" variant="flushed" placeholder="Record #, staff name or reason" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
              {search && (
                <Button size="xs" variant="ghost" color="#77908b" aria-label="Clear search" onClick={() => setSearch("")}>
                  <FontAwesomeIcon icon={faXmark} />
                </Button>
              )}
            </HStack>
          </Flex>

          {filtered.length === 0 ? (
            <EmptyState text={!loaded ? "Loading…" : view === "PENDING" ? "Nothing is waiting for approval." : "No decisions yet."} />
          ) : (
            <Stack gap="0">
              {visible.map((r) => (
                <Box key={r.id} px="5" py="4" borderBottom="1px solid #edf2f0">
                  <Flex justify="space-between" gap="3" flexWrap="wrap" mb="3">
                    <Box minW="0">
                      <HStack gap="2" flexWrap="wrap">
                        <Text fontWeight="800" color="#126b68">#{r.id} · {r.entityLabel}</Text>
                        <Badge colorPalette="teal" variant="subtle" borderRadius="full">{r.kindLabel}</Badge>
                        <ApprovalStatusBadge status={r.status} />
                      </HStack>
                      <Text fontSize="xs" color="#607d76" mt="1">Asked by <b>{r.requestedBy}</b> on {stamp(r.requestedAt)}</Text>
                      <Text fontSize="sm" color="#3e5e58" mt="1">Reason: {r.reason}</Text>
                      {r.reviewedAt && (
                        <Text fontSize="xs" color="#607d76" mt="1">
                          {r.status === "CANCELLED" ? "Withdrawn" : r.status === "APPROVED" ? "Approved" : "Rejected"} by <b>{r.reviewedBy}</b> on {stamp(r.reviewedAt)}
                          {r.reviewNote ? ` · Note: ${r.reviewNote}` : ""}
                        </Text>
                      )}
                    </Box>
                  </Flex>
                  <ChangeRowsTable rows={r.changeRows} />
                  {r.status === "PENDING" && (
                    <Flex mt="3" gap="3" align="flex-end" flexWrap="wrap">
                      <Box flex="1" minW="240px" maxW="520px">
                        <Text fontSize="xs" fontWeight="700" mb="1">Note (needed to reject)</Text>
                        <Textarea size="sm" rows={1} value={notes[r.id] ?? ""} onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))} placeholder="e.g. Checked against bill #4512" />
                      </Box>
                      <HStack gap="2">
                        <Button size="sm" variant="outline" borderColor="#e3c4cc" color="#a34258" disabled={busyId !== null} loading={busyId === r.id} onClick={() => void decide(r, "reject")}>
                          <FontAwesomeIcon icon={faXmark} />&nbsp;Reject
                        </Button>
                        <Button size="sm" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} disabled={busyId !== null} loading={busyId === r.id} onClick={() => void decide(r, "approve")}>
                          <FontAwesomeIcon icon={faCircleCheck} />&nbsp;Approve
                        </Button>
                      </HStack>
                    </Flex>
                  )}
                </Box>
              ))}
            </Stack>
          )}
          <TablePagination total={filtered.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
        </Panel>
      </DashboardBody>
    </Box>
  );
}
