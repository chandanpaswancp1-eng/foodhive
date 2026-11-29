/* Persistent data store for the Vercel deployment, in Neon Postgres through
 * Prisma (schema: prisma/schema.prisma). Replaces the private Vercel Blob
 * store; every function keeps the name and shape it had then, so callers
 * did not change. The local server (server.js) keeps its data/ files.
 *
 * Lists (orders, line items, 86 events) are rows in typed tables, one
 * `feed` per old file (grubcenter | urbanpiper). A write replaces that
 * feed's rows in one transaction, so a reader never sees half a write.
 * Single objects (meta, Zoho, catalogue, session...) are `documents` rows
 * keyed by their old file name. */
const { Prisma } = require('@prisma/client');
const { db } = require('./db');
const { TABLES, toRow, fromRow, insertSql, selectSql } = require('./rows');

const CHUNK = 5000;
const TX = { maxWait: 20000, timeout: 55000 };

async function readRows(spec, feed, fallback) {
  try {
    const rows = await db().$queryRawUnsafe(selectSql(spec), feed);
    return rows.map(r => fromRow(spec, r));
  } catch (e) {
    console.error(`[store] read ${spec.table}/${feed}:`, e.message);
    return fallback;
  }
}

async function writeRows(spec, feed, arr) {
  const rows = (arr || []).map((r, i) => toRow(spec, r, i));
  const sql = insertSql(spec);
  await db().$transaction(async tx => {
    await tx.$executeRawUnsafe(`DELETE FROM "${spec.table}" WHERE "feed" = $1`, feed);
    for (let i = 0; i < rows.length; i += CHUNK) {
      await tx.$executeRawUnsafe(sql, feed, JSON.stringify(rows.slice(i, i + CHUNK)));
    }
  }, TX);
}

// Documents: same contract as the old readBlobJson/writeBlobJson. A missing
// document, or a failed read, gives the fallback; null is stored as JSON null.
async function readDoc(key, fallback) {
  try {
    const row = await db().document.findUnique({ where: { key }, select: { data: true } });
    return row ? row.data : fallback;
  } catch (e) {
    console.error(`[store] read document ${key}:`, e.message);
    return fallback;
  }
}

async function writeDoc(key, data) {
  const value = data === null || data === undefined ? Prisma.JsonNull : JSON.parse(JSON.stringify(data));
  await db().document.upsert({ where: { key }, create: { key, data: value }, update: { data: value } });
}

const GC = 'grubcenter';
const UP = 'urbanpiper';

const readOrders = () => readRows(TABLES.orders, GC, []);
const writeOrders = arr => writeRows(TABLES.orders, GC, arr);
const readItems = () => readRows(TABLES.itemEvents, GC, []);
const writeItems = arr => writeRows(TABLES.itemEvents, GC, arr);
const readOrderItems = () => readRows(TABLES.orderItems, GC, []);
const writeOrderItems = arr => writeRows(TABLES.orderItems, GC, arr);
const readMeta = () => readDoc('meta.json', { lastSync: 0, session: null, liveOpsCount: 0, liveCancelCount: 0 });
const writeMeta = meta => writeDoc('meta.json', meta);
const readZoho = () => readDoc('zoho.json', null);
const writeZoho = data => writeDoc('zoho.json', data);
const readZohoMeta = () => readDoc('zoho_meta.json', { session: null });
const writeZohoMeta = meta => writeDoc('zoho_meta.json', meta);

// UrbanPiper (Jaddaf) data is its own feed so its webhook writer never races
// the GrubCENTER sync. Readers merge at read time.
const readUpOrders = () => readRows(TABLES.orders, UP, []);
const writeUpOrders = arr => writeRows(TABLES.orders, UP, arr);
const readUpOrderItems = () => readRows(TABLES.orderItems, UP, []);
const writeUpOrderItems = arr => writeRows(TABLES.orderItems, UP, arr);
const readUpCatalog = () => readDoc('up_catalog.json', null);
const writeUpCatalog = doc => writeDoc('up_catalog.json', doc);
const readUpItems = () => readRows(TABLES.itemEvents, UP, []);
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

// Every order carries its source. Orders stored before this field existed
// all came from GrubCENTER.
const withSource = (arr, source) => (arr || []).map(o => (o && !o.source ? { ...o, source } : o));
async function readAllOrders() {
  const [g, u] = await Promise.all([readOrders(), readUpOrders().catch(() => [])]);
  return withSource(g, 'grubcenter').concat(withSource(u, 'urbanpiper'));
}
async function readAllOrderItems() {
  const [g, u] = await Promise.all([readOrderItems(), readUpOrderItems().catch(() => [])]);
  return withSource(g, 'grubcenter').concat(withSource(u, 'urbanpiper'));
}

module.exports = {
  readOrders, writeOrders, readItems, writeItems, readOrderItems, writeOrderItems, readMeta, writeMeta,
  readZoho, writeZoho, readZohoMeta, writeZohoMeta, readDoc, writeDoc,
  // Old names, still used for li_meta.json, items_meta.json and the brand list.
  readBlobJson: readDoc, writeBlobJson: writeDoc,
  readUpOrders, writeUpOrders, readUpOrderItems, writeUpOrderItems, readUpMeta, writeUpMeta,
  readUpCatalog, writeUpCatalog, readUpItems, writeUpItems, readUpConn, writeUpConn,
  readAllOrders, readAllOrderItems, withSource, readBrandRatings, writeBrandRatings,
  putUpEvent, listUpEvents, readUpEvent, delUpEvents, readUpWh, writeUpWh, readUpWhPending, writeUpWhPending,
  readUpWhKey, writeUpWhKey, withLock, withBlobLock: withLock,
  // Tables and feeds, for scripts/migrate-blob-to-neon.js.
  writeRows, readRows, TABLES, FEEDS: { GC, UP }
};
