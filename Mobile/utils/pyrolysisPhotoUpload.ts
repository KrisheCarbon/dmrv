import NetInfo from "@react-native-community/netinfo";
import * as FileSystem from "expo-file-system/legacy";
import type { PyrolysisKontikkiData } from "@krishecarbon/shared";
import { PYROLYSIS_STAGE_KEYS } from "@krishecarbon/shared";
import { publicObjectUrl, uploadStorageObject } from "../services/objectStorage";
import { canUploadToCloud } from "../services/syncService";
import { applyBatchPayload } from "../services/batchData";
import {
  PYROLYSIS_BUCKET,
  buildPyrolysisPhotoPath,
  pyrolysisPhotoFolder,
} from "./pyrolysisStorage";

function localPhotoUri(localUri: string): string {
  if (
    localUri.startsWith("file://") ||
    localUri.startsWith("content://") ||
    localUri.startsWith("http://") ||
    localUri.startsWith("https://")
  ) {
    return localUri;
  }
  return `file://${localUri}`;
}

async function localPhotoMissing(localUri: string): Promise<boolean> {
  try {
    const info = await FileSystem.getInfoAsync(localPhotoUri(localUri));
    return !info.exists;
  } catch {
    return true;
  }
}

function requiredLocalPhotos(
  data: PyrolysisKontikkiData,
  loads: Array<{ photo_local_uri?: string | null; photo_url?: string | null }> = [],
): Array<{ local?: string | null; remote?: string | null }> {
  return [
    { local: data.kiln_photo_local_uri, remote: data.kiln_photo_url },
    { local: data.feedstock_photo_local_uri, remote: data.feedstock_photo_url },
    { local: data.flame_curtain_photo_local_uri, remote: data.flame_curtain_photo_url },
    { local: data.volume_level_photo_local_uri, remote: data.volume_level_photo_url },
    { local: data.quench_start_photo_local_uri, remote: data.quench_start_photo_url },
    { local: data.quench_end_photo_local_uri, remote: data.quench_end_photo_url },
    { local: data.quench_video_local_uri, remote: data.quench_video_url },
    { local: data.ground_pour_photo_local_uri, remote: data.ground_pour_photo_url },
    { local: data.sample_packet_photo_local_uri, remote: data.sample_packet_photo_url },
    ...(data.moisture_readings ?? []).map((reading) => ({
      local: reading.photo_local_uri,
      remote: reading.photo_url,
    })),
    ...(data.quench_photos ?? []).map((photo) => ({
      local: photo.photo_local_uri,
      remote: photo.photo_url,
    })),
    ...loads.map((load) => ({ local: load.photo_local_uri, remote: load.photo_url })),
  ];
}

export async function assertKilnRunPhotoFilesPresent(
  data: PyrolysisKontikkiData,
  loads: Array<{ photo_local_uri?: string | null; photo_url?: string | null }> = [],
) {
  for (const photo of requiredLocalPhotos(data, loads)) {
    if (!photo.local || photo.remote) continue;
    if (photo.local.startsWith("http://") || photo.local.startsWith("https://")) continue;
    if (await localPhotoMissing(photo.local)) {
      throw new Error(
        "A captured photo is missing on this phone. Open the kiln run and take it again.",
      );
    }
  }
}

async function uploadLocalPhoto(
  localUri: string | null | undefined,
  existingUrl: string | null | undefined,
  storagePath: string,
): Promise<string | null> {
  if (!localUri) return existingUrl ?? null;
  if (localUri.startsWith("http://") || localUri.startsWith("https://")) {
    return localUri;
  }

  // Submitted kiln runs are locked. A retry must reuse the stored photo
  // instead of rewriting the same file on every failed save.
  if (existingUrl) {
    return existingUrl;
  }

  const storedUri = localPhotoUri(localUri);
  if (await localPhotoMissing(storedUri)) {
    throw new Error("A captured photo is missing on this phone. Open the kiln run and take it again.");
  }

  const net = await NetInfo.fetch();
  if (!canUploadToCloud(net)) {
    throw new Error(
      "Internet required to upload pyrolysis photos. Connect to Wi‑Fi or mobile data.",
    );
  }

  const ext = localUri.split(".").pop()?.split("?")[0]?.toLowerCase() || "jpg";
  const contentType =
    ext === "png"
      ? "image/png"
      : ext === "mp4" || ext === "mov" || ext === "m4v"
        ? "video/mp4"
        : "image/jpeg";

  try {
    await uploadStorageObject(PYROLYSIS_BUCKET, storagePath, storedUri, contentType);
  } catch (error) {
    if (existingUrl) return existingUrl;
    const message = error instanceof Error ? error.message : "Photo upload failed.";
    const hint = /not found/i.test(message)
      ? " Pyrolysis photo storage is not configured on the server."
      : "";
    throw new Error(`${message}${hint}`);
  }

  return publicObjectUrl(PYROLYSIS_BUCKET, storagePath);
}

function photoExt(localUri: string | null | undefined): string {
  if (!localUri) return "jpg";
  return localUri.split(".").pop()?.split("?")[0] || "jpg";
}

export async function uploadPyrolysisBatchPhotos(
  serverBatchId: string,
  localBatchId: string,
  data: PyrolysisKontikkiData,
  options?: { persistLocal?: boolean },
): Promise<PyrolysisKontikkiData> {
  const next: PyrolysisKontikkiData = { ...data };
  const folder = pyrolysisPhotoFolder(serverBatchId, localBatchId);
  const uploads: Array<Promise<void>> = [];

  if (data.kiln_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.kiln_photo_local_uri,
        data.kiln_photo_url,
        buildPyrolysisPhotoPath(folder, "kiln", {
          ext: photoExt(data.kiln_photo_local_uri),
        }),
      ).then((url) => {
        next.kiln_photo_url = url;
      }),
    );
  }

  if (data.ground_pour_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.ground_pour_photo_local_uri,
        data.ground_pour_photo_url,
        buildPyrolysisPhotoPath(folder, "ground_pour", {
          ext: photoExt(data.ground_pour_photo_local_uri),
        }),
      ).then((url) => {
        next.ground_pour_photo_url = url;
      }),
    );
  }

  if (data.feedstock_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.feedstock_photo_local_uri,
        data.feedstock_photo_url,
        buildPyrolysisPhotoPath(folder, "feedstock", {
          ext: photoExt(data.feedstock_photo_local_uri),
        }),
      ).then((url) => {
        next.feedstock_photo_url = url;
      }),
    );
  }

  if (data.feedstock_size_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.feedstock_size_photo_local_uri,
        data.feedstock_size_photo_url,
        buildPyrolysisPhotoPath(folder, "feedstock_size", {
          ext: photoExt(data.feedstock_size_photo_local_uri),
        }),
      ).then((url) => {
        next.feedstock_size_photo_url = url;
      }),
    );
  }

  if (data.moisture_readings?.length) {
    uploads.push(
      Promise.all(
        data.moisture_readings.map(async (reading, index) => {
          if (!reading.photo_local_uri) return reading;

          const photoUrl = await uploadLocalPhoto(
            reading.photo_local_uri,
            reading.photo_url,
            buildPyrolysisPhotoPath(folder, "moisture", {
              index: index + 1,
              ext: photoExt(reading.photo_local_uri),
            }),
          );

          return { ...reading, photo_url: photoUrl };
        }),
      ).then((readings) => {
        next.moisture_readings = readings;
      }),
    );
  }

  if (data.stage_photos) {
    const stagePhotos = { ...data.stage_photos };
    uploads.push(
      Promise.all(
        PYROLYSIS_STAGE_KEYS.map(async (stage) => {
          const photo = stagePhotos[stage];
          if (!photo?.local_uri) return;
          stagePhotos[stage] = {
            ...photo,
            url: await uploadLocalPhoto(
              photo.local_uri,
              photo.url,
              buildPyrolysisPhotoPath(folder, "stage", {
                stage,
                ext: photoExt(photo.local_uri),
              }),
            ),
          };
        }),
      ).then(() => {
        next.stage_photos = stagePhotos;
      }),
    );
  }

  if (data.sample_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.sample_photo_local_uri,
        data.sample_photo_url,
        buildPyrolysisPhotoPath(folder, "sample", {
          ext: photoExt(data.sample_photo_local_uri),
        }),
      ).then((url) => {
        next.sample_photo_url = url;
      }),
    );
  }

  if (data.sample_qr_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.sample_qr_photo_local_uri,
        data.sample_qr_photo_url,
        buildPyrolysisPhotoPath(folder, "sample_qr", {
          ext: photoExt(data.sample_qr_photo_local_uri),
        }),
      ).then((url) => {
        next.sample_qr_photo_url = url;
      }),
    );
  }

  if (data.sample_packet_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.sample_packet_photo_local_uri,
        data.sample_packet_photo_url,
        buildPyrolysisPhotoPath(folder, "sample_packet", {
          ext: photoExt(data.sample_packet_photo_local_uri),
        }),
      ).then((url) => {
        next.sample_packet_photo_url = url;
      }),
    );
  }

  if (data.sample_drum_photo_local_uri) {
    uploads.push(
      uploadLocalPhoto(
        data.sample_drum_photo_local_uri,
        data.sample_drum_photo_url,
        buildPyrolysisPhotoPath(folder, "sample_drum", {
          ext: photoExt(data.sample_drum_photo_local_uri),
        }),
      ).then((url) => {
        next.sample_drum_photo_url = url;
      }),
    );
  }

  await Promise.all(uploads);

  if (localBatchId && options?.persistLocal !== false) {
    await applyBatchPayload(localBatchId, next);
  }
  return next;
}

export async function uploadRainbowPhotos(
  serverBatchId: string,
  localBatchId: string,
  data: PyrolysisKontikkiData,
  loads: Array<{
    id: string;
    sequence: number;
    photo_local_uri?: string | null;
    photo_url?: string | null;
    photo_metadata?: PyrolysisKontikkiData["feedstock_photo_metadata"];
    captured_at?: string | null;
    note?: string | null;
  }>,
): Promise<{
  data: PyrolysisKontikkiData;
  loads: typeof loads;
}> {
  const folder = pyrolysisPhotoFolder(serverBatchId, localBatchId);
  const next = await uploadPyrolysisBatchPhotos(serverBatchId, localBatchId, data, {
    persistLocal: false,
  });
  const [nextLoads, flameUrl, volumeUrl, withQuench, spots, pileUrl, bagUrl] = await Promise.all([
    Promise.all(
      loads.map(async (load, index) => {
        if (!load.photo_local_uri) return load;
        const photoUrl = await uploadLocalPhoto(
          load.photo_local_uri,
          load.photo_url,
          buildPyrolysisPhotoPath(folder, "biomass_load", {
            index: load.sequence || index + 1,
            ext: photoExt(load.photo_local_uri),
          }),
        );
        return { ...load, photo_url: photoUrl };
      }),
    ),
    next.flame_curtain_photo_local_uri
      ? uploadLocalPhoto(
          next.flame_curtain_photo_local_uri,
          next.flame_curtain_photo_url,
          buildPyrolysisPhotoPath(folder, "stage", {
            stage: "flame_curtain",
            ext: photoExt(next.flame_curtain_photo_local_uri),
          }),
        )
      : Promise.resolve(next.flame_curtain_photo_url ?? null),
    next.volume_level_photo_local_uri
      ? uploadLocalPhoto(
          next.volume_level_photo_local_uri,
          next.volume_level_photo_url,
          buildPyrolysisPhotoPath(folder, "stage", {
            stage: "volume_level",
            ext: photoExt(next.volume_level_photo_local_uri),
          }),
        )
      : Promise.resolve(next.volume_level_photo_url ?? null),
    uploadRainbowQuenchMedia(serverBatchId, localBatchId, next),
    Promise.all(
      (next.sample_spots ?? []).map(async (spot) => {
        if (!spot.photo_local_uri) return spot;
        const photoUrl = await uploadLocalPhoto(
          spot.photo_local_uri,
          spot.photo_url,
          buildPyrolysisPhotoPath(folder, "sample_spot", {
            index: spot.spot,
            ext: photoExt(spot.photo_local_uri),
          }),
        );
        return { ...spot, photo_url: photoUrl };
      }),
    ),
    next.sample_pile_photo_local_uri
      ? uploadLocalPhoto(
          next.sample_pile_photo_local_uri,
          next.sample_pile_photo_url,
          buildPyrolysisPhotoPath(folder, "sample_pile", {
            ext: photoExt(next.sample_pile_photo_local_uri),
          }),
        )
      : Promise.resolve(next.sample_pile_photo_url ?? null),
    next.sample_bag_photo_local_uri
      ? uploadLocalPhoto(
          next.sample_bag_photo_local_uri,
          next.sample_bag_photo_url,
          buildPyrolysisPhotoPath(folder, "sample_bag", {
            ext: photoExt(next.sample_bag_photo_local_uri),
          }),
        )
      : Promise.resolve(next.sample_bag_photo_url ?? null),
  ]);
  return {
    data: {
      ...withQuench,
      flame_curtain_photo_url: flameUrl,
      volume_level_photo_url: volumeUrl,
      sample_spots: spots,
      sample_pile_photo_url: pileUrl,
      sample_bag_photo_url: bagUrl,
    },
    loads: nextLoads,
  };
}

export async function uploadRainbowQuenchMedia(
  serverBatchId: string,
  localBatchId: string,
  data: PyrolysisKontikkiData,
): Promise<PyrolysisKontikkiData> {
  const folder = pyrolysisPhotoFolder(serverBatchId, localBatchId);
  const sourcePhotos =
    (data.quench_photos ?? []).some((photo) => photo.photo_local_uri || photo.photo_url)
      ? data.quench_photos ?? []
      : [
          data.quench_start_photo_local_uri || data.quench_start_photo_url
            ? {
                id: "quench-start",
                photo_local_uri: data.quench_start_photo_local_uri,
                photo_url: data.quench_start_photo_url,
                photo_metadata: data.quench_start_photo_metadata,
              }
            : null,
          data.quench_end_photo_local_uri || data.quench_end_photo_url
            ? {
                id: "quench-end",
                photo_local_uri: data.quench_end_photo_local_uri,
                photo_url: data.quench_end_photo_url,
                photo_metadata: data.quench_end_photo_metadata,
              }
            : null,
        ].filter((photo) => photo != null);
  const photos = await Promise.all(
    sourcePhotos.map(async (photo, index) => {
      if (!photo.photo_local_uri) return photo;
      const photoUrl = await uploadLocalPhoto(
        photo.photo_local_uri,
        photo.photo_url,
        buildPyrolysisPhotoPath(folder, "quench", {
          index: index + 1,
          ext: photoExt(photo.photo_local_uri),
        }),
      );
      return { ...photo, photo_url: photoUrl };
    }),
  );
  const videoUrl = data.quench_video_local_uri
    ? await uploadLocalPhoto(
        data.quench_video_local_uri,
        data.quench_video_url,
        buildPyrolysisPhotoPath(folder, "quench_video", {
          ext: photoExt(data.quench_video_local_uri),
        }),
      )
    : data.quench_video_url ?? null;
  const first = photos.find((photo) => photo.photo_local_uri || photo.photo_url);
  const last = [...photos].reverse().find((photo) => photo.photo_local_uri || photo.photo_url);
  return {
    ...data,
    quench_photos: photos,
    quench_video_url: videoUrl,
    quench_start_photo_url: photos.length >= 1 ? first?.photo_url ?? null : data.quench_start_photo_url,
    quench_start_photo_metadata: photos.length >= 1 ? first?.photo_metadata ?? null : data.quench_start_photo_metadata,
    quench_end_photo_url: photos.length >= 2 ? last?.photo_url ?? null : data.quench_end_photo_url,
    quench_end_photo_metadata: photos.length >= 2 ? last?.photo_metadata ?? null : data.quench_end_photo_metadata,
  };
}
