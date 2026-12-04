import { BadRequestException } from '@nestjs/common';
import { fetchAllPages } from './fetch-all-pages';

/** PostgREST reports a column the deployed schema does not have yet. */
export function columnMissingFrom(message: string): string | null {
  const dotted = message.match(
    /column (?:[\w."]+\.)?["']?([A-Za-z_][A-Za-z0-9_]*)["']? does not exist/i,
  );
  if (dotted?.[1]) return dotted[1];
  const cache = message.match(
    /could not find the ['"]([A-Za-z_][A-Za-z0-9_]*)['"] column/i,
  );
  return cache?.[1] ?? null;
}

/** Remove one column token from a PostgREST select list, including its comma. */
export function omitListedColumn(select: string, column: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) return select;
  let next = select;
  const token = new RegExp(`\\b${column}\\b`);
  const withTrailingComma = new RegExp(`\\b${column}\\b\\s*,\\s*`);
  const withLeadingComma = new RegExp(`,\\s*\\b${column}\\b`);
  for (let attempt = 0; attempt < 8 && token.test(next); attempt += 1) {
    if (withTrailingComma.test(next)) {
      next = next.replace(withTrailingComma, '');
      continue;
    }
    if (withLeadingComma.test(next)) {
      next = next.replace(withLeadingComma, '');
      continue;
    }
    next = next.replace(token, '');
  }
  return next;
}

type QueryOutcome<T> = PromiseLike<{
  data: T | null;
  error: { message: string } | null;
}>;

/**
 * Run a select, and if the database has not been migrated yet, drop the
 * missing column and try again. The page then loads with that field empty.
 */
export async function selectOmittingMissing<T>(
  initialSelect: string,
  run: (select: string) => QueryOutcome<T>,
): Promise<T | null> {
  let select = initialSelect;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data, error } = await run(select);
    if (!error) return data;
    const column = columnMissingFrom(error.message);
    const next = column ? omitListedColumn(select, column) : select;
    if (!column || next === select) {
      throw new BadRequestException(error.message);
    }
    select = next;
  }
  throw new BadRequestException('The list could not be loaded.');
}

export async function fetchAllPagesOmittingMissing<T>(
  initialSelect: string,
  run: (
    select: string,
    from: number,
    to: number,
  ) => QueryOutcome<T[]>,
): Promise<T[]> {
  let select = initialSelect;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await fetchAllPages((from, to) => run(select, from, to));
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      const column = columnMissingFrom(message);
      const next = column ? omitListedColumn(select, column) : select;
      if (!column || next === select) throw err;
      select = next;
    }
  }
  throw new BadRequestException('The list could not be loaded.');
}
