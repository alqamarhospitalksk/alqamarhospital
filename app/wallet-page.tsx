"use client";

import { useState, type ReactNode } from "react";
import { Badge, Box, Grid, HStack, Table, Text } from "@chakra-ui/react";
import { faArrowDown, faArrowUp, faScaleBalanced, faWallet } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "./refresh-button";
import { usePolling } from "./use-polling";
import { DateInput } from "./date-input";
import { useClinicToday } from "./clinic-clock";
import { TablePagination } from "./table-pagination";
import { TablePdfButton, pdfCol, pdfDates, pdfMoney, pdfNum } from "./table-pdf";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Money, Panel, Segmented, ink, money, series, status } from "./dashboard-ui";
import { clinicPeriodRange, type PresetPeriod } from "../lib/clinic-date";

// Every credit and debit of a wallet for a period, with the balance after each one. Used by the Admin wallet and the
// Store wallet pages (lib/wallet-ledger.ts builds the rows of both).

type Row = { id: string; at: string; kind: string; description: string; credit: number; debit: number; balance: number; by: string | null };
export type Ledger = { from: string; to: string; opening: number; totalCredit: number; totalDebit: number; closing: number; currentBalance: number; rows: Row[] };
type Period = PresetPeriod | "custom";

const periodOptions: { value: Period; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "weekly", label: "This week" },
  { value: "monthly", label: "This month" },
  { value: "custom", label: "Custom" },
];
const stamp = (value: string) => {
  const at = new Date(value);
  return `${at.toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })} ${at.toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit", hour12: true }).toUpperCase()}`;
};

type Props<T extends Ledger> = {
  endpoint: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  kindLabels: Record<string, string>;
  // Extra panels between the cards and the transactions.
  children?: (data: T | null, reload: () => Promise<unknown>) => ReactNode;
};

export function WalletPage<T extends Ledger = Ledger>({ endpoint, eyebrow, title, subtitle, kindLabels, children }: Props<T>) {
  const today = useClinicToday();
  const [period, setPeriod] = useState<Period>("today");
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const [data, setData] = useState<T | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const rangeFor = (which: Period, from = customFrom, to = customTo) => (which === "custom" ? { start: from, end: to } : clinicPeriodRange(which, today));

  async function load(range = rangeFor(period)) {
    const response = await fetch(`${endpoint}?from=${range.start}&to=${range.end}`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? `Unable to load the ${title.toLowerCase()}.`);
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }
  const reload = (range?: { start: string; end: string }) => load(range).catch(() => undefined);
  usePolling(() => load(), 60000);

  function choosePeriod(next: Period) {
    setPeriod(next);
    setPage(1);
    void reload(rangeFor(next));
  }

  function chooseCustom(from: string, to: string) {
    setCustomFrom(from);
    setCustomTo(to);
    setPage(1);
    if (from && to && from <= to) void reload({ start: from, end: to });
  }

  const rows = data?.rows ?? [];
  const visible = rows.slice((page - 1) * pageSize, page * pageSize);
  const range = rangeFor(period);
  const rangeText = pdfDates(data?.from ?? range.start, data?.to ?? range.end);

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={subtitle}
        actions={<RefreshButton onRefresh={() => reload()} />}
      />
      <DashboardBody>
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", lg: "repeat(4, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="Opening balance" value={<Money value={data?.opening ?? 0} size="inherit" />} icon={faScaleBalanced} color={ink.secondary} hint={rangeText ? `Before ${rangeText.split(" to ")[0]}` : undefined} />
          <KpiTile label="Total credit" value={<Money value={data?.totalCredit ?? 0} size="inherit" color={status.good} />} icon={faArrowDown} color={status.good} hint="Money into the wallet" />
          <KpiTile label="Total debit" value={<Money value={data?.totalDebit ?? 0} size="inherit" color={status.critical} />} icon={faArrowUp} color={status.critical} hint="Money out of the wallet" />
          <KpiTile
            label="Remaining balance"
            value={<Money value={data?.closing ?? 0} size="inherit" />}
            icon={faWallet}
            color={series.teal}
            hint={data && Math.abs(data.closing - data.currentBalance) > 0.005 ? `At the end of the period · now ${money(data.currentBalance)}` : "In the wallet now"}
          />
        </Grid>

        {children?.(data, () => reload())}

        <Panel
          title="Wallet transactions"
          subtitle={rangeText}
          icon={faWallet}
          iconColor={series.teal}
          bodyPadding={false}
          action={
            <HStack gap="2" flexWrap="wrap" justify="flex-end">
              {period === "custom" && (
                <HStack gap="2">
                  <DateInput size="sm" value={customFrom} max={customTo} onChange={(event) => chooseCustom(event.target.value, customTo)} w="150px" borderRadius="8px" bg="white" />
                  <Text fontSize="sm" color={ink.muted}>to</Text>
                  <DateInput size="sm" value={customTo} min={customFrom} max={today} onChange={(event) => chooseCustom(customFrom, event.target.value)} w="150px" borderRadius="8px" bg="white" />
                </HStack>
              )}
              <Segmented options={periodOptions} value={period} onChange={choosePeriod} size="xs" />
              {/* Every transaction of the period (all pages), with the opening balance and the totals. */}
              <TablePdfButton
                disabled={!data}
                build={() => ({
                  title: `${title} transactions`,
                  landscape: true,
                  filter: rangeText,
                  summary: [
                    { label: "Opening balance", value: `PKR ${pdfMoney(data?.opening ?? 0)}` },
                    { label: "Total credit", value: `PKR ${pdfMoney(data?.totalCredit ?? 0)}` },
                    { label: "Total debit", value: `PKR ${pdfMoney(data?.totalDebit ?? 0)}` },
                    { label: "Remaining balance", value: `PKR ${pdfMoney(data?.closing ?? 0)}` },
                  ],
                  sections: [{
                    columns: [pdfCol("Date & time"), pdfCol("Type"), pdfCol("Transaction"), pdfCol("By"), pdfNum("Credit"), pdfNum("Debit"), pdfNum("Balance")],
                    rows: rows.length === 0 ? [] : [
                      ["", "", "Opening balance", "", "", "", pdfMoney(data?.opening ?? 0)],
                      ...rows.map((r) => [stamp(r.at), kindLabels[r.kind] ?? r.kind, r.description, r.by ?? "", r.credit ? pdfMoney(r.credit) : "", r.debit ? pdfMoney(r.debit) : "", pdfMoney(r.balance)]),
                    ],
                    totals: ["", "", "Total", "", pdfMoney(data?.totalCredit ?? 0), pdfMoney(data?.totalDebit ?? 0), pdfMoney(data?.closing ?? 0)],
                  }],
                })}
              />
            </HStack>
          }
        >
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader pl={{ base: "4", md: "5" }}>Date &amp; time</Table.ColumnHeader>
                  <Table.ColumnHeader>Transaction</Table.ColumnHeader>
                  <Table.ColumnHeader>By</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Credit</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Debit</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right" pr={{ base: "4", md: "5" }}>Balance</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data && page === 1 && (
                  <Table.Row bg="#f6f9f8">
                    <Table.Cell pl={{ base: "4", md: "5" }} fontSize="xs" color={ink.muted}>{rangeText}</Table.Cell>
                    <Table.Cell fontWeight="800">Opening balance</Table.Cell>
                    <Table.Cell />
                    <Table.Cell />
                    <Table.Cell />
                    <Table.Cell textAlign="right" fontWeight="800" pr={{ base: "4", md: "5" }}>{money(data.opening)}</Table.Cell>
                  </Table.Row>
                )}
                {!data || rows.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={6}>
                      <EmptyState text={data ? "No wallet transactions in this period." : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  visible.map((row) => (
                    <Table.Row key={row.id} _hover={{ bg: "#f9fbfa" }} verticalAlign="top">
                      <Table.Cell pl={{ base: "4", md: "5" }} fontSize="sm" whiteSpace="nowrap">{stamp(row.at)}</Table.Cell>
                      <Table.Cell>
                        <Badge borderRadius="full" px="2" mb="1" fontWeight="800" bg={row.credit > 0 ? "#dcf3e4" : "#fbe3e0"} color={row.credit > 0 ? status.good : status.critical}>
                          {kindLabels[row.kind] ?? row.kind}
                        </Badge>
                        <Text fontSize="sm" color={ink.secondary} maxW="520px">{row.description}</Text>
                      </Table.Cell>
                      <Table.Cell fontSize="sm">{row.by ?? ""}</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="700" color={status.good} whiteSpace="nowrap">{row.credit ? money(row.credit) : ""}</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="700" color={status.critical} whiteSpace="nowrap">{row.debit ? money(row.debit) : ""}</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800" whiteSpace="nowrap" pr={{ base: "4", md: "5" }}>{money(row.balance)}</Table.Cell>
                    </Table.Row>
                  ))
                )}
                {data && rows.length > 0 && (
                  <Table.Row bg="#f6f9f8">
                    <Table.Cell pl={{ base: "4", md: "5" }} />
                    <Table.Cell fontWeight="800">Total ({rows.length} transaction{rows.length === 1 ? "" : "s"})</Table.Cell>
                    <Table.Cell />
                    <Table.Cell textAlign="right" fontWeight="800" color={status.good} whiteSpace="nowrap">{money(data.totalCredit)}</Table.Cell>
                    <Table.Cell textAlign="right" fontWeight="800" color={status.critical} whiteSpace="nowrap">{money(data.totalDebit)}</Table.Cell>
                    <Table.Cell textAlign="right" fontWeight="800" whiteSpace="nowrap" pr={{ base: "4", md: "5" }}>{money(data.closing)}</Table.Cell>
                  </Table.Row>
                )}
              </Table.Body>
            </Table.Root>
          </Box>
          <TablePagination
            total={rows.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </Panel>
      </DashboardBody>
    </Box>
  );
}
