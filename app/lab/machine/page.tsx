"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Box, Button, Code, Field, Flex, Grid, Heading, HStack, Input, NativeSelect, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck, faCopy, faDownload, faEye, faKey, faMicroscope, faPlugCircleCheck, faPlus, faTriangleExclamation, faVial } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { useClinicToday } from "../../clinic-clock";
import { useConfirm } from "../../confirm-dialog";
import { DateInput } from "../../date-input";
import { RefreshButton } from "../../refresh-button";
import { SearchBox } from "../../search-box";
import { StatCard } from "../../stat-card";
import { TablePagination } from "../../table-pagination";
import { usePolling } from "../../use-polling";
import { addDaysToDate } from "../../../lib/clinic-date";
import type { MachineInfo, MachineResult } from "../../../lib/cbc-machine";
import { Dialog, DialogButtons, EmptyRow, Panel, stamp } from "../lab-inventory-ui";
import { MachineHighlights } from "../machine-result-picker";
import { downloadSetup, setupProblem } from "./setup-file";

// What the CBC machine sent, and the state of its connection. "Assign" opens the patient's result form with the
// machine's values filled in (app/lab/upload); it becomes the patient's result only when the lab saves it there.

type PendingReceipt = { id: number; receiptNumber: string; moduleToken: number; createdAt: string; resultStatus: string; patient: { name: string; mrNumber: string }; items: { name: string; done: boolean }[] };

const statusLabel = (result: MachineResult) =>
  result.kind === "QC" ? ["Machine control (QC)", "purple"] : result.kind === "UNREAD" ? ["Not understood", "red"] : result.status === "USED" ? ["Assigned", "green"] : result.status === "IGNORED" ? ["Set aside", "gray"] : ["Waiting", "orange"];

export default function CbcMachinePage() {
  const router = useRouter();
  const today = useClinicToday();
  const [confirm, confirmDialog] = useConfirm();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const from = range?.from ?? today;
  const to = range?.to ?? today;
  const [results, setResults] = useState<MachineResult[]>([]);
  const [machines, setMachines] = useState<MachineInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [viewing, setViewing] = useState<{ result: MachineResult; raw: string } | null>(null);
  const [assigning, setAssigning] = useState<MachineResult | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("CBC machine MQ-24");
  const [newKey, setNewKey] = useState<{ machine: string; key: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const currentRange = useRef("");
  async function load(silent = false) {
    if (!from || !to) return;
    const asked = `${from}|${to}`;
    try {
      const response = await fetch(`/api/lab-machine/results?from=${from}&to=${to}`);
      const data = await response.json();
      // The days were changed while this was on its way.
      if (currentRange.current !== asked) return;
      if (response.ok) {
        setResults(data.results);
        setMachines(data.machines);
      } else if (!silent) toast.error(data.error ?? "Unable to load the machine's results.");
    } catch {
      if (!silent) toast.error("Unable to reach the clinic server.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    currentRange.current = `${from}|${to}`;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to]);
  usePolling(() => load(true), 10000, { runNow: false });

  async function send(url: string, method: string, body: object) {
    setSaving(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        toast.error(data.error ?? "Unable to save.");
        return null;
      }
      await load(true);
      return data;
    } catch {
      toast.error("Unable to reach the clinic server.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function addMachine() {
    const data = await send("/api/lab-machine", "POST", { name });
    if (!data) return;
    setNaming(false);
    setNewKey({ machine: data.machine.name, key: data.key });
  }

  async function replaceKey(machine: MachineInfo) {
    if (!(await confirm({ title: "Make a new key?", message: `You get a new setup.cmd to run on the lab PC. Until then the connector of ${machine.name} stops working.`, confirmLabel: "Make new key", tone: "danger" }))) return;
    const data = await send("/api/lab-machine", "POST", { id: machine.id });
    if (data) setNewKey({ machine: data.machine.name, key: data.key });
  }

  async function view(result: MachineResult) {
    try {
      const response = await fetch(`/api/lab-machine/results/${result.id}`);
      const data = await response.json();
      if (response.ok) setViewing(data);
      else toast.error(data.error ?? "Unable to open this result.");
    } catch {
      toast.error("Unable to reach the clinic server.");
    }
  }

  async function setAside(result: MachineResult, ignored: boolean) {
    if (await send(`/api/lab-machine/results/${result.id}`, "PATCH", { ignored })) toast.success(ignored ? "Set aside. It is no longer offered for a test." : "Back in the waiting list.");
  }

  const query = search.trim().toLowerCase();
  const shown = results.filter((result) => {
    if (filter === "WAITING" && !(result.kind === "RESULT" && result.status === "NEW")) return false;
    if (filter === "USED" && result.status !== "USED") return false;
    if (filter === "OTHER" && result.kind === "RESULT" && result.status !== "IGNORED") return false;
    return !query || [result.sampleId, result.patientName, result.usedFor?.patient, result.usedFor?.receiptNumber].some((text) => text?.toLowerCase().includes(query));
  });
  const waiting = results.filter((result) => result.kind === "RESULT" && result.status === "NEW").length;
  const online = machines.some((machine) => machine.online);

  return (
    <Box minH="100vh" bg="#eef2f0" color="#0e2420">
      <Flex as="header" className="page-header" position="sticky" top="0" zIndex="40" minH={{ base: "60px", md: "72px" }} py="3" gap="3" flexWrap="wrap" align="center" justify="space-between" px={{ base: "16px", md: "24px", xl: "32px" }} bg="rgba(255,255,255,0.92)" borderBottom="1px solid rgba(14,36,32,0.08)" boxShadow="0 1px 2px rgba(14,36,32,0.04)" style={{ backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)" }}>
        <Heading size={{ base: "md", md: "lg" }} letterSpacing="-0.04em">CBC Machine</Heading>
        <RefreshButton onRefresh={() => load()} />
      </Flex>

      <Box as="main" px={{ base: "16px", md: "24px", xl: "32px" }} py={{ base: "20px", md: "28px" }} w="100%" maxW="1680px" mx="auto">
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }} gap="4" mb="6">
          <StatCard label="Lab PC connector" value={loading ? "…" : online ? "Running" : machines.length ? "Not running" : "Not set up"} icon={online ? faPlugCircleCheck : faTriangleExclamation} color={online ? "#1f8a4c" : "#a34258"} />
          <StatCard label="Received in these days" value={String(results.length)} icon={faMicroscope} color="#126b68" />
          <StatCard label="Waiting to be assigned" value={String(waiting)} icon={faVial} color={waiting ? "#b26732" : "#1f8a4c"} />
        </Grid>

        <Panel
          title="Machine results"
          note="New results appear here by themselves. Assign one to a patient's test, check it, and save."
          icon={faMicroscope}
          action={
            <HStack gap="2" flexWrap="wrap">
              <DateInput size="sm" w="150px" value={from} onChange={(event) => { setRange({ from: event.target.value, to }); setPage(1); }} />
              <Text fontSize="sm" color="#77908b">to</Text>
              <DateInput size="sm" w="150px" value={to} onChange={(event) => { setRange({ from, to: event.target.value }); setPage(1); }} />
              <NativeSelect.Root size="sm" width="170px">
                <NativeSelect.Field aria-label="Show" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}>
                  <option value="ALL">All</option>
                  <option value="WAITING">Waiting</option>
                  <option value="USED">Assigned</option>
                  <option value="OTHER">QC, set aside, other</option>
                </NativeSelect.Field>
              </NativeSelect.Root>
              <SearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Sample no., patient, receipt" width={{ base: "full", md: "260px" }} />
            </HStack>
          }
        >
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader>Sample no.</Table.ColumnHeader>
                  <Table.ColumnHeader>Tested at</Table.ColumnHeader>
                  <Table.ColumnHeader>Result</Table.ColumnHeader>
                  <Table.ColumnHeader>Status</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {shown.length === 0 ? (
                  <EmptyRow span={5} text={loading ? "Loading..." : results.length ? "Nothing matches." : "Nothing received from the machine in these days."} />
                ) : (
                  shown.slice((page - 1) * pageSize, page * pageSize).map((result) => {
                    const [label, palette] = statusLabel(result);
                    return (
                      <Table.Row key={result.id} _hover={{ bg: "#f9fbfa" }}>
                        <Table.Cell>
                          <Badge bg="#dce96f" color="#123d3b" fontWeight="800" borderRadius="full" px="2">{result.sampleId ?? "No number"}</Badge>
                          {result.patientName && <Text fontSize="xs" fontWeight="700" mt="1">{result.patientName}</Text>}
                        </Table.Cell>
                        <Table.Cell fontSize="xs" whiteSpace="nowrap">{stamp(result.measuredAt ?? result.receivedAt)}</Table.Cell>
                        <Table.Cell><MachineHighlights result={result} /></Table.Cell>
                        <Table.Cell>
                          <Badge colorPalette={palette} borderRadius="full" px="2">{label}</Badge>
                          {result.usedFor && <Text fontSize="xs" color="#556e68" mt="1">{result.usedFor.patient} ({result.usedFor.receiptNumber}), by {result.usedFor.by}</Text>}
                        </Table.Cell>
                        <Table.Cell textAlign="right">
                          <HStack gap="2" justify="flex-end">
                            <Button size="xs" variant="outline" borderColor="#c8dad5" color="#126b68" onClick={() => void view(result)}>
                              <FontAwesomeIcon icon={faEye} />
                              &nbsp; View
                            </Button>
                            {result.status !== "USED" && (
                              <Button size="xs" variant="outline" borderColor="#d5dfdc" color="#556e68" disabled={saving} onClick={() => void setAside(result, result.status === "NEW")}>
                                {result.status === "NEW" ? "Set aside" : "Bring back"}
                              </Button>
                            )}
                            {result.kind === "RESULT" && result.status === "NEW" && (
                              <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => setAssigning(result)}>
                                <FontAwesomeIcon icon={faVial} />
                                &nbsp; Assign to test
                              </Button>
                            )}
                          </HStack>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination total={shown.length} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </Panel>

        <Panel
          title="Connection"
          note="The connector program on the lab PC passes the machine's results to this app."
          icon={faPlugCircleCheck}
          action={!loading && machines.length === 0 && (
            <Button size="sm" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => setNaming(true)}>
              <FontAwesomeIcon icon={faPlus} />
              &nbsp; Add machine
            </Button>
          )}
        >
          <Box p="5">
            {!loading && machines.length === 0 && <Text fontSize="sm" color="#4b6862">No machine yet. Add it to download setup.cmd, and run that on the lab PC.</Text>}
            {machines.map((machine) => (
              <Flex key={machine.id} justify="space-between" align="center" gap="3" flexWrap="wrap" py="2">
                <Box>
                  <HStack gap="2">
                    <Text fontWeight="800">{machine.name}</Text>
                    <Badge colorPalette={machine.online ? "green" : "red"} borderRadius="full" px="2">{machine.online ? "Connector running" : "Connector not running"}</Badge>
                  </HStack>
                  <Text fontSize="xs" color="#556e68" mt="1">
                    {machine.lastSeenAt ? `${machine.statusText ?? ""} · last heard ${stamp(machine.lastSeenAt)}` : "The connector has not reported yet. Run setup.cmd on the lab PC. If you no longer have the file, press New key to get another."}
                  </Text>
                </Box>
                <Button size="xs" variant="outline" borderColor="#e0c3cb" color="#a34258" disabled={saving} onClick={() => void replaceKey(machine)}>
                  <FontAwesomeIcon icon={faKey} />
                  &nbsp; New key
                </Button>
              </Flex>
            ))}
          </Box>
        </Panel>
      </Box>

      {viewing && (
        <Dialog title={`Sample ${viewing.result.sampleId ?? "without a number"}`} note={`${viewing.result.machine} · ${stamp(viewing.result.measuredAt ?? viewing.result.receivedAt)}`} icon={faMicroscope} onClose={() => setViewing(null)}>
          <Box p="5" maxH="70vh" overflow="auto">
            {viewing.result.values.length > 0 && (
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row bg="#fafcfb">
                    <Table.ColumnHeader>Test</Table.ColumnHeader>
                    <Table.ColumnHeader>Value</Table.ColumnHeader>
                    <Table.ColumnHeader>Unit</Table.ColumnHeader>
                    <Table.ColumnHeader>Machine&apos;s range</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {viewing.result.values.map((value, index) => (
                    <Table.Row key={index} opacity={value.key ? 1 : 0.6}>
                      <Table.Cell fontWeight="700">{value.name}</Table.Cell>
                      <Table.Cell fontWeight="800" color={/^(H|L|A)/.test(value.flag) ? "#a34258" : undefined}>{value.value} {value.flag !== "N" && value.flag}</Table.Cell>
                      <Table.Cell fontSize="xs">{value.unit}</Table.Cell>
                      <Table.Cell fontSize="xs">{value.range}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            )}
            <Text fontSize="xs" fontWeight="700" color="#4b6862" mt="4" mb="1">Message exactly as the machine sent it</Text>
            <Code display="block" whiteSpace="pre" overflow="auto" maxH="220px" p="3" fontSize="11px">{viewing.raw}</Code>
          </Box>
        </Dialog>
      )}

      {assigning && <AssignDialog result={assigning} today={today} onClose={() => setAssigning(null)} onChoose={(receiptId) => router.push(`/lab/upload?receipt=${receiptId}&machineResult=${assigning.id}`)} />}

      {naming && (
        <Dialog title="Add machine" note="Makes the setup file for the lab PC" icon={faMicroscope} onClose={() => setNaming(false)}>
          <form onSubmit={(event) => { event.preventDefault(); void addMachine(); }}>
            <Box p="28px">
              <Field.Root required>
                <Field.Label fontWeight="700">Machine name</Field.Label>
                <Input maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
              </Field.Root>
            </Box>
            <DialogButtons onCancel={() => setNaming(false)} saving={saving} label="Make key" />
          </form>
        </Dialog>
      )}

      {newKey && <SetupDialog machine={newKey.machine} machineKey={newKey.key} onClose={() => setNewKey(null)} />}
      {confirmDialog}
    </Box>
  );
}

// After a key is made: the setup file for the lab PC, with the key and this app's address already in it. The key cannot
// be shown again, so closing without the download means making another one.
function SetupDialog({ machine, machineKey, onClose }: { machine: string; machineKey: string; onClose: () => void }) {
  const [machineIp, setMachineIp] = useState("192.168.22.11");
  const [port, setPort] = useState("1001");
  const [downloading, setDownloading] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const server = window.location.origin;
  // A developer's copy of the app: the lab PC cannot open that address.
  const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);

  async function download(event: FormEvent) {
    event.preventDefault();
    const problem = setupProblem(machineIp.trim(), port.trim());
    if (problem) {
      toast.error(problem);
      return;
    }
    setDownloading(true);
    try {
      await downloadSetup({ server, key: machineKey, machineIp: machineIp.trim(), port: Number(port) });
      setDownloaded(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to make the setup file.");
    } finally {
      setDownloading(false);
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(machineKey);
      toast.success("Key copied.");
    } catch {
      toast.error("Select the key and copy it with Ctrl+C.");
    }
  }

  return (
    <Dialog title="Set up the lab PC" note={machine} icon={faKey} onClose={onClose}>
      <form onSubmit={download}>
        <Box p="28px" maxH="70vh" overflowY="auto">
          {local && <Text fontSize="sm" fontWeight="700" color="#a34258" mb="4">This app is open at {server}, which only this PC can reach. For the lab PC, open the hospital&apos;s own web address and make the key there.</Text>}
          <Grid templateColumns="2fr 1fr" gap="4">
            <Field.Root required>
              <Field.Label fontWeight="700">CBC machine&apos;s IP address</Field.Label>
              <Input value={machineIp} onChange={(event) => setMachineIp(event.target.value)} />
            </Field.Root>
            <Field.Root required>
              <Field.Label fontWeight="700">Port</Field.Label>
              <Input inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value)} />
            </Field.Root>
          </Grid>
          <Button type="submit" mt="5" w="full" loading={downloading} bg="#11695e" color="white" fontWeight="700" _hover={{ bg: "#0d5850" }}>
            <FontAwesomeIcon icon={faDownload} />
            &nbsp; {downloaded ? "Download setup.cmd again" : "Download setup.cmd"}
          </Button>
          <Text fontSize="sm" mt="4">On the lab PC, double-click <b>setup.cmd</b> and allow it. If the browser or Windows warns about the file, choose Keep, or More info and Run anyway. Delete the file afterwards: it contains the key.</Text>
          <Text fontSize="xs" color="#77908b" mt="4" mb="1">The key in the file, shown only this once</Text>
          <HStack gap="2" align="stretch">
            <Code flex="1" p="2" fontSize="11px" wordBreak="break-all" userSelect="all">{machineKey}</Code>
            <Button size="sm" variant="outline" borderColor="#c8dad5" color="#126b68" aria-label="Copy key" onClick={() => void copyKey()}>
              <FontAwesomeIcon icon={faCopy} />
            </Button>
          </HStack>
        </Box>
      </form>
    </Dialog>
  );
}

// The laboratory receipts of the last days that still wait for a result.
function AssignDialog({ result, today, onClose, onChoose }: { result: MachineResult; today: string; onClose: () => void; onChoose: (receiptId: number) => void }) {
  const [receipts, setReceipts] = useState<PendingReceipt[] | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const query = new URLSearchParams({ module: "LABORATORY", from: addDaysToDate(today, -6), to: today });
    fetch(`/api/diagnostics/results?${query}`)
      .then(async (response) => {
        const data = await response.json();
        if (response.ok) setReceipts((data.receipts as PendingReceipt[]).filter((receipt) => receipt.resultStatus !== "DONE"));
        else toast.error(data.error ?? "Unable to load the pending tests.");
      })
      .catch(() => toast.error("Unable to reach the clinic server."));
  }, [today]);

  const query = search.trim().toLowerCase();
  const shown = (receipts ?? []).filter((receipt) => !query || [receipt.receiptNumber, receipt.patient.name, receipt.patient.mrNumber, `#${receipt.moduleToken}`, ...receipt.items.map((item) => item.name)].some((text) => text.toLowerCase().includes(query)));
  return (
    <Dialog title="Assign to test" note={`Sample ${result.sampleId ?? "without a number"}${result.patientName ? ` · ${result.patientName}` : ""} · ${stamp(result.measuredAt ?? result.receivedAt)}`} icon={faVial} onClose={onClose}>
      <Box p="5">
        <SearchBox value={search} onChange={setSearch} placeholder="Patient, receipt, token or test" width="full" />
        <Box mt="4" maxH="52vh" overflow="auto">
          <Table.Root size="sm">
            <Table.Header>
              <Table.Row bg="#fafcfb">
                <Table.ColumnHeader>Patient</Table.ColumnHeader>
                <Table.ColumnHeader>Pending tests</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="right">Action</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {shown.length === 0 ? (
                <EmptyRow span={3} text={receipts === null ? "Loading..." : query ? "No pending test matches." : "No laboratory test of the last 7 days is waiting for a result."} />
              ) : (
                shown.map((receipt) => (
                  <Table.Row key={receipt.id} _hover={{ bg: "#f9fbfa" }}>
                    <Table.Cell>
                      <Text fontSize="sm" fontWeight="700">{receipt.patient.name}</Text>
                      <Text fontSize="xs" color="#77908b">#{receipt.moduleToken} · {receipt.receiptNumber} · {stamp(receipt.createdAt)}</Text>
                    </Table.Cell>
                    <Table.Cell fontSize="xs">{receipt.items.filter((item) => !item.done).map((item) => item.name).join(", ")}</Table.Cell>
                    <Table.Cell textAlign="right">
                      <Button size="xs" bg="#11695e" color="white" _hover={{ bg: "#0d5850" }} onClick={() => onChoose(receipt.id)}>
                        <FontAwesomeIcon icon={faCircleCheck} />
                        &nbsp; Choose
                      </Button>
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
