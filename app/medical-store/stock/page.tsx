"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Box, Button, Flex, Heading, HStack, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faClockRotateLeft } from "@fortawesome/free-solid-svg-icons";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { formatDate } from "../../../lib/format-date";
import { clinicNow } from "../../../lib/clinic-date";
import { TablePdfButton, pdfCol, pdfFilter, pdfNum } from "../../table-pdf";
import { SearchBox, matchesSearch, searchFilterLabel } from "../../search-box";
import { TablePagination } from "../../table-pagination";
import { RefreshButton } from "../../refresh-button";

type Medicine = {
  id: number;
  name: string;
  genericName: string | null;
  category: string;
  unit: string;
  totalQuantity: number;
  nearestExpiry: string | null;
  neverStocked: boolean;
  lowStock: boolean;
  expired: boolean;
  expiringSoon: boolean;
};

// The status shown next to a medicine's quantity, most urgent first.
function stockStatus(m: Medicine): { label: string; color: string } | null {
  if (m.neverStocked) return { label: "Never purchased", color: "gray" };
  if (m.totalQuantity <= 0) return { label: "Out of stock", color: "red" };
  if (m.lowStock) return { label: "Low stock", color: "orange" };
  return null;
}

// The catalog with each medicine's stock on hand, or null (after telling the user) when it can't be loaded.
async function fetchMedicines(): Promise<Medicine[] | null> {
  try {
    const res = await fetch("/api/medical-store/medicines");
    const data = await res.json();
    if (res.ok) return data.items ?? [];
    toast.error(data.error ?? "Unable to load medicines.");
  } catch {
    toast.error("Unable to reach the clinic server.");
  }
  return null;
}

// Every catalog medicine with the quantity on the shelf; "View history" opens its stock movements.
export default function StockPage() {
  const router = useRouter();
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const refresh = useCallback(async () => {
    const items = await fetchMedicines();
    if (items) setMedicines(items);
  }, []);

  useEffect(() => {
    fetchMedicines()
      .then((items) => { if (items) setMedicines(items); })
      .finally(() => setLoading(false));
  }, []);

  const shown = medicines.filter((m) => matchesSearch(search, [m.name, m.genericName, m.category]));
  const visible = shown.slice((page - 1) * pageSize, page * pageSize);

  return (
    <Box minH="100vh" bg="#f5f7f8" color="#17252b">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">Stock</Heading>
        <RefreshButton onRefresh={refresh} />
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <HStack justify="space-between" mb="4" flexWrap="wrap" gap="3">
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search medicine, generic name or category" />
          {/* The medicines the table shows, with its search. */}
          <TablePdfButton
            build={() => ({
              title: "Medicine stock",
              filter: pdfFilter([`As of ${formatDate(clinicNow())}`, searchFilterLabel(search)]),
              summary: [
                { label: "Medicines", value: String(shown.length) },
                { label: "Out of stock", value: String(shown.filter((m) => !m.neverStocked && m.totalQuantity <= 0).length) },
                { label: "Low stock", value: String(shown.filter((m) => m.lowStock).length) },
              ],
              sections: [{
                columns: [pdfCol("Medicine"), pdfCol("Generic"), pdfCol("Category"), pdfNum("Available"), pdfCol("Nearest expiry"), pdfCol("Status")],
                rows: shown.map((m) => [
                  m.name,
                  m.genericName ?? "",
                  m.category,
                  `${m.totalQuantity} ${m.unit.toLowerCase()}`,
                  m.nearestExpiry ? formatDate(m.nearestExpiry.slice(0, 10)) : "",
                  stockStatus(m)?.label ?? "",
                ]),
              }],
            })}
          />
        </HStack>

        <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)">
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Medicine</Table.ColumnHeader>
                  <Table.ColumnHeader>Category</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Available quantity</Table.ColumnHeader>
                  <Table.ColumnHeader>Nearest expiry</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Actions</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {loading || shown.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={5}>
                      <Text py="8" textAlign="center" color="#77908b" fontSize="sm">
                        {loading ? "Loading…" : medicines.length === 0 ? "No medicines added yet." : "No medicine matches your search."}
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visible.map((m) => {
                    const status = stockStatus(m);
                    return (
                      <Table.Row key={m.id} _hover={{ bg: "#f9fbfa" }}>
                        <Table.Cell>
                          <Text fontWeight="700" fontSize="sm">{m.name}</Text>
                          {m.genericName && <Text fontSize="xs" color="#77908b">{m.genericName}</Text>}
                        </Table.Cell>
                        <Table.Cell fontSize="xs">
                          <Badge colorPalette="purple" borderRadius="full">{m.category}</Badge>
                        </Table.Cell>
                        <Table.Cell textAlign="right">
                          <Text as="span" fontWeight="800" fontSize="sm" color={m.totalQuantity > 0 ? "#123d3b" : "#a34258"}>
                            {m.totalQuantity} {m.unit.toLowerCase()}
                          </Text>
                          {status && <Badge colorPalette={status.color} borderRadius="full" ml="2">{status.label}</Badge>}
                        </Table.Cell>
                        <Table.Cell fontSize="sm">
                          {m.nearestExpiry ? formatDate(m.nearestExpiry.slice(0, 10)) : "—"}
                          {m.expired && <Badge colorPalette="red" borderRadius="full" ml="2">Expired</Badge>}
                          {!m.expired && m.expiringSoon && <Badge colorPalette="orange" borderRadius="full" ml="2">Expiring soon</Badge>}
                        </Table.Cell>
                        <Table.Cell textAlign="right">
                          <Button
                            size="xs"
                            variant="outline"
                            borderColor="#c8dad5"
                            color="#126b68"
                            bg="white"
                            _hover={{ bg: "#eef6f4" }}
                            onClick={() => router.push(`/medical-store/stock/history?medicineId=${m.id}`)}
                          >
                            <FontAwesomeIcon icon={faClockRotateLeft} />
                            &nbsp; View history
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={shown.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </Box>
      </Box>
    </Box>
  );
}
