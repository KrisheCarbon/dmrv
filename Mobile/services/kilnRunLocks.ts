/**
 * Submitted kiln runs are legal-grade records. Once a run is submitted and
 * synced it cannot be edited on the phone, including cluster copies of
 * someone else's run. A submitted run that has not synced yet stays open so
 * a missing photo can be retaken and Retry can upload it.
 */
export const ALLOW_EDIT_SYNCED_KILN_RUNS = false;

/** Cluster peers can view submitted kiln runs. They cannot edit them. */
export const ALLOW_EDIT_CLUSTER_KILN_RUNS = false;

export const SUBMITTED_KILN_RUN_LOCKED =
  "This kiln run has been submitted and can no longer be changed.";

export function isKilnRunLockedOnPhone(
  submissionStatus?: string | null,
  uploadStatus?: string | null,
): boolean {
  if (ALLOW_EDIT_SYNCED_KILN_RUNS) return false;
  return submissionStatus === "submitted" && uploadStatus === "synced";
}
