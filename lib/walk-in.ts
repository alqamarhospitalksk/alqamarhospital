// What a test receipt shows as "referred by" when a walk-in came only for tests and no doctor sent them.
export const WALK_IN_DOCTOR_LABEL = "Self (walk-in)";

// Longest name the tests counter accepts for a walk-in (the walk_in_name column is VARCHAR(150)).
export const WALK_IN_NAME_MAX = 150;

type ReceiptPatientSource = {
  walkInName?: string | null;
  patient?: { name: string; mrNumber: string; gender?: string | null; fatherName?: string | null; guardianRelation?: string | null } | null;
};

// The person a test receipt is for. A walk-in entered by name only has no patient record, so it has
// no MR number or gender: those come back as "" and the screens and printouts leave them out.
export function receiptPatient(receipt: ReceiptPatientSource) {
  if (receipt.patient) {
    return {
      name: receipt.patient.name,
      mrNumber: receipt.patient.mrNumber,
      gender: receipt.patient.gender ?? "",
      fatherName: receipt.patient.fatherName ?? "",
      // Father, husband or guardian: the label printed before fatherName (lib/guardian.ts).
      guardianRelation: receipt.patient.guardianRelation ?? "FATHER",
    };
  }
  return { name: receipt.walkInName || "Walk-in", mrNumber: "", gender: "", fatherName: "", guardianRelation: "FATHER" };
}
