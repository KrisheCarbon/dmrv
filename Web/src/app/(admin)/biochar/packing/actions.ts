"use server";

import type { PackedBagRecord } from "@krishecarbon/shared";
import { serverData } from "@/lib/awsData";

type BagRow = PackedBagRecord & {
  users?: { full_name?: string | null } | { full_name?: string | null }[] | null;
};

export async function listPackedBags(): Promise<PackedBagRecord[]> {
  const db = await serverData();
  const { data, error } = await db
    .from("packed_biochar_bags")
    .select(
      "id,operator_id,qr_code,weight_kg,production_batch_label,pyrolysis_batch_id,protocol,kontikki_code,batch_number,qr_photo_url,pack_photo_url,weigh_photo_url,packed_at,users:operator_id(full_name)",
    )
    .order("packed_at", { ascending: false });

  if (error) throw new Error(error.message);

  return ((data ?? []) as BagRow[]).map((row) => {
    const linked = Array.isArray(row.users) ? row.users[0] : row.users;
    return {
      ...row,
      weight_kg: Number(row.weight_kg),
      operator_name: linked?.full_name?.trim() || null,
      users: undefined,
    };
  });
}
