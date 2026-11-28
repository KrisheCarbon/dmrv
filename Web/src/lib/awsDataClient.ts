import { createDatabaseClient, type DatabaseClient } from "@krishecarbon/shared";
import { getBackendUrl } from "@/lib/env";

/** Table queries go through the AWS API, which reads the AWS database. */
export function createAwsDataClient(accessToken: string): DatabaseClient {
  const backend = getBackendUrl().replace(/\/$/, "");
  return createDatabaseClient(`${backend}/data`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
