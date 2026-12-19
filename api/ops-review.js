const { readBodyOr400 } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readOpsReview, writeOpsReview, withLock } = require("./_lib/store");
const FHOpsReview = require('../public/ops-review.js');
const { refuseMethod } = require('./_lib/method.js');

// Weekly Ops Metrics: GET returns the saved targets, remarks and notes;
// POST applies one change. Figures are computed in the browser. See
// public/ops-review.js.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // Weekly Ops Metrics is a report page, behind the dashboard PIN.
  if (!(await guardPages(req, res, ENDPOINT_PAGES['ops-review']))) return;
  try {
    if (req.method === 'GET') {
      res.status(200).json((await readOpsReview()) || FHOpsReview.empty());
      return;
    }
    if (refuseMethod(req, res, 'POST', 'GET, POST')) return;
    const body = await readBodyOr400(req, res);
    if (body === undefined) return;
    const err = FHOpsReview.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const doc = await withLock("ops_review", async () => { const d = FHOpsReview.merge(await readOpsReview(), body); await writeOpsReview(d); return d; });
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'ops-review') });
  }
};
