const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readOpsReview, writeOpsReview } = require('./_lib/store');
const FHOpsReview = require('../public/ops-review.js');

// Weekly Ops Metrics: GET returns the saved targets, remarks and notes;
// POST applies one change. Figures are computed in the browser. See
// public/ops-review.js.
async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  // Weekly Ops Metrics is a report page, behind the dashboard PIN.
  if (!(await guardPages(req, res, ENDPOINT_PAGES['ops-review']))) return;
  try {
    if (req.method === 'GET') {
      res.status(200).json((await readOpsReview()) || FHOpsReview.empty());
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      res.status(405).json({ ok: false, error: 'Method not allowed' });
      return;
    }
    let body;
    try { body = await readJsonBody(req); } catch (_) {
      res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
      return;
    }
    const err = FHOpsReview.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const doc = FHOpsReview.merge(await readOpsReview(), body);
    await writeOpsReview(doc);
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
