const { guardRead } = require('./_lib/team-guard.js');
const { timed } = require('./_lib/timing.js');
const { waitUntil } = require('@vercel/functions');
const { configured, readItems, syncItems, readItemsMeta } = require('./_lib/grubcenter');
const { readUpItems, storeStatus, readBlobJson } = require('./_lib/store');

const ITEMS_SYNC_INTERVAL_MS = 10 * 60 * 1000;
// Only one refresh per warm instance at a time.
let running = null;

// Serves the stored 86 log. When it is more than 10 minutes old, refreshes
// it in the background from GrubCENTER's item-availability snapshot. This
// runs in this function's own invocation, not inside syncOnce, so the
// orders sync keeps its full 60 s (see syncItems in _lib/grubcenter.js).
module.exports = async (req, res) => {
  // Signed in (the owner PIN, a person's token) or CRON_SECRET for the Neon copy job.
  if (!(await guardRead(req, res))) return;
  // Motor City 86 log from GrubCENTER, plus Jaddaf items switched off in
  // Atlas (from catalogue captures, see api/up-import.js).
  const [gcItems, meta, upItems, upMeta] = await Promise.all([timed('availability: readItems', readItems()), timed('availability: readItemsMeta', readItemsMeta()), timed('availability: readUpItems', readUpItems()).catch(() => []), timed('availability: readBlobJson', readBlobJson('up_meta.json', null)).catch(() => null)]);
  const items = (gcItems || []).concat(upItems || []);
  // No refresh while the database is unreachable: it could not be saved.
  if (configured() && storeStatus().ok && !running && Date.now() - (meta.lastSync || 0) > ITEMS_SYNC_INTERVAL_MS) {
    running = syncItems().catch(e => console.warn('[items] sync failed:', e.message)).finally(() => { running = null; });
    waitUntil(running);
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // What is switched off now: Motor City's last snapshot (keys of its events)
  // and the day of Jaddaf's last Atlas catalogue capture.
  res.status(200).json({ items, lastSync: meta.lastSync || 0, current: { keys: meta.current || null, at: meta.lastSync || 0, atlasAt: (upMeta && upMeta.catalogAt) || 0, atlasOff: (upMeta && upMeta.catalogOff) || null } });
};
