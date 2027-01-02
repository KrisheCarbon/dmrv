import * as FileSystem from "expo-file-system/legacy";
import { getDb } from "../database/db";
import { backendFetch } from "./backendApi";
import { getStoredAuthUser } from "./auth";
import { publicObjectUrl, uploadStorageObject } from "./objectStorage";
import { MODULE_STORAGE_BUCKETS } from "../utils/moduleStorage";

export type DraftItem = {
  entity_type: string;
  local_id: string;
  payload: Record<string, unknown>;
};

const PHOTO_BUCKET_BY_ENTITY: Record<string, string> = {
  pyrolysis_session: MODULE_STORAGE_BUCKETS.pyrolysis,
  pyrolysis_batch: MODULE_STORAGE_BUCKETS.pyrolysis,
  rainbow_pyrolysis_batch: MODULE_STORAGE_BUCKETS.pyrolysis,
  mixing_entry: MODULE_STORAGE_BUCKETS.mixing,
  application_entry: MODULE_STORAGE_BUCKETS.application,
  packed_bag: MODULE_STORAGE_BUCKETS.packing,
  biomass_collection: MODULE_STORAGE_BUCKETS.biomassCollection,
  farmer: MODULE_STORAGE_BUCKETS.farmersNetwork,
  farm_field: MODULE_STORAGE_BUCKETS.farmersNetwork,
  farmer_consent: MODULE_STORAGE_BUCKETS.farmersNetwork,
  soil_test: MODULE_STORAGE_BUCKETS.soilReports,
};

function bindId(value: unknown): string {
  return String(value ?? "");
}

async function rows(sql: string, args: string[] = []) {
  const db = await getDb();
  return db.getAllAsync<Record<string, unknown>>(sql, args);
}

async function uploadDraftPhotos(
  entityType: string,
  localId: string,
  value: unknown,
): Promise<unknown> {
  if (Array.isArray(value)) {
    const next = [];
    for (const item of value) next.push(await uploadDraftPhotos(entityType, localId, item));
    return next;
  }
  if (!value || typeof value !== "object") return value;

  const record = { ...(value as Record<string, unknown>) };
  const bucket = PHOTO_BUCKET_BY_ENTITY[entityType] ?? MODULE_STORAGE_BUCKETS.pyrolysis;

  for (const [key, field] of Object.entries(record)) {
    if (typeof field === "string" && key.endsWith("_local_uri") && field && !field.startsWith("http")) {
      const urlKey = key.replace(/_local_uri$/, "_url");
      if (typeof record[urlKey] === "string" && String(record[urlKey]).startsWith("http")) {
        continue;
      }
      try {
        const info = await FileSystem.getInfoAsync(field);
        if (!info.exists) continue;
        const ext = field.split(".").pop()?.split("?")[0]?.toLowerCase() || "jpg";
        const contentType =
          ext === "png" ? "image/png" : ext === "mp4" || ext === "mov" ? "video/mp4" : "image/jpeg";
        const path = `drafts/${localId}/${key}.${ext}`;
        await uploadStorageObject(bucket, path, field, contentType);
        record[urlKey] = publicObjectUrl(bucket, path);
      } catch {
        // Keep the rest of the draft even if one photo cannot leave the phone.
      }
      continue;
    }
    if (field && typeof field === "object") {
      record[key] = await uploadDraftPhotos(entityType, localId, field);
    }
  }
  return record;
}

async function safeRows(sql: string, args: string[] = []) {
  try {
    return await rows(sql, args);
  } catch {
    return [];
  }
}

/** Unsynced local work still on this phone, without uploading photos. */
export async function countLocalOffline(): Promise<{
  pending_count: number;
  unsynced_count: number;
}> {
  const pending = await safeRows(
    "SELECT COUNT(*) AS n FROM sync_queue WHERE status IN ('pending', 'processing', 'failed')",
  );
  const tables = [
    "SELECT COUNT(*) AS n FROM farmers WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM farm_fields WHERE sync_status IS NULL OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM farmer_consents WHERE sync_status IS NULL OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM soil_tests WHERE sync_status IS NULL OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM pyrolysis_sessions WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM pyrolysis_batches WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM rainbow_pyrolysis_batches WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM mixing_entries WHERE status = 'draft' OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM application_entries WHERE status = 'draft' OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM packed_biochar_bags WHERE status = 'draft' OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM biomass_collections WHERE status IN ('draft', 'loaded') OR sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM site_composite_samples WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM production_batch_samples WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM sample_remainder_actions WHERE sync_status != 'synced'",
    "SELECT COUNT(*) AS n FROM encrypted_batches WHERE is_synced = 0",
  ];
  let unsynced = 0;
  for (const sql of tables) {
    const result = await safeRows(sql);
    unsynced += Number(result[0]?.n ?? 0);
  }
  return {
    pending_count: Number(pending[0]?.n ?? 0),
    unsynced_count: unsynced,
  };
}

export async function collectLocalDrafts(): Promise<DraftItem[]> {
  const items: DraftItem[] = [];

  const pushRows = async (
    entityType: string,
    sql: string,
    args: string[] = [],
    extra?: (row: Record<string, unknown>) => Promise<Record<string, unknown>>,
  ) => {
    try {
      for (const row of await rows(sql, args)) {
        const localId = bindId(row.id);
        if (!localId) continue;
        const payload = extra ? await extra(row) : row;
        items.push({
          entity_type: entityType,
          local_id: localId,
          payload: (await uploadDraftPhotos(entityType, localId, payload)) as Record<string, unknown>,
        });
      }
    } catch {
      // Keep the rest of the phone copy even if one table cannot be read.
    }
  };

  await pushRows(
    "mixing_entry",
    "SELECT * FROM mixing_entries WHERE status = 'draft' OR sync_status != 'synced'",
    [],
    async (row) => ({
      ...row,
      links: await rows("SELECT * FROM mixing_pyrolysis_links WHERE mixing_entry_id = ?", [
        bindId(row.id),
      ]),
    }),
  );
  await pushRows(
    "application_entry",
    "SELECT * FROM application_entries WHERE status = 'draft' OR sync_status != 'synced'",
    [],
    async (row) => ({
      ...row,
      pyrolysis_links: await rows(
        "SELECT * FROM application_pyrolysis_links WHERE application_entry_id = ?",
        [bindId(row.id)],
      ),
      bag_links: await rows("SELECT * FROM application_bag_links WHERE application_entry_id = ?", [
        bindId(row.id),
      ]),
    }),
  );
  await pushRows(
    "packed_bag",
    "SELECT * FROM packed_biochar_bags WHERE status = 'draft' OR sync_status != 'synced'",
  );
  await pushRows(
    "biomass_collection",
    "SELECT * FROM biomass_collections WHERE status IN ('draft', 'loaded') OR sync_status != 'synced'",
    [],
    async (row) => ({
      ...row,
      sources: await rows("SELECT * FROM biomass_collection_sources WHERE collection_id = ?", [
        bindId(row.id),
      ]),
    }),
  );
  await pushRows(
    "pyrolysis_session",
    "SELECT * FROM pyrolysis_sessions WHERE sync_status != 'synced'",
  );
  await pushRows(
    "pyrolysis_batch",
    "SELECT * FROM pyrolysis_batches WHERE sync_status != 'synced'",
  );
  await pushRows(
    "rainbow_pyrolysis_batch",
    "SELECT * FROM rainbow_pyrolysis_batches WHERE sync_status != 'synced'",
    [],
    async (row) => ({
      ...row,
      moisture: await rows("SELECT * FROM rainbow_pyrolysis_moisture WHERE batch_id = ?", [
        bindId(row.id),
      ]),
      biomass_loads: await rows(
        "SELECT * FROM rainbow_pyrolysis_biomass_loads WHERE batch_id = ?",
        [bindId(row.id)],
      ),
    }),
  );
  await pushRows("farmer", "SELECT * FROM farmers WHERE sync_status != 'synced'");
  await pushRows("farm_field", "SELECT * FROM farm_fields WHERE sync_status IS NULL OR sync_status != 'synced'");
  await pushRows(
    "farmer_consent",
    "SELECT * FROM farmer_consents WHERE sync_status IS NULL OR sync_status != 'synced'",
  );
  await pushRows(
    "soil_test",
    "SELECT * FROM soil_tests WHERE sync_status IS NULL OR sync_status != 'synced'",
  );
  await pushRows(
    "site_composite_sample",
    "SELECT * FROM site_composite_samples WHERE sync_status != 'synced'",
  );
  await pushRows(
    "production_batch_sample",
    "SELECT * FROM production_batch_samples WHERE sync_status != 'synced'",
  );
  await pushRows(
    "sample_remainder_action",
    "SELECT * FROM sample_remainder_actions WHERE sync_status != 'synced'",
  );
  await pushRows(
    "encrypted_batch",
    "SELECT id, kiln_id, kontikki_id, source_filename, is_synced, created_at FROM encrypted_batches WHERE is_synced = 0",
  );
  await pushRows(
    "sync_queue",
    "SELECT * FROM sync_queue WHERE status IN ('pending', 'processing', 'failed')",
  );

  return items;
}

let lastDraftUploadAt = 0;

/** Copies every unsynced local row, including drafts, into the office database. */
export async function uploadMobileLocalDrafts(): Promise<void> {
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;
  if (Date.now() - lastDraftUploadAt < 60_000) return;
  const user = await getStoredAuthUser();
  if (!user) return;
  const items = await collectLocalDrafts();
  if (items.length === 0) return;
  await backendFetch("/mobile-local-drafts", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
  lastDraftUploadAt = Date.now();
}
