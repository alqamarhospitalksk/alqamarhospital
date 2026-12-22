"use client";

import { use, useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Heading, HStack, Link, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowLeft } from "@fortawesome/free-solid-svg-icons";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { TablePagination } from "../../../table-pagination";
import { SearchBox, matchesSearch } from "../../../search-box";

type Movement = {
  id: number;
  type: string;
  change: number;
  quantity: number;
  beforeQuantity: number;
  afterQuantity: number;
  batchNumber: string | null;
  reference: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
};
type History = { medicine: { id: number; name: string; unit: string; currentStock: number }; movements: Movement[] };
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const typeLabels: Record<string, { label: string; color: string }> = {
  OPENING_STOCK: { label: "Opening stock", color: "gray" },
  PURCHASE: { label: "Purchased", color: "green" },
  SALE: { label: "Sold", color: "blue" },
  ADJUSTMENT_IN: { label: "Added (adjustment)", color: "teal" },
  ADJUSTMENT_OUT: { label: "Removed (adjustment)", color: "orange" },
  SALE_RETURN: { label: "Customer returned", color: "purple" },
  PURCHASE_RETURN: { label: "Returned to supplier", color: "red" },
};

const STOCK_PAGE = "/medical-store/stock";

// One medicine's stock movements, opened with "View history" on the Stock page (?medicineId=…).
export default function StockHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  const router = useRouter();
  const query = use(searchParams);
  const rawId = Array.isArray(query.medicineId) ? query.medicineId[0] : query.medicineId;
  const medicineId = rawId && /^\d+$/.test(rawId) ? rawId : null;

  const [movementSearch, setMovementSearch] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [loading, setLoading] = useState(Boolean(medicineId));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    if (!medicineId) return;
    let cancelled = false;
    fetch(`/api/medical-store/stock-history?medicineId=${medicineId}`)
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) setHistory(data);
        else toast.error(data.error ?? "Unable to load stock history.");
      })
      .catch(() => { if (!cancelled) toast.error("Unable to reach the clinic server."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [medicineId]);

  const unit = history?.medicine.unit.toLowerCase() ?? "";
  const movements = (history?.movements ?? []).filter((m) =>
    matchesSearch(movementSearch, [m.reference, m.batchNumber, m.notes, m.createdBy, typeLabels[m.type]?.label ?? m.type])
  );

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <HStack gap="4">
          <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" bg="white" _hover={{ bg: "#eef6f4" }} onClick={() => router.push(STOCK_PAGE)}>
            <FontAwesomeIcon icon={faArrowLeft} />
            &nbsp; Back
          </Button>
          <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Stock History</Heading>
        </HStack>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        {!medicineId ? (
          <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p="8" textAlign="center">
            <Text color="#77908b" fontSize="sm" mb="3">No medicine was chosen.</Text>
            <Link href={STOCK_PAGE} color="#126b68" fontWeight="700">Go to Stock and pick a medicine</Link>
          </Box>
        ) : (
          <>
            {history && (
              <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p="5" mb="6" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
                <Text fontSize="lg" fontWeight="800" color="#123d3b">{history.medicine.name}</Text>
                <Text fontSize="sm" color="#607d76" mt="1">
                  Current stock: <Text as="span" fontWeight="800" color="#123d3b">{history.medicine.currentStock} {unit}</Text>
                </Text>
              </Box>
            )}

            <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
              <Flex px="20px" py="14px" borderBottom="1px solid #edf2f0">
                <SearchBox value={movementSearch} onChange={(v) => { setMovementSearch(v); setPage(1); }} placeholder="Search reference, batch, notes or user" width={{ base: "full", md: "380px" }} />
              </Flex>
              <Box overflowX="auto">
                <Table.Root size="sm">
                  <Table.Header>
                    <Table.Row>
                      <Table.ColumnHeader>Date</Table.ColumnHeader>
                      <Table.ColumnHeader>What happened</Table.ColumnHeader>
                      <Table.ColumnHeader>Reference</Table.ColumnHeader>
                      <Table.ColumnHeader>Batch</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="right">Change</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="right">Batch stock (before → after)</Table.ColumnHeader>
                      <Table.ColumnHeader>By</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {loading || !history || movements.length === 0 ? (
                      <Table.Row>
                        <Table.Cell colSpan={7}>
                          <Text py="8" textAlign="center" color="#77908b" fontSize="sm">
                            {loading ? "Loading…" : !history ? "Stock history could not be loaded." : history.movements.length > 0 ? "No movement matches your search." : "No stock movements recorded for this medicine yet."}
                          </Text>
                        </Table.Cell>
                      </Table.Row>
                    ) : (
                      movements.slice((page - 1) * pageSize, page * pageSize).map((m) => {
                        const meta = typeLabels[m.type] ?? { label: m.type, color: "gray" };
                        return (
                          <Table.Row key={m.id}>
                            <Table.Cell fontSize="xs" whiteSpace="nowrap">{new Date(m.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi", hour12: true })}</Table.Cell>
                            <Table.Cell>
                              <Badge colorPalette={meta.color} borderRadius="full">{meta.label}</Badge>
                              {m.notes && <Text fontSize="xs" color="#77908b" mt="1" maxW="280px">{m.notes}</Text>}
                            </Table.Cell>
                            <Table.Cell fontSize="xs" fontWeight="700" color="#126b68">{m.reference ?? "—"}</Table.Cell>
                            <Table.Cell fontSize="xs">{m.batchNumber ?? "—"}</Table.Cell>
                            <Table.Cell textAlign="right" fontWeight="800" color={m.change > 0 ? "#22633e" : m.change < 0 ? "#a34258" : "#77908b"}>
                              {m.change > 0 ? `+${m.change}` : m.change}
                              {m.change === 0 && m.quantity > 0 && <Text as="span" fontSize="10px" fontWeight="600"> (kept aside)</Text>}
                            </Table.Cell>
                            <Table.Cell textAlign="right" fontSize="xs" whiteSpace="nowrap">{m.beforeQuantity} → {m.afterQuantity}</Table.Cell>
                            <Table.Cell fontSize="xs">{m.createdBy}</Table.Cell>
                          </Table.Row>
                        );
                      })
                    )}
                  </Table.Body>
                </Table.Root>
              </Box>
              <TablePagination total={movements.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </Box>
          </>
        )}
      </Box>
    </Box>
  );
}
