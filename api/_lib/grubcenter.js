/* GrubCENTER auth + fetch + sync, adapted from server.js for stateless
 * serverless functions: the Cognito session is persisted in the meta blob
 * (via store.js) and passed in/out explicitly instead of living in a
 * module-level variable, since nothing here can rely on surviving between
 * invocations other than what's written to the Blob store. */
const { DUBAI_OFFSET_MS, pad2, dayChunks, dubaiDateKey } = require('./dubai-calendar.js');
const N = require('../../public/normalize.js');
const { readOrders, writeOrders, readItems, writeItems, readOrderItems, writeOrderItems, readMeta, writeMeta, readBlobJson, writeBlobJson, withLock } = require("./store");
// Historical 86 events from the original GrubCENTER export (raw rows,
// including "Available" back-in-stock rows that normalizeItems drops).
const SEED_ITEMS = require('../../data/cached_items.json');

const E = process.env;
const CFG = {
  email: E.GRUBCENTER_EMAIL,
  password: E.GRUBCENTER_PASSWORD,
  region: E.GRUBCENTER_COGNITO_REGION || 'eu-west-2',
  clientIds: (E.GRUBCENTER_COGNITO_CLIENT_ID ? [E.GRUBCENTER_COGNITO_CLIENT_ID] : ['75n3em3l16kvhnf6c512680vm9', '2d8lmtmc241sviat2psomuuon8']),
  apiBases: E.GRUBCENTER_API_BASE
    ? [E.GRUBCENTER_API_BASE]
    : ['https://internal-api.grubtech.io/data-visualization/api/v1', 'https://internal-api.grubtech.io/gc-data-visualization-bff'],
  partnerId: E.GRUBCENTER_PARTNER_ID,
  tokenType: (E.GRUBCENTER_TOKEN_TYPE || 'id').toLowerCase(),
  timezone: E.GRUBCENTER_TIMEZONE || 'Asia/Dubai',
  ordersPath: E.GRUBCENTER_ORDERS_PATH || '/sales-data/order-details/',
  opsPath: '/operations-data/location-performance/report/',
  cancelPath: '/sales-data/cancelled-orders/report/',
  itemsPath: E.GRUBCENTER_ITEMS_PATH || '/operations-data/item-availability/snapshot/',
  orderItemsPath: E.GRUBCENTER_ORDER_ITEMS_PATH || '/menu-data/menu-items/order-items-sales/',
  // 500, not 200: GrubCENTER returns ~limit-3 rows per page, so a 200-row
  // page needs a second request for any day over ~197 orders -- and every
  // busy day here runs 200-300. 500 covers a normal day in ONE request,
  // roughly halving total sync time and rate-limit exposure.
  pageSize: +E.GRUBCENTER_PAGE_SIZE || 500
};

const configured = () => !!(CFG.email && CFG.password);
const b64json = s => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));

async function cognito(target, body) {
  const r = await fetch(`https://cognito-idp.${CFG.region}.amazonaws.com/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}` },
    body: JSON.stringify(body),
    // Never let a stalled auth socket outlive the function.
    signal: AbortSignal.timeout(20_000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || j.__type || `Cognito ${r.status}`);
  return j;
}

async function login() {
  if (!configured()) throw new Error('GRUBCENTER_EMAIL / GRUBCENTER_PASSWORD not set');
  let lastErr;
  for (const ClientId of CFG.clientIds) {
    try {
      const j = await cognito('InitiateAuth', {
        AuthFlow: 'USER_PASSWORD_AUTH', ClientId,
        AuthParameters: { USERNAME: CFG.email, PASSWORD: CFG.password }
      });
      if (j.ChallengeName) throw new Error(`Cognito challenge required: ${j.ChallengeName}`);
      const a = j.AuthenticationResult;
      return { idToken: a.IdToken, accessToken: a.AccessToken, exp: Date.now() + (a.ExpiresIn - 60) * 1000, claims: b64json(a.IdToken.split('.')[1]), clientId: ClientId };
    } catch (e) { lastErr = e; }
  }
  throw new Error('GrubCENTER login failed: ' + (lastErr ? lastErr.message : 'Unknown error'));
}

const ensureSession = async cached => (cached && cached.exp > Date.now() ? cached : login());

function findPartnerId(claims) {
  if (CFG.partnerId) return CFG.partnerId;
  for (const k in claims) if (/partner/i.test(k) && claims[k]) return String(claims[k]).split(',')[0];
  throw new Error('Could not find a partnerId in login token.');
}

// Retry policy for the reporting API:
//  - 429 (per-minute request cap): exponential backoff, 3 attempts.
//  - Network-level failures (ECONNRESET / socket hang up / DNS blip):
//    same backoff. Without this, a single dropped connection failed a whole
//    day, and with a 45-day x 4-report pull that turned a ~2-minute sync
//    into a 20+ minute retry crawl.
async function gt(method, base, p, query, body, session, retries = 3, timeoutMs = 45_000) {
  const url = base.replace(/\/$/, '') + '/' + p.replace(/^\//, '') + (query ? '?' + new URLSearchParams(query) : '');
  for (let attempt = 0; attempt < retries; attempt++) {
    let r, text;
    try {
      r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (CFG.tokenType === 'access' ? session.accessToken : session.idToken) },
        body: method === 'GET' ? undefined : JSON.stringify(body || {}),
        // A stalled connection would otherwise sit here until the function
        // itself is killed, holding the whole sync open. The retry loop
        // below treats the abort like any other network error.
        signal: AbortSignal.timeout(timeoutMs)
      });
      text = await r.text();
    } catch (err) {
      if (attempt < retries - 1) {
        await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
        continue;
      }
      const cause = err && err.cause ? (err.cause.code || err.cause.message) : '';
      throw new Error(`Grubtech network error ${url}: ${err.message}${cause ? ' (' + cause + ')' : ''}`);
    }
    let json; try { json = JSON.parse(text); } catch (_) { json = text; }
    if (r.ok) return json;
    if (r.status === 429 && attempt < retries - 1) {
      await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
      continue;
    }
    const e = new Error(`Grubtech ${r.status} ${url}: ${typeof json === 'string' ? json.slice(0, 200) : JSON.stringify(json).slice(0, 300)}`);
    e.status = r.status;
    throw e;
  }
  throw new Error(`Grubtech rate limit exceeded after ${retries} retries: ${url}`);
}

// A reply in a shape we do not know is a failure, not an empty day: as an
// empty cancellation report it cleared that day's stored cancellations.
const ROW_KEYS = ['rows', 'data', 'items', 'content', 'results', 'orders', 'records'];
function rowsOf(d) {
  if (Array.isArray(d)) return d;
  if (d == null || d === '') return [];
  const k = ROW_KEYS.find(k => Array.isArray(d[k]));
  if (k) return d[k];
  throw new Error(`GrubCENTER reply has no rows (keys: ${Object.keys(d).slice(0, 6).join(', ') || 'none'})`);
}
const bounds = (from, to) => ({ timezone: CFG.timezone, from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` });

// Fetch one single page of a day range from a specific base, with retries.
// opts { attempts, retries, timeoutMs }: the live view passes short ones so
// it answers inside its 30 s (8 Dec 2026: a slow GrubCENTER held 45 s
// requests × retries and Vercel killed /api/live at 30 s).
async function fetchOnePage(base, pathPart, pid, query, session, opts = {}) {
  const attempts = opts.attempts || 3;
  let lastErr;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const d = await gt('POST', base, `${pathPart.replace(/\/$/, '')}/${pid}`, query, {}, session, opts.retries || 3, opts.timeoutMs || 45_000);
      return rowsOf(d);
    } catch (e) { lastErr = e; if (attempt < attempts - 1) await new Promise(res => setTimeout(res, 1000 * (attempt + 1))); }
  }
  throw lastErr;
}

// Settle `promise` within `ms`, else reject with code DEADLINE. The work
// itself is not cancelled; callers simply ignore its late result.
function withDeadline(promise, ms, what) {
  let timer;
  const t = new Promise((_, rej) => { timer = setTimeout(() => { const e = new Error(`${what} took over ${Math.round(ms / 1000)} s`); e.code = 'DEADLINE'; rej(e); }, ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}
// Deadlines (mutable so tests can shorten them).
const LIMITS = {
  liveMs: 22_000, // /api/live runs for at most 30 s
  livePage: { attempts: 1, retries: 2, timeoutMs: 9_000 },
  liveStaleMs: 2 * 60_000, // a slow GrubCENTER may answer with data this old
  lineItemsMs: 48_000 // the GrubCENTER pull inside /api/sync-line-items (60 s; saving changed days to Neon takes a few seconds)
};

// Brands GrubCENTER sent that the official list leaves out (the test fixture
// aside), with their order counts, for Data Sources.
function droppedBrandsOf(orders, official) {
  if (!official) return [];
  const n = new Map();
  orders.forEach(o => {
    if (o.brand === 'TEST BRAND' || o.channel === 'Grubtech Test') return;
    if (o.brand && official.has(String(o.brand).toLowerCase().trim())) return;
    const b = o.brand || '(no brand)'; n.set(b, (n.get(b) || 0) + 1);
  });
  return [...n].map(([brand, orders]) => ({ brand, orders })).sort((a, b) => b.orders - a.orders);
}

// Dedupe key for paginated rows. Order-level reports (order-details, ops,
// cancellations) carry one row per order, so the order id is the natural
// key. Order-items rows are one row per LINE ITEM and share their parent
// orderId -- keying those by orderId would collapse a multi-item order into
// a single line -- so fall back to the full row payload, which only removes
// exact duplicates produced by overlapping page windows.
function pagedRowKey(pathPart, r) {
  const isLineItems = pathPart.replace(/\/$/, '') === CFG.orderItemsPath.replace(/\/$/, '');
  if (isLineItems) return 'json:' + JSON.stringify(r);
  const id = r.orderId || r.id || r.uniqueOrderId || r.externalId;
  return id ? 'id:' + String(id) : 'json:' + JSON.stringify(r);
}

// Keys for one page of rows. A line-item row has no id of its own, and the
// same dish ordered twice in one order comes back as two identical rows in
// the same page (6 Dec 2026: 6 such pairs in 923 lines). Numbering each
// repeat within the page keeps both, while a row a later page serves again
// (an overlapping window) still matches its first copy and is skipped.
function pageKeys(pathPart, rows) {
  const n = new Map();
  return rows.map(r => {
    const k = pagedRowKey(pathPart, r);
    if (!k.startsWith('json:')) return k;
    const i = (n.get(k) || 0) + 1; n.set(k, i);
    return k + '#' + i;
  });
}

// Fetch one single-day range, with offset pagination for busy days.
// If a base returns page 0 but some subsequent pages fail, we retry the
// failed pages up to 3 times before falling back to the next API base,
// so we never silently drop orders due to a transient page fetch failure.
//
// IMPORTANT: GrubCENTER returns FEWER rows than the requested `limit` even
// when more pages exist. Confirmed against the live API: a 303-order day
// asked for limit=200 returns 197 rows on page 0, with the remaining 106
// rows at offset=200. The old `rows.length < pageSize -> last page` check
// therefore stopped after page 0 on every busy day, which is exactly why
// the dashboard looked permanently stuck at 197 orders (Oct 24's first
// page) no matter how many times it synced. The only reliable end-of-data
// signal is an empty page, so page until one comes back.
//
// Rows are deduped by order id because the API applies `offset` before its
// own internal filtering, so consecutive page windows can overlap by a
// couple of rows (a blind concat would double-count them).
// Time a batch of days needs before the deadline, plus saving afterwards.
const DEADLINE_MARGIN_MS = 10 * 1000;

async function fetchPagedOneRange(pathPart, from, to, maxPages, session, pid) {
  let lastErr;
  for (const base of CFG.apiBases) {
    try {
      const all = [];
      const seen = new Set();
      let offset = 0;
      while (offset < maxPages * CFG.pageSize) {
        const rows = await fetchOnePage(base, pathPart, pid, { ...bounds(from, to), limit: CFG.pageSize, offset }, session);
        if (!rows.length) break;
        let added = 0;
        const keys = pageKeys(pathPart, rows);
        for (let i = 0; i < rows.length; i++) {
          const r = rows[i], key = keys[i];
          if (seen.has(key)) continue;
          seen.add(key);
          all.push(r);
          added++;
        }
        // A full page of already-seen rows means the server ignored `offset`
        // and re-served the same window -- stop instead of looping.
        if (!added) break;
        offset += CFG.pageSize;
      }
      return all;
    } catch (e) { lastErr = e; if (e.status && ![404, 405].includes(e.status)) throw e; }
  }
  throw lastErr;
}

// Query the range day-by-day and merge. A wide [from, to] range does
// paginate correctly now that the empty-page stop condition is used, but
// day-chunking is still deliberate: it isolates a transient failure to one
// day instead of losing a whole multi-week pull, keeps each day's page set
// small (busy days run ~300 rows), and matches how GrubCENTER's own
// dashboard reports daily totals.
// Note: on Vercel this means sync duration scales with the day count in
// [from, to] -- keep the window reasonable or it may hit the function's
// max execution duration.

// One retry before giving up on a day (kept short -- Vercel functions have
// a max execution duration, so this trades some reliability for staying
// within it, unlike server.js's more patient 3-attempt version). Returns
// null (not []) on failure so the caller can tell "failed" apart from
// "legitimately 0 orders that day" and report the gap instead of silently
// treating it as empty.
async function fetchDayWithRetry(pathPart, day, maxPages, session, pid) {
  try {
    return await fetchPagedOneRange(pathPart, day, day, maxPages, session, pid);
  } catch (e) {
    try {
      return await fetchPagedOneRange(pathPart, day, day, maxPages, session, pid);
    } catch (e2) {
      console.warn(`[sync] giving up on ${pathPart} ${day}: ${e2.message}`);
      return null;
    }
  }
}

// Item availability snapshot: every item and modifier with its current
// status, about 24,000 rows, because each modifier is listed once per item
// that uses it, so identical rows are real and must not end paging early.
// Large pages keep it to about 5 requests (~7 s). Stops on the first empty page.
async function fetchItemsSnapshot(session) {
  const pid = findPartnerId(session.claims);
  const day = today(), LIMIT = 5000, MAX_PAGES = 20;
  let lastErr;
  for (const base of CFG.apiBases) {
    try {
      const all = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const rows = await fetchOnePage(base, CFG.itemsPath, pid, { ...bounds(day, day), limit: LIMIT, offset: page * LIMIT }, session);
        if (!rows.length) return all;
        all.push(...rows);
      }
      throw new Error(`item snapshot exceeded ${MAX_PAGES * LIMIT} rows`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

async function fetchPaged(pathPart, from, to, maxPages, session, deadline) {
  const pid = findPartnerId(session.claims);
  // Newest first, so a pull cut short by its deadline still has today.
  const days = dayChunks(from, to).reverse();
  // Reduced from 3 to 2: each day already fans out multiple page requests.
  // 3 days of parallel page fetches reliably triggers GrubCENTER rate
  // limiting (429). 2 days keeps throughput high while staying under the
  // rate-limit threshold.
  const CONCURRENCY = 2;
  const all = [];
  const failedDays = [];
  for (let i = 0; i < days.length; i += CONCURRENCY) {
    const batch = days.slice(i, i + CONCURRENCY);
    // Out of time (Vercel stops the function at 60 s): the days not started
    // are failed days, so the stored rows stay and the next run pulls them.
    if (deadline && Date.now() + DEADLINE_MARGIN_MS > deadline) { failedDays.push(...days.slice(i)); all.cutShort = true; break; }
    const results = await Promise.all(batch.map(day =>
      fetchDayWithRetry(pathPart, day, maxPages, session, pid).then(rows => ({ day, rows }))
    ));
    results.forEach(({ day, rows }) => { if (rows === null) failedDays.push(day); else all.push(...rows); });
    if (i % 10 === 0 || i + CONCURRENCY >= days.length) {
      console.log(`[sync] ${pathPart}: ${Math.min(i + CONCURRENCY, days.length)}/${days.length} days, ${all.length} rows`);
    }
    if (i + CONCURRENCY < days.length) await new Promise(res => setTimeout(res, 500));
  }
  // Surface gaps to the caller (syncOnce logs them) instead of letting a
  // partial pull look like a complete one.
  all.failedDays = failedDays;
  if (failedDays.length) console.warn(`[sync] ${pathPart}: ${failedDays.length} day(s) could not be fetched: ${failedDays.join(', ')}`);
  return all;
}

// The business runs on Asia/Dubai time (UTC+4, no DST). .toISOString() is
// always UTC regardless of the runtime's own local time zone -- and on
// Vercel that runtime defaults to UTC, so this isn't just a theoretical
// 4-hour edge case, it's the normal case there. dubaiDateKey() computes the
// correct Dubai-local calendar date for any timestamp regardless of host TZ.
const today = () => dubaiDateKey(Date.now());
const daysAgo = n => dubaiDateKey(Date.now() - n * 864e5);
const REOPENED_RE = /\breopen(ed)?\b/i;

/** Fetch new GrubCENTER data and merge it into the persisted orders blob.
 * Mirrors server.js's syncGrubcenter(), but reads/writes the Blob store
 * instead of an in-memory STORE + local disk. Returns a short summary. */
// Orders, ops timings and cancellations only. Order line items are synced
// by syncLineItems() in their own function invocation (api/order-items.js),
// because one day of line items can take 20-40 s: inside this sync they
// pushed it past the 60 s limit and the killed run saved nothing, so new
// orders went unsaved for half an hour (production, 20 Nov 2026).
// Every caller (page loads, Sync Now, the nightly cron) runs this. Two runs
// at once each read the whole order list and wrote it back, so the later
// write dropped what the earlier one pulled. One run at a time across
// instances: a run that finds the lock held is skipped, not failed.
async function syncOnce(from, to, opts = {}) {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  try {
    return await withLock('grubcenter_sync', () => syncOnceInner(from, to, opts), { ttlMs: 180 * 1000, waitMs: 1000 });
  } catch (e) {
    // Only our own lock being held is a skip; a busy meta_json lock after the
    // orders were written is a real failure.
    if (/being updated by another request/.test(e.message) && (!e.lock || e.lock === 'grubcenter_sync')) return { skipped: true, reason: 'sync already running' };
    // Shown on Data Sources; a sync that threw used to leave no trace there.
    await patchMeta({ syncError: String(e.message || e).replace(/https?:\/\/\S+/g, '').slice(0, 160), syncErrorAt: Date.now() }).catch(() => {});
    throw e;
  }
}

async function syncOnceInner(from, to, opts = {}) {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  const meta = await readMeta();
  const session = await ensureSession(meta.session);
  const f = from || daysAgo(45), t = to || today();

  // Sequential, not parallel: each of these already fans out multiple
  // concurrent day-chunked requests internally (see fetchPaged), and
  // Promise.all-ing all four report types at once compounds that into
  // enough concurrent load to trigger rate-limiting/transient failures on
  // GrubCENTER's side -- the exact failure mode observed for order-items
  // above. Mirrors server.js's syncGrubcenter(), which fetches sequentially
  // for the same documented reason and has not hit this failure locally.
  // On Vercel every caller gets a deadline (functions stop at 60 s and a
  // killed sync saved nothing); the cron passes its own. None locally/Docker.
  const dl = opts.deadline || (process.env.VERCEL ? Date.now() + 45 * 1000 : null);
  const rawSales = await fetchPaged(CFG.ordersPath, f, t, 25, session, dl);
  const rawOps = await fetchPaged(CFG.opsPath, f, t, 20, session, dl).catch(() => []);
  let cancelFailed = false;
  const rawCancels = await fetchPaged(CFG.cancelPath, f, t, 10, session, dl).catch(() => { cancelFailed = true; return []; });
  const failedDays = {
    orders: rawSales.failedDays || [],
    ops: rawOps.failedDays || [],
    cancel: rawCancels.failedDays || []
  };

  const opsMap = new Map();
  rawOps.forEach(o => {
    if (o.orderId) opsMap.set(String(o.orderId), o);
    if (o.externalId) opsMap.set(String(o.externalId), o);
  });
  const cancelMap = new Map();
  rawCancels.forEach(c => {
    if (c.uniqueOrderId) cancelMap.set(String(c.uniqueOrderId), c);
    if (c.orderId) cancelMap.set(String(c.orderId), c);
  });

  // GrubCENTER's cancellation report also lists orders that were cancelled
  // and then REOPENED (reason "Order reopened") -- those are active again,
  // not cancelled, so they must not be flagged here even though they
  // appear in the report (confirmed against the live account: this was the
  // single largest source of undercounting vs GrubCENTER's own totals).
  const mergedLive = rawSales.map(s => {
    const oid = String(s.orderId || s.id || '');
    const ext = String(s.externalId || '');
    const op = opsMap.get(oid) || opsMap.get(ext) || {};
    const cl = cancelMap.get(oid) || cancelMap.get(ext) || {};
    const reopened = REOPENED_RE.test(cl.reason || '');
    return {
      ...s,
      acceptedAt: op.acceptedAt || s.acceptedAt,
      startedAt: op.startedAt || s.startedAt,
      preparedAt: op.preparedAt || s.preparedAt,
      sentToDispatcherAt: op.sentToDispatcherAt || s.sentToDispatcherAt || op.sentToDispatchAt,
      dispatchedAt: op.dispatchedAt || s.dispatchedAt,
      completedAt: op.completedAt || s.completedAt,
      cancelled: (cl.reason && !reopened) ? true : (s.cancelled || false),
      postCancelled: cl.postCancelled === 'Yes' || cl.postCancelled === true,
      reason: reopened ? (s.cancellationReason || s.reason || '') : (cl.reason || s.cancellationReason || s.reason || '')
    };
  });

  const normLive = N.normalizeOrders(mergedLive).map(o => ({ ...o, source: 'grubcenter' }));

  const official = await (async () => {
    const list = await readBlobOfficialBrands().catch(() => null);
    return list ? new Set(list.map(b => b.toLowerCase().trim())) : null;
  })();
  const filteredLive = official ? normLive.filter(o => o.brand && official.has(String(o.brand).toLowerCase().trim())) : normLive;
  const droppedBrands = droppedBrandsOf(normLive, official);

  const ordersMap = new Map((await readOrders()).map(o => [o.id, o]));
  // GrubCENTER's recurring sandbox fixture (brand "TEST BRAND" / channel
  // "Grubtech Test") is already excluded from new syncs by the official-
  // brands allowlist above, but rows ingested before that fix landed are
  // still sitting in the stored data -- purge them here too, on every
  // sync, so they self-clean instead of lingering forever. No-op once
  // they're gone.
  for (const [id, o] of ordersMap) {
    if (o.brand === 'TEST BRAND' || o.channel === 'Grubtech Test') ordersMap.delete(id);
  }
  let newCount = 0;
  const cancelGap = new Set(failedDays.cancel);
  const cancelKnown = o => !cancelFailed && !cancelGap.has(dubaiDateKey(o.receivedAt));
  filteredLive.forEach(o => {
    if (!ordersMap.has(o.id)) newCount++;
    ordersMap.set(o.id, N.keepTimes(ordersMap.get(o.id), N.keepCancellation(ordersMap.get(o.id), o, cancelKnown)));
  });
  ordersMap.forEach(o => {
    const op = opsMap.get(o.id);
    // Times are epoch ms like normalizeOrders gives; the ops report sends text,
    // which used to be stored as is (prep time NaN, never corrected). A text
    // time stored that way is converted on the next sync.
    for (const [k, from] of [['acceptedAt', 'acceptedAt'], ['startedAt', 'startedAt'], ['preparedAt', 'preparedAt'], ['dispatchedAt', 'dispatchedAt'], ['deliveredAt', 'completedAt']]) {
      if (typeof o[k] === 'string') o[k] = N.toDate(o[k]);
      if (!o[k] && op && op[from]) o[k] = N.toDate(op[from]);
    }
    const cl = cancelMap.get(o.id);
    if (cl && !REOPENED_RE.test(cl.reason || '')) {
      o.cancelled = true;
      o.reason = cl.reason || o.reason;
      o.postCancelled = cl.postCancelled === 'Yes' || cl.postCancelled === true;
    }
  });

  const ordersArray = [...ordersMap.values()];
  await writeOrders(ordersArray);

  // A pull where EVERY requested day failed is a broken pull, not a
  // legitimately empty range -- don't mark the cache fresh, so the next
  // request retries immediately instead of waiting 10 minutes. An empty pull
  // whose days all succeeded (e.g. "today" just after midnight) is a real
  // result and must advance lastSync, otherwise the Sync Now button can
  // never detect completion.
  const rangeDays = dayChunks(f, t).length;
  const allDaysFailed = rawSales.length === 0 && (rawSales.failedDays || []).length === rangeDays;
  if (allDaysFailed) console.warn(`[sync] order-details failed for every day in ${f}..${t}; leaving lastSync untouched so the next request retries`);
  // Today missing means new orders are missing: keep the cache stale so the
  // next page load retries, instead of showing green for 10 minutes.
  const todayFailed = failedDays.orders.includes(today());


  await patchMeta({
    lastSync: allDaysFailed || todayFailed ? (meta.lastSync || 0) : Date.now(),
    failedDays: Object.values(failedDays).some(d => d.length) ? failedDays : null,
    syncError: null,
    session,
    liveOpsCount: rawOps.length,
    liveCancelCount: rawCancels.length,
    droppedBrands
  });

  return {
    ok: true,
    total: ordersArray.length,
    newCount,
    opsCount: rawOps.length,
    cancelCount: rawCancels.length,
    cutShort: !!(rawSales.cutShort || rawOps.cutShort || rawCancels.cutShort),
    failedDays
  };
}

// Order line items, one day per call, in its own function invocation
// (api/order-items.js, the cron). Until yesterday's lines have been pulled
// whole after midnight (liClosedThrough), the day is yesterday, so orders
// placed after the evening's last sync get their lines; otherwise today.
// A day GrubCENTER does not return keeps its stored lines. State lives in
// li_meta.json, apart from meta.json, so this and syncOnce never overwrite
// each other's fields.
const LI_META_KEY = 'li_meta.json';
const readLiMeta = () => readBlobJson(LI_META_KEY, { lastSync: 0, liClosedThrough: null });
// A pulled day counts as whole (liClosedThrough) only once the kitchen has
// closed: from 02:00 Dubai for yesterday (opening hours 11:00-02:00). The
// first pull after midnight missed orders still being prepared (3 Motor
// City orders after 23:30 on 7 Dec 2026), and the day was never re-pulled
// except by the nightly cron.
const LI_CLOSE_HOUR = 2;
function closesDay(day, todayKey, yesterdayKey, nowMs = Date.now()) {
  if (day >= todayKey) return false;
  if (day < yesterdayKey) return true;
  return new Date(nowMs + DUBAI_OFFSET_MS).getUTCHours() >= LI_CLOSE_HOUR;
}
// One line-item pull at a time across instances. The run reads and rewrites
// li_meta and the stored lines, so two overlapping runs could restore an older
// copy of a day. A run that finds the lock held is skipped, not failed.
// An empty pull for a day that already has stored lines is not a pull: the day
// would be closed and never fetched again, so the stored lines are kept.
const emptyPullKeepsLines = (fresh, existing, day) => !fresh.length && existing.some(x => dubaiDateKey(x.at) === day);

// Which day a line-item run pulls, and whether it may move liClosedThrough.
// Days after the last closed one are pulled oldest first, so a day missed in
// an outage is filled in before newer ones (it used to stay empty for good).
// Gaps older than LI_GAP_DAYS are given up (backfill-order-items.js fills them).
const LI_GAP_DAYS = 7;
const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function lineItemPlan(closed, todayKey, yesterday) {
  const floor = shiftDay(todayKey, -LI_GAP_DAYS);
  const from = closed && closed >= shiftDay(floor, -1) ? closed : (closed ? shiftDay(floor, -1) : null);
  const next = from ? shiftDay(from, 1) : yesterday;
  return { day: next <= yesterday ? next : todayKey, closedFrom: from, skipped: closed && from !== closed ? [shiftDay(closed, 1), shiftDay(floor, -1)] : null };
}

async function syncLineItems(opts = {}) {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  try {
    return await withLock('li_sync', () => syncLineItemsInner(opts), { ttlMs: 120 * 1000, waitMs: 1000 });
  } catch (e) {
    if (/being updated by another request/.test(e.message) && (!e.lock || e.lock === 'li_sync')) return { skipped: true, reason: 'line items already running' };
    throw e;
  }
}

async function syncLineItemsInner(opts = {}) {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  const li = await readLiMeta();
  const todayKey = today(), yesterday = daysAgo(1);
  const plan = lineItemPlan(li.liClosedThrough || null, todayKey, yesterday);
  const day = opts.day || plan.day;
  // Claim the run first: other instances skip it for 10 minutes, and a run
  // that dies is not retried on every page load.
  await writeBlobJson(LI_META_KEY, { ...li, lastAttempt: Date.now() });
  // The pull alone took 20-40 s and sometimes over 60 s, and Vercel killed
  // the run with nothing recorded (7 runs on 7 Dec 2026). Stop it in time,
  // keep the stored lines and say why on Data Sources (li_meta lastError).
  let raw;
  try {
    raw = await withDeadline((async () => {
      const session = await ensureSession((await readMeta()).session);
      return fetchPaged(CFG.orderItemsPath, day, day, 25, session);
    })(), LIMITS.lineItemsMs, `GrubCENTER line items for ${day}`);
  } catch (e) {
    const error = `${String(e.message || e).slice(0, 160)}; stored lines kept, retrying in 10 min`;
    await writeBlobJson(LI_META_KEY, { ...li, lastAttempt: Date.now(), lastError: error });
    return { ok: false, day, error };
  }
  if ((raw.failedDays || []).includes(day)) {
    await writeBlobJson(LI_META_KEY, { ...li, lastAttempt: Date.now(), lastError: `GrubCENTER did not return ${day}` });
    return { ok: false, day, error: `GrubCENTER did not return ${day}; stored lines kept` };
  }
  const hasValidDate = x => !dubaiDateKey(x.at).includes('NaN');
  // GrubCENTER's sandbox fixture is left out here too, as in syncOnce.
  const fresh = N.normalizeOrderItems(raw).filter(x => hasValidDate(x) && dubaiDateKey(x.at) === day && x.brand !== 'TEST BRAND' && x.channel !== 'Grubtech Test');
  const existing = await readOrderItems();
  if (emptyPullKeepsLines(fresh, existing, day)) {
    const error = `GrubCENTER returned no lines for ${day}`;
    await writeBlobJson(LI_META_KEY, { ...li, lastAttempt: Date.now(), lastError: `${error}; stored lines kept` });
    return { ok: false, day, error: `${error}; stored lines kept` };
  }
  const next = existing.filter(x => hasValidDate(x) && dubaiDateKey(x.at) !== day).concat(fresh);
  await writeOrderItems(next);
  // The mark moves one day at a time, so a day the cron's "yesterday" pull
  // jumps over is still pulled later.
  const closed = closesDay(day, todayKey, yesterday) && (!plan.closedFrom ? day === yesterday : day === shiftDay(plan.closedFrom, 1)) ? day : (plan.closedFrom || li.liClosedThrough);
  const gapNote = plan.skipped ? `line items ${plan.skipped[0]} to ${plan.skipped[1]} not pulled (over ${LI_GAP_DAYS} days old); run scripts/backfill-order-items.js` : null;
  await writeBlobJson(LI_META_KEY, { lastSync: Date.now(), lastAttempt: Date.now(), lastDay: day, lines: fresh.length, liClosedThrough: closed || null, lastError: null, gap: gapNote });
  return { ok: true, day, lines: fresh.length, total: next.length };
}

// 86 items, run in its OWN function invocation (see api/availability.js),
// not inside syncOnce: the snapshot takes 7-15 s and order line items alone
// can take 20+ s, so together they pushed syncOnce past Vercel's 60 s limit
// and the sync was killed before saving lastSync (seen in production logs
// on 2026-11-15). Rebuilds the log from the seed export (re-normalized,
// which drops its "Available" rows), every snapshot event kept by earlier
// runs, and the items currently Unavailable. Skipped when the snapshot
// fetch fails or comes back empty, so a bad pull never wipes the log.
const ITEMS_META_KEY = 'items_meta.json';
const readItemsMeta = () => readBlobJson(ITEMS_META_KEY, { lastSync: 0 });
async function syncItems() {
  if (!configured()) return { skipped: true, reason: 'not configured' };
  const meta = await readMeta();
  const session = await ensureSession(meta.session);
  const fetchedAt = Date.now();
  const raw = await fetchItemsSnapshot(session);
  if (!raw.length) return { ok: false, reason: 'empty snapshot' };
  const now = N.snapshotToItemEvents(raw);
  // Read, merge and write under one lock: another instance's snapshot must not be dropped.
  const items = await withLock('items_sync', async () => {
    const kept = (await readItems()).filter(x => x && x.source === N.SNAPSHOT_SOURCE);
    const merged = N.mergeItemEvents(N.normalizeItems(SEED_ITEMS), kept, now);
    await writeItems(merged);
    // `current`: the events for items Unavailable in this snapshot, i.e. what is
    // switched off right now ("Currently 86'd" on the Items page). Inside the
    // lock, so an older snapshot's list never lands after a newer one.
    // The snapshot is fetched outside the lock, so another instance may have
    // saved a newer one meanwhile: then its list stays (events still merge).
    if (((await readItemsMeta()).lastSync || 0) > fetchedAt) return merged;
    await writeBlobJson(ITEMS_META_KEY, { lastSync: Date.now(), rows: raw.length, events: merged.length, current: [...new Set(now.map(N.itemEventKey))] });
    return merged;
  }, { ttlMs: 120 * 1000, waitMs: 1000 });
  return { ok: true, rows: raw.length, events: items.length };
}

// Optional brand allow-list, same convention as server.js's data/official_foodhive_brands.json,
// seeded into the Blob store once (see scripts/seed-blob.js) rather than read off local disk.
const readBlobOfficialBrands = () => readBlobJson('official_foodhive_brands.json', null);

// ---------- Live view (polled every 10 s by the dashboard) ----------
// Pulls only TODAY's orders and cancellations straight from GrubCENTER and
// returns them without writing to the Blob store, so a 10-second poll costs
// two small API calls and no storage writes. Results are shared for
// LIVE_TTL_MS across every viewer on a warm instance, and concurrent calls
// share one in-flight request, so more open tabs do not mean more
// GrubCENTER traffic. Prep timings, line items and older days still come
// from the regular sync.
const LIVE_TTL_MS = 10000;
const live = { at: 0, data: null, promise: null, session: null, official: null, officialAt: 0 };

// meta.json read-modify-write under one lock: the sync, the live view and
// /api/status all write it, and a session save must not undo a newer lastSync.
function patchMeta(fields) {
  return withLock('meta_json', async () => writeMeta({ ...(await readMeta()), ...fields }), { ttlMs: 30 * 1000, waitMs: 10 * 1000 });
}

async function liveSession() {
  if (live.session && live.session.exp > Date.now()) return live.session;
  const meta = await readMeta();
  const s = await ensureSession(meta.session);
  // Persist a freshly logged-in session so neither the next cold instance
  // nor the sync has to log in again.
  if (s !== meta.session) await patchMeta({ session: s }).catch(() => {});
  return (live.session = s);
}

async function liveOfficialBrands() {
  if (live.officialAt && Date.now() - live.officialAt < 10 * 60 * 1000) return live.official;
  const list = await readBlobOfficialBrands().catch(() => null);
  live.official = list ? new Set(list.map(b => b.toLowerCase().trim())) : null;
  live.officialAt = Date.now();
  return live.official;
}

// One day's rows in as few requests as possible. GrubCENTER returns a
// little under `limit` rows even when more exist, so a page that comes back
// close to full means "keep going"; a normal day (under ~400 rows) is then
// a single request instead of the sync's page-until-empty two.
async function liveFetchDay(pathPart, day, session, pid) {
  const LIMIT = 500, all = [], seen = new Set();
  for (let offset = 0; offset < 5 * LIMIT; offset += LIMIT) {
    const rows = await fetchOnePage(CFG.apiBases[0], pathPart, pid, { ...bounds(day, day), limit: LIMIT, offset }, session, LIMITS.livePage);
    let added = 0;
    const keys = pageKeys(pathPart, rows);
    rows.forEach((r, i) => { const k = keys[i]; if (!seen.has(k)) { seen.add(k); all.push(r); added++; } });
    if (rows.length < LIMIT * 0.8 || !added) break;
  }
  return all;
}

async function liveToday() {
  if (live.data && Date.now() - live.at < LIVE_TTL_MS) return live.data;
  if (live.promise) return live.promise;
  live.promise = withDeadline((async () => {
    const session = await liveSession();
    const pid = findPartnerId(session.claims);
    const day = today();
    const [rawSales, rawCancels] = await Promise.all([
      liveFetchDay(CFG.ordersPath, day, session, pid),
      liveFetchDay(CFG.cancelPath, day, session, pid).catch(() => null)
    ]);
    const data = { day, at: Date.now(), orders: liveNormalize(rawSales, rawCancels, await liveOfficialBrands()) };
    if (!rawCancels) data.cancelPartial = true;
    live.data = data; live.at = data.at;
    return data;
  })(), LIMITS.liveMs, 'GrubCENTER live orders')
    // A slow GrubCENTER: the last live data if recent (the client keeps its
    // list either way), else the error, answered inside the 30 s limit.
    .catch(e => { if (live.data && Date.now() - live.at < LIMITS.liveStaleMs) return Object.assign({}, live.data, { stale: true }); throw e; })
    .finally(() => { live.promise = null; });
  return live.promise;
}

// Same cancellation, reopen, official-brand and test-fixture rules as
// syncOnce, applied to one day's rows.
// rawCancels null = the cancellation report failed: every order then carries
// null cancellation fields, which the client's merge leaves alone, instead of
// "not cancelled", which un-cancelled today's cancellations while GrubCENTER
// was slow.
function liveNormalize(rawSales, rawCancels, official) {
  const cancelMap = new Map();
  (rawCancels || []).forEach(c => {
    if (c.uniqueOrderId) cancelMap.set(String(c.uniqueOrderId), c);
    if (c.orderId) cancelMap.set(String(c.orderId), c);
  });
  const merged = rawSales.map(s => {
    const cl = cancelMap.get(String(s.orderId || s.id || '')) || cancelMap.get(String(s.externalId || '')) || {};
    const reopened = REOPENED_RE.test(cl.reason || '');
    return {
      ...s,
      cancelled: (cl.reason && !reopened) ? true : (s.cancelled || false),
      postCancelled: cl.postCancelled === 'Yes' || cl.postCancelled === true,
      reason: reopened ? (s.cancellationReason || s.reason || '') : (cl.reason || s.cancellationReason || s.reason || '')
    };
  });
  const out = N.normalizeOrders(merged).map(o => ({ ...o, source: 'grubcenter' })).filter(o =>
    o.brand !== 'TEST BRAND' && o.channel !== 'Grubtech Test' &&
    (!official || (o.brand && official.has(String(o.brand).toLowerCase().trim()))));
  if (!rawCancels) out.forEach(o => { o.cancelled = null; o.reason = null; o.postCancelled = null; });
  return out;
}

module.exports = { rowsOf, lineItemPlan, patchMeta, emptyPullKeepsLines, CFG, LIMITS, pageKeys, droppedBrandsOf, withDeadline, fetchOnePage, closesDay, configured, ensureSession, findPartnerId, fetchPaged, syncOnce, syncLineItems, readLiMeta, syncItems, readItemsMeta, liveToday, liveNormalize, readOrders, writeOrders, readItems, readOrderItems, writeOrderItems, readMeta, dubaiDateKey };
