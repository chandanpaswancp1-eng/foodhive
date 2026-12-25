const { readBodyOr400 } = require('./_lib/body.js');
const { serverError } = require('./_lib/errors.js');
const { guardPages, guardRead } = require('./_lib/team-guard.js');
const { ENDPOINT_PAGES } = require('./_lib/team.js');
const { readDoc, writeDoc, withLock } = require('./_lib/store');
const { dubaiDateKey } = require('./_lib/dubai-calendar.js');
const FHReviews = require('../public/reviews.js');
const { refuseMethod } = require('./_lib/method.js');

// Daily review counts (reviews_YYYY-MM.json, kept for good) and individual
// reviews with the customer's name (review_items_YYYY-MM.json, kept 12 months).
// GET returns counts and, for the range, the reviews; POST saves one aggregator's
// capture for the days it covers. See public/reviews.js for the rules.
//
// Reading needs a sign-in (user, 25 Dec 2026; open to anyone 18–25 Dec).
// REVIEWS_OPEN: true = any signed-in person sees the review list with customer
// names; false = only Data Sources roles. Writes always need Data Sources.
const REVIEWS_OPEN = true;

const MAX_RANGE_DAYS = 400;
const MAX_LIST = 500;
const countsKey = m => 'reviews_' + m + '.json';
const itemsKey = m => 'review_items_' + m + '.json';
const INDEX_KEY = 'review_items_months.json';
// The Dubai day: between 00:00 and 04:00 Dubai time the UTC day is still yesterday.
const today = () => dubaiDateKey(Date.now());

async function readItems(from, to) {
  const all = [];
  for (const m of FHReviews.monthsBetween(from, to)) {
    const doc = await readDoc(itemsKey(m), null);
    for (const r of (doc && doc.items) || []) all.push(r);
  }
  return all;
}

async function saveCounts(channel, rows) {
  const months = {};
  for (const r of rows) (months[r.date.slice(0, 7)] = months[r.date.slice(0, 7)] || []).push(r);
  const saved = [];
  for (const [m, rs] of Object.entries(months)) {
    // Read, merge and write under one lock per month: two saves for the same
    // month (two aggregators at once) would otherwise overwrite each other.
    await withLock('reviews_counts_' + m, async () => {
      const doc = await readDoc(countsKey(m), null);
      const merged = FHReviews.merge((doc && doc.rows) || [], { channel, rows: rs });
      await writeDoc(countsKey(m), { month: m, rows: merged, updatedAt: Date.now() });
    });
    saved.push({ month: m, rows: rs.length });
  }
  return saved;
}

// Saves a capture of review items, keeps the counts in step with them, and drops
// the items of months that have passed the retention window.
async function saveItems(channel, items) {
  const now = today();
  const months = {};
  for (const r of items) (months[r.date.slice(0, 7)] = months[r.date.slice(0, 7)] || []).push(r);
  for (const [m, its] of Object.entries(months)) {
    await withLock('reviews_items_' + m, async () => {
      const doc = await readDoc(itemsKey(m), null);
      const merged = FHReviews.purgeItems(FHReviews.mergeItems((doc && doc.items) || [], { channel, items: its }), now);
      await writeDoc(itemsKey(m), { month: m, items: merged, updatedAt: Date.now() });
    });
  }
  // The month index and the expiry of old months are one read-then-write too.
  const expired = await withLock('reviews_index', async () => {
    const index = (await readDoc(INDEX_KEY, null)) || { months: [] };
    const known = new Set([...index.months, ...Object.keys(months)]);
    const gone = [...known].filter(m => FHReviews.monthExpired(m, now));
    for (const m of gone) await writeDoc(itemsKey(m), { month: m, items: [], updatedAt: Date.now() });
    await writeDoc(INDEX_KEY, { months: [...known].filter(m => !gone.includes(m)).sort() });
    return gone;
  });
  return { months: Object.keys(months).length, expiredMonths: expired.length };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  try {
    if (req.method === 'GET') {
      // Signed-in reads only, like the rest of the dashboard (user, 25 Dec 2026).
      if (!(await guardRead(req, res))) return;
      const url = new URL(req.url, 'http://x');
      const from = url.searchParams.get('from'), to = url.searchParams.get('to');
      if (!FHReviews.validDay(from) || !FHReviews.validDay(to) || from > to) {
        res.status(400).json({ ok: false, error: 'from and to must be YYYY-MM-DD, from on or before to' });
        return;
      }
      const span = (Date.parse(to) - Date.parse(from)) / 864e5;
      if (span > MAX_RANGE_DAYS) { res.status(400).json({ ok: false, error: `Range too long (max ${MAX_RANGE_DAYS} days)` }); return; }
      const channel = url.searchParams.get('channel') || undefined;
      if (channel && !FHReviews.CHANNELS.includes(channel)) { res.status(400).json({ ok: false, error: 'Unknown channel' }); return; }
      const brand = url.searchParams.get('brand') || undefined;
      const negative = url.searchParams.get('negative') === '1';
      const limit = Math.min(MAX_LIST, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 200));

      const rows = [];
      for (const m of FHReviews.monthsBetween(from, to)) {
        const doc = await readDoc(countsKey(m), null);
        for (const r of (doc && doc.rows) || []) if (r.date >= from && r.date <= to) rows.push(r);
      }

      // Review items carry customer names: refused without the PIN when REVIEWS_OPEN is off.
      let items = [], itemsTotal = 0;
      if (REVIEWS_OPEN || (await guardPages(req, res, ENDPOINT_PAGES.data))) {
        const kept = FHReviews.purgeItems(await readItems(from, to), today());
        const hits = FHReviews.filterItems(kept, { from, to, channel, brand, negative });
        itemsTotal = hits.length;
        items = hits.slice(0, limit);
      } else {
        return;
      }

      res.status(200).json({
        ok: true, from, to,
        summary: FHReviews.summary(rows),
        byDay: FHReviews.byDay(rows),
        byChannel: Object.fromEntries(FHReviews.CHANNELS.map(c => [c, FHReviews.summary(rows, r => r.channel === c)])),
        rows,
        items,
        itemsTotal
      });
      return;
    }
    if (refuseMethod(req, res, 'POST', 'GET, POST')) return;
    if (!(await guardPages(req, res, ENDPOINT_PAGES.data))) return;
    const body = await readBodyOr400(req, res);
    if (body === undefined) return;
    if (body && body.items && body.rows) { res.status(400).json({ ok: false, error: 'Send items or rows, not both' }); return; }

    if (body && body.items) {
      const err = FHReviews.validateItems(body);
      if (err) { res.status(400).json({ ok: false, error: err }); return; }
      const items = body.items.map(FHReviews.cleanItem);
      const counts = await saveCounts(body.channel, FHReviews.countsFromItems(items));
      const kept = await saveItems(body.channel, items);
      res.status(200).json({ ok: true, channel: body.channel, items: items.length, counts, ...kept });
      return;
    }

    const err = FHReviews.validate(body);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    const saved = await saveCounts(body.channel, body.rows);
    res.status(200).json({ ok: true, channel: body.channel, saved });
  } catch (e) {
    res.status(500).json({ ok: false, error: serverError(e, 'reviews') });
  }
};
