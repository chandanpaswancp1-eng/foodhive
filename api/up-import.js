const { readJsonBody } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const blobIo = require('./_lib/up-blob-io');
const FHAtlas = require('../public/atlas.js');
const { refuseMethod } = require('./_lib/method.js');

// Saves a capture from the Atlas bookmarklet (public/atlas-capture.js) for
// the Jaddaf kitchen. Atlas has no read API and no webhook is registered, so
// this is how UrbanPiper orders and the catalogue reach the dashboard.
//   kind 'orders'  -> up_orders.json, up_order_items.json (upsert by id)
//   kind 'catalog' -> up_catalog.json, plus 86 events in up_items.json

// Storage-agnostic so server.js (data/ files) can reuse it with its own io.
async function importCapture(body, io) {
  const err = FHAtlas.validate(body);
  if (err) return { status: 400, json: { ok: false, error: err } };
  const meta = (await io.readMeta()) || {};
  const now = Date.now();
  if (body.kind === 'orders') {
    // Same lock as the webhook fold and the Atlas sync.
    const locked = io.withLock || (fn => fn());
    return locked(async () => {
      const [orders, lines] = await Promise.all([io.readOrders(), io.readOrderItems()]);
      const r = FHAtlas.mergeOrders(orders, lines, body);
      // Lines first: if the request is cut off between the two saves, lines with
      // no order are ignored (and dropped by the next merge), whereas orders
      // saved without their lines stayed so until the next paste.
      await io.writeOrderItems(r.lines);
      await io.writeOrders(r.orders);
      const fresh = (await io.readMeta()) || {};
      await io.writeMeta({ ...fresh, lastCaptureAt: now, capturedRange: [body.from || null, body.to || null], orderCount: r.orders.length, purgedPreLive: (fresh.purgedPreLive || 0) + (r.purgedPreLive || 0) });
      return { status: 200, json: { ok: true, kind: 'orders', added: r.added, updated: r.updated, skippedTests: r.tests, total: r.orders.length } };
    });
  }
  const items = FHAtlas.normalizeCatalog(body);
  const capturedAt = body.capturedAt || now;
  // Under the same lock as fold and the Atlas sync: both read-modify-write the
  // meta, and two catalogue writers would drop each other's 86 events.
  await (io.withLock || (fn => fn()))(async () => {
    const events = FHAtlas.catalogEvents(await io.readItems(), items, capturedAt, ((await io.readMeta()) || meta).catalogOff);
    await Promise.all([io.writeCatalog({ capturedAt, receivedAt: now, items }), io.writeItems(events)]);
    await io.writeMeta({ ...((await io.readMeta()) || meta), catalogAt: capturedAt, catalogItems: items.length, catalogOff: FHAtlas.offKeys(items) });
  });
  return { status: 200, json: { ok: true, kind: 'catalog', items: items.length, disabled: items.filter(i => !i.enabled).length } };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  if (refuseMethod(req, res, 'POST')) return;
  if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
  let body;
  try { body = await readJsonBody(req); } catch (_) {
    res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
    return;
  }
  try {
    const r = await importCapture(body, blobIo);
    res.status(r.status).json(r.json);
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'up-import') });
  }
};
module.exports.importCapture = importCapture;
