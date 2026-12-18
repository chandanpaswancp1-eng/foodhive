const { readJsonBody } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readDoc, writeDoc } = require('./_lib/store');
const FHReviews = require('../public/reviews.js');

// Daily review counts per aggregator, one document per month (reviews_YYYY-MM.json).
// GET returns the counts for a date range (counts only, no personal data).
// POST saves one aggregator's capture for the days it covers; the other days and
// channels are kept. See public/reviews.js for the rules.

const MAX_RANGE_DAYS = 400;
const monthKey = m => 'reviews_' + m + '.json';

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://x');
      const from = url.searchParams.get('from'), to = url.searchParams.get('to');
      if (!FHReviews.validDay(from) || !FHReviews.validDay(to) || from > to) {
        res.status(400).json({ ok: false, error: 'from and to must be YYYY-MM-DD, from on or before to' });
        return;
      }
      const span = (Date.parse(to) - Date.parse(from)) / 864e5;
      if (span > MAX_RANGE_DAYS) { res.status(400).json({ ok: false, error: `Range too long (max ${MAX_RANGE_DAYS} days)` }); return; }
      const rows = [];
      for (const m of FHReviews.monthsBetween(from, to)) {
        const doc = await readDoc(monthKey(m), null);
        for (const r of (doc && doc.rows) || []) if (r.date >= from && r.date <= to) rows.push(r);
      }
      res.status(200).json({
        ok: true, from, to,
        summary: FHReviews.summary(rows),
        byDay: FHReviews.byDay(rows),
        byChannel: Object.fromEntries(FHReviews.CHANNELS.map(c => [c, FHReviews.summary(rows, r => r.channel === c)])),
        rows
      });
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
    const err = FHReviews.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    // Split the capture by month: each month document is merged and saved on its own.
    const months = {};
    for (const r of body.rows) {
      const m = r.date.slice(0, 7);
      (months[m] = months[m] || []).push(r);
    }
    const saved = [];
    for (const [m, rows] of Object.entries(months)) {
      const doc = await readDoc(monthKey(m), null);
      const merged = FHReviews.merge((doc && doc.rows) || [], { channel: body.channel, rows });
      await writeDoc(monthKey(m), { month: m, rows: merged, updatedAt: Date.now() });
      saved.push({ month: m, rows: rows.length });
    }
    res.status(200).json({ ok: true, channel: body.channel, saved });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'reviews') });
  }
};
