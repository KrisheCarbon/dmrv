import { NextResponse } from "next/server";
import { isObjectStorageBucket, storageRefFromValue } from "@krishecarbon/shared";
import { signStorageUrl } from "@/lib/signStorageUrl";

/** Sign a private photo and send the browser to it. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const bucket = searchParams.get("bucket") ?? "";
  const value = searchParams.get("value") ?? "";

  let ref: { bucket: string; path: string } | null = null;
  try {
    ref = storageRefFromValue(value, bucket);
  } catch {
    ref = null;
  }

  if (!ref || !isObjectStorageBucket(ref.bucket)) {
    return new NextResponse("Photo not found", { status: 404 });
  }

  let signed: string | null = null;
  try {
    signed = await signStorageUrl(ref.bucket, ref.path, 300);
  } catch {
    return new NextResponse("You must be signed in.", { status: 401 });
  }

  if (!signed) return new NextResponse("Photo not found", { status: 404 });

  const response = NextResponse.redirect(signed, 302);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
