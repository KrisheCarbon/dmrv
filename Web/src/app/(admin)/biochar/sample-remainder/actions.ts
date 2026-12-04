"use server";

import { backendQuery } from "@/lib/backendApi";
import type { SampleRemainderStock, StoredDocumentInput } from "@krishecarbon/shared";

export async function listSampleRemainders() {
  return backendQuery<SampleRemainderStock[]>("/sample-remainders");
}

export async function searchRemainderFarms(query: string) {
  return backendQuery<Array<{ id: string; farmer_name: string; village: string | null }>>(
    `/sample-remainders/farms?q=${encodeURIComponent(query)}`,
  );
}

export async function weighSampleRemainder(payload: {
  source: "site_pile" | "retention";
  stock_id: string;
  weight_kg: number;
}) {
  return backendQuery<SampleRemainderStock>("/sample-remainders/weigh", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function applySampleRemainder(payload: {
  source: "site_pile" | "retention";
  stock_id: string;
  weight_kg: number;
  farm_id: string;
  applied_on: string;
  latitude: number;
  longitude: number;
  notes: string | null;
  proof: StoredDocumentInput;
}) {
  return backendQuery<SampleRemainderStock>("/sample-remainders/apply", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
