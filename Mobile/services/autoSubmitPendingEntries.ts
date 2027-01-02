import { listApplicationEntries } from "./applicationService";
import { listBiomassCollections } from "./biomassCollectionService";
import { listMixingEntries } from "./mixingService";
import { listPackedBags } from "./packingService";
import { queueAllLocalKilnRunsForSync } from "./pyrolysisService";
import { enqueueSyncItem } from "./syncQueueEnqueue";

async function requeueSubmitted(
  entityType: string,
  id: string,
  status: string,
  uploadStatus: string,
) {
  if (status !== "submitted") return;
  if (uploadStatus === "synced" || uploadStatus === "error") return;
  await enqueueSyncItem(entityType, id, "create", { reviveFailed: false });
}

/** Queue records the operator already submitted. Drafts stay on the phone. */
export async function autoSubmitPendingFieldEntries(operatorId: string) {
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;

  await queueAllLocalKilnRunsForSync(operatorId);

  for (const entry of await listMixingEntries(operatorId)) {
    await requeueSubmitted("mixing_entry", entry.id, entry.status, entry.uploadStatus);
  }

  for (const entry of await listApplicationEntries(operatorId)) {
    await requeueSubmitted("application_entry", entry.id, entry.status, entry.uploadStatus);
  }

  for (const bag of await listPackedBags(operatorId)) {
    await requeueSubmitted("packed_bag", bag.id, bag.status, bag.uploadStatus);
  }

  for (const collection of await listBiomassCollections(operatorId)) {
    await requeueSubmitted(
      "biomass_collection",
      collection.id,
      collection.status,
      collection.uploadStatus,
    );
  }
}
