"use client";

import { useEffect, useState } from "react";
import { Badge, Box, Flex, Heading, Input, Table, Text } from "@chakra-ui/react";
import { toast } from "react-toastify";
import { TablePagination } from "../../table-pagination";
import { SearchBox, matchesSearch } from "../../search-box";

type Medicine = { id: number; name: string; genericName: string | null; unit: string };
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

const typeLabels: Record<string, { label: string; color: string }> = {
  OPENING_STOCK: { label: "Opening stock", color: "gray" },
  PURCHASE: { label: "Purchased", color: "green" },
  SALE: { label: "Sold", color: "blue" },
  ADJUSTMENT_IN: { label: "Added (adjustment)", color: "teal" },
  ADJUSTMENT_OUT: { label: "Removed (adjustment)", color: "orange" },
  SALE_RETURN: { label: "Customer returned", color: "purple" },
  PURCHASE_RETURN: { label: "Returned to supplier", color: "red" },
};

export default function StockHistoryPage() {
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [medicineId, setMedicineId] = useState("");
  // The medicine box is typed into, like the medicine search on Sell and Purchase: a long catalog in a plain dropdown was slow to scroll.
  const [medicineSearch, setMedicineSearch] = useState("");
  const [showMedicineDropdown, setShowMedicineDropdown] = useState(false);
  const [movementSearch, setMovementSearch] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    fetch("/api/medical-store/medicines")
      .then(async (res) => {
        const data = await res.json();
        if (res.ok) setMedicines(data.items ?? []);
        else toast.error(data.error ?? "Unable to load medicines.");
      })
      .catch(() => toast.error("Unable to reach the clinic server."));
  }, []);

  async function loadHistory(id: string) {
    setMedicineId(id);
    setMovementSearch("");
    setPage(1);
    setHistory(null);
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/medical-store/stock-history?medicineId=${id}`);
      const data = await res.json();
      if (res.ok) setHistory(data);
      else toast.error(data.error ?? "Unable to load stock history.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }

  const unit = history?.medicine.unit.toLowerCase() ?? "";
  const medicineMatches = medicines.filter((m) => matchesSearch(medicineSearch, [m.name, m.genericName]));
  const movements = (history?.movements ?? []).filter((m) =>
    matchesSearch(movementSearch, [m.reference, m.batchNumber, m.notes, m.createdBy, typeLabels[m.type]?.label ?? m.type])
  );

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Stock History</Heading>
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" p="5" mb="6" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Text fontSize="sm" fontWeight="700" mb="2">Medicine</Text>
          <Box position="relative" maxW="420px">
            <Input
              placeholder="Search medicine or generic name…"
              value={medicineSearch}
              bg={medicineId ? "#f0faf7" : "white"}
              borderColor={medicineId ? "#126b68" : undefined}
              onChange={(e) => {
                setMedicineSearch(e.target.value);
                setShowMedicineDropdown(true);
                if (medicineId) void loadHistory("");
              }}
              onFocus={() => setShowMedicineDropdown(true)}
              onBlur={() => setTimeout(() => setShowMedicineDropdown(false), 150)}
            />
            {showMedicineDropdown && (
              <Box position="absolute" top="100%" left="0" right="0" mt="1" maxH="320px" overflowY="auto" bg="white" border="1.5px solid #126b68" borderRadius="8px" boxShadow="0 8px 24px rgba(18,59,59,0.15)" zIndex="50">
                {medicineMatches.length === 0 ? (
                  <Box px="3" py="2"><Text fontSize="xs" color="#77908b">No medicines found.</Text></Box>
                ) : (
                  medicineMatches.map((m) => (
                    <Box
                      key={m.id}
                      px="3"
                      py="2"
                      cursor="pointer"
                      _hover={{ bg: "#f0faf7" }}
                      borderBottom="1px solid #f0f4f3"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMedicineSearch(m.name);
                        setShowMedicineDropdown(false);
                        void loadHistory(String(m.id));
                      }}
                    >
                      <Text fontSize="sm" fontWeight="700" color="#123d3b">{m.name}</Text>
                      {m.genericName && <Text fontSize="xs" color="#77908b">{m.genericName}</Text>}
                    </Box>
                  ))
                )}
              </Box>
            )}
          </Box>
          {history && (
            <Text fontSize="sm" color="#607d76" mt="3">
              Current stock: <Text as="span" fontWeight="800" color="#123d3b">{history.medicine.currentStock} {unit}</Text>
            </Text>
          )}
        </Box>

        {medicineId && (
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
                          {loading ? "Loading…" : history && history.movements.length > 0 ? "No movement matches your search." : "No stock movements recorded for this medicine yet."}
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
        )}
      </Box>
    </Box>
  );
}
