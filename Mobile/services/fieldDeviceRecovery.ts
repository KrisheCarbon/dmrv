import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import NetInfo from "@react-native-community/netinfo";
import { backendFetch } from "./backendApi";
import { getStoredAuthUser } from "./auth";
import {
  collectLocalDrafts,
  countLocalOffline,
  uploadMobileLocalDrafts,
} from "./mobileLocalDraftsService";
import { processSyncQueue } from "./syncService";

const DEVICE_ID_KEY = "dmrv_field_device_id";
const HEARTBEAT_MS = 20_000;
const DUMP_CHUNK = 20;

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function phoneIsOnline() {
  try {
    const state = await NetInfo.fetch();
    return state.isConnected === true && state.isInternetReachable !== false;
  } catch {
    return false;
  }
}

export async function getFieldDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (existing) return existing;
  const created = Crypto.randomUUID();
  await SecureStore.setItemAsync(DEVICE_ID_KEY, created, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return created;
}

async function heartbeat() {
  const user = await getStoredAuthUser();
  if (!user) return null;
  const counts = await countLocalOffline();
  return backendFetch<{ pull_requested: boolean; dump_id: string | null }>(
    "/field-devices/heartbeat",
    {
      method: "POST",
      body: JSON.stringify({
        device_id: await getFieldDeviceId(),
        app_version: Constants.expoConfig?.version ?? null,
        runtime_version: Updates.runtimeVersion ?? null,
        pending_count: counts.pending_count,
        unsynced_count: counts.unsynced_count,
      }),
    },
  );
}

async function uploadDump(dumpId: string | null) {
  const deviceId = await getFieldDeviceId();
  let items: Awaited<ReturnType<typeof collectLocalDrafts>> = [];
  try {
    items = await collectLocalDrafts();
  } catch (err) {
    await backendFetch("/field-devices/dump", {
      method: "POST",
      body: JSON.stringify({
        device_id: deviceId,
        dump_id: dumpId,
        items: [],
        finished: true,
        error: err instanceof Error ? err.message : "Could not read this phone.",
      }),
    });
    return;
  }

  if (items.length === 0) {
    await backendFetch("/field-devices/dump", {
      method: "POST",
      body: JSON.stringify({
        device_id: deviceId,
        dump_id: dumpId,
        items: [],
        finished: true,
      }),
    });
    return;
  }

  for (let index = 0; index < items.length; index += DUMP_CHUNK) {
    const chunk = items.slice(index, index + DUMP_CHUNK);
    const finished = index + DUMP_CHUNK >= items.length;
    await backendFetch("/field-devices/dump", {
      method: "POST",
      body: JSON.stringify({
        device_id: deviceId,
        dump_id: dumpId,
        items: chunk,
        finished,
      }),
    });
  }
}

async function tick() {
  if (running) return;
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;
  running = true;
  try {
    if (!(await phoneIsOnline())) return;
    const user = await getStoredAuthUser();
    if (!user) return;

    const command = await heartbeat();
    void uploadMobileLocalDrafts().catch(() => undefined);

    if (command?.pull_requested) {
      await uploadDump(command.dump_id);
      void processSyncQueue();
    }
  } catch {
    // The next check-in retries. Recovery must not block field work.
  } finally {
    running = false;
  }
}

export function startFieldDeviceRecovery() {
  if (timer) return;
  void tick();
  timer = setInterval(() => {
    void tick();
  }, HEARTBEAT_MS);
}

export function stopFieldDeviceRecovery() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
