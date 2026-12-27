// Whose name is typed after the patient's own at registration: the father's (the default), the husband's or a
// guardian's. The choice is Patient.guardianRelation, the name itself is still Patient.fatherName, and every slip
// and receipt prints the chosen label before that name.

export const GUARDIAN_RELATIONS: [string, string][] = [
  ["FATHER", "Father"],
  ["HUSBAND", "Husband"],
  ["GUARDIAN", "Guardian"],
];

export const isGuardianRelation = (value: unknown): value is string => GUARDIAN_RELATIONS.some(([key]) => key === value);

type GuardianSource = { fatherName?: string | null; guardianRelation?: string | null };

// "Father", "Husband" or "Guardian". Anything unknown reads as Father, as every older record is.
export const guardianLabel = (person: GuardianSource) => GUARDIAN_RELATIONS.find(([key]) => key === person.guardianRelation)?.[1] ?? "Father";

// One line for lists and search results: "Husband: Ali".
export const guardianText = (person: GuardianSource) => `${guardianLabel(person)}: ${person.fatherName || "—"}`;
