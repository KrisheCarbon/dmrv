/**
 * PostgREST query client for the AWS database.
 * Calls the same URL shape the admin portal and API already use:
 * `GET /table?select=*&id=eq.<value>`, with `Prefer` for writes and counts.
 */

export type DbError = {
  message: string;
  details?: string | null;
  hint?: string | null;
  code?: string;
};

export type DbResult<T = any> = {
  data: T;
  error: DbError | null;
  count: number | null;
  status: number;
  statusText: string;
};

type DbResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  text: () => Promise<string>;
  headers: { get(name: string): string | null };
};

export type DbFetch = (
  input: string | URL,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<DbResponse>;

type CountMode = "exact" | "planned" | "estimated";

type OrderOptions = {
  ascending?: boolean;
  nullsFirst?: boolean;
  foreignTable?: string;
  referencedTable?: string;
};

type TableOptions = {
  foreignTable?: string;
  referencedTable?: string;
};

export interface DbQuery extends PromiseLike<DbResult<any[]>> {
  select(
    columns?: string,
    options?: { head?: boolean; count?: CountMode },
  ): DbQuery;
  insert(
    values: unknown,
    options?: { count?: CountMode; defaultToNull?: boolean },
  ): DbQuery;
  update(values: unknown, options?: { count?: CountMode }): DbQuery;
  upsert(
    values: unknown,
    options?: {
      onConflict?: string;
      ignoreDuplicates?: boolean;
      count?: CountMode;
      defaultToNull?: boolean;
    },
  ): DbQuery;
  delete(options?: { count?: CountMode }): DbQuery;
  eq(column: string, value: unknown): DbQuery;
  neq(column: string, value: unknown): DbQuery;
  gt(column: string, value: unknown): DbQuery;
  gte(column: string, value: unknown): DbQuery;
  lt(column: string, value: unknown): DbQuery;
  lte(column: string, value: unknown): DbQuery;
  like(column: string, pattern: string): DbQuery;
  ilike(column: string, pattern: string): DbQuery;
  is(column: string, value: boolean | null): DbQuery;
  in(column: string, values: readonly unknown[]): DbQuery;
  contains(
    column: string,
    value: string | readonly unknown[] | Record<string, unknown>,
  ): DbQuery;
  or(filters: string, options?: TableOptions): DbQuery;
  not(column: string, operator: string, value: unknown): DbQuery;
  match(query: Record<string, unknown>): DbQuery;
  filter(column: string, operator: string, value: unknown): DbQuery;
  order(column: string, options?: OrderOptions): DbQuery;
  limit(rows: number, options?: TableOptions): DbQuery;
  range(from: number, to: number, options?: TableOptions): DbQuery;
  single(): PromiseLike<DbResult<any>>;
  maybeSingle(): PromiseLike<DbResult<any>>;
}

export interface DatabaseClient {
  from(table: string): DbQuery;
  rpc(fn: string, args?: object): DbQuery;
}

const RESERVED = /[,()]/;

function cleanColumns(columns: string | undefined): string {
  const source = columns ?? "*";
  let quoted = false;
  let out = "";
  for (const char of source) {
    if (/\s/.test(char) && !quoted) continue;
    if (char === '"') quoted = !quoted;
    out += char;
  }
  return out;
}

function describeRequestFailure(error: unknown): string {
  if (!(error instanceof Error)) return "Database request failed";
  const cause =
    "cause" in error && error.cause && typeof error.cause === "object"
      ? error.cause
      : null;
  const code =
    cause && "code" in cause && cause.code ? String(cause.code) : "";
  const detail = cause instanceof Error ? cause.message : "";
  const extra = [code, detail].filter((part) => part && !error.message.includes(part));
  return extra.length > 0 ? `${error.message}: ${extra.join(" ")}` : error.message;
}

function quoteInValue(value: unknown): string {
  const text = `${value}`;
  return typeof value === "string" && RESERVED.test(value) ? `"${text}"` : text;
}

class Query implements DbQuery {
  private method: "GET" | "HEAD" | "POST" | "PATCH" | "DELETE" = "GET";
  private body: unknown = undefined;
  private prefer: string[] = [];
  private accept: string | null = null;
  private write = false;
  private maybe = false;
  private one = false;
  private pending: Promise<DbResult> | null = null;

  constructor(
    private url: URL,
    private readonly headers: Record<string, string>,
    private readonly fetchImpl: DbFetch,
  ) {}

  select(
    columns?: string,
    options?: { head?: boolean; count?: CountMode },
  ): DbQuery {
    this.url.searchParams.set("select", cleanColumns(columns));
    if (options?.head) this.method = "HEAD";
    if (options?.count) this.prefer.push(`count=${options.count}`);
    if (this.write) this.prefer.push("return=representation");
    return this;
  }

  insert(
    values: unknown,
    options?: { count?: CountMode; defaultToNull?: boolean },
  ): DbQuery {
    this.method = "POST";
    this.body = values;
    this.write = true;
    if (options?.count) this.prefer.push(`count=${options.count}`);
    if (options?.defaultToNull === false) this.prefer.push("missing=default");
    this.setColumnsParam(values);
    return this;
  }

  update(values: unknown, options?: { count?: CountMode }): DbQuery {
    this.method = "PATCH";
    this.body = values;
    this.write = true;
    if (options?.count) this.prefer.push(`count=${options.count}`);
    return this;
  }

  upsert(
    values: unknown,
    options?: {
      onConflict?: string;
      ignoreDuplicates?: boolean;
      count?: CountMode;
      defaultToNull?: boolean;
    },
  ): DbQuery {
    this.method = "POST";
    this.body = values;
    this.write = true;
    const resolution = options?.ignoreDuplicates ? "ignore" : "merge";
    this.prefer.push(`resolution=${resolution}-duplicates`);
    if (options?.onConflict !== undefined) {
      this.url.searchParams.set("on_conflict", options.onConflict);
    }
    if (options?.count) this.prefer.push(`count=${options.count}`);
    if (options?.defaultToNull === false) this.prefer.push("missing=default");
    this.setColumnsParam(values);
    return this;
  }

  delete(options?: { count?: CountMode }): DbQuery {
    this.method = "DELETE";
    this.write = true;
    if (options?.count) this.prefer.push(`count=${options.count}`);
    return this;
  }

  eq(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `eq.${value}`);
  }
  neq(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `neq.${value}`);
  }
  gt(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `gt.${value}`);
  }
  gte(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `gte.${value}`);
  }
  lt(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `lt.${value}`);
  }
  lte(column: string, value: unknown): DbQuery {
    return this.addFilter(column, `lte.${value}`);
  }
  like(column: string, pattern: string): DbQuery {
    return this.addFilter(column, `like.${pattern}`);
  }
  ilike(column: string, pattern: string): DbQuery {
    return this.addFilter(column, `ilike.${pattern}`);
  }
  is(column: string, value: boolean | null): DbQuery {
    return this.addFilter(column, `is.${value}`);
  }
  in(column: string, values: readonly unknown[]): DbQuery {
    const list = [...new Set(values)].map(quoteInValue).join(",");
    return this.addFilter(column, `in.(${list})`);
  }
  contains(
    column: string,
    value: string | readonly unknown[] | Record<string, unknown>,
  ): DbQuery {
    if (typeof value === "string") return this.addFilter(column, `cs.${value}`);
    if (Array.isArray(value)) return this.addFilter(column, `cs.{${value.join(",")}}`);
    return this.addFilter(column, `cs.${JSON.stringify(value)}`);
  }
  or(filters: string, options?: TableOptions): DbQuery {
    const table = options?.referencedTable ?? options?.foreignTable;
    const key = table ? `${table}.or` : "or";
    this.url.searchParams.append(key, `(${filters})`);
    return this;
  }
  not(column: string, operator: string, value: unknown): DbQuery {
    return this.addFilter(column, `not.${operator}.${value}`);
  }
  match(query: Record<string, unknown>): DbQuery {
    for (const [column, value] of Object.entries(query)) {
      if (value !== undefined) this.addFilter(column, `eq.${value}`);
    }
    return this;
  }
  filter(column: string, operator: string, value: unknown): DbQuery {
    return this.addFilter(column, `${operator}.${value}`);
  }
  order(column: string, options?: OrderOptions): DbQuery {
    const table = options?.referencedTable ?? options?.foreignTable;
    const key = table ? `${table}.order` : "order";
    const direction = options?.ascending === false ? "desc" : "asc";
    const nulls =
      options?.nullsFirst === undefined
        ? ""
        : options.nullsFirst
          ? ".nullsfirst"
          : ".nullslast";
    const existing = this.url.searchParams.get(key);
    const next = `${column}.${direction}${nulls}`;
    this.url.searchParams.set(key, existing ? `${existing},${next}` : next);
    return this;
  }
  limit(rows: number, options?: TableOptions): DbQuery {
    const table = options?.referencedTable ?? options?.foreignTable;
    const key = table ? `${table}.limit` : "limit";
    this.url.searchParams.set(key, `${rows}`);
    return this;
  }
  range(from: number, to: number, options?: TableOptions): DbQuery {
    const table = options?.referencedTable ?? options?.foreignTable;
    const offsetKey = table ? `${table}.offset` : "offset";
    const limitKey = table ? `${table}.limit` : "limit";
    this.url.searchParams.set(offsetKey, `${from}`);
    this.url.searchParams.set(limitKey, `${to - from + 1}`);
    return this;
  }
  single(): PromiseLike<DbResult<any>> {
    this.accept = "application/vnd.pgrst.object+json";
    this.one = true;
    return this.asRow();
  }
  maybeSingle(): PromiseLike<DbResult<any>> {
    this.maybe = true;
    return this.asRow();
  }

  then<TResult1 = DbResult<any[]>, TResult2 = never>(
    onfulfilled?:
      | ((value: DbResult<any[]>) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | null,
  ): PromiseLike<TResult1 | TResult2> {
    const pending = (this.pending ??= this.execute()) as Promise<DbResult<any[]>>;
    return pending.then(onfulfilled, onrejected);
  }

  private asRow(): PromiseLike<DbResult<any>> {
    const pending = (this.pending ??= this.execute());
    return {
      then: (onfulfilled, onrejected) => pending.then(onfulfilled, onrejected),
    };
  }

  private addFilter(column: string, value: string): DbQuery {
    this.url.searchParams.append(column, value);
    return this;
  }

  private setColumnsParam(values: unknown): void {
    if (!Array.isArray(values)) return;
    const columns = values.reduce((acc: string[], row) => {
      if (row && typeof row === "object") acc.push(...Object.keys(row as object));
      return acc;
    }, []);
    if (columns.length === 0) return;
    const unique = [...new Set(columns)].map((column) => `"${column}"`);
    this.url.searchParams.set("columns", unique.join(","));
  }

  private async execute(): Promise<DbResult> {
    const headers: Record<string, string> = { ...this.headers };
    if (this.prefer.length > 0) headers.Prefer = this.prefer.join(",");
    if (this.accept) headers.Accept = this.accept;
    const hasBody = this.method !== "GET" && this.method !== "HEAD" && this.body !== undefined;
    if (hasBody) headers["Content-Type"] = headers["Content-Type"] ?? "application/json";

    let response: DbResponse;
    try {
      response = await this.fetchImpl(this.url, {
        method: this.method,
        headers,
        body: hasBody ? JSON.stringify(this.body) : undefined,
      });
    } catch (error) {
      const message = describeRequestFailure(error);
      return {
        data: null,
        error: { message, details: "", hint: "", code: "" },
        count: null,
        status: 0,
        statusText: "",
      };
    }
    return this.read(response);
  }

  private async read(response: DbResponse): Promise<DbResult> {
    let error: DbError | null = null;
    let data: unknown = null;
    let count: number | null = null;
    let status = response.status;
    let statusText = response.statusText;

    if (response.ok) {
      if (this.method !== "HEAD") {
        const body = await response.text();
        if (body !== "") {
          try {
            data = JSON.parse(body);
          } catch {
            error = { message: body };
            data = null;
          }
        }
      }
      const countHeader = this.prefer.find((item) => item.startsWith("count="));
      const contentRange = response.headers.get("content-range")?.split("/");
      if (countHeader && contentRange && contentRange.length > 1) {
        const parsed = parseInt(contentRange[1], 10);
        count = Number.isNaN(parsed) ? null : parsed;
      }
      if ((this.one || this.maybe) && Array.isArray(data)) {
        if (data.length === 1) {
          data = data[0];
        } else if (this.maybe && data.length === 0) {
          data = null;
        } else {
          error = {
            code: "PGRST116",
            details: `Results contain ${data.length} rows, application/vnd.pgrst.object+json requires 1 row`,
            hint: null,
            message: "JSON object requested, multiple (or no) rows returned",
          };
          data = null;
          count = null;
          status = 406;
          statusText = "Not Acceptable";
        }
      }
    } else {
      const body = await response.text();
      try {
        const parsed = JSON.parse(body);
        if (Array.isArray(parsed) && response.status === 404) {
          data = [];
          status = 200;
          statusText = "OK";
        } else if (parsed && typeof parsed === "object" && "message" in parsed) {
          error = parsed as DbError;
        } else {
          error = { message: body || response.statusText };
        }
      } catch {
        if (response.status === 404 && body === "") {
          status = 204;
          statusText = "No Content";
        } else {
          error = { message: body || response.statusText };
        }
      }
    }

    return { data, error, count, status, statusText };
  }
}

export function createDatabaseClient(
  baseUrl: string,
  options?: { headers?: Record<string, string>; fetch?: DbFetch },
): DatabaseClient {
  const origin = baseUrl.replace(/\/$/, "");
  const headers = options?.headers ?? {};
  // Browsers throw "Illegal invocation" when fetch is called with any `this` but the window.
  const fetchImpl: DbFetch =
    options?.fetch ?? ((input, init) => (globalThis.fetch as unknown as DbFetch)(input, init));
  return {
    from(table: string): DbQuery {
      return new Query(new URL(`${origin}/${table}`), headers, fetchImpl);
    },
    rpc(fn: string, args: object = {}): DbQuery {
      const query = new Query(new URL(`${origin}/rpc/${fn}`), headers, fetchImpl);
      return query.insert(args);
    },
  };
}
