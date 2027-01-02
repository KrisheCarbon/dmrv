import { getDb } from "../database/db";
import { buildInsert, generateId } from "../database/sqlHelpers";
import { syncQueueItemToRow } from "../database/types";

export const SUBMITTED_RECORD_LOCKED =
  "This record has been submitted and can no longer be changed.";

type QueueOperation = "create" | "update" | "complete";

/**
 * One open queue row per record. A save during processing reuses that row.
 * A failed row is revived only when the operator submits or taps Retry.
 */
export async function enqueueSyncItem(
  entityType: string,
  entityLocalId: string,
  operation: QueueOperation,
  options?: { reviveFailed?: boolean },
) {
  const db = await getDb();
  const existing = await db.getAllAsync<{
    id: string;
    status: string;
  }>(
    "SELECT id, status FROM sync_queue WHERE entity_type = ? AND entity_local_id = ? ORDER BY created_at ASC",
    [entityType, entityLocalId],
  );

  const open = existing.find(
    (item) => item.status === "pending" || item.status === "processing",
  );
  if (open) {
    await db.runAsync("UPDATE sync_queue SET operation = ? WHERE id = ?", [
      operation,
      open.id,
    ]);
    return;
  }

  const failed = existing.find((item) => item.status === "failed");
  if (failed && options?.reviveFailed !== false) {
    await db.runAsync(
      "UPDATE sync_queue SET status = ?, retries = ?, error_message = NULL, operation = ? WHERE id = ?",
      ["pending", 0, operation, failed.id],
    );
    return;
  }

  const row = syncQueueItemToRow({
    entityType,
    entityLocalId,
    operation,
    status: "pending",
    retries: 0,
    errorMessage: null,
    createdAt: Date.now(),
  });
  const { sql, args } = buildInsert("sync_queue", { id: generateId(), ...row });
  await db.runAsync(sql, args);
}

export function assertDraftEditable(status: string | null | undefined, uploadStatus?: string | null) {
  if (status === "submitted" || status === "synced") {
    throw new Error(SUBMITTED_RECORD_LOCKED);
  }
  if (uploadStatus && uploadStatus !== "local" && uploadStatus !== "draft") {
    throw new Error(SUBMITTED_RECORD_LOCKED);
  }
}
