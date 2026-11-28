// Values are loaded from .env.local by Next.js (see Next.js env docs).
// Use static process.env.* access so NEXT_PUBLIC_* vars are inlined in the client bundle.

/** The always-on API. Table reads and writes on this host use the AWS database. */
export const AWS_BACKEND_URL = "https://d3einqtwag7iu2.cloudfront.net";

/** NestJS API base URL. Production uses the AWS host. */
export function getBackendUrl(): string {
  const configured = (
    process.env.BACKEND_URL ??
    process.env.NEXT_PUBLIC_BACKEND_URL ??
    ""
  ).trim();
  const production = process.env.NODE_ENV === "production";
  const stale =
    !configured ||
    /localhost|127\.0\.0\.1/i.test(configured);

  if (stale) {
    return production ? AWS_BACKEND_URL : configured || "http://localhost:3001";
  }

  return configured;
}

/** Sensor readings stay on the local API. Everything else uses the AWS API. */
export function getSensorApiUrl(): string {
  const configured = process.env.SENSOR_API_URL?.trim();
  if (configured && process.env.NODE_ENV !== "production") {
    return configured.replace(/\/$/, "");
  }
  return getBackendUrl();
}
