const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readCompetitors, writeCompetitors } = require('./_lib/store');
const FHCompetitors = require('../public/competitors.js');

// Competitor menus. GET returns the saved document. POST either saves one
// competitor's capture (replacing its items) or records the user's decision on
// a suggested match: { confirm: { competitor, item, ours | null } }.
// See public/competitors.js.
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
      res.status(200).json((await readCompetitors()) || FHCompetitors.empty());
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
    let doc;
    if (body && body.confirm) {
      const c = body.confirm;
      if (!c || typeof c.competitor !== 'string' || typeof c.item !== 'string' || !(c.ours === null || typeof c.ours === 'string')) {
        res.status(400).json({ ok: false, error: 'confirm needs competitor, item and ours (or null)' });
        return;
      }
      doc = FHCompetitors.confirm(await readCompetitors(), c.competitor, c.item, c.ours);
    } else {
      const err = FHCompetitors.validate(body);
      if (err) { res.status(400).json({ ok: false, error: err }); return; }
      try { doc = FHCompetitors.merge(await readCompetitors(), body); } catch (e) { res.status(400).json({ ok: false, error: e.message }); return; }
    }
    await writeCompetitors(doc);
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};
