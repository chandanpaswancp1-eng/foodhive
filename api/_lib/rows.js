/* Converts the app's records (orders, line items, 86 events) to table rows
 * and back, so a record read from Postgres equals the one written.
 *
 * Each column has a JSON key, a DB column and a type. `opt` marks keys only
 * some records carry (status, via, charges...): those come back only when
 * set. Anything that does not fit a column goes into `extra` (jsonb): keys
 * with no column, values of an unexpected type, an `opt` key holding null,
 * and the names of always-present keys a record lacks (`__absent`). */

const crypto = require('crypto');

const T = { text: 'text', ms: 'bigint', num: 'double precision', bool: 'boolean' };

const c = (key, col, type, opt = false) => ({ key, col, type, opt });

const TABLES = {
  orders: {
    table: 'orders', kind: 'orders', dayKey: 'receivedAt',
    cols: [
      c('id', 'id', 'text'),
      c('receivedAt', 'received_at', 'ms'), c('acceptedAt', 'accepted_at', 'ms'),
      c('startedAt', 'started_at', 'ms'), c('preparedAt', 'prepared_at', 'ms'),
      c('stdAt', 'std_at', 'ms'), c('dispatchedAt', 'dispatched_at', 'ms'),
      c('deliveredAt', 'delivered_at', 'ms'),
      c('brand', 'brand', 'text'), c('cuisine', 'cuisine', 'text'), c('location', 'location', 'text'),
      c('channel', 'channel', 'text'), c('payment', 'payment', 'text'), c('partner', 'partner', 'text'),
      c('netSales', 'net_sales', 'num'), c('receiptTotal', 'receipt_total', 'num'), c('discount', 'discount', 'num'),
      c('charges', 'charges', 'num', true), c('deliveryCharges', 'delivery_charges', 'num', true),
      c('cancelled', 'cancelled', 'bool'), c('postCancelled', 'post_cancelled', 'bool'),
      c('reason', 'reason', 'text'), c('rating', 'rating', 'num'), c('estPrep', 'est_prep', 'num'),
      c('status', 'status', 'text', true), c('via', 'via', 'text', true), c('source', 'source', 'text', true)
    ]
  },
  orderItems: {
    table: 'order_items', kind: 'order_items', dayKey: 'at',
    cols: [
      c('orderId', 'order_id', 'text'), c('item', 'item', 'text'), c('itemId', 'item_id', 'text'),
      c('modifier', 'modifier', 'text'), c('modifierId', 'modifier_id', 'text'), c('type', 'type', 'text'),
      c('qty', 'qty', 'num'), c('unitPrice', 'unit_price', 'num'), c('lineTotal', 'line_total', 'num'),
      c('discount', 'discount', 'num'), c('brand', 'brand', 'text'), c('location', 'location', 'text'),
      c('channel', 'channel', 'text'), c('at', 'at', 'ms')
    ]
  },
  itemEvents: {
    table: 'item_events', kind: 'item_events', dayKey: 'at',
    cols: [
      c('item', 'item', 'text'), c('brand', 'brand', 'text'), c('cuisine', 'cuisine', 'text'),
      c('location', 'location', 'text'), c('type', 'type', 'text'), c('source', 'source', 'text'),
      c('at', 'at', 'ms')
    ]
  }
};

function fits(type, v) {
  if (type === 'text') return typeof v === 'string';
  if (type === 'ms') return Number.isSafeInteger(v);
  if (type === 'num') return typeof v === 'number' && Number.isFinite(v);
  if (type === 'bool') return typeof v === 'boolean';
  return false;
}

// Record -> plain object keyed by DB column (fed to jsonb_to_recordset).
function toRow(spec, rec, pos) {
  const row = { pos };
  const extra = {};
  const known = new Set();
  const absent = [];
  for (const { key, col, type, opt } of spec.cols) {
    known.add(key);
    if (!(key in rec)) { if (!opt) absent.push(key); continue; }
    const v = rec[key];
    if (v === null) { if (opt) extra[key] = null; continue; }
    if (fits(type, v)) row[col] = v; else extra[key] = v;
  }
  for (const k of Object.keys(rec)) if (!known.has(k)) extra[k] = rec[k];
  if (absent.length) extra.__absent = absent;
  if (Object.keys(extra).length) row.extra = extra;
  return row;
}

// DB row (keys are column names; bigint already cast to number) -> record.
function fromRow(spec, row) {
  const extra = row.extra || {};
  const absent = new Set(extra.__absent || []);
  const rec = {};
  for (const { key, col, opt } of spec.cols) {
    if (absent.has(key)) continue;
    if (key in extra) { rec[key] = extra[key]; continue; }
    const v = row[col];
    if (v === null || v === undefined) { if (!opt) rec[key] = null; continue; }
    rec[key] = v;
  }
  for (const k of Object.keys(extra)) if (k !== '__absent' && !(k in rec)) rec[k] = extra[k];
  return rec;
}

// Dubai calendar day (UTC+4, no daylight saving) of an epoch-ms time, or ""
// when there is no valid time. Same key as dubaiDateKey in grubcenter.js.
function dubaiDay(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + 4 * 3600 * 1000);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

// Records -> Map(day -> { rows, hash }), days in first-seen order, rows in
// list order with pos = position within the day. The hash covers the rows
// exactly as stored, so equal hashes mean equal rows.
function groupByDay(spec, arr) {
  const days = new Map();
  for (const rec of arr || []) {
    const day = dubaiDay(rec && rec[spec.dayKey]);
    if (!days.has(day)) days.set(day, { recs: [], rows: [] });
    const g = days.get(day);
    const row = toRow(spec, rec, g.rows.length);
    row.day = day;
    g.recs.push(rec);
    g.rows.push(row);
  }
  for (const g of days.values()) g.hash = crypto.createHash('sha1').update(JSON.stringify(g.rows)).digest('hex');
  return days;
}

// INSERT ... SELECT FROM jsonb_to_recordset($2): one statement per chunk
// instead of one per row. $1 is the feed.
function insertSql(spec) {
  const cols = spec.cols.map(x => x.col).concat(['day', 'pos', 'extra']);
  const defs = spec.cols.map(x => `"${x.col}" ${T[x.type]}`).concat(['"day" text', '"pos" integer', '"extra" jsonb']);
  return `INSERT INTO "${spec.table}" ("feed", ${cols.map(x => `"${x}"`).join(', ')}) ` +
    `SELECT $1, ${cols.map(x => `r."${x}"`).join(', ')} FROM jsonb_to_recordset($2::jsonb) AS r(${defs.join(', ')})`;
}

// SELECT that returns bigint columns as JS numbers (epoch ms fit exactly).
// With days, only those days ($2 text[]); without, the whole feed.
function selectSql(spec, byDays = false) {
  const cols = spec.cols.map(x => (x.type === 'ms' ? `"${x.col}"::float8 AS "${x.col}"` : `"${x.col}"`)).concat(['"extra"', '"day"']);
  return `SELECT ${cols.join(', ')} FROM "${spec.table}" WHERE "feed" = $1` +
    (byDays ? ' AND "day" = ANY($2::text[])' : '') + ' ORDER BY "day", "pos"';
}

module.exports = { TABLES, toRow, fromRow, insertSql, selectSql, groupByDay, dubaiDay };
