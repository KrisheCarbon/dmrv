const { Client } = require('pg');

const MAX_BODY_BYTES = 1_000_000;
const MAX_ID_LENGTH = 128;
const LIVE_WITHIN_MS = 30_000;
const MAX_READING_ROWS = 2000;

const SCHEMA = `
create table if not exists sensor_payloads (
  id uuid primary key default gen_random_uuid(),
  device_id text,
  idempotency_key text,
  received_at timestamptz not null default now(),
  payload jsonb not null
);
create unique index if not exists sensor_payloads_idempotency_key_idx
  on sensor_payloads (idempotency_key)
  where idempotency_key is not null;
create table if not exists sensor_devices (
  device_id text primary key,
  reading_count integer not null default 0,
  first_at timestamptz not null,
  last_at timestamptz not null,
  latest_payload jsonb
);
create table if not exists sensor_device_backfill (
  done boolean primary key
);

create table if not exists hardware_test_sensors (
  imei text primary key,
  created_at timestamptz not null default now()
);
create table if not exists hardware_test_readings (
  id uuid primary key default gen_random_uuid(),
  imei text not null references hardware_test_sensors (imei),
  device_id text,
  received_at timestamptz not null default now(),
  payload jsonb not null
);
create index if not exists hardware_test_readings_imei_received_idx
  on hardware_test_readings (imei, received_at desc);
`;

let client = null;
let schemaReady = null;
let sensorListCache = null;
let sensorListCacheAt = 0;
const SENSOR_LIST_CACHE_MS = 10_000;
const DEVICE_RECEIVED_INDEX_LOCK = 87423011;

function header(headers, name) {
  if (!headers) return '';
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : String(value ?? '');
  }
  return '';
}

function bearer(headers) {
  const authorization = header(headers, 'authorization');
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  if (match) return match[1];
  return header(headers, 'x-api-key').trim();
}

function keysMatch(given, expected) {
  if (!given || !expected || given.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < given.length; i += 1) {
    mismatch |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return mismatch === 0;
}

function cleanId(value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > MAX_ID_LENGTH) return null;
  if (/[^\x20-\x7E]/.test(text)) return null;
  return text;
}

function isImei(value) {
  return /^\d{15}$/.test(String(value ?? ''));
}

function extractImeis(value, found = new Set()) {
  if (value == null) return [...found];
  if (typeof value === 'string' || typeof value === 'number') {
    const matches = String(value).match(/\d{15}/g) || [];
    for (const item of matches) found.add(item);
    return [...found];
  }
  if (Array.isArray(value)) {
    for (const item of value) extractImeis(item, found);
    return [...found];
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) extractImeis(item, found);
  }
  return [...found];
}

function deviceIdFromTopic(topic) {
  const match = /^krishe\/sensors\/([^/]+)\/readings$/.exec(String(topic ?? ''));
  return match ? cleanId(match[1]) : null;
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function normalizeEvent(event) {
  const headers = event.headers || {};
  let raw = event.body ?? '';
  if (event.isBase64Encoded && raw) raw = Buffer.from(raw, 'base64').toString('utf8');
  const path = String(event.rawPath || event.path || '/').replace(/\/+$/, '') || '/';
  const method = String(
    event.requestContext?.http?.method || event.httpMethod || 'GET',
  ).toUpperCase();
  return { method, path, headers, raw };
}

async function database() {
  if (client) return client;
  const next = new Client({
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT || 5432),
    database: process.env.DATABASE_NAME,
    user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
    application_name: 'sensor-ingest',
  });
  next.on('error', () => {
    client = null;
    schemaReady = null;
    sensorListCache = null;
  });
  await next.connect();
  client = next;
  return next;
}

async function deviceReceivedIndexValid(db) {
  const status = await db.query(
    `select i.indisvalid
     from pg_class c
     join pg_index i on i.indexrelid = c.oid
     where c.relname = 'sensor_payloads_device_received_idx'`,
  );
  return status.rows[0]?.indisvalid === true;
}

async function ensureDeviceReceivedIndex(db) {
  if (await deviceReceivedIndexValid(db)) return;
  const lock = await db.query('select pg_try_advisory_lock($1) as locked', [DEVICE_RECEIVED_INDEX_LOCK]);
  if (!lock.rows[0]?.locked) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await deviceReceivedIndexValid(db)) return;
    }
    return;
  }
  try {
    if (await deviceReceivedIndexValid(db)) return;
    const status = await db.query(
      `select i.indisvalid
       from pg_class c
       join pg_index i on i.indexrelid = c.oid
       where c.relname = 'sensor_payloads_device_received_idx'`,
    );
    if (status.rows[0] && status.rows[0].indisvalid === false) {
      await db.query('drop index concurrently if exists sensor_payloads_device_received_idx');
    }
    await db.query(
      `create index concurrently if not exists sensor_payloads_device_received_idx
       on sensor_payloads (device_id, received_at desc)`,
    );
  } finally {
    await db.query('select pg_advisory_unlock($1)', [DEVICE_RECEIVED_INDEX_LOCK]);
  }
}

async function ready(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.query(SCHEMA);
      await ensureDeviceReceivedIndex(db);
      await db.query(`set statement_timeout = '20s'`);
    })();
  }
  try {
    await schemaReady;
  } catch (error) {
    schemaReady = null;
    throw error;
  }
}

async function storePayload(db, deviceId, idempotencyKey, payload) {
  await ready(db);
  const inserted = await db.query(
    `insert into sensor_payloads (device_id, idempotency_key, payload)
     values ($1, $2, $3::jsonb)
     on conflict (idempotency_key) where idempotency_key is not null do nothing
     returning id, received_at`,
    [deviceId, idempotencyKey, JSON.stringify(payload)],
  );
  if (inserted.rows[0]) {
    if (deviceId) {
      await db.query(
        `insert into sensor_devices (device_id, reading_count, first_at, last_at, latest_payload)
         values ($1, 1, $2, $2, $3::jsonb)
         on conflict (device_id) do update set
           reading_count = sensor_devices.reading_count + 1,
           last_at = excluded.last_at,
           latest_payload = excluded.latest_payload`,
        [deviceId, inserted.rows[0].received_at, JSON.stringify(payload)],
      );
    }
    return { row: inserted.rows[0], duplicate: false };
  }
  const existing = await db.query(
    `select id, received_at from sensor_payloads where idempotency_key = $1`,
    [idempotencyKey],
  );
  return { row: existing.rows[0], duplicate: true };
}

async function recordTestReading(db, deviceId, payload, receivedAt) {
  const imeis = extractImeis([deviceId, payload]);
  for (const imei of imeis) {
    await db.query(
      `insert into hardware_test_sensors (imei) values ($1) on conflict (imei) do nothing`,
      [imei],
    );
    await db.query(
      `insert into hardware_test_readings (imei, device_id, received_at, payload)
       values ($1, $2, coalesce($3::timestamptz, now()), $4::jsonb)`,
      [imei, deviceId, receivedAt, JSON.stringify(payload)],
    );
  }
}

async function recent(db) {
  await ready(db);
  const result = await db.query(
    `select id, device_id, received_at, payload
     from sensor_payloads
     order by received_at desc
     limit 5`,
  );
  return result.rows;
}

async function storeReading(db, deviceId, idempotencyKey, payload) {
  const connection = typeof db === 'function' ? await db() : db;
  try {
    const stored = await storePayload(connection, deviceId, idempotencyKey, payload);
    if (!stored.row) return response(500, { error: 'Could not store payload' });
    if (!stored.duplicate) {
      try {
        await recordTestReading(connection, deviceId, payload, stored.row.received_at);
      } catch (error) {
        console.error('hardware test reading was not stored', error instanceof Error ? error.message : 'unknown');
      }
    }
    return response(200, {
      id: stored.row.id,
      received_at: stored.row.received_at,
      duplicate: stored.duplicate,
    });
  } catch (error) {
    client = null;
    schemaReady = null;
    console.error('sensor ingest store failed', error instanceof Error ? error.message : 'unknown');
    return response(500, { error: 'Could not store payload' });
  }
}

function mqttReading(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  if (event.requestContext || event.httpMethod || event.rawPath || event.path) return null;
  if (typeof event.krishe_mqtt_topic !== 'string') return null;
  const payload = { ...event };
  const topic = payload.krishe_mqtt_topic;
  delete payload.krishe_mqtt_topic;
  const idempotencyKey = cleanId(payload.idempotency_key);
  delete payload.idempotency_key;
  delete payload.api_key;
  delete payload.krishe_admin;
  return {
    deviceId: deviceIdFromTopic(topic) || cleanId(payload.sensor_id) || cleanId(payload.device_id),
    idempotencyKey,
    payload,
  };
}

function adminRequest(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  if (event.requestContext || event.httpMethod || event.rawPath || event.path) return null;
  if (event.krishe_admin !== true) return null;
  return event;
}

async function backfillSensorDevices(db) {
  const done = await db.query('select 1 from sensor_device_backfill limit 1');
  if (done.rows.length > 0) return;
  await db.query(`set statement_timeout = '0'`);
  await db.query(
    `insert into sensor_devices (device_id, reading_count, first_at, last_at, latest_payload)
     select distinct on (device_id)
            device_id,
            1,
            received_at,
            received_at,
            payload
     from sensor_payloads
     where device_id is not null
     order by device_id, received_at desc
     on conflict (device_id) do nothing`,
  );
  await db.query(
    `update sensor_devices as devices
     set first_at = firsts.first_at
     from (
       select distinct on (device_id) device_id, received_at as first_at
       from sensor_payloads
       where device_id is not null
       order by device_id, received_at asc
     ) as firsts
     where devices.device_id = firsts.device_id`,
  );
  await db.query('insert into sensor_device_backfill (done) values (true) on conflict do nothing');
  await db.query(`set statement_timeout = '20s'`);
}

async function listSensors(db) {
  await ready(db);
  if (sensorListCache && Date.now() - sensorListCacheAt < SENSOR_LIST_CACHE_MS) {
    return sensorListCache;
  }
  await backfillSensorDevices(db);
  const latest = await db.query(
    `select device_id, reading_count, first_at, last_at, latest_payload as payload
     from sensor_devices
     order by last_at desc`,
  );
  const now = Date.now();
  const sensors = latest.rows.map((row) => sensorRow(row, row.payload ?? null, now));
  const seen = new Set(sensors.map((sensor) => sensor.device_id));
  for (const sensor of await listWatchedImeis(db, now)) {
    if (seen.has(sensor.device_id)) continue;
    sensors.push(sensor);
  }
  sensorListCache = sensors;
  sensorListCacheAt = Date.now();
  return sensors;
}

function sensorRow(row, payload, now) {
  const last = new Date(row.last_at).getTime();
  return {
    device_id: row.device_id,
    reading_count: Number(row.reading_count),
    first_at: row.first_at,
    last_at: row.last_at,
    live: Number.isFinite(last) && now - last <= LIVE_WITHIN_MS,
    latest_payload: payload,
  };
}

async function listWatchedImeis(db, now) {
  try {
    const watched = await db.query(`select imei as device_id from hardware_test_sensors`);
    const latest = await db.query(
      `select distinct on (imei) imei as device_id, received_at as last_at, payload
       from hardware_test_readings
       order by imei, received_at desc`,
    );
    const firsts = await db.query(
      `select distinct on (imei) imei as device_id, received_at as first_at
       from hardware_test_readings
       order by imei, received_at asc`,
    );
    const latestByImei = new Map(latest.rows.map((row) => [row.device_id, row]));
    const firstByImei = new Map(firsts.rows.map((row) => [row.device_id, row.first_at]));
    return watched.rows
      .filter((row) => isImei(row.device_id))
      .map((row) => {
        const latestRow = latestByImei.get(row.device_id);
        return sensorRow({
          device_id: row.device_id,
          reading_count: latestRow ? 1 : 0,
          first_at: firstByImei.get(row.device_id) ?? latestRow?.last_at ?? null,
          last_at: latestRow?.last_at ?? null,
        }, latestRow?.payload ?? null, now);
      });
  } catch {
    return [];
  }
}

function cleanTime(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function readingWindow(from, to) {
  const filters = ['device_id = $1'];
  const extra = [];
  if (from) {
    extra.push(from);
    filters.push(`received_at >= $${extra.length + 1}`);
  }
  if (to) {
    extra.push(to);
    filters.push(`received_at <= $${extra.length + 1}`);
  }
  return { where: filters.join(' and '), extra };
}

function imeiWindow(from, to) {
  const filters = ['imei = $1'];
  const extra = [];
  if (from) {
    extra.push(from);
    filters.push(`received_at >= $${extra.length + 1}`);
  }
  if (to) {
    extra.push(to);
    filters.push(`received_at <= $${extra.length + 1}`);
  }
  return { where: filters.join(' and '), extra };
}

async function listReadings(db, deviceId, limit, offset, from, to) {
  await ready(db);
  if (isImei(deviceId)) {
    const watched = await listImeiReadings(db, deviceId, limit, offset, from, to);
    if (watched.total > 0) return watched;
  }
  const window = readingWindow(from, to);
  const total = await db.query(
    `select count(*)::int as n from sensor_payloads where ${window.where}`,
    [deviceId, ...window.extra],
  );
  const page = Math.min(Math.max(limit, 1), MAX_READING_ROWS);
  const start = Math.max(offset, 0);
  const readings = await db.query(
    `select id, device_id, idempotency_key, received_at, payload
     from sensor_payloads
     where ${window.where}
     order by received_at asc, id asc
     limit $${window.extra.length + 2} offset $${window.extra.length + 3}`,
    [deviceId, ...window.extra, page, start],
  );
  return {
    device_id: deviceId,
    total: Number(total.rows[0]?.n ?? 0),
    offset: start,
    readings: readings.rows,
  };
}

async function listImeiReadings(db, imei, limit, offset, from, to) {
  const window = imeiWindow(from, to);
  const page = Math.min(Math.max(limit, 1), MAX_READING_ROWS);
  const start = Math.max(offset, 0);
  let total;
  let readings;
  try {
    total = await db.query(
      `select count(*)::int as n from hardware_test_readings where ${window.where}`,
      [imei, ...window.extra],
    );
    readings = await db.query(
      `select id, device_id, null::text as idempotency_key, received_at, payload
       from hardware_test_readings
       where ${window.where}
       order by received_at asc, id asc
       limit $${window.extra.length + 2} offset $${window.extra.length + 3}`,
      [imei, ...window.extra, page, start],
    );
  } catch {
    total = { rows: [{ n: 0 }] };
    readings = { rows: [] };
  }
  if (Number(total.rows[0]?.n ?? 0) > 0) {
    return { device_id: imei, total: Number(total.rows[0].n), offset: start, readings: readings.rows };
  }
  const stored = readingWindow(from, to);
  const matched = `(device_id = $1 or device_id like '%' || $1 || '%' or payload->>'id' like '%' || $1 || '%')`;
  const where = stored.where.replace('device_id = $1', matched);
  const fallbackTotal = await db.query(
    `select count(*)::int as n from sensor_payloads where ${where}`,
    [imei, ...stored.extra],
  );
  const fallbackRows = await db.query(
    `select id, device_id, idempotency_key, received_at, payload
     from sensor_payloads
     where ${where}
     order by received_at asc, id asc
     limit $${stored.extra.length + 2} offset $${stored.extra.length + 3}`,
    [imei, ...stored.extra, page, start],
  );
  return {
    device_id: imei,
    total: Number(fallbackTotal.rows[0]?.n ?? 0),
    offset: start,
    readings: fallbackRows.rows,
  };
}

async function backfillTestSensors(db) {
  await ready(db);
  await db.query(
    `insert into hardware_test_sensors (imei)
     select distinct substring(payload->>'id' from '([0-9]{15})')
     from sensor_payloads
     where payload->>'id' ~ '[0-9]{15}'
     on conflict (imei) do nothing`,
  );
  const inserted = await db.query(
    `insert into hardware_test_readings (imei, device_id, received_at, payload)
     select substring(payload->>'id' from '([0-9]{15})'), device_id, received_at, payload
     from sensor_payloads
     where payload->>'id' ~ '[0-9]{15}'
       and not exists (
         select 1 from hardware_test_readings existing
         where existing.imei = substring(sensor_payloads.payload->>'id' from '([0-9]{15})')
           and existing.device_id is not distinct from sensor_payloads.device_id
           and existing.received_at = sensor_payloads.received_at
       )`,
  );
  return { copied: inserted.rowCount ?? 0 };
}

async function adminHandle(event, db) {
  try {
    const connection = typeof db === 'function' ? await db() : db;
    if (event.action === 'sensors') {
      return response(200, { sensors: await listSensors(connection), live_within_seconds: LIVE_WITHIN_MS / 1000 });
    }
    if (event.action === 'backfill-test-sensors') {
      return response(200, await backfillTestSensors(connection));
    }
    if (event.action === 'readings') {
      const deviceId = cleanId(event.deviceId);
      if (!deviceId) return response(400, { error: 'Sensor id is required' });
      const from = cleanTime(event.from);
      const to = cleanTime(event.to);
      const requested = Number(event.limit);
      const requestedOffset = Number(event.offset);
      const limit = Math.min(
        Math.max(Number.isFinite(requested) && requested > 0 ? requested : MAX_READING_ROWS, 1),
        MAX_READING_ROWS,
      );
      const offset = Number.isFinite(requestedOffset) && requestedOffset > 0
        ? Math.floor(requestedOffset)
        : 0;
      return response(200, await listReadings(connection, deviceId, limit, offset, from, to));
    }
    return response(400, { error: 'Unknown action' });
  } catch (error) {
    client = null;
    schemaReady = null;
    sensorListCache = null;
    console.error('sensor ingest read failed', error instanceof Error ? error.message : 'unknown');
    return response(500, { error: 'Could not read payloads' });
  }
}

async function handle(event, db = database) {
  const fromMqtt = mqttReading(event);
  if (fromMqtt) {
    if (!fromMqtt.deviceId) return response(400, { error: 'Topic must be krishe/sensors/{sensor id}/readings' });
    const encoded = JSON.stringify(fromMqtt.payload);
    if (Buffer.byteLength(encoded) > MAX_BODY_BYTES) return response(413, { error: 'Payload too large' });
    return storeReading(db, fromMqtt.deviceId, fromMqtt.idempotencyKey, fromMqtt.payload);
  }

  const fromAdmin = adminRequest(event);
  if (fromAdmin) return adminHandle(fromAdmin, db);

  const { method, path, headers, raw } = normalizeEvent(event);
  if (method === 'GET' && path === '/health') return response(200, { ok: true });

  if (method === 'POST' && path === '/v1/readings' && Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return response(413, { error: 'Payload too large' });
  }

  let payload = null;
  if (method === 'POST' && path === '/v1/readings') {
    try {
      payload = JSON.parse(raw);
    } catch {
      return response(400, { error: 'Body must be JSON' });
    }
    if (payload === null || typeof payload !== 'object') {
      return response(400, { error: 'Body must be a JSON object or array' });
    }
  }

  const embeddedKey = payload && !Array.isArray(payload) && typeof payload.api_key === 'string'
    ? payload.api_key
    : '';
  const presented = bearer(headers) || embeddedKey;
  const deviceKey = process.env.SENSOR_DEVICE_API_KEY || '';
  const adminKey = process.env.SENSOR_ADMIN_API_KEY || '';
  const isDevice = keysMatch(presented, deviceKey);
  const isAdmin = keysMatch(presented, adminKey);
  if (!isDevice && !isAdmin) return response(401, { error: 'Unauthorized' });

  if (method === 'GET' && path === '/v1/recent') {
    if (!isAdmin) return response(401, { error: 'Unauthorized' });
    const connection = typeof db === 'function' ? await db() : db;
    const rows = await recent(connection);
    return response(200, { readings: rows });
  }

  if (method !== 'POST' || path !== '/v1/readings') {
    return response(404, { error: 'Not found' });
  }
  if (!isDevice) return response(401, { error: 'Unauthorized' });
  if (!Array.isArray(payload) && Object.prototype.hasOwnProperty.call(payload, 'api_key')) {
    payload = { ...payload };
    delete payload.api_key;
  }

  const deviceId = cleanId(header(headers, 'x-device-id')) ||
    (!Array.isArray(payload) ? cleanId(payload.device_id) : null);
  const idempotencyKey = cleanId(header(headers, 'idempotency-key')) ||
    (!Array.isArray(payload) ? cleanId(payload.idempotency_key) : null);
  if (!Array.isArray(payload)) delete payload.idempotency_key;
  return storeReading(db, deviceId, idempotencyKey, payload);
}

module.exports = {
  handler: (event) => handle(event),
  handle,
  keysMatch,
  cleanId,
  deviceIdFromTopic,
  cleanTime,
  extractImeis,
  isImei,
};
