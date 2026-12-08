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
const { db, replicaDb } = require('./db');
const { TABLES, fromRow, insertSql, selectSql, groupByDay } = require('./rows');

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

async function readRows(spec, feed) {
  const id = `${spec.kind}:${feed}`;
  try {
    const out = await readRowsDb(spec, feed);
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
  const [ver] = await db().$queryRawUnsafe('SELECT "version"::float8 AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
  if (!ver) {
    // Feed not written since the day grouping was added: read it whole.
    const rows = await db().$queryRawUnsafe(selectSql(spec), feed);
    lists.delete(id);
    return rows.map(r => fromRow(spec, r));
  }
  if (held && held.version === ver.v) { held.at = Date.now(); return clone(assemble(held.days)); }

  // Hashes and changed days from one snapshot, so they agree.
  const { version, hashes, fetched } = await db().$transaction(async tx => {
    const [v] = await tx.$queryRawUnsafe('SELECT "version"::float8 AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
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
  return clone(assemble(days));
}

// One feed's write inside a transaction: rewrites only the days whose hash
// differs from what that database holds. Used for the main database and the
// replica, each compared with its own day hashes.
async function writeGroups(client, spec, feed, groups) {
  const id = `${spec.kind}:${feed}`;
  const sql = insertSql(spec);
  return client.$transaction(async tx => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', 'fh:' + id);
    const hs = await tx.$queryRawUnsafe('SELECT "day", "hash" FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    const [ver] = await tx.$queryRawUnsafe('SELECT "version"::float8 AS v FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
    // Rows written before day grouping (or by an older deployment) have no
    // day hashes: rewrite the whole feed once.
    const [{ n: ungrouped }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${spec.table}" WHERE "feed" = $1 AND "day" = ''`, feed);
    const blankKnown = hs.find(h => h.day === '');
    const legacy = !ver || (ungrouped > 0 && (!blankKnown || ungrouped !== (groups.get('') || { rows: [] }).rows.length));
    const dbHash = new Map(hs.map(h => [h.day, h.hash]));
    const changed = [...groups.keys()].filter(d => legacy || dbHash.get(d) !== groups.get(d).hash);
    const removed = hs.map(h => h.day).filter(d => !groups.has(d));
    if (!legacy && !changed.length && !removed.length) return { version: ver.v, wrote: 0 };

    if (legacy) await tx.$executeRawUnsafe(`DELETE FROM "${spec.table}" WHERE "feed" = $1`, feed);
    else await tx.$executeRawUnsafe(`DELETE FROM "${spec.table}" WHERE "feed" = $1 AND "day" = ANY($2::text[])`, feed, changed.concat(removed));
    const rows = changed.flatMap(d => groups.get(d).rows);
    for (let i = 0; i < rows.length; i += CHUNK) await tx.$executeRawUnsafe(sql, feed, JSON.stringify(rows.slice(i, i + CHUNK)));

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
      'ON CONFLICT ("kind", "feed") DO UPDATE SET "version" = "feed_versions"."version" + 1, "updated_at" = now() RETURNING "version"::float8 AS v',
      spec.kind, feed);
    return { version: nv.v, wrote: rows.length, changed };
  }, TX);
}

async function writeRows(spec, feed, arr) {
  assertWritable();
  const id = `${spec.kind}:${feed}`;
  const groups = groupByDay(spec, arr);
  const result = await writeGroups(db(), spec, feed, groups);
  if (REPLICA_FEEDS.has(feed)) replicate(id, r => writeGroups(r, spec, feed, groups));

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

async function writeDoc(key, data) {
  assertWritable();
  const json = JSON.stringify(data === undefined ? null : data);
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
    if (REPLICA_DOCS.has(key)) replicate(key, r => writeDocTo(r, key, data));
  }
}

/* Replica: a second Neon project (REPLICA_DATABASE_URL) that receives a copy
 * of every GrubCENTER and Atlas (UrbanPiper) write: orders, line items and 86
 * events of both feeds, plus the sync status documents. Finance, HR, Zoho and
 * sessions are never copied (meta.json goes without its GrubCENTER session).
 * Each copy runs after the main write has succeeded, in the background
 * (waitUntil), and compares the replica's own day hashes, so it writes only
 * what the replica lacks; a failure never affects the main write and the next
 * write or catchUpReplica() fills the gap. */
const REPLICA_FEEDS = new Set(['grubcenter', 'urbanpiper']);
const REPLICA_DOCS = new Set(['meta.json', 'up_meta.json', 'items_meta.json', 'li_meta.json', 'up_catalog.json']);
const replicaClean = (key, data) => (key === 'meta.json' && data && typeof data === 'object' ? { ...data, session: null } : data);
let replicaState = { ok: null, at: 0, error: null };
function replicate(label, fn) {
  const r = replicaDb();
  if (!r) return null;
  const p = fn(r).then(
    () => { replicaState = { ok: true, at: Date.now(), error: null }; },
    e => { replicaState = { ok: false, at: Date.now(), error: `${label}: ${String(e && e.message || e).split('\n').pop().slice(0, 200)}` }; console.warn('[replica]', label, e && e.message); });
  try { require('@vercel/functions').waitUntil(p); } catch (_) { /* not on Vercel: the promise still runs */ }
  return p;
}
async function writeDocTo(client, key, data) {
  const json = JSON.stringify(replicaClean(key, data === undefined ? null : data));
  await client.$executeRawUnsafe(
    'INSERT INTO "documents" ("key", "data", "hash", "updated_at") VALUES ($1, $2::jsonb, $3, now()) ' +
    'ON CONFLICT ("key") DO UPDATE SET "data" = EXCLUDED."data", "hash" = EXCLUDED."hash", "updated_at" = now() ' +
    'WHERE "documents"."hash" IS DISTINCT FROM EXCLUDED."hash"', key, json, sha1(json));
}

// Days whose hash differs between the main database and the replica, per feed.
async function replicaDiff() {
  const r = replicaDb();
  if (!r) return null;
  const q = 'SELECT "kind", "feed", "day", "hash" FROM "feed_days" WHERE "feed" = ANY($1::text[])';
  const feeds = [...REPLICA_FEEDS];
  const [a, b] = await Promise.all([db().$queryRawUnsafe(q, feeds), r.$queryRawUnsafe(q, feeds)]);
  const key = x => `${x.kind}:${x.feed}`;
  const have = new Map(b.map(x => [`${key(x)}:${x.day}`, x.hash]));
  const out = new Map();
  for (const x of a) {
    if (!out.has(key(x))) out.set(key(x), { days: 0, behind: 0 });
    const o = out.get(key(x)); o.days++;
    if (have.get(`${key(x)}:${x.day}`) !== x.hash) o.behind++;
  }
  // Days the replica holds that the main database no longer does count as behind too.
  const main = new Set(a.map(x => `${key(x)}:${x.day}`));
  for (const x of b) {
    if (main.has(`${key(x)}:${x.day}`)) continue;
    if (!out.has(key(x))) out.set(key(x), { days: 0, behind: 0 });
    out.get(key(x)).behind++;
  }
  return { feeds: Object.fromEntries(out) };
}

// Copy every feed and status document the replica is missing, within a time
// budget (one function call). Reads from the main database only the feeds
// that differ, through the same change-only path as any read.
async function catchUpReplica({ budgetMs = 40000 } = {}) {
  const r = replicaDb();
  if (!r) return { configured: false };
  const t0 = Date.now(), copied = [];
  const diff = await replicaDiff();
  for (const spec of [TABLES.orders, TABLES.itemEvents, TABLES.orderItems]) {
    for (const feed of REPLICA_FEEDS) {
      const d = diff.feeds[`${spec.kind}:${feed}`];
      if (!d || !d.behind) continue;
      if (Date.now() - t0 > budgetMs) return { configured: true, done: false, copied, diff };
      const arr = await readRows(spec, feed);
      const res = await writeGroups(r, spec, feed, groupByDay(spec, arr));
      copied.push({ feed: `${spec.kind}:${feed}`, rows: res.wrote, days: (res.changed || []).length });
    }
  }
  for (const key of REPLICA_DOCS) {
    const data = await readDoc(key, undefined);
    if (data !== undefined) await writeDocTo(r, key, data);
  }
  replicaState = { ok: true, at: Date.now(), error: null };
  return { configured: true, done: true, copied, diff: await replicaDiff() };
}
const replicaStatus = () => ({ configured: !!process.env.REPLICA_DATABASE_URL, ...replicaState });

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
const readZoho = () => readDoc('zoho.json', null);
const writeZoho = data => writeDoc('zoho.json', data);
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
const readUpWh = () => readDoc('up_wh.json', {});
const writeUpWh = doc => writeDoc('up_wh.json', doc);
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
  for (;;) {
    try {
      await db().lock.create({ data: { name } });
      break;
    } catch (e) {
      if (e.code !== 'P2002') throw e;
      if (Date.now() - t0 > waitMs) throw new Error('Jaddaf data is being updated by another request; try again in a minute');
      const cutoff = new Date(Date.now() - ttlMs);
      const { count } = await db().lock.deleteMany({ where: { name, acquiredAt: { lt: cutoff } } }).catch(() => ({ count: 0 }));
      if (count) continue;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  try { return await fn(); } finally { await db().lock.deleteMany({ where: { name } }).catch(() => {}); }
}

// Aggregator store ratings, captured from partner portals (public/ratings.js).
const readBrandRatings = () => readDoc('brand_ratings.json', null);
const writeBrandRatings = doc => writeDoc('brand_ratings.json', doc);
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
const withSource = (arr, source) => (arr || []).map(o => (o && !o.source ? { ...o, source } : o));
// No .catch(() => []) on the Jaddaf read: the store already serves its saved
// copy when Neon fails and throws only when it has none, and swallowing that
// showed Motor City alone as if Jaddaf had no orders, with Database "ok".
async function readAllOrders() {
  const [g, u] = await Promise.all([readOrders(), readUpOrders()]);
  return withSource(g, 'grubcenter').concat(withSource(u, 'urbanpiper'));
}
async function readAllOrderItems() {
  const [g, u] = await Promise.all([readOrderItems(), readUpOrderItems()]);
  return withSource(g, 'grubcenter').concat(withSource(u, 'urbanpiper'));
}

module.exports = {
  readOrders, writeOrders, readItems, writeItems, readOrderItems, writeOrderItems, readMeta, writeMeta,
  readZoho, writeZoho, readZohoMeta, writeZohoMeta, readDoc, writeDoc,
  // Old names, still used for li_meta.json, items_meta.json and the brand list.
  readBlobJson: readDoc, writeBlobJson: writeDoc,
  readUpOrders, writeUpOrders, readUpOrderItems, writeUpOrderItems, readUpMeta, writeUpMeta,
  readUpCatalog, writeUpCatalog, readUpItems, writeUpItems, readUpConn, writeUpConn,
  readAllOrders, readAllOrderItems, withSource, readBrandRatings, writeBrandRatings, readOpsReview, writeOpsReview,
  readEntries, writeEntries, readEntriesIndex, writeEntriesIndex,
  putUpEvent, listUpEvents, readUpEvent, delUpEvents, readUpWh, writeUpWh, readUpWhPending, writeUpWhPending,
  readUpWhKey, writeUpWhKey, withLock, withBlobLock: withLock,
  // Tables and feeds, for scripts/migrate-blob-to-neon.js.
  writeRows, readRows, TABLES, FEEDS: { GC, UP },
  // Database health for /api/sources.
  storeStatus,
  // Replica (second Neon project) for GrubCENTER and Atlas data.
  replicaDiff, catchUpReplica, replicaStatus, writeGroups
};
