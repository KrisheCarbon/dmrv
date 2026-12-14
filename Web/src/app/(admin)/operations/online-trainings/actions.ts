"use server";

import type {
  OnlineTrainingMark,
  OnlineTrainingModule,
  OnlineTrainingPersonDetail,
  OnlineTrainingStats,
} from "@krishecarbon/shared";
import { backendFetch } from "@/lib/backendApi";

function message(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export async function saveOnlineTraining(input: {
  id?: string;
  language: string;
  name: string;
  videos: Array<{ id?: string; heading: string; url: string }>;
}): Promise<{ module: OnlineTrainingModule | null; error: string | null }> {
  try {
    const path = input.id ? `/online-trainings/${input.id}` : "/online-trainings";
    const saved = await backendFetch<OnlineTrainingModule>(path, {
      method: input.id ? "PATCH" : "POST",
      body: JSON.stringify({
        language: input.language,
        name: input.name,
        videos: input.videos,
      }),
    });
    return { module: saved, error: null };
  } catch (err) {
    return { module: null, error: message(err, "Could not save the module.") };
  }
}

export async function deleteOnlineTraining(
  id: string,
): Promise<{ error: string | null }> {
  try {
    await backendFetch(`/online-trainings/${id}`, { method: "DELETE" });
    return { error: null };
  } catch (err) {
    return { error: message(err, "Could not delete the module.") };
  }
}

async function mark(
  videoId: string,
  action: "seen" | "complete" | "uncomplete",
  fallback: string,
): Promise<{ mark: OnlineTrainingMark | null; error: string | null }> {
  try {
    const result = await backendFetch<OnlineTrainingMark>(
      `/online-trainings/videos/${videoId}/${action}`,
      { method: "POST" },
    );
    return { mark: result, error: null };
  } catch (err) {
    return { mark: null, error: message(err, fallback) };
  }
}

export async function markOnlineTrainingSeen(videoId: string) {
  return mark(videoId, "seen", "Could not record that you opened this video.");
}

export async function markOnlineTrainingComplete(videoId: string) {
  return mark(videoId, "complete", "Could not mark this video complete.");
}

export async function markOnlineTrainingIncomplete(videoId: string) {
  return mark(videoId, "uncomplete", "Could not undo that completion.");
}

export type { OnlineTrainingStats, OnlineTrainingPersonDetail };
