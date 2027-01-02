"use server";

import { backendFetch } from "@/lib/backendApi";
import type { FieldPhoneDetail, FieldPhoneList } from "./types";

function message(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export async function listFieldPhones(): Promise<{
  list: FieldPhoneList | null;
  error: string | null;
}> {
  try {
    const list = await backendFetch<FieldPhoneList>("/field-devices");
    return { list, error: null };
  } catch (err) {
    return { list: null, error: message(err, "Could not load field phones.") };
  }
}

export async function getFieldPhone(id: string): Promise<{
  detail: FieldPhoneDetail | null;
  error: string | null;
}> {
  try {
    const detail = await backendFetch<FieldPhoneDetail>(`/field-devices/${id}`);
    return { detail, error: null };
  } catch (err) {
    return { detail: null, error: message(err, "Could not load this phone.") };
  }
}

export async function pullFieldPhone(id: string): Promise<{
  dump_id: string | null;
  error: string | null;
}> {
  try {
    const result = await backendFetch<{ dump_id: string }>(`/field-devices/${id}/pull`, {
      method: "POST",
    });
    return { dump_id: result.dump_id, error: null };
  } catch (err) {
    return { dump_id: null, error: message(err, "Could not ask this phone for its offline data.") };
  }
}
