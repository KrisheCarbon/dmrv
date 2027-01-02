/**
 * Submitted kiln runs are legal-grade records. Once a run is submitted it
 * cannot be edited on the phone, including cluster copies of someone else's run.
 */
export const ALLOW_EDIT_SYNCED_KILN_RUNS = false;

/** Cluster peers can view submitted kiln runs. They cannot edit them. */
export const ALLOW_EDIT_CLUSTER_KILN_RUNS = false;

export const SUBMITTED_KILN_RUN_LOCKED =
  "This kiln run has been submitted and can no longer be changed.";
