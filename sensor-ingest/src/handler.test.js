const test = require('node:test');
const assert = require('node:assert/strict');
const { handle } = require('./handler');

function event(method, path, { key, body, headers = {} } = {}) {
  return {
    rawPath: path,
    requestContext: { http: { method } },
    headers: key ? { authorization: `Bearer ${key}`, ...headers } : headers,
    body: body === undefined ? '' : body,
  };
}

function memoryDb() {
  const rows = [];
  return {
    rows,
    async query(sql, params = []) {
      if (sql.includes('hardware_test')) return { rows: [] };
      if (sql.includes('create table')) return { rows: [] };
      if (sql.includes('sensor_payloads_device_received_idx') || sql.includes('pg_index')) return { rows: [] };
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (sql.includes('pg_advisory_unlock') || sql.includes('statement_timeout')) return { rows: [] };
      if (sql.includes('sensor_device_backfill')) return { rows: [] };
      if (sql.startsWith('insert') && sql.includes('sensor_devices')) return { rows: [] };
      if (sql.startsWith('insert')) {
        const key = params[1];
        if (key && rows.some((row) => row.idempotency_key === key)) return { rows: [] };
        const row = {
          id: `id-${rows.length + 1}`,
          device_id: params[0],
          idempotency_key: key,
          received_at: '2026-11-10T09:00:00.000Z',
          payload: JSON.parse(params[2]),
        };
        rows.push(row);
        return { rows: [row] };
      }
      if (sql.includes('where idempotency_key')) {
        return { rows: rows.filter((row) => row.idempotency_key === params[0]) };
      }
      return { rows: rows.slice(-5).reverse() };
    },
  };
}

test('health does not require a key', async () => {
  const result = await handle(event('GET', '/health'), memoryDb());
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { ok: true });
});

test('a missing key is rejected', async () => {
  process.env.SENSOR_DEVICE_API_KEY = 'device-key';
  const result = await handle(event('POST', '/v1/readings', { body: '{}' }), memoryDb());
  assert.equal(result.statusCode, 401);
});

test('the device key stores the json and drops an embedded api key', async () => {
  process.env.SENSOR_DEVICE_API_KEY = 'device-key';
  process.env.SENSOR_ADMIN_API_KEY = 'admin-key';
  const db = memoryDb();
  const result = await handle(
    event('POST', '/v1/readings', {
      key: 'device-key',
      body: JSON.stringify({ api_key: 'device-key', temperature_c: 420, device_id: 'kiln-1' }),
      headers: { 'x-device-id': 'kiln-1', 'idempotency-key': 'batch-9' },
    }),
    db,
  );
  assert.equal(result.statusCode, 200);
  const body = JSON.parse(result.body);
  assert.equal(body.duplicate, false);
  assert.equal(db.rows[0].device_id, 'kiln-1');
  assert.equal(db.rows[0].payload.temperature_c, 420);
  assert.equal(db.rows[0].payload.api_key, undefined);

  const again = await handle(
    event('POST', '/v1/readings', {
      key: 'device-key',
      body: JSON.stringify({ temperature_c: 420 }),
      headers: { 'idempotency-key': 'batch-9' },
    }),
    db,
  );
  assert.equal(JSON.parse(again.body).duplicate, true);
  assert.equal(db.rows.length, 1);
});

test('the device key cannot list stored readings', async () => {
  process.env.SENSOR_DEVICE_API_KEY = 'device-key';
  process.env.SENSOR_ADMIN_API_KEY = 'admin-key';
  const result = await handle(event('GET', '/v1/recent', { key: 'device-key' }), memoryDb());
  assert.equal(result.statusCode, 401);
});

test('a key inside the json is accepted and not stored', async () => {
  process.env.SENSOR_DEVICE_API_KEY = 'device-key';
  const db = memoryDb();
  const result = await handle(
    event('POST', '/v1/readings', {
      body: JSON.stringify({ api_key: 'device-key', humidity: 40 }),
    }),
    db,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(db.rows[0].payload.api_key, undefined);
  assert.equal(db.rows[0].payload.humidity, 40);
});

test('an mqtt message stores their sensor id from the topic and keeps their values', async () => {
  const db = memoryDb();
  const result = await handle(
    {
      krishe_mqtt_topic: 'krishe/sensors/sensor-1/readings',
      sensor_id: 'sensor-1',
      recorded_at: '2026-11-10T12:00:00Z',
      temperature_c: 420,
      idempotency_key: 'sensor-1-2026-11-10T12:00:00Z',
    },
    db,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(db.rows[0].device_id, 'sensor-1');
  assert.equal(db.rows[0].payload.temperature_c, 420);
  assert.equal(db.rows[0].payload.sensor_id, 'sensor-1');
  assert.equal(db.rows[0].payload.idempotency_key, undefined);
  assert.equal(db.rows[0].payload.krishe_mqtt_topic, undefined);
});

test('an admin read lists each sensor and its raw readings', async () => {
  const rows = [
    {
      id: 'a',
      device_id: 'sensor-1',
      idempotency_key: 'sensor-1-1',
      received_at: new Date(Date.now() - 5_000).toISOString(),
      payload: { d: { t1: '-500.0', t2: '640.0' } },
    },
    {
      id: 'b',
      device_id: 'sensor-2',
      idempotency_key: 'sensor-2-1',
      received_at: '2026-11-10T09:00:00.000Z',
      payload: { gps: [78.4, 17.48] },
    },
  ];
  const db = {
    async query(sql, params = []) {
      if (sql.includes('create table') || sql.includes('sensor_payloads_device_received_idx') || sql.includes('pg_index')) {
        return { rows: [] };
      }
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      if (sql.includes('pg_advisory_unlock') || sql.includes('statement_timeout')) return { rows: [] };
      if (sql.includes('sensor_device_backfill') && sql.includes('select')) return { rows: [] };
      if (sql.includes('insert into sensor_device_backfill')) return { rows: [] };
      if (sql.includes('insert into sensor_devices') || sql.includes('update sensor_devices')) return { rows: [] };
      if (sql.includes('from sensor_devices')) {
        return {
          rows: rows.map((row) => ({
            device_id: row.device_id,
            reading_count: 1,
            first_at: row.received_at,
            last_at: row.received_at,
            payload: row.payload,
          })),
        };
      }
      if (sql.includes('count(*)')) {
        return { rows: [{ n: rows.filter((row) => row.device_id === params[0]).length }] };
      }
      return { rows: rows.filter((row) => row.device_id === params[0]) };
    },
  };

  const listed = await handle({ krishe_admin: true, action: 'sensors' }, db);
  const sensors = JSON.parse(listed.body).sensors;
  assert.equal(listed.statusCode, 200);
  assert.equal(sensors.find((sensor) => sensor.device_id === 'sensor-1').live, true);
  assert.equal(sensors.find((sensor) => sensor.device_id === 'sensor-2').live, false);
  assert.equal(sensors[0].latest_payload.d.t1, '-500.0');

  const detail = await handle({ krishe_admin: true, action: 'readings', deviceId: 'sensor-1' }, db);
  const body = JSON.parse(detail.body);
  assert.equal(body.total, 1);
  assert.equal(body.readings[0].id, 'a');
  assert.equal(body.readings[0].payload.d.t2, '640.0');
});

test('an admin read can be limited to the time a kiln run was in progress', async () => {
  const rows = [
    {
      id: 'before',
      device_id: 'Krishe-kiln-01-862288084397726',
      received_at: '2026-11-13T04:00:00.000Z',
      payload: { d: { t2: '20' } },
    },
    {
      id: 'during',
      device_id: 'Krishe-kiln-01-862288084397726',
      received_at: '2026-11-13T05:30:00.000Z',
      payload: { d: { t2: '640' } },
    },
    {
      id: 'after',
      device_id: 'Krishe-kiln-01-862288084397726',
      received_at: '2026-11-13T08:00:00.000Z',
      payload: { d: { t2: '40' } },
    },
  ];
  const db = {
    async query(sql, params = []) {
      const matched = rows.filter((row) => {
        if (row.device_id !== params[0]) return false;
        const at = Date.parse(row.received_at);
        if (sql.includes('received_at >=')) {
          const from = Date.parse(params[1]);
          const to = Date.parse(params[2]);
          return at >= from && at <= to;
        }
        return true;
      });
      if (sql.includes('count(*)')) return { rows: [{ n: matched.length }] };
      return { rows: matched };
    },
  };
  const result = await handle(
    {
      krishe_admin: true,
      action: 'readings',
      deviceId: 'Krishe-kiln-01-862288084397726',
      from: '2026-11-13T05:00:00.000Z',
      to: '2026-11-13T07:00:00.000Z',
    },
    db,
  );
  const body = JSON.parse(result.body);
  assert.equal(result.statusCode, 200);
  assert.equal(body.total, 1);
  assert.equal(body.readings.length, 1);
  assert.equal(body.readings[0].id, 'during');
});

test('a kiln window returns every reading in the batch', async () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({
    id: `row-${index}`,
    device_id: 'sensor-1',
    received_at: new Date(Date.UTC(2026, 10, 13, 5, index)).toISOString(),
    payload: { d: { t2: String(index) } },
  }));
  const db = {
    async query(sql, params = []) {
      const matched = rows.filter((row) => {
        if (row.device_id !== params[0]) return false;
        if (!sql.includes('received_at >=')) return true;
        const at = Date.parse(row.received_at);
        return at >= Date.parse(params[1]) && at <= Date.parse(params[2]);
      });
      if (sql.includes('count(*)')) return { rows: [{ n: matched.length }] };
      if (sql.includes('limit')) {
        const limit = params[params.length - 2];
        const offset = params[params.length - 1];
        return { rows: matched.slice(offset, offset + limit) };
      }
      return { rows: matched };
    },
  };
  const result = await handle(
    {
      krishe_admin: true,
      action: 'readings',
      deviceId: 'sensor-1',
      from: '2026-11-13T05:00:00.000Z',
      to: '2026-11-13T06:00:00.000Z',
      limit: 2,
    },
    db,
  );
  const body = JSON.parse(result.body);
  assert.equal(result.statusCode, 200);
  assert.equal(body.total, 5);
  assert.equal(body.readings.length, 2);
  assert.equal(body.readings[0].id, 'row-0');
  assert.equal(body.readings[1].id, 'row-1');

  const next = await handle(
    {
      krishe_admin: true,
      action: 'readings',
      deviceId: 'sensor-1',
      from: '2026-11-13T05:00:00.000Z',
      to: '2026-11-13T06:00:00.000Z',
      limit: 2,
      offset: 2,
    },
    db,
  );
  const rest = JSON.parse(next.body);
  assert.equal(rest.total, 5);
  assert.equal(rest.readings.length, 2);
  assert.equal(rest.readings[0].id, 'row-2');
});

test('an mqtt message is not treated as an admin read', async () => {
  const db = memoryDb();
  const result = await handle(
    {
      krishe_mqtt_topic: 'krishe/sensors/sensor-1/readings',
      krishe_admin: true,
      action: 'sensors',
      sensor_id: 'sensor-1',
    },
    db,
  );
  assert.equal(result.statusCode, 200);
  assert.equal(JSON.parse(result.body).duplicate, false);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].payload.krishe_admin, undefined);
});

test('invalid json is rejected', async () => {
  process.env.SENSOR_DEVICE_API_KEY = 'device-key';
  const result = await handle(
    event('POST', '/v1/readings', { key: 'device-key', body: 'not-json' }),
    memoryDb(),
  );
  assert.equal(result.statusCode, 400);
});
