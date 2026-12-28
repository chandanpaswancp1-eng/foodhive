const { readBodyOr400 } = require('./_lib/body.js');
const { serverError, publicError } = require('./_lib/errors.js');
const { guardPages, guardRead } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readCompetitors, writeCompetitors, withLock } = require("./_lib/store");
// Read, change and write under one lock: two saves must not drop each other.
const saveCompetitors = change => withLock("competitors", async () => { const d = change(await readCompetitors()); await writeCompetitors(d); return d; });
const FHCompetitors = require('../public/competitors.js');
const { refuseMethod } = require('./_lib/method.js');

// Competitor menus. GET returns the saved document. POST either saves one
// competitor's capture (replacing its items) or records the user's decision on
// a suggested match: { confirm: { competitor, item, ours | null } }.
// See public/competitors.js.

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      // Signed-in reads only, like the rest of the dashboard (user, 25 Dec 2026).
      if (!(await guardRead(req, res))) return;
      res.status(200).json((await readCompetitors()) || FHCompetitors.empty());
      return;
    }
    if (refuseMethod(req, res, 'POST', 'GET, POST')) return;
    if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
    const body = await readBodyOr400(req, res);
    if (body === undefined) return;
    let doc;
    if (body && body.confirm) {
      const c = body.confirm;
      if (!c || typeof c.competitor !== 'string' || typeof c.item !== 'string' || !(c.ours === null || typeof c.ours === 'string')) {
        res.status(400).json({ ok: false, error: 'confirm needs competitor, item and ours (or null)' });
        return;
      }
      doc = await saveCompetitors(cur => FHCompetitors.confirm(cur, c.competitor, c.item, c.ours));
    } else {
      const err = FHCompetitors.validate(body);
      if (err) { res.status(400).json({ ok: false, error: err }); return; }
      try { doc = await saveCompetitors(cur => FHCompetitors.merge(cur, body)); } catch (e) { res.status(400).json({ ok: false, error: publicError(e) }); return; }
    }
    res.status(200).json({ ok: true, doc });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'competitors') });
  }
};
