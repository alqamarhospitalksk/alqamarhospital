// Pure names shared by the lab inventory pages and API routes (the rules are in lib/lab-inventory.ts).

export const LAB_INVENTORY_TYPES: [string, string][] = [
  ["REAGENT", "Reagent / chemical"],
  ["KIT", "Test kit / strips"],
  ["TUBE", "Tubes & containers"],
  ["SYRINGE", "Syringes & needles"],
  ["GLASSWARE", "Slides & glassware"],
  ["SAFETY", "Gloves & safety"],
  ["OTHER", "Other"],
];
export const labInventoryTypeLabel = (value: string) => LAB_INVENTORY_TYPES.find(([key]) => key === value)?.[1] ?? value;

export const labMovementLabels: Record<string, string> = { RECEIVED: "Received", TEST: "Used in test", USED: "Used / wasted" };
export const labSupplyLabels: Record<string, string> = { PENDING: "Waiting for lab", RECEIVED: "Received", CANCELLED: "Cancelled" };

export type LabItem = { id: number; name: string; type: string; unit: string; usage: string | null; quantity: number; lowStockAt: number; low: boolean; active: boolean; pending: number; tests: string[] };
export type LabSupply = { id: number; itemId: number; item: string; unit: string; quantity: number; cost: number; note: string | null; status: string; receivedQuantity: number | null; closeNote: string | null; sentBy: string; sentAt: string; closedBy: string | null; closedAt: string | null };
export type LabMovement = { id: number; type: string; item: string; unit: string; quantity: number; receiptNumber: string | null; test: string | null; note: string | null; by: string; createdAt: string };
export type LabInventoryData = { items: LabItem[]; supplies: LabSupply[]; movements: LabMovement[]; walletBalance: number | null };
