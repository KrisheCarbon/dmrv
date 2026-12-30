export interface ColumnLayout {
  order: string[];
  hidden: string[];
}

export function defaultColumnLayout(keys: string[]): ColumnLayout {
  return { order: [...keys], hidden: [] };
}

export function parseColumnLayout(value: unknown): ColumnLayout | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.order) || !raw.order.every((key) => typeof key === "string")) {
    return undefined;
  }
  if (!Array.isArray(raw.hidden) || !raw.hidden.every((key) => typeof key === "string")) {
    return undefined;
  }
  return { order: raw.order, hidden: raw.hidden };
}

/** Keep saved order, drop removed columns, and append any new ones. */
export function resolveColumnLayout(
  keys: string[],
  stored: ColumnLayout,
  locked: ReadonlySet<string>,
): ColumnLayout {
  const known = new Set(keys);
  const order = stored.order.filter((key) => known.has(key));
  for (const key of keys) {
    if (!order.includes(key)) order.push(key);
  }
  const hidden = stored.hidden.filter((key) => known.has(key) && !locked.has(key));
  return { order, hidden };
}

export function visibleColumnKeys(layout: ColumnLayout, locked: ReadonlySet<string>): string[] {
  const hidden = new Set(layout.hidden);
  const visible = layout.order.filter((key) => locked.has(key) || !hidden.has(key));
  return visible.length > 0 ? visible : layout.order.slice(0, 1);
}

export function moveColumn(order: string[], key: string, toIndex: number): string[] {
  const from = order.indexOf(key);
  if (from < 0) return order;
  const next = [...order];
  next.splice(from, 1);
  const clamped = Math.max(0, Math.min(toIndex, next.length));
  next.splice(clamped, 0, key);
  return next;
}
