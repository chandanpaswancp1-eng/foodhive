const { guardRead } = require('./_lib/team-guard.js');
const { waitUntil } = require('@vercel/functions');
const { configured, syncOnce, readMeta, dubaiDateKey } = require('./_lib/grubcenter');
const { readAllOrders, readUpMeta, readUpConn, storeStatus, readDoc, writeDoc, withLock } = require('./_lib/store');
const gmail = require('./_lib/gmail');
const { mailSyncForRefresh } = require('./_lib/mail-sync');
const { syncAtlasOnce, connectionState } = require('./_lib/atlas-sync');
const upIo = require('./_lib/up-blob-io');
const { foldOnce } = require('./_lib/up-webhooks');
const { timed } = require('./_lib/timing.js');

const SYNC_INTERVAL_MS = 10 * 60 * 1000;
// The bank & aggregator report email is built every 4 hours; look for a new one
// at most every 30 minutes per instance (a repeat of the same message is skipped).
const MAIL_EVERY_MS = 30 * 60 * 1000;
let mailAt = 0;

module.exports = async (req, res) => {
  // Signed in (the owner PIN, a person's token) or CRON_SECRET for the Neon copy job.
  if (!(await guardRead(req, res))) return;
  const url = new URL(req.url, 'http://x');
  const from = url.searchParams.get('from'), to = url.searchParams.get('to');

  // GrubCENTER (Motor City) + UrbanPiper (Jaddaf) orders, each tagged with `source`.
  const [ordersArray, meta, upMeta, upConn, whPending] = await Promise.all([timed('orders: readAllOrders', readAllOrders()), timed('orders: readMeta', readMeta()), timed('orders: readUpMeta', readUpMeta()).catch(() => ({})), timed('orders: readUpConn', readUpConn()).catch(() => null), upIo.readWhPending().catch(() => ({ at: 0 }))]);
  let filtered = ordersArray;
  if (from || to) {
    filtered = ordersArray.filter(o => {
      if (!o.receivedAt) return false;
      const d = dubaiDateKey(o.receivedAt);
      return (!from || d >= from) && (!to || d <= to);
    });
  }

  // Cache is stale: kick off a sync in the background without delaying this
  // response. When the client didn't ask for a specific range (the common
  // case -- the initial page load fetches with no from/to), default this
  // background refresh to today + yesterday. A 45-day resync takes minutes
  // and a 7-day one still ran ~3+ minutes locally, so the old wider defaults
  // routinely blew past this function's execution limit and the sync never
  // completed at all. Settled older orders rarely change -- the daily cron
  // (api/sync-cron.js) and the explicit "Sync Now" button cover the rest.
  //
  // Order line items are not synced here: they run in api/order-items.js,
  // in their own invocation, so a slow item pull can never stop new orders
  // being saved (it did on 20 Nov 2026: syncs timed out at 60 s).
  // While the database is unreachable the response is a saved copy and a
  // sync could not be saved, so none is started (storeStatus in _lib/store).
  const dbOk = storeStatus().ok;
  const stale = dbOk && configured() && Date.now() - (meta.lastSync || 0) > SYNC_INTERVAL_MS;
  if (stale) {
    const today = dubaiDateKey(Date.now());
    const bgTo = to && to <= today ? to : today;
    const earliest = dubaiDateKey(Date.now() - 2 * 864e5);
    // Honour a short explicit range (a specific day the client opened), but
    // never fan out to a wide selection.
    const bgFrom = from && from >= earliest && from <= bgTo ? from : dubaiDateKey(Date.now() - 864e5);
    // Orders only; line items sync in api/order-items.js (own invocation).
    waitUntil(syncOnce(bgFrom, bgTo).catch(() => {}));
  }
  if (dbOk && Date.now() - mailAt > MAIL_EVERY_MS) {
    mailAt = Date.now();
    waitUntil(mailSyncForRefresh({ io: { readDoc, writeDoc, withLock }, source: gmail.latestReport, configured: gmail.configured, notices: gmail.talabatMail }).catch(() => {}));
  }
  // Jaddaf (Atlas) on the same 10-minute rhythm while a connection is live.
  // Orders only; the catalogue is refreshed by Sync Now and the cron.
  const upStale = dbOk && connectionState(upConn).connected && Date.now() - ((upMeta && upMeta.lastCaptureAt) || 0) > SYNC_INTERVAL_MS;
  // Webhook deliveries are folded as they arrive (api/up-webhook.js); this
  // catches any fold that did not run. Then the Atlas sync, if due.
  const whDue = dbOk && whPending && whPending.at > ((upMeta && upMeta.lastFoldAt) || 0);
  if (whDue || upStale) waitUntil((async () => {
    if (whDue) await foldOnce(upIo);
    if (upStale) await syncAtlasOnce(upIo, { catalog: false }).catch(() => {});
  })());

  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.status(200).json({
    count: filtered.length,
    totalInStore: ordersArray.length,
    orders: filtered,
    opsCount: meta.liveOpsCount || 0,
    cancelCount: meta.liveCancelCount || 0,
    lastSync: meta.lastSync,
    // The response still carries the pre-sync cache; the client uses this
    // flag to poll /api/status and re-fetch automatically once the
    // background sync finishes, instead of requiring a second manual reload.
    stale,
    // false while serving a saved copy because the database is unreachable
    dbOk
  });
};
