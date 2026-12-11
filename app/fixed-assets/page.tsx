"use client";

import { useState } from "react";
import { Box, Button, Flex, Grid, Heading, HStack, Input, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBuildingColumns, faLandmark, faPlus, faUsers, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "react-toastify";
import { RefreshButton } from "../refresh-button";
import { usePolling } from "../use-polling";
import { DashboardBody, DashboardHeader, EmptyState, KpiTile, Panel, ink, money, series, status } from "../dashboard-ui";

// Management's register of the hospital's fixed assets and the shareholders who funded them. A shareholder's value is
// the sum of what they put into each asset, and their percentage is that value out of all the assets. Records only:
// nothing here creates income or expense.

type Shareholder = { id: number; name: string; value: number; percent: number };
type AssetShare = { shareholderId: number; amount: number; percent: number };
type Asset = { id: number; name: string; note: string | null; createdAt: string; totalValue: number; shares: AssetShare[] };
type PageData = { totalValue: number; shareholders: Shareholder[]; assets: Asset[] };

const formatPercent = (value: number) => `${value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}%`;
const round2 = (value: number) => Math.round(value * 100) / 100;

// Like the dashboards' Money tile, but keeps the paisa: the total must match the tables below it exactly.
function ExactMoney({ value }: { value: number }) {
  return (
    <Text as="span" fontSize="inherit" fontWeight="800" color={ink.primary} letterSpacing="-0.02em" whiteSpace="nowrap">
      <Text as="span" fontSize="0.55em" fontWeight="700" color={ink.muted} mr="1" letterSpacing="0.02em">PKR</Text>
      {value.toLocaleString("en-PK", { maximumFractionDigits: 2 })}
    </Text>
  );
}

export default function FixedAssetsPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [holderOpen, setHolderOpen] = useState(false);
  const [holderName, setHolderName] = useState("");
  const [assetOpen, setAssetOpen] = useState(false);
  const [assetName, setAssetName] = useState("");
  const [assetValue, setAssetValue] = useState("");
  const [assetNote, setAssetNote] = useState("");
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  async function load() {
    const response = await fetch("/api/fixed-assets");
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      toast.error(body.error ?? "Unable to load the fixed assets.");
      throw new Error("load failed"); // lets usePolling slow down after a failure
    }
    setData(body);
  }
  const reload = () => load().catch(() => undefined);
  usePolling(load, 60000);

  const shareholders = data?.shareholders ?? [];
  const assets = data?.assets ?? [];

  async function saveHolder() {
    setSaving(true);
    try {
      const response = await fetch("/api/fixed-assets/shareholders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: holderName }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to add the shareholder.");
        return;
      }
      toast.success(`${body.shareholder.name} added.`);
      setHolderOpen(false);
      setHolderName("");
      await reload();
    } catch {
      toast.error("Network error while adding the shareholder.");
    } finally {
      setSaving(false);
    }
  }

  function openAsset() {
    setAssetName("");
    setAssetValue("");
    setAssetNote("");
    setAmounts({});
    setAssetOpen(true);
  }

  const valueNumber = Number(assetValue);
  const valueOk = assetValue !== "" && Number.isFinite(valueNumber) && valueNumber > 0;
  const allocated = round2(shareholders.reduce((sum, holder) => sum + (Number(amounts[holder.id]) || 0), 0));
  const remaining = valueOk ? round2(valueNumber - allocated) : 0;
  const balanced = valueOk && Math.abs(remaining) < 0.005 && allocated > 0;

  async function saveAsset() {
    setSaving(true);
    try {
      const response = await fetch("/api/fixed-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: assetName,
          note: assetNote,
          totalValue: valueNumber,
          shares: shareholders.map((holder) => ({ shareholderId: holder.id, amount: Number(amounts[holder.id]) || 0 })),
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(body.error ?? "Unable to add the asset.");
        return;
      }
      toast.success(`${body.asset.name} added.`);
      setAssetOpen(false);
      await reload();
    } catch {
      toast.error("Network error while adding the asset.");
    } finally {
      setSaving(false);
    }
  }

  const shareFor = (asset: Asset, holderId: number) => asset.shares.find((share) => share.shareholderId === holderId);

  return (
    <Box minH="100%" bg="#eef2f0" color={ink.primary}>
      <DashboardHeader eyebrow="Finance" title="Fixed assets" subtitle="The hospital's assets and the shareholders who funded them." actions={<RefreshButton onRefresh={reload} />} />
      <DashboardBody>
        <Grid templateColumns={{ base: "repeat(2, minmax(0, 1fr))", md: "repeat(3, minmax(0, 1fr))" }} gap={{ base: "3", md: "4" }} opacity={data ? 1 : 0.6}>
          <KpiTile label="Total fixed assets value" value={<ExactMoney value={data?.totalValue ?? 0} />} icon={faLandmark} color={series.teal} />
          <KpiTile label="Assets" value={String(assets.length)} icon={faBuildingColumns} color={series.violet} />
          <KpiTile label="Shareholders" value={String(shareholders.length)} icon={faUsers} color={series.orange} />
        </Grid>

        <Panel
          title="Shareholders"
          subtitle="What each shareholder has put into the hospital's assets."
          icon={faUsers}
          iconColor={series.orange}
          bodyPadding={false}
          action={
            <Button size="sm" bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} onClick={() => setHolderOpen(true)}>
              <FontAwesomeIcon icon={faPlus} />
              &nbsp; Add shareholder
            </Button>
          }
        >
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader pl={{ base: "4", md: "5" }}>Shareholder</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Share value</Table.ColumnHeader>
                  <Table.ColumnHeader pr={{ base: "4", md: "5" }} minW="180px">Share %</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {!data || shareholders.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={3}>
                      <EmptyState text={data ? "No shareholders yet. Add the first one with the button above." : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  <>
                    {shareholders.map((holder) => (
                      <Table.Row key={holder.id} _hover={{ bg: "#f9fbfa" }}>
                        <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="700">{holder.name}</Table.Cell>
                        <Table.Cell textAlign="right" fontWeight="700">{money(holder.value)}</Table.Cell>
                        <Table.Cell pr={{ base: "4", md: "5" }}>
                          <Flex align="center" gap="3">
                            <Box flex="1" h="6px" bg={ink.hairline} borderRadius="full" overflow="hidden" minW="80px">
                              <Box h="100%" w={`${Math.min(100, holder.percent)}%`} bg={series.teal} borderRadius="full" />
                            </Box>
                            <Text fontWeight="800" fontSize="sm" minW="56px" textAlign="right">{formatPercent(holder.percent)}</Text>
                          </Flex>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                    <Table.Row bg="#fafcfb">
                      <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="800">Total</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800">{money(data.totalValue)}</Table.Cell>
                      <Table.Cell pr={{ base: "4", md: "5" }} textAlign="right" fontWeight="800">{data.totalValue > 0 ? "100%" : "—"}</Table.Cell>
                    </Table.Row>
                  </>
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>

        <Panel
          title="Assets"
          subtitle="Each asset's value and what every shareholder put into it."
          icon={faBuildingColumns}
          iconColor={series.violet}
          bodyPadding={false}
          action={
            <Button
              size="sm"
              bg={series.teal}
              color="white"
              _hover={{ bg: "#0c7568" }}
              disabled={shareholders.length === 0}
              title={shareholders.length === 0 ? "Add a shareholder first." : undefined}
              onClick={openAsset}
            >
              <FontAwesomeIcon icon={faPlus} />
              &nbsp; Add asset
            </Button>
          }
        >
          <Box overflowX="auto">
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row bg="#fafcfb">
                  <Table.ColumnHeader pl={{ base: "4", md: "5" }}>Asset</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="right">Asset value</Table.ColumnHeader>
                  {shareholders.map((holder) => (
                    <Table.ColumnHeader key={holder.id} textAlign="right" whiteSpace="nowrap">{holder.name}</Table.ColumnHeader>
                  ))}
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {!data || assets.length === 0 ? (
                  <Table.Row>
                    <Table.Cell colSpan={2 + shareholders.length}>
                      <EmptyState text={data ? "No assets yet." : "Loading…"} />
                    </Table.Cell>
                  </Table.Row>
                ) : (
                  <>
                    {assets.map((asset) => (
                      <Table.Row key={asset.id} _hover={{ bg: "#f9fbfa" }} verticalAlign="top">
                        <Table.Cell pl={{ base: "4", md: "5" }}>
                          <Text fontWeight="700" fontSize="sm">{asset.name}</Text>
                          {asset.note && <Text fontSize="xs" color={ink.muted} maxW="260px">{asset.note}</Text>}
                        </Table.Cell>
                        <Table.Cell textAlign="right" fontWeight="800">{money(asset.totalValue)}</Table.Cell>
                        {shareholders.map((holder) => {
                          const share = shareFor(asset, holder.id);
                          return (
                            <Table.Cell key={holder.id} textAlign="right" whiteSpace="nowrap">
                              {share ? (
                                <>
                                  {money(share.amount)}
                                  <Text fontSize="xs" color={ink.muted}>{formatPercent(share.percent)}</Text>
                                </>
                              ) : (
                                <Text color={ink.muted}>—</Text>
                              )}
                            </Table.Cell>
                          );
                        })}
                      </Table.Row>
                    ))}
                    <Table.Row bg="#fafcfb">
                      <Table.Cell pl={{ base: "4", md: "5" }} fontWeight="800">Total hospital fixed assets</Table.Cell>
                      <Table.Cell textAlign="right" fontWeight="800" color={series.teal}>{money(data.totalValue)}</Table.Cell>
                      {shareholders.map((holder) => (
                        <Table.Cell key={holder.id} textAlign="right" fontWeight="800" whiteSpace="nowrap">
                          {money(holder.value)}
                          <Text fontSize="xs" fontWeight="600" color={ink.muted}>{formatPercent(holder.percent)}</Text>
                        </Table.Cell>
                      ))}
                    </Table.Row>
                  </>
                )}
              </Table.Body>
            </Table.Root>
          </Box>
        </Panel>
      </DashboardBody>

      {holderOpen && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="420px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faUsers} />
                <Heading size="sm">Add shareholder</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setHolderOpen(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px">
              <Text fontSize="sm" fontWeight="700" mb="1">Shareholder name</Text>
              <Input value={holderName} maxLength={120} onChange={(event) => setHolderName(event.target.value)} placeholder="e.g. Dr. Ahmed Khan" autoFocus onKeyDown={(event) => { if (event.key === "Enter" && holderName.trim() && !saving) void saveHolder(); }} />
              <Text fontSize="xs" color={ink.muted} mt="2">Their share value and percentage come from the assets you give them a share of.</Text>
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setHolderOpen(false)}>Cancel</Button>
              <Button bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} disabled={saving || !holderName.trim()} onClick={() => void saveHolder()}>
                {saving ? "Saving…" : "Add shareholder"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}

      {assetOpen && (
        <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" zIndex="110" align="center" justify="center" p="4">
          <Box bg="white" borderRadius="16px" w="full" maxW="520px" maxH="92vh" display="flex" flexDirection="column" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
            <Flex justify="space-between" align="center" px="24px" py="16px" bg="#126b68" color="white">
              <HStack gap="2">
                <FontAwesomeIcon icon={faBuildingColumns} />
                <Heading size="sm">Add asset</Heading>
              </HStack>
              <Button variant="ghost" color="white" _hover={{ bg: "#0f5654" }} p="2" minW="auto" onClick={() => setAssetOpen(false)}>
                <FontAwesomeIcon icon={faXmark} size="lg" />
              </Button>
            </Flex>
            <Box p="24px" overflowY="auto">
              <Text fontSize="sm" fontWeight="700" mb="1">Asset name</Text>
              <Input value={assetName} maxLength={150} onChange={(event) => setAssetName(event.target.value)} placeholder="e.g. Hospital building, X-ray machine" mb="3" />
              <Text fontSize="sm" fontWeight="700" mb="1">Total value of the asset (PKR)</Text>
              <Input type="number" min="0" value={assetValue} onChange={(event) => setAssetValue(event.target.value)} mb="3" />
              <Text fontSize="sm" fontWeight="700" mb="1">Note (optional)</Text>
              <Input value={assetNote} maxLength={255} onChange={(event) => setAssetNote(event.target.value)} mb="4" />

              <Text fontSize="sm" fontWeight="800" mb="2">Share of each shareholder (PKR)</Text>
              <Box border={`1px solid ${ink.border}`} borderRadius="10px" p="3" mb="2">
                {shareholders.map((holder) => {
                  const amount = Number(amounts[holder.id]) || 0;
                  return (
                    <Flex key={holder.id} align="center" gap="3" py="1.5">
                      <Text flex="1" fontSize="sm" fontWeight="600" lineClamp={1}>{holder.name}</Text>
                      <Text fontSize="xs" color={ink.muted} minW="52px" textAlign="right">{valueOk && amount > 0 ? formatPercent((amount / valueNumber) * 100) : ""}</Text>
                      <Input
                        type="number"
                        min="0"
                        size="sm"
                        w="130px"
                        value={amounts[holder.id] ?? ""}
                        placeholder="0"
                        onChange={(event) => setAmounts((prev) => ({ ...prev, [holder.id]: event.target.value }))}
                      />
                    </Flex>
                  );
                })}
              </Box>
              <Text fontSize="sm" fontWeight="700" color={!valueOk ? ink.muted : balanced ? status.good : status.critical}>
                {!valueOk
                  ? "Enter the asset value to share it out."
                  : balanced
                    ? "The shares add up to the asset value."
                    : remaining > 0
                      ? `PKR ${remaining.toLocaleString("en-PK")} still to be shared.`
                      : `Shared PKR ${Math.abs(remaining).toLocaleString("en-PK")} too much.`}
              </Text>
            </Box>
            <Flex justify="flex-end" gap="3" px="24px" py="14px" bg="#f8fafc" borderTop="1px solid #e2e8f0">
              <Button variant="outline" borderColor="#cbd5e1" onClick={() => setAssetOpen(false)}>Cancel</Button>
              <Button bg={series.teal} color="white" _hover={{ bg: "#0c7568" }} disabled={saving || !assetName.trim() || !balanced} onClick={() => void saveAsset()}>
                {saving ? "Saving…" : "Add asset"}
              </Button>
            </Flex>
          </Box>
        </Flex>
      )}
    </Box>
  );
}
