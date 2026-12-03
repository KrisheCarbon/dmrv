"use client";

import { getBackendUrl } from "@/lib/env";
import { ensureCognitoIdToken } from "@/lib/cognitoSession";
import { createAwsDataClient } from "@/lib/awsDataClient";

async function browserAccessToken(): Promise<string | null> {
  return ensureCognitoIdToken();
}

export async function fetchOwnProfile<T>(): Promise<T | null> {
  const token = await browserAccessToken();
  if (!token) return null;
  const response = await fetch(`${getBackendUrl()}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  return response.json() as Promise<T>;
}

export async function browserData() {
  const token = await browserAccessToken();
  if (!token) {
    throw new Error("You must be signed in.");
  }
  return createAwsDataClient(token);
}
