import { createDatabaseClient } from '@krishecarbon/shared';

function mockFetch(
  respond: (url: string, init: RequestInit) => {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
  },
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input.toString() : String(input);
    const request = init ?? {};
    calls.push({ url, init: request });
    const result = respond(url, request);
    return new Response(
      result.body === undefined ? '' : JSON.stringify(result.body),
      { status: result.status ?? 200, headers: result.headers },
    );
  };
  return { fetchImpl, calls };
}

describe('database client', () => {
  it('calls the global fetch without rebinding it, as browsers require', async () => {
    const original = globalThis.fetch;
    const strictFetch = function (this: unknown) {
      if (this !== undefined && this !== globalThis) {
        return Promise.reject(new TypeError('Illegal invocation'));
      }
      return Promise.resolve(new Response('[{"id":"1"}]', { status: 200 }));
    };
    globalThis.fetch = strictFetch as unknown as typeof fetch;
    try {
      const { data, error } = await createDatabaseClient('http://db.local')
        .from('users')
        .select('id');
      expect(error).toBeNull();
      expect(data).toEqual([{ id: '1' }]);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('reads a filtered page from PostgREST', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ body: [{ id: '1' }] }));
    const db = createDatabaseClient('http://db.local', { fetch: fetchImpl });

    const { data, error } = await db
      .from('farms')
      .select('id, name')
      .eq('id', '1')
      .order('name', { ascending: false })
      .range(0, 9);

    expect(error).toBeNull();
    expect(data).toEqual([{ id: '1' }]);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe('/farms');
    expect(url.searchParams.get('select')).toBe('id,name');
    expect(url.searchParams.get('id')).toBe('eq.1');
    expect(url.searchParams.get('order')).toBe('name.desc');
    expect(url.searchParams.get('offset')).toBe('0');
    expect(url.searchParams.get('limit')).toBe('10');
    expect(calls[0].init.method).toBe('GET');
  });

  it('asks a write to return the saved row', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({
      status: 201,
      body: [{ id: 'row' }],
    }));
    const db = createDatabaseClient('http://db.local', { fetch: fetchImpl });

    const { data } = await db
      .from('notes')
      .upsert({ id: 'row', name: 'A' }, { onConflict: 'id' })
      .select('id')
      .single();

    expect(data).toEqual({ id: 'row' });
    const url = new URL(calls[0].url);
    expect(url.searchParams.get('on_conflict')).toBe('id');
    expect(url.searchParams.get('select')).toBe('id');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      Prefer: 'resolution=merge-duplicates,return=representation',
      Accept: 'application/vnd.pgrst.object+json',
    });
  });

  it('returns one row or null from maybeSingle', async () => {
    const { fetchImpl } = mockFetch(() => ({ body: [] }));
    const db = createDatabaseClient('http://db.local', { fetch: fetchImpl });
    const { data, error } = await db.from('users').select('id').maybeSingle();
    expect(error).toBeNull();
    expect(data).toBeNull();
  });

  it('posts a database function call', async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ body: null }));
    const db = createDatabaseClient('http://db.local/', { fetch: fetchImpl });
    const { error } = await db.rpc('delete_kontikki', { kontikki_id: 'k1' });
    expect(error).toBeNull();
    expect(calls[0].url).toBe('http://db.local/rpc/delete_kontikki');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBe('{"kontikki_id":"k1"}');
  });
});
