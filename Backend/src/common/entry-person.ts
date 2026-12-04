import type { DatabaseClient } from '@krishecarbon/shared';
import { entryPersonName } from '@krishecarbon/shared';

/** First and last name for each user id. Missing users are omitted. */
export async function namesById(
  db: DatabaseClient,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [
    ...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)),
  ];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;

  const { data, error } = await db
    .from('users')
    .select('id, first_name, last_name, full_name')
    .in('id', unique);
  if (error || !data) return names;

  for (const row of data) {
    const id = typeof row.id === 'string' ? row.id : '';
    const name = entryPersonName(row);
    if (id && name) names.set(id, name);
  }
  return names;
}
