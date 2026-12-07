/** Online training modules. Separate from field training records and training sessions. */

export const ONLINE_TRAINING_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "te", label: "Telugu" },
  { code: "hi", label: "Hindi" },
  { code: "kn", label: "Kannada" },
  { code: "ta", label: "Tamil" },
  { code: "mr", label: "Marathi" },
  { code: "or", label: "Odia" },
] as const;

export type OnlineTrainingLanguage = (typeof ONLINE_TRAINING_LANGUAGES)[number]["code"];

export const ONLINE_TRAINING_VIDEO_LIMIT = 30;

export function isOnlineTrainingLanguage(value: string): value is OnlineTrainingLanguage {
  return ONLINE_TRAINING_LANGUAGES.some((item) => item.code === value);
}

export function onlineTrainingLanguageLabel(code: string): string {
  return ONLINE_TRAINING_LANGUAGES.find((item) => item.code === code)?.label ?? code;
}

export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((completed / total) * 100);
}

export function videoStatusLabel(seen: boolean, completed: boolean): string {
  if (completed) return "Completed";
  if (seen) return "Seen";
  return "Not started";
}

export function moduleStatusLabel(completed: number, seen: number, total: number): string {
  if (total <= 0) return "No videos";
  if (completed >= total) return "Done";
  if (completed > 0 || seen > 0) return "In progress";
  return "Not started";
}

export interface OnlineTrainingVideo {
  id: string;
  heading: string;
  url: string;
  position: number;
  seen_at: string | null;
  completed_at: string | null;
}

export interface OnlineTrainingModule {
  id: string;
  language: string;
  language_label: string;
  name: string;
  updated_at: string;
  videos_total: number;
  videos_seen: number;
  videos_completed: number;
  progress_percent: number;
  videos: OnlineTrainingVideo[];
}

export interface OnlineTrainingMark {
  video_id: string;
  seen_at: string | null;
  completed_at: string | null;
}

export interface OnlineTrainingPersonProgress {
  id: string;
  full_name: string;
  role: string;
  role_label: string;
  email: string | null;
  videos_seen: number;
  videos_completed: number;
  videos_total: number;
  modules_completed: number;
  modules_total: number;
  progress_percent: number;
}

export interface OnlineTrainingStats {
  modules_total: number;
  videos_total: number;
  people: OnlineTrainingPersonProgress[];
}

export interface OnlineTrainingVideoProgress {
  id: string;
  heading: string;
  seen: boolean;
  completed: boolean;
  status_label: string;
}

export interface OnlineTrainingModuleProgress {
  id: string;
  language: string;
  language_label: string;
  name: string;
  videos_seen: number;
  videos_completed: number;
  videos_total: number;
  status_label: string;
  videos: OnlineTrainingVideoProgress[];
}

export interface OnlineTrainingPersonDetail {
  id: string;
  full_name: string;
  role: string;
  role_label: string;
  email: string | null;
  videos_seen: number;
  videos_completed: number;
  videos_total: number;
  modules_completed: number;
  modules_total: number;
  progress_percent: number;
  modules: OnlineTrainingModuleProgress[];
}

export function summarizeVideos(
  videos: Array<{ seen_at?: string | null; completed_at?: string | null }>,
): {
  videos_total: number;
  videos_seen: number;
  videos_completed: number;
  progress_percent: number;
} {
  const videos_total = videos.length;
  const videos_completed = videos.filter((video) => Boolean(video.completed_at)).length;
  const videos_seen = videos.filter(
    (video) => Boolean(video.seen_at) || Boolean(video.completed_at),
  ).length;
  return {
    videos_total,
    videos_seen,
    videos_completed,
    progress_percent: progressPercent(videos_completed, videos_total),
  };
}

export type VideoLinkKind = "youtube" | "vimeo" | "file" | "link";

export interface ParsedVideoLink {
  kind: VideoLinkKind;
  watchUrl: string;
  embedUrl: string | null;
  thumbnailUrl: string | null;
}

const YOUTUBE_ID = /^[\w-]{11}$/;

export function normalizeVideoUrl(raw: string): string | null {
  const value = raw.trim();
  if (value.length < 8 || value.length > 2000) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  } catch {
    return null;
  }
  return value;
}

function youtubeId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID.test(id) ? id : null;
  }
  if (
    host !== "youtube.com" &&
    host !== "music.youtube.com" &&
    host !== "youtube-nocookie.com"
  ) {
    return null;
  }
  const fromQuery = url.searchParams.get("v") ?? "";
  if (YOUTUBE_ID.test(fromQuery)) return fromQuery;
  const parts = url.pathname.split("/").filter(Boolean);
  const marker = parts.findIndex((part) =>
    part === "embed" || part === "shorts" || part === "live" || part === "v",
  );
  const id = marker >= 0 ? (parts[marker + 1] ?? "") : "";
  return YOUTUBE_ID.test(id) ? id : null;
}

function vimeoId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "");
  if (host !== "vimeo.com" && host !== "player.vimeo.com") return null;
  const match = url.pathname.match(/(\d{6,12})/);
  return match?.[1] ?? null;
}

export function parseVideoLink(raw: string): ParsedVideoLink {
  const watchUrl = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(watchUrl);
  } catch {
    return { kind: "link", watchUrl, embedUrl: null, thumbnailUrl: null };
  }

  const youtube = youtubeId(parsed);
  if (youtube) {
    return {
      kind: "youtube",
      watchUrl,
      embedUrl: `https://www.youtube-nocookie.com/embed/${youtube}`,
      thumbnailUrl: `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg`,
    };
  }

  const vimeo = vimeoId(parsed);
  if (vimeo) {
    return {
      kind: "vimeo",
      watchUrl,
      embedUrl: `https://player.vimeo.com/video/${vimeo}`,
      thumbnailUrl: null,
    };
  }

  if (/\.(mp4|webm|ogg)$/i.test(parsed.pathname)) {
    return { kind: "file", watchUrl, embedUrl: null, thumbnailUrl: null };
  }

  return { kind: "link", watchUrl, embedUrl: null, thumbnailUrl: null };
}
