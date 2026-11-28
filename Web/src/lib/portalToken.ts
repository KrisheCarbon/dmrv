import { COGNITO_ID_COOKIE, isCognitoTokenCurrent } from "@/lib/cognitoSession";
import { cookies } from "next/headers";

/** Cognito ID token for this sign-in. */
export async function getPortalAccessToken(): Promise<string | null> {
  const cognito = (await cookies()).get(COGNITO_ID_COOKIE)?.value;
  if (isCognitoTokenCurrent(cognito)) return cognito ?? null;
  return null;
}
