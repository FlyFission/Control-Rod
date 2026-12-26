// The receipt's content blocks the owner may remove in the preview. The title, the acceptance
// statement and the limits block are not listed: they are always on the receipt.

export interface ReceiptField {
  id: string;
  label: string;
}

export const REMOVABLE_FIELDS: readonly ReceiptField[] = [
  { id: "request", label: "What was asked" },
  { id: "criteria", label: "Acceptance criteria" },
  { id: "author", label: "Who or what did the work" },
  { id: "checker", label: "Who or what checked it" },
  { id: "findings", label: "What the check found" },
  { id: "attestation", label: "Attestation status" },
  { id: "egress", label: "What left the machine" },
  { id: "digests", label: "Digests" },
];

export type RemovableFieldId = (typeof REMOVABLE_FIELDS)[number]["id"];

export const REMOVABLE_FIELD_IDS: readonly string[] = REMOVABLE_FIELDS.map((f) => f.id);
