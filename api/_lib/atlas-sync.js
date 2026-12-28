/* Server-side sync of UrbanPiper Atlas (Jaddaf), shared by Vercel functions
   and server.js through an `io` object (Blob store or data/ files).

   Atlas has no API keys. The dashboard holds the Atlas session token that
   the Atlas bookmarklet hands over (Connect dashboard). It is kept private,
   never returned by any endpoint, and used until Atlas itself expires it
   (about 7 days), capped at CONNECT_TTL_MS after connecting. Data Sources
   warns RENEW_WARN_MS before that so the user can reconnect in time.

   Accuracy rules for an orders sync:
   - Every page of the order list is read (a repeated cursor is an error).
   - Every listed order's detail is fetched, with retries. If any detail is
     still missing, nothing is written and the error is reported.
   - Each detail must be the order asked for and fall inside the window.
   - After merging, the stored Jaddaf orders in the window must equal the
     listed non-test orders exactly; otherwise nothing is written. */
const FHAtlas = require('../../public/atlas.js');
const { publicError } = require('./errors.js');
const FHBrandStatus = require('../../public/brand-status.js');
const UpWebhooks = require('./up-webhooks');
const { dubaiDateKey } = require('./dubai-calendar.js');

const CONNECT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RENEW_WARN_MS = 24 * 60 * 60 * 1000;
const EXPECTED_BIZ_ID = String(process.env.ATLAS_BIZ_ID || '37055789');
const DEFAULT_BACKFILL_DAYS = 30;
const MAX_WINDOW_DAYS = 45;
const OVERLAP_DAYS = 2;
const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const BRAND_STATUS_EVERY_MS = 9 * 60 * 1000;

// Throws on a bad time: a silent drop in the order filters could save a partial list.
const dubaiDay = ms => { const d = dubaiDateKey(ms); if (d.includes('NaN')) throw new RangeError('invalid time: ' + ms); return d; };
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class AtlasAuthError extends Error {}

// Payload of the Atlas JWT (not verified here; Atlas verifies it on use).
function tokenClaims(token) {
  try {
    const part = String(token).split('.')[1];
    return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch (_) { return null; }
}
// Atlas writes "2026-11-20 12:29:03.203480" (UTC) or epoch seconds/ms.
function claimTime(v) {
  if (v == null) return null;
  if (typeof v === 'number' || /^\d+(\.\d+)?$/.test(String(v))) { const n = +v; return n > 1e12 ? n : n * 1000; }
  const t = Date.parse(String(v).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1') + 'Z');
  return isFinite(t) ? t : null;
}

// Public view of a stored connection: never includes the token.
function connectionState(conn, now = Date.now()) {
  if (!conn || !conn.token) return { connected: false, reason: 'Not connected. Click the Atlas bookmark, then Connect dashboard.' };
  const useUntil = Math.min(conn.connectedAt + CONNECT_TTL_MS, conn.expiresAt || Infinity);
  if (now >= useUntil) return { connected: false, expired: true, connectedAt: conn.connectedAt, useUntil, reason: 'Atlas connection expired. Reconnect with the Atlas bookmark.' };
  return { connected: true, connectedAt: conn.connectedAt, useUntil, expiresSoon: useUntil - now <= RENEW_WARN_MS };
}

async function gql(token, query, variables, attempts = 3) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(FHAtlas.API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify({ query, variables })
      });
      if (r.status === 401 || r.status === 403) throw new AtlasAuthError('Atlas rejected the session (' + r.status + '). Reconnect with the Atlas bookmark.');
      const j = await r.json().catch(() => null);
      // Atlas answers a query error (e.g. an unknown field) with HTTP 400 and its message in
      // `errors`; read it first so the field fallbacks (count, charges) can catch it.
      if (!j || (!r.ok && !(j.errors && j.errors.length))) throw new Error('Atlas HTTP ' + r.status);
      if (j.errors && j.errors.length) {
        const m = j.errors[0].message || 'GraphQL error';
        if (/not allowed|auth|token|login|permission|unauthori[sz]ed|forbidden/i.test(m)) throw new AtlasAuthError('Atlas rejected the session: ' + m);
        throw new Error('Atlas: ' + m);
      }
      return j.data;
    } catch (e) {
      if (e instanceof AtlasAuthError) throw e;
      last = e;
      if (i < attempts - 1) await sleep(500 * Math.pow(2, i));
    }
  }
  throw last;
}

// Check a token handed over by the bookmarklet and build the stored record.
// Atlas sometimes refuses one request ("Token Expired" at 04:19 on 26 Dec 2026)
// while the same token keeps working; clearing the session on that lost two
// days of a 7-day connection. Before clearing, ask again with a small query:
// dead only if Atlas refuses that too, every time. A network error is not proof.
async function sessionStillValid(token, waitMs = 2000) {
  for (let i = 0; i < 3; i++) {
    if (i) await sleep(waitMs * i);
    try { await gql(token, 'query{brands(limit:1){count}}', {}, 1); return true; } catch (e) {
      if (!(e instanceof AtlasAuthError)) return true;
    }
  }
  return false;
}

async function connect(token, io, now = Date.now()) {
  if (typeof token !== 'string' || token.split('.').length !== 3 || token.length > 10000) return { status: 400, json: { ok: false, error: 'That is not an Atlas session.' } };
  const c = tokenClaims(token);
  if (!c) return { status: 400, json: { ok: false, error: 'That is not an Atlas session.' } };
  const bizId = String(c.biz_id != null ? c.biz_id : c.app_biz_id);
  if (bizId !== EXPECTED_BIZ_ID) return { status: 403, json: { ok: false, error: `This Atlas login is for another business (${bizId}). Sign in to the FoodHive Atlas account.` } };
  const expiresAt = claimTime(c.expires_on || c.exp);
  if (expiresAt && expiresAt <= now) return { status: 400, json: { ok: false, error: 'This Atlas session has already expired. Sign in to Atlas again.' } };
  try {
    await gql(token, FHAtlas.QUERIES.list, { limit: 1, sort: { field: 'id', order: 'DESC' }, filters: [{ field: 'created', value: 'TODAY' }], brand: 'all', cursor: null }, 2);
  } catch (e) {
    return { status: 400, json: { ok: false, error: publicError(e) } };
  }
  const conn = { token, bizId, expiresAt: expiresAt || null, connectedAt: now };
  await io.writeConn(conn);
  // up_meta is read-modify-written by fold and the Atlas sync under this lock too.
  await (io.withLock || (fn => fn()))(async () => {
    const meta = (await io.readMeta()) || {};
    await io.writeMeta({ ...meta, atlasConnectedAt: now, atlasUseUntil: connectionState(conn, now).useUntil, atlasError: null });
  });
  return { status: 200, json: { ok: true, ...connectionState(conn, now) } };
}

// Window: re-read the last OVERLAP_DAYS (late cancellations) and everything
// since the last good sync, capped. First sync backfills 30 days.
function syncWindow(meta, now, from, to, chunk = CHUNK_DAYS) {
  const today = dubaiDay(now);
  const t = to && to <= today ? to : today;
  const floor = addDays(t, -(MAX_WINDOW_DAYS - 1));
  let f = addDays(t, -OVERLAP_DAYS);
  if (meta && meta.atlasSyncTo) { const since = addDays(meta.atlasSyncTo, -OVERLAP_DAYS); if (since < f) f = since; }
  else f = addDays(t, -(DEFAULT_BACKFILL_DAYS - 1));
  if (from && from < f) f = from;
  if (f < floor) f = floor;
  // On Vercel one run reads at most CHUNK_DAYS (60 s limit: 23 days took 156 s).
  // It saves that chunk and moves atlasSyncTo, so the next run carries on; a
  // window that grew every run was killed every run and never moved.
  const end = isFinite(chunk) ? addDays(f, chunk - 1) : t;
  return { from: f, to: end < t ? end : t, partial: end < t };
}
const CHUNK_DAYS = process.env.VERCEL ? 7 : Infinity;

// Atlas may report a total on the order list; it is asked for once and dropped
// if Atlas rejects the field (the same fallback orderDetail uses for charges).
const LIST_WITH_COUNT = FHAtlas.QUERIES.list.replace('hasNext nextCursor objects', 'hasNext nextCursor count objects');
let countUnsupported = false;
async function listPage(token, vars) {
  if (!countUnsupported) {
    try { return await gql(token, LIST_WITH_COUNT, vars); } catch (e) {
      if (e instanceof AtlasAuthError || !/cannot query field|unknown field/i.test(e.message)) throw e;
      countUnsupported = true;
      console.warn('[Atlas] order list count not available: ' + e.message);
    }
  }
  return gql(token, FHAtlas.QUERIES.list, vars);
}

async function listIds(token, from, to) {
  const ids = [], seen = new Set(), cursors = new Set();
  let cursor = null, total = null;
  for (let page = 0; page < 500; page++) {
    const d = await listPage(token, { limit: 100, sort: { field: 'id', order: 'DESC' }, filters: [{ field: 'created', value: from + ',' + to }], brand: 'all', cursor });
    const l = d && d.ordersV2;
    if (!l || !Array.isArray(l.objects)) throw new Error('Atlas order list came back empty-handed');
    if (page === 0 && typeof l.count === 'number') total = l.count;
    for (const o of l.objects) if (!seen.has(String(o.id))) { seen.add(String(o.id)); ids.push(o.id); }
    if (!l.hasNext) return { ids, total };
    if (!l.nextCursor || cursors.has(l.nextCursor)) throw new Error('Atlas order list paging repeated itself; not saving a partial list');
    cursors.add(l.nextCursor);
    cursor = l.nextCursor;
  }
  throw new Error('Atlas order list has more than 50,000 orders in this window');
}

// Atlas's own total against the orders we listed. A difference is recorded and
// logged, not refused: what Atlas counts (tests, cancelled) is not yet verified.
function listCheck(listed, total, now) {
  if (total == null || total === listed) return null;
  return { listed, atlasCount: total, at: now };
}

// Order detail with its charge lines (delivery vs service, for Prime Net
// Revenue). If Atlas rejects the charges field, use the query without it
// from then on in this instance; orders then keep deliveryCharges null.
let chargesUnsupported = false;
async function orderDetail(token, id, attempts) {
  if (!chargesUnsupported) {
    try { return await gql(token, FHAtlas.QUERIES.order, { id: +id }, attempts); } catch (e) {
      if (e instanceof AtlasAuthError || !/charges|cannot query field|unknown field/i.test(e.message)) throw e;
      chargesUnsupported = true;
      console.warn('[Atlas] order charges not available: ' + e.message);
    }
  }
  return gql(token, FHAtlas.QUERIES.orderBasic, { id: +id }, attempts);
}

async function fetchDetails(token, ids, from, to) {
  const out = new Array(ids.length), failed = [];
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const i = next++, id = ids[i];
      try {
        const d = await orderDetail(token, id, 4);
        const o = d && d.order;
        if (!o || String(o.id) !== String(id)) throw new Error('detail for another order');
        const day = String(o.created).slice(0, 10);
        if (day < from || day > to) throw new Error(`created ${o.created} is outside ${from}..${to}`);
        out[i] = FHAtlas.fromDetail(o);
      } catch (e) {
        if (e instanceof AtlasAuthError) throw e;
        failed.push(`${id} (${e.message})`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (failed.length) throw new Error(`${failed.length} of ${ids.length} Atlas orders could not be read; nothing was saved. First: ${failed[0]}`);
  return out;
}

// Jaddaf brand live status from Atlas (Talabat and Keeta; FHBrandStatus.fromAtlas).
// Read-only on Atlas; saved through io.updateBrandStatus under its own lock.
async function syncBrandStatus(token, io, now) {
  if (!io.updateBrandStatus) return null;
  const s = await gql(token, FHAtlas.QUERIES.stores, { limit: 50, offset: 0 });
  const stores = ((s && s.stores && s.stores.objects) || []).filter(x => x.isActive !== false);
  const objects = [];
  for (const st of stores) {
    for (let offset = 0, page = 0; page < 20; page++) {
      const d = await gql(token, FHAtlas.QUERIES.brandPlatforms, { limit: 100, offset, filters: [{ field: 'is_active', value: true }], locationId: Number(st.id) });
      const l = d && d.brandLocations;
      if (!l || !Array.isArray(l.objects)) throw new Error('Atlas brand list came back empty-handed');
      objects.push(...l.objects);
      offset += l.objects.length;
      if (!l.objects.length || offset >= l.count) break;
    }
  }
  if (!objects.length) throw new Error('Atlas listed no brands');
  const byCh = FHBrandStatus.fromAtlas(objects, 'Jaddaf');
  await io.updateBrandStatus(doc => Object.entries(byCh).reduce((d, [channel, rows]) => rows.length ? FHBrandStatus.merge(d, { channel, rows, capturedAt: now }, now) : d, doc));
  return { brands: objects.length, online: Object.fromEntries(Object.entries(byCh).map(([c, r]) => [c, r.length])) };
}

async function syncCatalog(token, io, now) {
  const items = [];
  let offset = 0, total = null;
  for (let page = 0; page < 300; page++) {
    const d = await gql(token, FHAtlas.QUERIES.items, { limit: 100, offset, filters: [], brand: 'all' });
    const l = d && d.items;
    if (!l || !Array.isArray(l.objects)) throw new Error('Atlas catalogue came back empty-handed');
    total = l.count;
    l.objects.forEach(i => items.push(FHAtlas.fromItem(i)));
    offset += l.objects.length;
    if (!l.objects.length || offset >= total) break;
  }
  if (total != null && items.length !== total) throw new Error(`Atlas catalogue read ${items.length} of ${total} items; nothing was saved`);
  const catalog = FHAtlas.normalizeCatalog({ items });
  await (io.withLock || (fn => fn()))(async () => {
    const prevOff = ((await io.readMeta()) || {}).catalogOff;
    const events = FHAtlas.catalogEvents(await io.readItems(), catalog, now, prevOff);
    await Promise.all([io.writeCatalog({ capturedAt: now, receivedAt: now, source: 'atlas-sync', items: catalog }), io.writeItems(events)]);
    // Saved with the events, not after the order merge: a merge that failed
    // left the old list, and each next run logged every switched-off item again.
    await io.writeMeta({ ...((await io.readMeta()) || {}), catalogAt: now, catalogItems: catalog.length, catalogOff: FHAtlas.offKeys(catalog) });
  });
  return { items: catalog.length, disabled: catalog.filter(i => !i.enabled).length, off: FHAtlas.offKeys(catalog) };
}

// One sync. Returns { ok, ... } and never throws; errors are also recorded
// in meta.atlasError so Data Sources shows them.
// An order placed this close to the list read may not be listed yet.
const LIST_MARGIN_MS = 2 * 60 * 1000;

// After a merge: drop orders Atlas no longer lists for the window, but only
// those placed well before the list was read (a webhook order that arrived
// while the details were read, 15-40 s, is new, not deleted); move statuses
// folded from webhooks since then forward again (mergeOrders replaced those
// orders with the earlier Atlas copy); drop lines whose order is gone, also
// any left by an earlier run killed between its two writes.
function settleMerge(r, expected, win, t0, wh) {
  const listedBy = t0 - LIST_MARGIN_MS;
  const removed = r.orders.filter(o => {
    const d = dubaiDay(o.receivedAt);
    return d >= win.from && d <= win.to && !expected.has(o.id) && (new Date(o.receivedAt).getTime() || 0) < listedBy;
  });
  const gone = new Set(removed.map(o => o.id));
  const orders = r.orders.filter(o => !gone.has(o.id)).map(o => (wh[o.id] && wh[o.id].statuses && wh[o.id].statuses.length ? FHAtlas.applyStatuses(o, wh[o.id].statuses) : o));
  const keep = new Set(orders.map(o => o.id));
  return { orders, lines: r.lines.filter(l => keep.has(l.orderId)), removed };
}

async function syncAtlas(io, opts = {}) {
  const now = Date.now();
  const meta = (await io.readMeta()) || {};
  const conn = await io.readConn();
  const state = connectionState(conn, now);
  if (!state.connected) return { ok: false, needsConnect: true, error: state.reason };
  const win = syncWindow(meta, now, opts.from, opts.to);
  const t0 = Date.now();
  try {
    const { ids, total } = await listIds(conn.token, win.from, win.to);
    const check = listCheck(ids.length, total, now);
    if (check) console.warn(`[Atlas] order list: Atlas counts ${check.atlasCount} in ${win.from}..${win.to}, we listed ${check.listed}`);
    const orders = await fetchDetails(conn.token, ids, win.from, win.to);
    const capture = { kind: 'orders', from: win.from, to: win.to, orders };
    const bad = FHAtlas.validate(capture);
    if (bad) throw new Error('Atlas data failed validation: ' + bad);
    let catalog = null;
    if (opts.catalog !== false && (opts.catalog === true || !meta.catalogAt || now - meta.catalogAt > CATALOG_MAX_AGE_MS)) {
      try { catalog = await syncCatalog(conn.token, io, now); } catch (e) { catalog = { error: publicError(e) }; }
    }
    let brandStatus = null;
    if (!meta.brandStatusAt || now - meta.brandStatusAt >= BRAND_STATUS_EVERY_MS) {
      try { brandStatus = await syncBrandStatus(conn.token, io, now); } catch (e) { brandStatus = { error: publicError(e) }; }
    }
    // Read, merge and write under the same lock the webhook fold uses, so
    // neither overwrites the other's orders or meta.
    const locked = io.withLock || (fn => fn());
    return await locked(async () => {
    const [stored, lines] = await Promise.all([io.readOrders(), io.readOrderItems()]);
    const r = FHAtlas.mergeOrders(stored, lines, capture);
    // Reconcile: stored Jaddaf orders in the window == listed non-test orders.
    const expected = new Set(orders.filter(o => !FHAtlas.isTest(o)).map(o => 'up_' + o.id));
    const missing = [...expected].filter(id => !r.orders.some(o => o.id === id));
    if (missing.length) throw new Error(`Reconciliation failed: ${missing.length} Atlas orders missing after merge; nothing was saved`);
    const wh = io.readWh ? (await io.readWh()) || {} : {};
    const { orders: finalOrders, lines: finalLines, removed: extra } = settleMerge(r, expected, win, t0, wh);
    await Promise.all([io.writeOrders(finalOrders), io.writeOrderItems(finalLines)]);
    const result = { ok: true, from: win.from, to: win.to, listed: ids.length, saved: expected.size, added: r.added, updated: r.updated, removed: extra.length, skippedTests: r.tests, purgedPreLive: r.purgedPreLive || 0, total: finalOrders.length, ms: Date.now() - t0, ...(win.partial ? { catchingUp: true } : {}) };
    const fresh = (await io.readMeta()) || {};
    // Cross-check webhook copies against these Atlas records.
    let reconcile = fresh.reconcile || null;
    if (fresh.firstWebhookAt && io.readWh) {
      const inWin = finalOrders.filter(o => { const d = dubaiDay(o.receivedAt); return d >= win.from && d <= win.to; });
      reconcile = { at: now, ...UpWebhooks.reconcile(inWin, wh, fresh.firstRelayAt || null, win.from, win.to) };
      result.reconcile = { compared: reconcile.compared, diffs: reconcile.diffCount, missingInWebhook: reconcile.missingInWebhook.length, extraInWebhook: reconcile.extraInWebhook.length };
    }
    await io.writeMeta({ ...fresh, lastCaptureAt: now, atlasSyncTo: win.to, capturedRange: [win.from, win.to], orderCount: finalOrders.length, atlasError: null, atlasLast: result, reconcile,
      listCheck: listCheck(ids.length, total, now),
      purgedPreLive: (fresh.purgedPreLive || 0) + (r.purgedPreLive || 0),
      ...(catalog && !catalog.error ? { catalogAt: now, catalogItems: catalog.items, catalogOff: catalog.off } : {}),
      ...(brandStatus && !brandStatus.error ? { brandStatusAt: now } : {}), brandStatusError: brandStatus && brandStatus.error ? brandStatus.error : null });
    return { ...result, catalog, brandStatus };
    });
  } catch (e) {
    const dead = e instanceof AtlasAuthError && !(await sessionStillValid(conn.token, opts.recheckWaitMs));
    // The user may have reconnected during the recheck (about 6 s): clear
    // only the session this sync used, and keep a new one's clean meta.
    const cur = await io.readConn().catch(() => null);
    const replaced = !!(cur && cur.token && cur.token !== conn.token);
    if (replaced) return { ok: false, needsConnect: false, error: 'a new Atlas session was connected during this sync', from: win.from, to: win.to };
    if (dead) await io.writeConn(null).catch(() => {});
    const message = e instanceof AtlasAuthError && !dead ? `Atlas refused one request (${e.message.replace(/^Atlas rejected the session: /, '')}), but the session still works; the next sync tries again.` : publicError(e);
    await (io.withLock || (fn => fn()))(async () => {
      const fresh = (await io.readMeta().catch(() => null)) || meta;
      await io.writeMeta({ ...fresh, atlasError: message, atlasErrorAt: now });
    }).catch(() => {});
    return { ok: false, needsConnect: dead, error: message, from: win.from, to: win.to };
  }
}

// Data Sources facts for the two UrbanPiper rows (public/sources.js).
function upFacts(meta, orderCount, conn, now = Date.now()) {
  const m = meta && !meta.__error ? meta : {};
  const st = connectionState(conn, now);
  const when = ms => {
    const d = new Date(ms + 4 * 3600e3);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.toISOString().slice(11, 16);
  };
  const recentError = m.atlasError && (m.atlasErrorAt || 0) > (m.lastCaptureAt || 0) ? m.atlasError : null;
  let note;
  if (st.connected && st.expiresSoon) note = `Atlas session ends ${when(st.useUntil)} (Dubai). Reconnect with the Atlas bookmark before then to keep Jaddaf syncing.`;
  else if (st.connected) note = `Atlas connected. Syncs automatically until ${when(st.useUntil)} (Dubai).`;
  else if (m.atlasConnectedAt) note = 'Atlas connection expired, so Jaddaf is not syncing. Reconnect with the Atlas bookmark.';
  else note = 'Not connected. Use Update from Atlas → Connect dashboard.';
  // Webhooks live: they are the source of Jaddaf orders, and the Atlas
  // session is optional (catalogue and cross-check), so its expiry is a note.
  const wf = UpWebhooks.webhookFacts(m, now);
  if (wf) {
    const sess = st.connected ? `Atlas session (catalogue and cross-check) until ${when(st.useUntil)} (Dubai).`
      : 'Atlas session not connected (optional: catalogue and cross-check).';
    const atlasErr = recentError && st.connected ? ` Last Atlas sync failed: ${recentError}` : '';
    return {
      upOrders: { configured: true, lastSync: wf.lastSync, staleAfter: wf.staleAfter, records: orderCount, error: (meta && meta.__error) || wf.error, note: `${wf.note} ${sess}${atlasErr}` },
      upCatalog: { configured: true, lastSync: m.catalogAt || 0, records: m.catalogItems || null, note: m.catalogAt ? null : 'No Atlas catalogue yet.' }
    };
  }
  return {
    upOrders: {
      configured: true,
      lastSync: m.lastCaptureAt || 0,
      records: orderCount,
      error: (meta && meta.__error) || recentError || (!st.connected && m.atlasConnectedAt ? 'Reconnect Atlas: the connection has expired' : null),
      warn: st.connected && st.expiresSoon ? 'Atlas session ends within a day' : null,
      note: m.capturedRange && m.capturedRange[0] ? `${note} Last sync covered ${m.capturedRange[0]} to ${m.capturedRange[1]}${m.atlasLast && m.atlasLast.catchingUp ? ' (catching up 7 days a run; later days follow)' : ''}.` : note
    },
    upCatalog: { configured: true, lastSync: m.catalogAt || 0, records: m.catalogItems || null, note: m.catalogAt ? null : 'No Atlas catalogue yet.' }
  };
}

// One sync at a time per process: Sync Now, the page-load refresh and the
// cron can overlap, and two read-merge-writes of up_orders.json must not race.
let inflight = null;
function syncAtlasOnce(io, opts) {
  if (!inflight) inflight = syncAtlas(io, opts).finally(() => { inflight = null; });
  return inflight;
}

// One order's Atlas record through the connected session, or null (no
// session, or Atlas refused). Used to verify a webhook key (tryAdopt).
async function fetchOrderDetail(io, id) {
  const conn = await io.readConn();
  if (!connectionState(conn).connected) return null;
  try {
    const d = await orderDetail(conn.token, id, 2);
    return d && d.order ? FHAtlas.fromDetail(d.order) : null;
  } catch (_) { return null; }
}

module.exports = { sessionStillValid, syncBrandStatus, settleMerge, dubaiDay, fetchOrderDetail, listCheck, listIds, syncAtlas, syncAtlasOnce, upFacts, syncCatalog, connect, connectionState, syncWindow, tokenClaims, claimTime, CONNECT_TTL_MS, RENEW_WARN_MS, EXPECTED_BIZ_ID };
