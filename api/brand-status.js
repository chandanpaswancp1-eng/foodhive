const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readBrandStatus, writeBrandStatus } = require('./_lib/store');
const FHBrandStatus = require('../public/brand-status.js');

// Brand live status per aggregator. GET returns the saved captures (open, the
// Brand Status page reads it). POST saves one channel's capture from the portal
// bookmarklet or the paste box, replacing that channel's rows; it needs the
// dashboard PIN, like the other writes. See public/brand-status.js.
async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      res.status(200).json((await readBrandStatus()) || FHBrandStatus.empty());
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      res.status(405).json({ ok: false, error: 'Method not allowed' });
      return;
    }
    if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
    let body;
    try { body = await readJsonBody(req); } catch (_) {
      res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
      return;
    }
    const err = FHBrandStatus.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const doc = FHBrandStatus.merge(await readBrandStatus(), body);
    await writeBrandStatus(doc);
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
