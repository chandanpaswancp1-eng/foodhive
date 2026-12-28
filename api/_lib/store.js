/* Persistent data store for the Vercel deployment, in Neon Postgres through
 * Prisma (schema: prisma/schema.prisma). Replaces the private Vercel Blob
 * store; every function keeps the name and shape it had then, so callers
 * did not change. The local server (server.js) keeps its data/ files.
 *
 * Lists (orders, line items, 86 events) are rows in typed tables, one
 * `feed` per old file (grubcenter | urbanpiper), grouped by Dubai day.
 * Single objects (meta, Zoho, catalogue, session...) are `documents` rows
 * keyed by their old file name.
 *
 * Neon bills data sent out of the database, so nothing is read twice:
 * - A list read asks for the feed's version (a few bytes). If this instance
 *   already holds that version it reads nothing more. Otherwise it reads
 *   the day hashes and fetches only days whose hash changed, from Vercel's
 *   Runtime Cache (shared by instances, keyed by hash) or else Postgres.
 * - A list write compares day hashes and rewrites only the days that
 *   changed; a write that changes nothing writes nothing.
 * - A document read sends the hash and time this instance holds; Postgres
 *   answers "unchanged" without the data. A write with the same hash is
 *   skipped.
 * A write is one transaction (lists: under a per-feed advisory lock), so a
 * reader never sees half of it.
 *
 * Saved copy: when Postgres cannot be reached (it refused every connection
 * on 30 Nov 2026 when the Free plan's transfer ran out), reads serve the
 * newest copy there is: what this instance already holds, or else the
 * private Vercel Blob store, which keeps each list and document under its
 * old file name. After a successful write the store refreshes that copy in
 * the background, at most once an hour per file. An instance that served a
 * copy refuses writes for FALLBACK_HOLD_MS, so a sync never merges an old
 * copy with new orders and saves it over newer data. With no copy either,
 * the read throws: a sync that read [] and wrote back would delete history. */
const crypto = require('crypto');
const { db } = require('./db');
const { TABLES, fromRow, insertSql, selectSql, groupByDay, dubaiDay } = require('./rows');

const CHUNK = 5000;
const MIRROR_EVERY_MS = 60 * 60 * 1000;
const FALLBACK_HOLD_MS = 5 * 60 * 1000;
const TX = { maxWait: 20000, timeout: 55000 };
const clone = v => (v === undefined ? v : structuredClone(v));
const sha1 = str => crypto.createHash('sha1').update(str).digest('hex');

// Vercel Runtime Cache: shared across instances in a region. Entries are
// keyed by content hash, so they never go stale. Off the platform it is
// skipped (each local run reads Postgres).
let runtimeCache;
function rc() {
  if (runtimeCache !== undefined) return runtimeCache;
  runtimeCache = null;
  if (process.env.VERCEL) {
    try { runtimeCache = require('@vercel/functions').getCache({ namespace: 'fh-store-v1' }); } catch (_) { runtimeCache = null; }
  }
  return runtimeCache;
}
const RC_TTL = 30 * 24 * 3600;
async function rcGet(key) { const c = rc(); if (!c) return null; try { return await c.get(key); } catch (_) { return null; } }
async function rcSet(key, value) { const c = rc(); if (!c) return; try { await c.set(key, value, { ttl: RC_TTL, name: '' }); } catch (_) { /* cache only */ } }
const dayCacheKey = (spec, feed, day, hash) => `${spec.kind}:${feed}:${day || '-'}:${hash}`;

// ---- Saved copy in Vercel Blob -------------------------------------------
const LIST_FILES = {
  'orders:grubcenter': 'orders.json', 'orders:urbanpiper': 'up_orders.json',
  'order_items:grubcenter': 'order_items.json', 'order_items:urbanpiper': 'up_order_items.json',
  'item_events:grubcenter': 'items.json', 'item_events:urbanpiper': 'up_items.json'
};
const blobOn = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
let fallback = null; // { since, last, error, copies: { file: savedAt } }

function noteFallback(file, e, savedAt) {
  const now = Date.now();
  if (!fallback) { fallback = { since: now, last: now, error: e.message, copies: {} }; console.error('[store] database unreachable, serving saved copies:', e.message); }
  fallback.last = now;
  fallback.error = e.message;
  fallback.copies[file] = savedAt || null;
}
function assertWritable() {
  // Preview deployments share the production database (DATABASE_URL is set for
  // Preview), so a preview never writes: its syncs and saves are refused.
  if (process.env.VERCEL_ENV === 'preview') throw new Error('Preview deployments are read-only: they do not write to the production database');
  if (fallback && Date.now() - fallback.last < FALLBACK_HOLD_MS) {
    throw new Error('Database unreachable: the dashboard is showing a saved copy, so nothing is saved until the database is back');
  }
}
function noteHealthy() { if (fallback && Date.now() - fallback.last >= FALLBACK_HOLD_MS) fallback = null; }

async function readCopy(file) {
  if (!blobOn()) return null;
  const { get } = require('@vercel/blob');
  const r = await get(file, { access: 'private', useCache: false });
  if (!r || !r.stream) return null;
  const chunks = [];
  for await (const c of r.stream) chunks.push(Buffer.from(c));
  return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')), savedAt: r.blob && r.blob.uploadedAt ? +new Date(r.blob.uploadedAt) : null };
}

const mirrored = new Map(); // file -> time this instance last refreshed it
function mirror(file, data) {
  if (!blobOn() || Date.now() - (mirrored.get(file) || 0) < MIRROR_EVERY_MS) return;
  mirrored.set(file, Date.now());
  const json = JSON.stringify(data === undefined ? null : data);
  const job = require('@vercel/blob').put(file, json, { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 0 })
    .catch(e => { mirrored.delete(file); console.error('[store] saved copy of ' + file + ' not refreshed:', e.message); });
  try { require('@vercel/functions').waitUntil(job); } catch (_) { /* not on Vercel: runs on its own */ }
}

function storeStatus() {
  return fallback && Date.now() - fallback.last < FALLBACK_HOLD_MS
    ? { ok: false, since: fallback.since, error: fallback.error, copies: { ...fallback.copies } }
    : { ok: true };
}

// Per instance: kind:feed -> { version, days: Map(day -> { hash, recs }) }.
const lists = new Map();
const assemble = days => [...days.keys()].sort().flatMap(d => days.get(d).recs);

// Readers of one feed on one instance share a single database read: after a
// sync bumps the version, several requests at once each opened a transaction,
// the 5-connection pool ran out, and the 6th timed out, was taken for "Neon is
// down" and blocked saves on that instance for 5 minutes.
// A read made while holding a lock (read before write) never joins a read
// that started earlier: that one may predate another instance's commit, and
// writing it back would drop that commit (a webhook order lost in a fold).
const { AsyncLocalStorage } = require('node:async_hooks');
const inLock = new AsyncLocalStorage();
const readingRows = new Map();
async function readRows(spec, feed) {
  const id = `${spec.kind}:${feed}`;
  try {
    let shared = inLock.getStore() ? readRowsDb(spec, feed) : readingRows.get(id);
    if (!shared) {
      shared = readRowsDb(spec, feed).finally(() => { if (readingRows.get(id) === shared) readingRows.delete(id); });
      readingRows.set(id, shared);
    }
    const out = clone(await shared);
    noteHealthy();
    return out;
  } catch (e) {
    const file = LIST_FILES[id];
    const held = lists.get(id);
    if (held) { noteFallback(file, e, held.at || null); return clone(assemble(held.days)); }
    const copy = file ? await readCopy(file).catch(() => null) : null;
    if (copy && Array.isArray(copy.data)) { noteFallback(file, e, copy.savedAt); return copy.data; }
    throw e;
  }
}

async function readRowsDb(spec, feed) {
  const id = `${spec.kind}:${feed}`;
  const held = lists.get(id);
  const [ver] = await db().$queryRawUnsafe('SELECT concat("version", chr(64), "updated_at") AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
  if (!ver) {
    // Feed not written since the day grouping was added: read it whole.
    const rows = await db().$queryRawUnsafe(selectSql(spec), feed);
    lists.delete(id);
    return rows.map(r => fromRow(spec, r));
  }
  // The version carries its write time too: after a point-in-time restore the
  // counter can come back to a number this instance holds for other data.
  if (held && held.version === ver.v) { held.at = Date.now(); return assemble(held.days); }

  // Hashes and changed days from one snapshot, so they agree.
  const { version, hashes, fetched } = await db().$transaction(async tx => {
    const [v] = await tx.$queryRawUnsafe('SELECT concat("version", chr(64), "updated_at") AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    const hs = await tx.$queryRawUnsafe('SELECT "day", "hash" FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    const want = hs.filter(h => !(held && held.days.has(h.day) && held.days.get(h.day).hash === h.hash));
    const fromCache = await Promise.all(want.map(h => rcGet(dayCacheKey(spec, feed, h.day, h.hash))));
    const missing = want.filter((h, i) => !Array.isArray(fromCache[i]));
    const rows = missing.length ? await tx.$queryRawUnsafe(selectSql(spec, true), feed, missing.map(h => h.day)) : [];
    const got = new Map();
    want.forEach((h, i) => { if (Array.isArray(fromCache[i])) got.set(h.day, fromCache[i]); });
    for (const h of missing) got.set(h.day, []);
    for (const r of rows) got.get(r.day).push(fromRow(spec, r));
    return { version: v ? v.v : ver.v, hashes: hs, fetched: { got, missing } };
  }, { ...TX, isolationLevel: 'RepeatableRead' });

  const days = new Map();
  for (const h of hashes) {
    const recs = fetched.got.has(h.day) ? fetched.got.get(h.day) : held.days.get(h.day).recs;
    days.set(h.day, { hash: h.hash, recs });
  }
  lists.set(id, { version, days, at: Date.now() });
  await Promise.all(fetched.missing.map(h => rcSet(dayCacheKey(spec, feed, h.day, h.hash), days.get(h.day).recs)));
  return assemble(days); // readRows hands each caller its own copy
}

async function writeRows(spec, feed, arr) {
  assertWritable();
  const id = `${spec.kind}:${feed}`;
  const groups = groupByDay(spec, arr);
  const sql = insertSql(spec);
  const result = await db().$transaction(async tx => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', 'fh:' + id);
    const hs = await tx.$queryRawUnsafe('SELECT "day", "hash", "rows" FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    const [ver] = await tx.$queryRawUnsafe('SELECT concat("version", chr(64), "updated_at") AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    // Rows written before day grouping (or by an older deployment) have no
    // day hashes: rewrite the whole feed once.
    const [{ n: ungrouped }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${spec.table}" WHERE "feed" = $1 AND "day" = ''`, feed);
    const blankKnown = hs.find(h => h.day === '');
    // Undated rows are legacy only when feed_days does not account for them
    // (compared with what is stored, not with this write: a change in the
    // number of undated rows used to rewrite the whole feed).
    const legacy = !ver || (ungrouped > 0 && (!blankKnown || ungrouped !== Number(blankKnown.rows)));
    const dbHash = new Map(hs.map(h => [h.day, h.hash]));
    const changed = [...groups.keys()].filter(d => legacy || dbHash.get(d) !== groups.get(d).hash);
    const removed = hs.map(h => h.day).filter(d => !groups.has(d));
    if (!legacy && !changed.length && !removed.length) return { version: ver.v, wrote: 0 };

    if (legacy) await tx.$executeRawUnsafe(`DELETE FROM "${spec.table}" WHERE "feed" = $1`, feed);
    else await tx.$executeRawUnsafe(`DELETE FROM "${spec.table}" WHERE "feed" = $1 AND "day" = ANY($2::text[])`, feed, changed.concat(removed));
    const rows = changed.flatMap(d => groups.get(d).rows);
    for (let i = 0; i < rows.length; i += CHUNK) await tx.$executeRawUnsafe(sql, feed, pgJson(rows.slice(i, i + CHUNK)));

    if (legacy) await tx.$executeRawUnsafe('DELETE FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    else if (removed.length) await tx.$executeRawUnsafe('DELETE FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2 AND "day" = ANY($3::text[])', spec.kind, feed, removed);
    if (changed.length) {
      await tx.$executeRawUnsafe(
        'INSERT INTO "feed_days" ("kind", "feed", "day", "hash", "rows", "updated_at") ' +
        'SELECT $1, $2, r."day", r."hash", r."rows", now() FROM jsonb_to_recordset($3::jsonb) AS r("day" text, "hash" text, "rows" integer) ' +
        'ON CONFLICT ("kind", "feed", "day") DO UPDATE SET "hash" = EXCLUDED."hash", "rows" = EXCLUDED."rows", "updated_at" = now()',
        spec.kind, feed, JSON.stringify(changed.map(d => ({ day: d, hash: groups.get(d).hash, rows: groups.get(d).rows.length }))));
    }
    const [nv] = await tx.$queryRawUnsafe(
      'INSERT INTO "feed_versions" ("kind", "feed", "version", "updated_at") VALUES ($1, $2, 1, now()) ' +
      'ON CONFLICT ("kind", "feed") DO UPDATE SET "version" = "feed_versions"."version" + 1, "updated_at" = now() RETURNING concat("version", chr(64), "updated_at") AS v',
      spec.kind, feed);
    return { version: nv.v, wrote: rows.length, changed };
  }, TX);

  // The feed now holds exactly what was written: keep it, so the next read
  // costs one small query.
  const days = new Map();
  for (const [d, g] of groups) days.set(d, { hash: g.hash, recs: clone(g.recs) });
  lists.set(id, { version: result.version, days, at: Date.now() });
  if (LIST_FILES[id]) mirror(LIST_FILES[id], arr);
  if (result.changed) await Promise.all(result.changed.map(d => rcSet(dayCacheKey(spec, feed, d, groups.get(d).hash), days.get(d).recs)));
  return result;
}

// Documents: same contract as the old readBlobJson/writeBlobJson. A missing
// document gives the fallback; null is stored as JSON null.
const docs = new Map(); // key -> { hash, at, data }
async function readDoc(key, fallbackValue) {
  try {
    const out = await readDocDb(key, fallbackValue);
    noteHealthy();
    return out;
  } catch (e) {
    const held = docs.get(key);
    if (held) { noteFallback(key, e, held.seen || null); return clone(held.data); }
    const copy = await readCopy(key).catch(() => null);
    if (copy) { noteFallback(key, e, copy.savedAt); return copy.data; }
    if (blobOn()) { noteFallback(key, e, null); return fallbackValue; }
    throw e;
  }
}

async function readDocDb(key, fallbackValue) {
  const held = docs.get(key);
  const [row] = await db().$queryRawUnsafe(
    'SELECT "hash", "updated_at" AS at, ("hash" IS NOT DISTINCT FROM $2 AND "updated_at" = $3::timestamp) AS same, ' +
    'CASE WHEN "hash" IS NOT DISTINCT FROM $2 AND "updated_at" = $3::timestamp THEN NULL ELSE "data" END AS data ' +
    'FROM "documents" WHERE "key" = $1',
    key, held ? held.hash : '\u0001none', held ? held.at : '1970-01-01T00:00:00.000');
  if (!row) { docs.delete(key); return fallbackValue; }
  if (row.same && held) { held.seen = Date.now(); return clone(held.data); }
  const at = row.at instanceof Date ? row.at.toISOString().replace('Z', '') : String(row.at);
  docs.set(key, { hash: row.hash, at, data: row.data, seen: Date.now() });
  return clone(row.data);
}

// Postgres jsonb refuses \u0000 and half an emoji (a lone surrogate), and one
// such character in a GrubCENTER name failed the whole feed's save on every
// sync. Text is cleaned on the way in (the Blob store used to take it as is).
const PG_CLEAN = (k, v) => (typeof v === 'string' ? v.toWellFormed().replace(/\u0000/g, '') : v);
const pgJson = v => JSON.stringify(v, PG_CLEAN);

async function writeDoc(key, data) {
  assertWritable();
  const json = pgJson(data === undefined ? null : data);
  const hash = sha1(json);
  const [row] = await db().$queryRawUnsafe(
    'INSERT INTO "documents" ("key", "data", "hash", "updated_at") VALUES ($1, $2::jsonb, $3, now()) ' +
    'ON CONFLICT ("key") DO UPDATE SET "data" = EXCLUDED."data", "hash" = EXCLUDED."hash", "updated_at" = now() ' +
    'WHERE "documents"."hash" IS DISTINCT FROM EXCLUDED."hash" RETURNING "updated_at" AS at',
    key, json, hash);
  if (row) {
    const at = row.at instanceof Date ? row.at.toISOString().replace('Z', '') : String(row.at);
    docs.set(key, { hash, at, data: JSON.parse(json), seen: Date.now() });
    mirror(key, data);
  }
}

const GC = 'grubcenter';
const UP = 'urbanpiper';

const readOrders = () => readRows(TABLES.orders, GC);
const writeOrders = arr => writeRows(TABLES.orders, GC, arr);
const readItems = () => readRows(TABLES.itemEvents, GC);
const writeItems = arr => writeRows(TABLES.itemEvents, GC, arr);
const readOrderItems = () => readRows(TABLES.orderItems, GC);
const writeOrderItems = arr => writeRows(TABLES.orderItems, GC, arr);
const readMeta = () => readDoc('meta.json', { lastSync: 0, session: null, liveOpsCount: 0, liveCancelCount: 0 });
const writeMeta = meta => writeDoc('meta.json', meta);
// zoho.json is rewritten only when Zoho's figures change; a sync that found
// nothing new records its time in zoho_meta.json (syncedAt).
const readZoho = async () => {
  const [z, m] = await Promise.all([readDoc('zoho.json', null), readDoc('zoho_meta.json', null)]);
  if (z && m && m.syncedAt > (z.lastSync || 0)) z.lastSync = m.syncedAt;
  return z;
};
// Data Sources needs only the sync time, monthly income and bank balances:
// zoho_summary.json (a few KB) is written beside zoho.json (2.7 MB, read in
// whole by every new instance). Until the first such write, zoho.json is read.
const zohoSummary = z => ({ lastSync: z.lastSync, trend: (z.trend || []).map(t => ({ key: t.key, income: t.income })), bankAccounts: (z.bankAccounts || []).map(b => ({ name: b.name, type: b.type, balance: b.balance })) });
const writeZoho = async data => { await writeDoc('zoho.json', data); await writeDoc('zoho_summary.json', zohoSummary(data)); };
const readZohoSummary = async () => {
  const [s, m] = await Promise.all([readDoc('zoho_summary.json', null), readDoc('zoho_meta.json', null)]);
  const z = s || await readZoho();
  if (!z) return null;
  const out = s ? { ...s } : zohoSummary(z);
  if (m && m.syncedAt > (out.lastSync || 0)) out.lastSync = m.syncedAt;
  return out;
};
const readZohoMeta = () => readDoc('zoho_meta.json', { session: null });
const writeZohoMeta = meta => writeDoc('zoho_meta.json', meta);

// UrbanPiper (Jaddaf) data is its own feed so its webhook writer never races
// the GrubCENTER sync. Readers merge at read time.
const readUpOrders = () => readRows(TABLES.orders, UP);
const writeUpOrders = arr => writeRows(TABLES.orders, UP, arr);
const readUpOrderItems = () => readRows(TABLES.orderItems, UP);
const writeUpOrderItems = arr => writeRows(TABLES.orderItems, UP, arr);
const readUpCatalog = () => readDoc('up_catalog.json', null);
const writeUpCatalog = doc => writeDoc('up_catalog.json', doc);
const readUpItems = () => readRows(TABLES.itemEvents, UP);
const writeUpItems = arr => writeRows(TABLES.itemEvents, UP, arr);
// Atlas session handed over by the bookmarklet. Private; never served.
const readUpConn = () => readDoc('up_conn.json', null);
const writeUpConn = conn => writeDoc('up_conn.json', conn);
const readUpMeta = () => readDoc('up_meta.json', { lastWebhookAt: 0, webhookCount: 0, catalogAt: 0 });
const writeUpMeta = meta => writeDoc('up_meta.json', meta);

// UrbanPiper webhooks (api/up-webhook.js). Each delivery is its own row, so
// deliveries arriving together never overwrite each other; the fold step
// (api/_lib/up-webhooks.js) merges them into up_orders under a lock.
async function putUpEvent(name, obj) {
  const data = JSON.parse(JSON.stringify(obj));
  await db().webhookEvent.upsert({ where: { name }, create: { name, data }, update: { data, uploadedAt: new Date() } });
}
async function listUpEvents() {
  const rows = await db().webhookEvent.findMany({ select: { name: true, uploadedAt: true }, orderBy: { uploadedAt: 'asc' } });
  return rows.map(r => ({ name: r.name, uploadedAt: +r.uploadedAt }));
}
async function readUpEvent(name) {
  try {
    const row = await db().webhookEvent.findUnique({ where: { name }, select: { data: true } });
    return row ? row.data : null;
  } catch (_) { return null; }
}
const delUpEvents = names => (names.length ? db().webhookEvent.deleteMany({ where: { name: { in: names } } }) : Promise.resolve());
// A group of documents under one prefix ("<prefix>/<part>"), read in one
// query that sends only the parts whose hash changed since this instance
// last read them. up_wh.json (3.5 MB) changed with every webhook delivery and
// every other instance downloaded it whole; per day, a fold rewrites and
// others re-read only today's part.
async function readDocGroup(prefix) {
  const held = {};
  for (const [k, v] of docs) if (k.startsWith(prefix + '/')) held[k] = v.hash;
  const rows = await db().$queryRawUnsafe(
    'SELECT "key", "hash", "updated_at" AS at, CASE WHEN "hash" = ($2::jsonb ->> "key") THEN NULL ELSE "data" END AS data ' +
    'FROM "documents" WHERE "key" LIKE $1', prefix + '/%', JSON.stringify(held));
  const seen = new Set(rows.map(r => r.key));
  for (const k of Object.keys(held)) if (!seen.has(k)) docs.delete(k);
  const out = {};
  for (const r of rows) {
    if (r.data !== null || !docs.has(r.key)) docs.set(r.key, { hash: r.hash, at: r.at instanceof Date ? r.at.toISOString().replace('Z', '') : String(r.at), data: r.data, seen: Date.now() });
    out[r.key.slice(prefix.length + 1)] = clone(docs.get(r.key).data);
  }
  noteHealthy();
  return out;
}
// Writes the parts that changed and deletes parts no longer given.
async function writeDocGroup(prefix, parts) {
  assertWritable();
  await Promise.all(Object.entries(parts).map(([part, data]) => {
    const key = `${prefix}/${part}`, held = docs.get(key);
    return held && held.hash === sha1(pgJson(data)) ? null : writeDoc(key, data);
  }));
  const keep = Object.keys(parts).map(p => `${prefix}/${p}`);
  await db().$executeRawUnsafe('DELETE FROM "documents" WHERE "key" LIKE $1 AND NOT ("key" = ANY($2::text[]))', prefix + '/%', keep);
  for (const k of [...docs.keys()]) if (k.startsWith(prefix + '/') && !keep.includes(k)) docs.delete(k);
}

// Webhook copies per Dubai day of the order (up_wh/<YYYY-MM-DD>). Until the
// first split write, the old single document is read (and then left as is).
const whDay = v => {
  const ms = require('../../public/atlas.js').atlasTime(v && v.raw && v.raw.created);
  return ms ? dubaiDay(ms) : 'undated';
};
async function readUpWh() {
  const parts = await readDocGroup('up_wh');
  if (!Object.keys(parts).length) return readDoc('up_wh.json', {});
  return Object.assign({}, ...Object.values(parts));
}
async function writeUpWh(doc) {
  const parts = {};
  for (const [id, v] of Object.entries(doc || {})) (parts[whDay(v)] ||= {})[id] = v;
  await writeDocGroup('up_wh', parts);
}
const readUpWhPending = () => readDoc('up_wh_pending.json', { at: 0 });
const writeUpWhPending = doc => writeDoc('up_wh_pending.json', doc);
// SHA-256 of the webhook key Atlas sends, once verified (up-webhooks tryAdopt).
const readUpWhKey = () => readDoc('up_wh_key.json', null);
const writeUpWhKey = doc => writeDoc('up_wh_key.json', doc);

// Lock across function instances: inserting a name that already exists
// fails, so only one holder at a time. A lock older than ttlMs belongs to a
// function that died and is taken over.
async function withLock(name, fn, { ttlMs = 90 * 1000, waitMs = 20 * 1000 } = {}) {
  const t0 = Date.now();
  let mine;
  for (;;) {
    try {
      mine = await db().lock.create({ data: { name } });
      break;
    } catch (e) {
      if (e.code !== 'P2002') throw e;
      if (Date.now() - t0 > waitMs) throw Object.assign(new Error('Jaddaf data is being updated by another request; try again in a minute'), { lock: name });
      const cutoff = new Date(Date.now() - ttlMs);
      const { count } = await db().lock.deleteMany({ where: { name, acquiredAt: { lt: cutoff } } }).catch(() => ({ count: 0 }));
      if (count) continue;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  // While fn runs, the row's time is renewed every third of the lifetime, so a
  // holder that is still working is never taken over (Docker has no 60 s
  // limit: a GrubCENTER sync stuck in retries passed 180 s, a second sync took
  // the lock and the first then saved its older order list over the second's).
  // A holder that died stops renewing and is taken over after ttlMs.
  let stamp = mine.acquiredAt, beating = null;
  const beat = setInterval(() => {
    if (beating) return;
    const next = new Date();
    beating = db().lock.updateMany({ where: { name, acquiredAt: stamp }, data: { acquiredAt: next } })
      .then(r => { if (r && r.count) stamp = next; }, () => {}).finally(() => { beating = null; });
  }, Math.max(1000, Math.floor(ttlMs / 3)));
  if (beat.unref) beat.unref();
  // Release only our own row: after a takeover the row may belong to a newer holder.
  try { return await inLock.run(true, fn); } finally {
    clearInterval(beat);
    if (beating) await beating;
    await db().lock.deleteMany({ where: { name, acquiredAt: stamp } }).catch(() => {});
  }
}

// Aggregator store ratings, captured from partner portals (public/ratings.js).
const readBrandRatings = () => readDoc('brand_ratings.json', null);
const readCompetitors = () => readDoc('competitor_menus.json', null);
const writeCompetitors = doc => writeDoc('competitor_menus.json', doc);
const writeBrandRatings = doc => writeDoc('brand_ratings.json', doc);
const readBrandStatus = () => readDoc('brand_status.json', null);
const writeBrandStatus = doc => writeDoc('brand_status.json', doc);
// Weekly Ops Metrics: typed targets, remarks and notes (public/ops-review.js).
const readOpsReview = () => readDoc('ops_review.json', null);
const writeOpsReview = doc => writeDoc('ops_review.json', doc);
// Accounts & Sales / Procurement & Sales entries (public/finance-entries.js):
// one document per book per month, plus a small index of months held.
const readEntries = (book, month) => readDoc(`${book}_${month}.json`, null);
const writeEntries = (book, month, doc) => writeDoc(`${book}_${month}.json`, doc);
const readEntriesIndex = () => readDoc('entries_index.json', null);
const writeEntriesIndex = doc => writeDoc('entries_index.json', doc);

// Every order carries its source. Orders stored before this field existed
// all came from GrubCENTER.
const { formulaNet } = require('../../public/normalize.js');
const withSource = (arr, source) => (arr || []).map(o => (o && !o.source ? { ...o, source } : o));
// No .catch(() => []) on the Jaddaf read: the store already serves its saved
// copy when Neon fails and throws only when it has none, and swallowing that
// showed Motor City alone as if Jaddaf had no orders, with Database "ok".
async function readAllOrders() {
  const [g, u] = await Promise.all([readOrders(), readUpOrders()]);
  return withSource(g, 'grubcenter').map(formulaNet).concat(withSource(u, 'urbanpiper'));
}
async function readAllOrderItems() {
  const [g, u] = await Promise.all([readOrderItems(), readUpOrderItems()]);
  return withSource(g, 'grubcenter').concat(withSource(u, 'urbanpiper'));
}

// Drops what this instance holds, so the next read comes from Postgres (the
// restore script checks the database, not its own copy).
function forget() { lists.clear(); docs.clear(); }

module.exports = { readDocGroup, writeDocGroup, forget, pgJson,
  readOrders, writeOrders, readItems, writeItems, readOrderItems, writeOrderItems, readMeta, writeMeta,
  readZoho, readZohoSummary, zohoSummary, writeZoho, readZohoMeta, writeZohoMeta, readDoc, writeDoc,
  // Old names, still used for li_meta.json, items_meta.json and the brand list.
  readBlobJson: readDoc, writeBlobJson: writeDoc,
  readUpOrders, writeUpOrders, readUpOrderItems, writeUpOrderItems, readUpMeta, writeUpMeta,
  readUpCatalog, writeUpCatalog, readUpItems, writeUpItems, readUpConn, writeUpConn,
  readAllOrders, readAllOrderItems, withSource, readBrandRatings, writeBrandRatings, readBrandStatus, writeBrandStatus, readCompetitors, writeCompetitors, readOpsReview, writeOpsReview,
  readEntries, writeEntries, readEntriesIndex, writeEntriesIndex,
  putUpEvent, listUpEvents, readUpEvent, delUpEvents, readUpWh, writeUpWh, readUpWhPending, writeUpWhPending,
  readUpWhKey, writeUpWhKey, withLock, withBlobLock: withLock, assertWritable,
  // Tables and feeds, for scripts/migrate-blob-to-neon.js.
  writeRows, readRows, TABLES, FEEDS: { GC, UP },
  // Database health for /api/sources.
  storeStatus
};
