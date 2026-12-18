/* Daily customer reviews per aggregator, by star rating (1-5), shared by the
   server (/api/reviews) and the browser.

   Only counts are kept: one row per day, aggregator, brand and branch, with the
   number of reviews at each star rating. No customer name, comment or order id
   can be stored: validate() refuses any field it does not know.

   Row: { date: 'YYYY-MM-DD', channel, brand, location, stars: { '1': n, ..., '5': n } }
   Positive = 4 or 5 stars, negative = 1 to 3 stars (the Ratings page's rule). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ratings.js'));
  else root.FHReviews = factory(root.FHRatings);
})(typeof self !== 'undefined' ? self : this, function (FHRatings) {
  const CHANNELS = FHRatings.CHANNELS;
  const LOCATIONS = FHRatings.LOCATIONS;
  const FIELDS = ['date', 'channel', 'brand', 'location', 'stars'];
  const STAR_KEYS = ['1', '2', '3', '4', '5'];
  const POSITIVE = ['4', '5'];
  const NEGATIVE = ['1', '2', '3'];
  const DAY = /^\d{4}-\d{2}-\d{2}$/;

  const validDay = s => DAY.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));

  // Returns an error message, or null when every row is well formed.
  function validate(p) {
    if (!p || typeof p !== 'object') return 'Body must be a JSON object';
    if (!CHANNELS.includes(p.channel)) return `Unknown channel "${p.channel}". Use one of: ${CHANNELS.join(', ')}`;
    if (!Array.isArray(p.rows) || !p.rows.length) return 'rows must be a non-empty array';
    if (p.rows.length > 5000) return 'Too many rows (max 5000)';
    for (const [i, r] of p.rows.entries()) {
      if (!r || typeof r !== 'object') return `Row ${i + 1}: must be an object`;
      for (const k of Object.keys(r)) if (!FIELDS.includes(k)) return `Row ${i + 1}: field "${k}" is not allowed (counts only)`;
      if (!validDay(r.date)) return `Row ${i + 1}: date must be YYYY-MM-DD`;
      if (r.channel !== p.channel) return `Row ${i + 1}: channel must match the capture (${p.channel})`;
      if (typeof r.brand !== 'string' || !r.brand.trim() || r.brand.length > 120) return `Row ${i + 1}: brand is required`;
      if (r.location != null && !LOCATIONS.includes(r.location)) return `Row ${i + 1}: location must be ${LOCATIONS.join(' or ')}`;
      if (!r.stars || typeof r.stars !== 'object') return `Row ${i + 1}: stars must be an object like {"5": 12, "1": 2}`;
      for (const [k, v] of Object.entries(r.stars)) {
        if (!STAR_KEYS.includes(k)) return `Row ${i + 1}: star rating must be 1 to 5`;
        if (!Number.isInteger(v) || v < 0 || v > 1e6) return `Row ${i + 1}: star counts must be whole numbers, 0 or more`;
      }
    }
    return null;
  }

  // Keep only the fields we store, with zero counts filled in.
  function clean(r) {
    const stars = {};
    for (const k of STAR_KEYS) stars[k] = (r.stars && r.stars[k]) || 0;
    return { date: r.date, channel: r.channel, brand: r.brand.trim(), location: r.location || null, stars };
  }

  const key = r => [r.date, r.channel, r.brand, r.location || ''].join('|');

  // A capture replaces the days it covers for its channel. Days outside the
  // capture, and other channels, are kept. Returns the new full row list.
  function merge(rows, p) {
    const fresh = p.rows.map(clean);
    const days = new Set(fresh.map(r => r.date));
    const kept = (rows || []).filter(r => !(r.channel === p.channel && days.has(r.date)));
    return kept.concat(fresh).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : key(a) < key(b) ? -1 : 1));
  }

  // Totals for a set of rows. filter(row) narrows them (channel, brand, branch, dates).
  function summary(rows, filter = () => true) {
    let pos = 0, neg = 0;
    for (const r of rows) {
      if (!filter(r)) continue;
      for (const k of POSITIVE) pos += r.stars[k] || 0;
      for (const k of NEGATIVE) neg += r.stars[k] || 0;
    }
    const total = pos + neg;
    return {
      positive: pos,
      negative: neg,
      total,
      negativePct: total ? neg / total : null,
      polarity: total ? (pos - neg) / total : null
    };
  }

  // Per day: { date, positive, negative } for a chart, optionally per channel.
  function byDay(rows, filter = () => true) {
    const out = {};
    for (const r of rows) {
      if (!filter(r)) continue;
      const d = (out[r.date] = out[r.date] || { date: r.date, positive: 0, negative: 0 });
      for (const k of POSITIVE) d.positive += r.stars[k] || 0;
      for (const k of NEGATIVE) d.negative += r.stars[k] || 0;
    }
    return Object.values(out).sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  // The months (YYYY-MM) a date range touches, for choosing which documents to read.
  function monthsBetween(from, to) {
    const out = [];
    if (!validDay(from) || !validDay(to) || from > to) return out;
    let [y, m] = from.slice(0, 7).split('-').map(Number);
    const [ty, tm] = to.slice(0, 7).split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      out.push(y + '-' + String(m).padStart(2, '0'));
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }

  return { CHANNELS, STAR_KEYS, POSITIVE, NEGATIVE, validate, clean, merge, summary, byDay, monthsBetween, validDay };
});
