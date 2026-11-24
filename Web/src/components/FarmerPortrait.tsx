"use client";

import { storedImageHref } from "@/lib/privateStorage";
import { FARMER_NETWORK_PHOTOS_BUCKET } from "@krishecarbon/shared";

export default function FarmerPortrait({
  src,
  alt,
  className,
}: {
  src?: string | null;
  alt: string;
  className?: string;
}) {
  const href = src?.trim()
    ? storedImageHref(FARMER_NETWORK_PHOTOS_BUCKET, src)
    : null;

  if (!href) return null;

  return <img src={href} alt={alt} className={className} />;
}
