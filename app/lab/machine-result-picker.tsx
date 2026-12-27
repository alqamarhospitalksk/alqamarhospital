"use client";

import { useState } from "react";
import { Badge, Box, Button, Table, Text } from "@chakra-ui/react";
import { faMicroscope } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { SearchBox } from "../search-box";
import { usePolling } from "../use-polling";
import type { MachineResult } from "../../lib/cbc-machine";
import { Dialog, EmptyRow, stamp } from "./lab-inventory-ui";

// The three values the lab recognises a blood count by, as the machine sent them.
export function MachineHighlights({ result }: { result: MachineResult }) {
  const shown = ["WBC", "HGB", "PLT"].flatMap((key) => {
    const value = result.values.find((entry) => entry.key === key);
    return value ? [`${key} ${value.value} ${value.unit}`.trim()] : [];
  });
  return <Text fontSize="xs" color="#556e68">{shown.join(" · ") || "—"}</Text>;
}

// Which of the CBC machine's results belongs to this patient. Only results not used for anyone yet are offered; new
// ones appear by themselves while the list is open.
export function MachineResultPicker({ patient, onPick, onClose }: { patient: string; onPick: (result: MachineResult) => void; onClose: () => void }) {
  const [results, setResults] = useState<MachineResult[] | null>(null);
  const [search, setSearch] = useState("");

  usePolling(async () => {
    const response = await fetch("/api/lab-machine/results?waiting=1");
    const data = await response.json();
    if (response.ok) setResults(data.results);
    else toast.error(data.error ?? "Unable to load the CBC machine's results.");
  }, 10000);

  const query = search.trim().toLowerCase();
  const shown = (results ?? []).filter((result) => !query || (result.sampleId ?? "").toLowerCase().includes(query) || (result.patientName ?? "").toLowerCase().includes(query));
  return (
    <Dialog title="Fill from CBC machine" note={`Choose the machine result of ${patient}`} icon={faMicroscope} onClose={onClose}>
      <Box p="5">
        <SearchBox value={search} onChange={setSearch} placeholder="Sample number or name" width="full" />
        <Box mt="4" maxH="52vh" overflow="auto">
          <Table.Root size="sm">
            <Table.Header>
              <Table.Row bg="#fafcfb">
                <Table.ColumnHeader>Sample no.</Table.ColumnHeader>
                <Table.ColumnHeader>Result</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {shown.length === 0 ? (
                <EmptyRow span={3} text={results === null ? "Loading..." : query ? "No waiting result matches." : "No result is waiting. Run the sample on the machine; it appears here by itself."} />
              ) : (
                shown.map((result) => (
                  <Table.Row key={result.id} _hover={{ bg: "#f9fbfa" }}>
                    <Table.Cell>
                      <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">{result.sampleId ?? "No number"}</Badge>
                      {result.patientName && <Text fontSize="xs" fontWeight="700" mt="1">{result.patientName}</Text>}
                    </Table.Cell>
                    <Table.Cell>
                      <Text fontSize="xs">{stamp(result.measuredAt ?? result.receivedAt)}</Text>
                      <MachineHighlights result={result} />
                    </Table.Cell>
                    <Table.Cell textAlign="right">
                      <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => onPick(result)}>Use this</Button>
                    </Table.Cell>
                  </Table.Row>
                ))
              )}
            </Table.Body>
          </Table.Root>
        </Box>
      </Box>
    </Dialog>
  );
}
