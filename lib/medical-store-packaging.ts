// The base (smallest) unit a medicine is sold in. Shared by the catalog page and the medicines API so the
// dropdown and the server's check never disagree. TABLET lets loose tablets be sold one by one.
export const MEDICINE_BASE_UNITS = ["TABLET", "CAPSULE", "STRIP", "BOTTLE", "VIAL", "AMPOULE", "TUBE", "BOX", "PIECE"];

// Which base units make sense for each category; the first one is the default. Stops mistakes such as a
// syrup counted in tablets. OTHER (drips, sachets, bandages...) may use any unit.
export const CATEGORY_BASE_UNITS: Record<string, string[]> = {
  TABLET: ["TABLET", "STRIP"],
  CAPSULE: ["CAPSULE", "STRIP"],
  SYRUP: ["BOTTLE"],
  INJECTION: ["VIAL", "AMPOULE", "PIECE"],
  OINTMENT: ["TUBE", "PIECE"],
  OTHER: ["PIECE", ...MEDICINE_BASE_UNITS.filter((unit) => unit !== "PIECE")],
};

export const MEDICINE_CATEGORIES = ["TABLET", "SYRUP", "INJECTION", "CAPSULE", "OINTMENT", "OTHER"];

// customUnits are the base units added from the catalog ("Add new unit"). They are offered for every category, since
// staff add them exactly to use them. A category added the same way has no fixed list, so it may use any unit.
export function baseUnitsFor(category: string, customUnits: string[] = []): string[] {
  const base = CATEGORY_BASE_UNITS[category] ?? MEDICINE_BASE_UNITS;
  return [...base, ...customUnits.filter((unit) => !base.includes(unit))];
}

export function baseUnitAllowed(category: string, unit: string, customUnits: string[] = []): boolean {
  return baseUnitsFor(category, customUnits).includes(unit);
}

export type PackagingLevelInput = { name: string; unitsInLevel: number };
export type PackagingLevelWithFactor = { level: number; name: string; unitsInLevel: number; cumulativeUnits: number };

// Levels are stored bottom-up (level 1 = smallest pack level directly above the base unit).
// unitsInLevel is always relative to the level directly below (or the base unit, for level 1).
// cumulativeUnits is the total number of base units one of this level contains.
export function withCumulativeFactors(levels: { level: number; name: string; unitsInLevel: number }[]): PackagingLevelWithFactor[] {
  const sorted = [...levels].sort((a, b) => a.level - b.level);
  let cumulative = 1;
  return sorted.map((l) => {
    cumulative *= l.unitsInLevel;
    return { level: l.level, name: l.name, unitsInLevel: l.unitsInLevel, cumulativeUnits: cumulative };
  });
}

// Level names must be unique and differ from the base unit: Purchase picks a level by name, so
// a "STRIP" level on a medicine whose base unit is STRIP would be received as single strips.
export function packagingNameProblem(levels: PackagingLevelInput[], baseUnit: string): string | null {
  const unit = baseUnit.trim().toUpperCase();
  const seen = new Set<string>();
  for (const level of levels) {
    if (level.name === unit) return `A pack level can't be called "${level.name}" — that's already the base unit. Name it after the pack instead (e.g. BOX, CARTON, PACK).`;
    if (seen.has(level.name)) return `Two pack levels are both called "${level.name}". Give each level a different name.`;
    seen.add(level.name);
  }
  return null;
}

export function parsePackagingLevels(raw: unknown): PackagingLevelInput[] | null {
  if (!Array.isArray(raw)) return null;
  const levels: PackagingLevelInput[] = [];
  for (const entry of raw) {
    const record = entry as Record<string, unknown>;
    const name = typeof record?.name === "string" ? record.name.trim().toUpperCase() : "";
    const unitsInLevel = Number(record?.unitsInLevel);
    if (!name || !Number.isFinite(unitsInLevel) || unitsInLevel <= 0) return null;
    levels.push({ name, unitsInLevel });
  }
  return levels;
}
