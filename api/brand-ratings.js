const { readJsonBody } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages, guardRead } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readBrandRatings, writeBrandRatings, withLock } = require("./_lib/store");
const FHRatings = require('../public/ratings.js');
const { refuseMethod } = require('./_lib/method.js');

// Aggregator store ratings per brand. GET returns the saved document; POST
// saves one channel's capture (from the portal bookmarklet or manual entry),
// replacing that channel's previous rows. See public/ratings.js.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      // Signed-in reads only, like the rest of the dashboard (user, 25 Dec 2026).
      if (!(await guardRead(req, res))) return;
      res.status(200).json((await readBrandRatings()) || FHRatings.empty());
      return;
    }
    if (refuseMethod(req, res, 'POST', 'GET, POST')) return;
    if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
    let body;
    try { body = await readJsonBody(req); } catch (_) {
      res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
      return;
    }
    const err = FHRatings.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const doc = await withLock("brand_ratings", async () => { const d = FHRatings.merge(await readBrandRatings(), body); await writeBrandRatings(d); return d; });
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'brand-ratings') });
  }
};
