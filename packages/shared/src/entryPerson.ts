/** Account name parts stored on `users`. */
export interface EntryPerson {
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
}

/** First name and last name as one label. Falls back to the stored full name. */
export function entryPersonName(user?: EntryPerson | null): string | null {
  if (!user) return null;
  const joined = [user.first_name, user.last_name]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ");
  if (joined) return joined;
  const full = typeof user.full_name === "string" ? user.full_name.trim() : "";
  return full || null;
}

/**
 * Phone clock when the person started the record.
 * Values that are not a real time, or that sit more than a day ahead, are dropped
 * so the server clock stays the receive time.
 */
export function clientCreatedAt(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const date = new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return undefined;
  if (time > Date.now() + 24 * 60 * 60 * 1000) return undefined;
  if (time < Date.parse("2020-01-01T00:00:00Z")) return undefined;
  return date.toISOString();
}
