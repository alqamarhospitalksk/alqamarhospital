"use client";

import type { ReactNode } from "react";
import { Badge, Box, Button, Flex, Heading, HStack, Table, Text } from "@chakra-ui/react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark, type IconDefinition } from "@fortawesome/free-solid-svg-icons";
import { labSupplyLabels, type LabItem, type LabSupply } from "../../lib/lab-inventory-types";

// Pieces shared by the lab's inventory page and management's "Lab inventory" card.

export const stamp = (value: string) =>
  new Date(value).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).replace(",", "").toUpperCase();

const supplyPalette: Record<string, string> = { PENDING: "orange", RECEIVED: "green", CANCELLED: "gray" };

export function Panel({ title, note, icon, action, children }: { title: string; note?: string; icon: IconDefinition; action?: ReactNode; children: ReactNode }) {
  return (
    <Box bg="white" border="1px solid #e1e9e6" borderRadius="14px" overflow="hidden" boxShadow="0 1px 2px rgba(14,36,32,0.04), 0 2px 12px rgba(14,36,32,0.035)" mb="6">
      <Flex p="5" borderBottom="1px solid #edf2f0" justify="space-between" align="center" gap="3" flexWrap="wrap">
        <HStack gap="3">
          <Flex w="34px" h="34px" bg="#e9f1ef" color="#126b68" borderRadius="9px" align="center" justify="center">
            <FontAwesomeIcon icon={icon} />
          </Flex>
          <Box>
            <Heading size="sm">{title}</Heading>
            {note && <Text fontSize="xs" color="#77908b">{note}</Text>}
          </Box>
        </HStack>
        {action}
      </Flex>
      {children}
    </Box>
  );
}

export function EmptyRow({ span, text }: { span: number; text: string }) {
  return (
    <Table.Row>
      <Table.Cell colSpan={span}>
        <Text py="6" textAlign="center" color="#77908b" fontSize="sm">{text}</Text>
      </Table.Cell>
    </Table.Row>
  );
}

export function StockCell({ item }: { item: LabItem }) {
  return (
    <>
      <Text fontWeight="800" color={item.low ? "#a34258" : "#126b68"} whiteSpace="nowrap">{item.quantity} {item.unit}</Text>
      {item.quantity < 0 ? (
        <Text fontSize="xs" color="#a34258">Used more than was received</Text>
      ) : (
        item.low && <Badge colorPalette="red" borderRadius="full" px="2">Low stock</Badge>
      )}
      {item.pending > 0 && <Text fontSize="xs" color="#b26732">{item.pending} waiting for lab</Text>}
    </>
  );
}

export function SupplyStatus({ supply }: { supply: LabSupply }) {
  return (
    <>
      <Badge colorPalette={supplyPalette[supply.status] ?? "gray"} borderRadius="full" px="2">{labSupplyLabels[supply.status] ?? supply.status}</Badge>
      {supply.status === "RECEIVED" && supply.receivedQuantity !== null && supply.receivedQuantity !== supply.quantity && (
        <Text fontSize="xs" color="#a34258">Only {supply.receivedQuantity} {supply.unit} received</Text>
      )}
      {supply.closedBy && supply.closedAt && <Text fontSize="xs" color="#77908b">{supply.closedBy}, {stamp(supply.closedAt)}</Text>}
      {supply.closeNote && <Text fontSize="xs" color="#4b6862" maxW="260px">{supply.closeNote}</Text>}
    </>
  );
}

// The dialog frame the forms below open in.
export function Dialog({ title, note, icon, onClose, children }: { title: string; note?: string; icon: IconDefinition; onClose: () => void; children: ReactNode }) {
  return (
    <Flex position="fixed" inset="0" bg="rgba(15, 30, 28, 0.55)" backdropFilter="blur(3px)" zIndex="100" align="center" justify="center" p="4">
      <Box role="dialog" aria-label={title} bg="white" borderRadius="16px" w="full" maxW="560px" boxShadow="0 20px 40px rgba(0,0,0,0.2)" overflow="hidden">
        <Flex justify="space-between" align="center" px="28px" py="20px" bg="#123d3b" color="white">
          <HStack gap="3">
            <Flex w="36px" h="36px" bg="#d6e66c" color="#123d3b" borderRadius="10px" align="center" justify="center">
              <FontAwesomeIcon icon={icon} />
            </Flex>
            <Box>
              <Heading size="sm">{title}</Heading>
              {note && <Text fontSize="xs" color="#a8c5bd">{note}</Text>}
            </Box>
          </HStack>
          <Button variant="ghost" color="white" _hover={{ bg: "#255d58" }} p="2" minW="auto" aria-label="Close" onClick={onClose}>
            <FontAwesomeIcon icon={faXmark} size="lg" />
          </Button>
        </Flex>
        {children}
      </Box>
    </Flex>
  );
}

export function DialogButtons({ onCancel, saving, disabled, label, tone }: { onCancel: () => void; saving: boolean; disabled?: boolean; label: string; tone?: "danger" }) {
  return (
    <Flex justify="flex-end" gap="3" px="28px" py="18px" bg="#f7faf9" borderTop="1px solid #e2e9e6">
      <Button variant="outline" borderColor="#c8dad5" onClick={onCancel}>Close</Button>
      <Button type="submit" loading={saving} disabled={disabled} bg={tone === "danger" ? "#a34258" : "#11695e"} color="white" _hover={{ bg: tone === "danger" ? "#8c3549" : "#0d5850" }}>{label}</Button>
    </Flex>
  );
}
