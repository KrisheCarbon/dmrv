"use server";

import { backendQuery } from "@/lib/backendApi";
import type {
  ProductionBatchSampleDetail,
  ProductionBatchSamplePhotoInput,
  ProductionBatchSampleSummary,
  StoredDocumentInput,
} from "@krishecarbon/shared";

export async function listProductionBatchSamples() {
  return backendQuery<ProductionBatchSampleSummary[]>("/production-batch-samples");
}

export async function loadProductionBatchSample(productionBatchId: string) {
  return backendQuery<ProductionBatchSampleDetail>(`/production-batch-samples/${productionBatchId}`);
}

export async function createProductionBatchSample(payload: {
  production_batch_id: string;
  collected_at: string;
  latitude: number;
  longitude: number;
  sample_qr_code: string;
  site_qr_codes: string[];
  photos: ProductionBatchSamplePhotoInput[];
}) {
  return backendQuery<ProductionBatchSampleDetail>("/production-batch-samples", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function receiveProductionBatchSample(sampleId: string) {
  return backendQuery<ProductionBatchSampleDetail>(`/production-batch-samples/${sampleId}/receive`, {
    method: "POST",
  });
}

export async function dispatchProductionBatchSample(sampleId: string, proof: StoredDocumentInput) {
  return backendQuery<ProductionBatchSampleDetail>(`/production-batch-samples/${sampleId}/dispatch`, {
    method: "POST",
    body: JSON.stringify({ proof }),
  });
}

export async function uploadProductionBatchReport(
  sampleId: string,
  report: StoredDocumentInput & {
    analyzed_on: string;
    organic_carbon_percent: number;
    hcorg: number;
    lab_name: string;
    pollutants_tested: boolean;
  },
) {
  return backendQuery<ProductionBatchSampleDetail>(`/production-batch-samples/${sampleId}/report`, {
    method: "POST",
    body: JSON.stringify(report),
  });
}
