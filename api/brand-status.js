const { readBodyOr400 } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages, guardRead } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readBrandStatus, writeBrandStatus, withLock } = require("./_lib/store");
const FHBrandStatus = require('../public/brand-status.js');
const { refuseMethod } = require('./_lib/method.js');

// Brand live status per aggregator. GET returns the saved captures (open, the
// Brand Status page reads it). POST saves one channel's capture from the portal
// bookmarklet or the paste box, replacing that channel's rows; it needs the
// dashboard PIN, like the other writes. See public/brand-status.js.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      // Signed-in reads only, like the rest of the dashboard (user, 25 Dec 2026).
      if (!(await guardRead(req, res))) return;
      res.status(200).json((await readBrandStatus()) || FHBrandStatus.empty());
      return;
    }
    if (refuseMethod(req, res, 'POST', 'GET, POST')) return;
    if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
    const body = await readBodyOr400(req, res);
    if (body === undefined) return;
    const err = FHBrandStatus.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const doc = await withLock("brand_status", async () => { const d = FHBrandStatus.merge(await readBrandStatus(), body); await writeBrandStatus(d); return d; });
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'brand-status') });
  }
};
