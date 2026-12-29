"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Box, Button, Flex, Grid, Heading, HStack, Table, Text } from "@chakra-ui/react";
import { faCoins, faHourglassHalf, faSkullCrossbones } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { formatDate } from "../../../lib/format-date";
import { clinicNow } from "../../../lib/clinic-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfMoney, pdfNum } from "../../table-pdf";
import { SearchBox, matchesSearch, searchFilterLabel } from "../../search-box";
import { StatCard } from "../../stat-card";
import { TablePagination } from "../../table-pagination";

type Batch = {
  batchId: number;
  medicineName: string;
  unit: string;
  batchNumber: string | null;
  expiryDate: string;
  daysLeft: number;
  quantity: number;
  costValue: number;
  supplierId: number;
  supplierName: string;
};
type Filter = "expired" | "30" | "60" | "90" | "all";

const filters: { value: Filter; label: string }[] = [
  { value: "expired", label: "Already expired" },
  { value: "30", label: "Within 30 days" },
  { value: "60", label: "Within 60 days" },
  { value: "90", label: "Within 90 days" },
  { value: "all", label: "All stock" },
];

const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;

function matches(batch: Batch, filter: Filter) {
  if (filter === "all") return true;
  if (filter === "expired") return batch.daysLeft < 0;
  return batch.daysLeft >= 0 && batch.daysLeft <= Number(filter);
}

export default function ExpiryTrackerPage() {
  const router = useRouter();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [canWriteOff, setCanWriteOff] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("30");
  const [search, setSearch] = useState("");
  const [writingOffId, setWritingOffId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  async function load() {
    try {
      const res = await fetch("/api/medical-store/expiry");
      const data = await res.json();
      if (res.ok) {
        setBatches(data.batches ?? []);
        setCanWriteOff(Boolean(data.canWriteOff));
      } else toast.error(data.error ?? "Unable to load expiry data.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function writeOff(batch: Batch) {
    setWritingOffId(batch.batchId);
    try {
      const res = await fetch("/api/medical-store/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: batch.batchId,
          type: "EXPIRED",
          quantity: batch.quantity,
          reason: batch.daysLeft < 0 ? "Expired stock written off from Expiry Tracker" : `Written off ${batch.daysLeft} day(s) before expiry from Expiry Tracker`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Unable to write off this batch.");
        return;
      }
      toast.success(`${batch.quantity} ${batch.unit.toLowerCase()} of ${batch.medicineName} written off.`);
      await load();
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setWritingOffId(null);
    }
  }

  function confirmWriteOff(batch: Batch) {
    toast.warn(
      ({ closeToast }) => (
        <Box>
          <Text fontSize="sm" fontWeight="700" mb="1">Write off {batch.medicineName}?</Text>
          <Text fontSize="xs" mb="3">
            All {batch.quantity} {batch.unit.toLowerCase()} in this batch will be removed from stock and {money(batch.costValue)} will be recorded as store wastage.
          </Text>
          <HStack gap="2" justify="flex-end">
            <Button size="xs" variant="outline" onClick={closeToast}>Cancel</Button>
            <Button
              size="xs"
              bg="#a34258"
              color="white"
              _hover={{ bg: "#8a3549" }}
              onClick={() => {
                closeToast();
                void writeOff(batch);
              }}
            >
              Write Off
            </Button>
          </HStack>
        </Box>
      ),
      { toastId: `write-off-${batch.batchId}`, autoClose: false, closeOnClick: false, draggable: false }
    );
  }

  const shown = batches.filter((b) => matches(b, filter) && matchesSearch(search, [b.medicineName, b.batchNumber, b.supplierName]));
  // A write-off can empty the last page; fall back to the last page that still has rows.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(shown.length / pageSize)));
  const visible = shown.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const expired = batches.filter((b) => b.daysLeft < 0);
  const within30 = batches.filter((b) => b.daysLeft >= 0 && b.daysLeft <= 30);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Expiry Tracker</Heading>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Grid templateColumns={{ base: "1fr", sm: "repeat(3, 1fr)" }} gap="4" mb="6">
          <StatCard label="Already expired" value={loading ? "…" : `${expired.length} batch${expired.length === 1 ? "" : "es"}`} icon={faSkullCrossbones} color="#7c2d2d" />
          <StatCard label="Expiring within 30 days" value={loading ? "…" : `${within30.length} batch${within30.length === 1 ? "" : "es"}`} icon={faHourglassHalf} color="#a34258" />
          <StatCard label="Value at risk (30 days + expired)" value={loading ? "…" : money([...expired, ...within30].reduce((sum, b) => sum + b.costValue, 0))} icon={faCoins} color="#b26732" />
        </Grid>

        <Flex gap="3" mb="4" flexWrap="wrap" align="center" justify="space-between">
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search medicine, batch # or supplier" />
          <HStack gap="2" flexWrap="wrap" justify="flex-end">
            {filters.map((f) => (
              <Button
                key={f.value}
                size="sm"
                variant={filter === f.value ? "solid" : "outline"}
                bg={filter === f.value ? "linear-gradient(135deg, #1a8070 0%, #0f5a52 100%)" : "white"}
                color={filter === f.value ? "white" : "#3e5e58"}
                borderColor={filter === f.value ? "transparent" : "#c8dad5"}
                borderRadius="8px"
                fontWeight="700"
                boxShadow={filter === f.value ? "0 2px 8px rgba(26,128,112,0.25)" : "none"}
                onClick={() => { setFilter(f.value); setPage(1); }}
              >
                {f.label}
              </Button>
            ))}
            {/* The batches the table shows for the chosen filter. */}
            <TablePdfButton
              build={() => ({
                title: "Expiry tracker",
                filter: pdfFilter([filters.find((f) => f.value === filter)?.label, `as of ${formatDate(clinicNow())}`, searchFilterLabel(search)]),
                summary: [
                  { label: "Batches", value: String(shown.length) },
                  { label: "Value at cost", value: `PKR ${pdfMoney(shown.reduce((sum, b) => sum + b.costValue, 0))}` },
                ],
                sections: [{
                  columns: [pdfCol("Medicine"), pdfCol("Batch"), pdfCol("Expiry"), pdfCol("Status"), pdfNum("Quantity"), pdfNum("Value (cost)"), pdfCol("Supplier")],
                  rows: shown.map((b) => [
                    b.medicineName,
                    b.batchNumber ?? "",
                    formatDate(b.expiryDate.slice(0, 10)),
                    b.daysLeft < 0 ? `Expired ${-b.daysLeft} day${b.daysLeft === -1 ? "" : "s"} ago` : b.daysLeft === 0 ? "Expires today" : `${b.daysLeft} day${b.daysLeft === 1 ? "" : "s"} left`,
                    `${b.quantity} ${b.unit.toLowerCase()}`,
                    pdfMoney(b.costValue),
                    b.supplierName,
                  ]),
                  totals: ["Total", "", "", "", "", pdfMoney(shown.reduce((sum, b) => sum + b.costValue, 0)), ""],
                }],
              })}
            />
          </HStack>
        </Flex>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader>Batch</Table.ColumnHeader>
                  <Table.ColumnHeader>Expiry</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Quantity</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Value (cost)</Table.ColumnHeader>
                  <Table.ColumnHeader>Supplier</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shown.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={7}>
                      <Text py="8" textAlign="center" color="#77908b" fontSize="sm">{loading ? "Loading…" : search.trim() ? "No batch in this range matches your search." : "Nothing in this range."}</Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visible.map((b) => (
                    <Table.Row key={b.batchId}>
                      <Table.Cell fontWeight="700" fontSize="sm">{b.medicineName}</Table.Cell>
                      <Table.Cell fontSize="xs">{b.batchNumber ?? "—"}</Table.Cell>
                      <Table.Cell>
                        <Text fontSize="sm">{new Date(b.expiryDate).toLocaleDateString("en-GB", { timeZone: "UTC" })}</Text>
                        <Badge colorPalette={b.daysLeft < 0 ? "red" : b.daysLeft <= 30 ? "orange" : b.daysLeft <= 90 ? "yellow" : "green"} borderRadius="full" mt="1">
                          {b.daysLeft < 0 ? `Expired ${-b.daysLeft} day${b.daysLeft === -1 ? "" : "s"} ago` : b.daysLeft === 0 ? "Expires today" : `${b.daysLeft} day${b.daysLeft === 1 ? "" : "s"} left`}
                        </Badge>
                      </Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{b.quantity} {b.unit.toLowerCase()}</Table.Cell>
                      <Table.Cell textAlign="right" fontSize="sm">{money(b.costValue)}</Table.Cell>
                      <Table.Cell fontSize="xs">{b.supplierName}</Table.Cell>
                      <Table.Cell textAlign="right">
                        <HStack gap="2" justify="flex-end">
                          <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => router.push(`/medical-store/returns/purchase?supplierId=${b.supplierId}`)}>
                            Return to supplier
                          </Button>
                          {canWriteOff && (
                            <Button size="xs" bg="#a34258" color="white" _hover={{ bg: "#8a3549" }} loading={writingOffId === b.batchId} onClick={() => confirmWriteOff(b)}>
                              Write off
                            </Button>
                          )}
                        </HStack>
                      </Table.Cell>
                    </Table.Row>
                  ))
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={shown.length} page={currentPage} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </Box>
      </Box>
    </Box>
  );
}
