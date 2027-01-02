import AsyncStorage from "@react-native-async-storage/async-storage";
import { getDb } from "../database/db";
import { createApplicationEntryLocal, setApplicationBagLinks, updateApplicationEntryLocal } from "../services/applicationService";
import {
  createMixingEntryLocal,
  setMixingPyrolysisLinks,
  updateMixingEntryLocal,
} from "../services/mixingService";
import { createPackedBagLocal, updatePackedBagLocal } from "../services/packingService";
import { createPyrolysisSessionLocal } from "../services/pyrolysisService";

const OPERATOR_ID = "shot-operator";
const FARMER_ID = "shot-farmer";
const FIELD_ID = "shot-field";
const HUB_KILN_ID = "shot-hub-kiln";
const MOBILE_KILN_ID = "shot-mobile-kiln";
const IDS_KEY = "dmrv_screenshot_ids";

export type ScreenshotIds = {
  hubSessionId: string;
  hubBatchId: string;
  mobileSessionId: string;
  mobileBatchId: string;
  hubMixingId: string;
  mobileMixingId: string;
  hubApplicationId: string;
  mobileApplicationId: string;
  bagId: string;
};

const boundary = [
  { latitude: 15.481, longitude: 78.481 },
  { latitude: 15.48155, longitude: 78.481 },
  { latitude: 15.48155, longitude: 78.48155 },
  { latitude: 15.481, longitude: 78.48155 },
];

export async function installScreenshotSession(): Promise<void> {
  const user = {
    id: OPERATOR_ID,
    email: "shanmukh@krishecarbon.com",
    user_metadata: { full_name: "Field operator", role: "climapreneur" },
    app_metadata: { role: "climapreneur" },
  };
  await AsyncStorage.setItem(
    "kc_cognito_session",
    JSON.stringify({
      idToken: "screenshot",
      refreshToken: "screenshot",
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      confirmed: true,
      user,
    }),
  );
  await AsyncStorage.setItem(
    "dmrv_user_profile",
    JSON.stringify({
      id: OPERATOR_ID,
      full_name: "Field operator",
      role: "climapreneur",
      role_label: "Climapreneur",
      email: "shanmukh@krishecarbon.com",
    }),
  );
}

export async function seedScreenshotRecords(): Promise<ScreenshotIds> {
  const existing = await AsyncStorage.getItem(IDS_KEY);
  if (existing) return presentScreenshotRecords(JSON.parse(existing) as ScreenshotIds);

  const db = await getDb();
  const now = Date.now();
  await db.runAsync(
    "INSERT OR REPLACE INTO directory_meta (id, synced_at) VALUES (?, ?)",
    ["phone", now],
  );
  await showScreenshotModel("both");
  await db.runAsync(
    `INSERT OR REPLACE INTO directory_farmers
      (id, farmer_name, village, district, mobile_number, created_by, cluster_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [FARMER_ID, "Lakshmi Devi", "Gajulapalle", "Nandyal", "9000000001", OPERATOR_ID, "shot-cluster", now],
  );
  await db.runAsync(
    "INSERT OR REPLACE INTO directory_farms (id, farmer_id, area) VALUES (?, ?, ?)",
    ["shot-farm", FARMER_ID, 1.2],
  );
  await db.runAsync(
    `INSERT OR REPLACE INTO farmers (
      id, server_id, farmer_name, mobile_number, latitude, longitude, address, village, district,
      total_land_size, crops, interested_in_biochar, prior_biochar_exp, estimated_biomass,
      created_by, assigned_to, sync_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "shot-farmer-local",
      FARMER_ID,
      "Lakshmi Devi",
      "9000000001",
      15.481,
      78.481,
      "Gajulapalle",
      "Gajulapalle",
      "Nandyal",
      1.2,
      "[]",
      1,
      0,
      0,
      OPERATOR_ID,
      OPERATOR_ID,
      "synced",
      now,
      now,
    ],
  );

  const farmerOption = {
    id: FARMER_ID,
    farmer_name: "Lakshmi Devi",
    village: "Gajulapalle",
    cluster_name: "Nandyal",
    fields: [
      {
        id: FIELD_ID,
        field_code: "PLOT-3",
        boundary,
        area_acres: 1.2,
      },
    ],
  };
  await AsyncStorage.setItem("dmrv_application_farmers", JSON.stringify([farmerOption]));
  await AsyncStorage.setItem(
    `dmrv_biomass_farmer_names_v1:${OPERATOR_ID}`,
    JSON.stringify([{ id: FARMER_ID, farmer_name: "Lakshmi Devi" }]),
  );
  await AsyncStorage.setItem(
    `dmrv_biomass_farmer_fields_v1:${OPERATOR_ID}:${FARMER_ID}`,
    JSON.stringify(farmerOption.fields),
  );

  const hubSessionId = await createPyrolysisSessionLocal(OPERATOR_ID, [
    {
      id: HUB_KILN_ID,
      kontikki_code: "KK-HUB-01",
      status: "active",
      cluster_name: "Nandyal hub",
      cluster_registry: "csi",
    },
  ]);
  const mobileSessionId = await createPyrolysisSessionLocal(OPERATOR_ID, [
    {
      id: MOBILE_KILN_ID,
      kontikki_code: "KK-MOB-01",
      status: "active",
      cluster_name: "Nandyal mobile",
      cluster_registry: "csi",
    },
  ]);
  const hubBatch = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM pyrolysis_batches WHERE session_id = ?",
    [hubSessionId],
  );
  const mobileBatch = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM pyrolysis_batches WHERE session_id = ?",
    [mobileSessionId],
  );
  if (!hubBatch || !mobileBatch) throw new Error("Sample kiln runs were not created.");

  await db.runAsync(
    `UPDATE pyrolysis_batches
     SET source_farm_id = ?, source_farm_name = ?, source_farm_field_id = ?, source_field_code = ?,
         submission_status = 'submitted', feedstock_quantity = 500, yield_percent = 24
     WHERE id = ?`,
    [FARMER_ID, "Lakshmi Devi", FIELD_ID, "PLOT-3", mobileBatch.id],
  );

  const bagId = await createPackedBagLocal(OPERATOR_ID);
  await updatePackedBagLocal(bagId, {
    qrCode: "BAG-HUB-014-A",
    weightKg: 18.5,
    productionBatchLabel: "PB-26-014",
    pyrolysisBatchServerId: hubBatch.id,
    protocol: "csi",
    kontikkiCode: "KK-HUB-01",
    batchNumber: "PB-26-014",
  });

  const hubMixingId = await createMixingEntryLocal(OPERATOR_ID);
  await updateMixingEntryLocal(hubMixingId, {
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    locationLat: 15.481,
    locationLng: 78.481,
    locationAddress: "Gajulapalle, Nandyal",
    materialType: "biological_matrix_compost",
    materialToBiocharRatio: 2,
    buyerName: "Ravi Kumar",
    buyerContact: "9000000002",
    biocharKg: 18.5,
    bagScans: [
      {
        qrCode: "BAG-HUB-014-A",
        weightKg: 18.5,
        productionBatchLabel: "PB-26-014",
        productionBatchId: "shot-production-batch",
        pyrolysisBatchServerId: hubBatch.id,
      },
    ],
  });
  await setMixingPyrolysisLinks(hubMixingId, [
    {
      id: hubBatch.id,
      batch_number: "PB-26-014",
      kontikki_id: HUB_KILN_ID,
      kontikki_code: "KK-HUB-01",
      cluster_name: "Nandyal hub",
      protocol: "rainbow",
      production_batch_id: "shot-production-batch",
      source: "server",
      localBatchId: hubBatch.id,
    },
  ]);

  const mobileMixingId = await createMixingEntryLocal(OPERATOR_ID);
  await updateMixingEntryLocal(mobileMixingId, {
    kilnUse: "mobile",
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    locationLat: 15.481,
    locationLng: 78.481,
    locationAddress: "Gajulapalle plot 3",
    materialType: "solid_manure",
    materialToBiocharRatio: 2,
  });

  const hubApplicationId = await createApplicationEntryLocal(OPERATOR_ID);
  await updateApplicationEntryLocal(hubApplicationId, {
    kilnUse: "hub",
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    farmFieldId: FIELD_ID,
    fieldCode: "PLOT-3",
    applicationBoundary: boundary,
    locationLat: 15.481,
    locationLng: 78.481,
    locationAddress: "Gajulapalle, Nandyal",
    buyerName: "Ravi Kumar",
    buyerContact: "9000000002",
  });
  const packed = await db.getFirstAsync<Record<string, unknown>>(
    "SELECT * FROM packed_biochar_bags WHERE id = ?",
    [bagId],
  );
  if (packed) {
    const { rowToPackedBiocharBag } = await import("../database/types");
    await setApplicationBagLinks(hubApplicationId, [rowToPackedBiocharBag(packed)]);
  }

  const mobileApplicationId = await createApplicationEntryLocal(OPERATOR_ID);
  await updateApplicationEntryLocal(mobileApplicationId, {
    kilnUse: "mobile",
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    farmFieldId: FIELD_ID,
    fieldCode: "PLOT-3",
    applicationBoundary: boundary,
    locationLat: 15.481,
    locationLng: 78.481,
    locationAddress: "Gajulapalle plot 3",
  });

  const ids: ScreenshotIds = {
    hubSessionId,
    hubBatchId: hubBatch.id,
    mobileSessionId,
    mobileBatchId: mobileBatch.id,
    hubMixingId,
    mobileMixingId,
    hubApplicationId,
    mobileApplicationId,
    bagId,
  };
  await AsyncStorage.setItem(IDS_KEY, JSON.stringify(ids));
  return presentScreenshotRecords(ids);
}

/** Keeps the local sample records on the screens the tour opens. */
async function presentScreenshotRecords(ids: ScreenshotIds): Promise<ScreenshotIds> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE mixing_entries
     SET status = 'submitted', kiln_use = NULL, sync_status = 'local'
     WHERE id = ?`,
    [ids.hubMixingId],
  );
  await db.runAsync(
    `UPDATE mixing_entries SET kiln_use = 'mobile', status = 'draft', sync_status = 'local' WHERE id = ?`,
    [ids.mobileMixingId],
  );
  await updateApplicationEntryLocal(ids.hubApplicationId, {
    kilnUse: "hub",
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    farmFieldId: FIELD_ID,
    fieldCode: "PLOT-3",
    applicationBoundary: boundary,
    mixingEntryId: ids.hubMixingId,
    buyerName: null,
    buyerContact: null,
  });
  await setApplicationBagLinks(ids.hubApplicationId, []);
  await updateApplicationEntryLocal(ids.mobileApplicationId, {
    kilnUse: "mobile",
    farmId: FARMER_ID,
    farmName: "Lakshmi Devi",
    farmFieldId: FIELD_ID,
    fieldCode: "PLOT-3",
    applicationBoundary: boundary,
  });
  await db.runAsync(
    `UPDATE pyrolysis_batches
     SET pyrolysis_completed = 1, batch_number = 'PB-26-014'
     WHERE id = ?`,
    [ids.hubBatchId],
  );
  await db.runAsync(
    `UPDATE packed_biochar_bags
     SET pyrolysis_batch_local_id = ?, weight_kg = 18.5, production_batch_label = 'PB-26-014'
     WHERE id = ?`,
    [ids.hubBatchId, ids.bagId],
  );
  await db.runAsync(
    `UPDATE pyrolysis_batches
     SET submission_status = 'submitted',
         source_farm_id = ?,
         source_farm_name = ?,
         source_farm_field_id = ?,
         source_field_code = ?,
         pyrolysis_completed = 1,
         ground_pour_photo_url = COALESCE(NULLIF(ground_pour_photo_url, ''), 'recorded'),
         sample_id = 'SAMPLE-MOB-014',
         sample_qr_code = 'SAMPLE-MOB-014'
     WHERE id = ?`,
    [FARMER_ID, "Lakshmi Devi", FIELD_ID, "PLOT-3", ids.mobileBatchId],
  );
  return ids;
}

export async function showScreenshotModel(model: "hub" | "mobile" | "both"): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM directory_kontikkis");
  const rows: Array<[string, string, string]> = [];
  if (model === "hub" || model === "both") rows.push([HUB_KILN_ID, "KK-HUB-01", "hub"]);
  if (model === "mobile" || model === "both") rows.push([MOBILE_KILN_ID, "KK-MOB-01", "mobile"]);
  for (const [id, code, use] of rows) {
    await db.runAsync(
      "INSERT INTO directory_kontikkis (id, registry_name, volume, kontikki_code, use_model) VALUES (?, ?, ?, ?, ?)",
      [id, "csi", 1, code, use],
    );
  }
}

export async function readScreenshotIds(): Promise<ScreenshotIds | null> {
  const raw = await AsyncStorage.getItem(IDS_KEY);
  return raw ? (JSON.parse(raw) as ScreenshotIds) : null;
}
