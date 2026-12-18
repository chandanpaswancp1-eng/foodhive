/* Daily customer reviews per aggregator, shared by the server (/api/reviews)
   and the browser.

   Two kinds of record:
   - Counts: one row per day, aggregator, brand and branch, with the number of
     reviews at each star rating. Kept for good.
     Row: { date, channel, brand, location, stars: { '1': n, ..., '5': n } }
   - Review items: one review with the customer's name as the portal shows it,
     stars, comment, date and store. Kept 12 months (RETAIN_DAYS), then dropped.
     Item: { id, date, channel, brand, location, stars, name, comment }
     id = SHA-256 hex of the portal's own review id (the portal id is never kept),
     so reading the same day again does not duplicate a review.

   validate() and validateItems() refuse any field they do not know, so a capture
   cannot smuggle in phone numbers, addresses or order contents.
   Positive = 4 or 5 stars, negative = 1 to 3 stars (the Ratings page's rule). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ratings.js'));
  else root.FHReviews = factory(root.FHRatings);
})(typeof self !== 'undefined' ? self : this, function (FHRatings) {
  const CHANNELS = FHRatings.CHANNELS;
  const LOCATIONS = FHRatings.LOCATIONS;
  const FIELDS = ['date', 'channel', 'brand', 'location', 'stars'];
  const ITEM_FIELDS = ['id', 'date', 'channel', 'brand', 'location', 'stars', 'name', 'comment'];
  const STAR_KEYS = ['1', '2', '3', '4', '5'];
  const POSITIVE = ['4', '5'];
  const NEGATIVE = ['1', '2', '3'];
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const ID = /^[a-f0-9]{64}$/;
  const RETAIN_DAYS = 365;
  const MAX_ITEMS = 5000;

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

  // Returns an error message, or null when every review item is well formed.
  function validateItems(p) {
    if (!p || typeof p !== 'object') return 'Body must be a JSON object';
    if (!CHANNELS.includes(p.channel)) return `Unknown channel "${p.channel}". Use one of: ${CHANNELS.join(', ')}`;
    if (!Array.isArray(p.items) || !p.items.length) return 'items must be a non-empty array';
    if (p.items.length > MAX_ITEMS) return `Too many items (max ${MAX_ITEMS})`;
    for (const [i, r] of p.items.entries()) {
      const n = `Item ${i + 1}`;
      if (!r || typeof r !== 'object') return `${n}: must be an object`;
      for (const k of Object.keys(r)) if (!ITEM_FIELDS.includes(k)) return `${n}: field "${k}" is not allowed`;
      if (typeof r.id !== 'string' || !ID.test(r.id)) return `${n}: id must be a 64-character SHA-256 hex string`;
      if (!validDay(r.date)) return `${n}: date must be YYYY-MM-DD`;
      if (r.channel !== p.channel) return `${n}: channel must match the capture (${p.channel})`;
      if (typeof r.brand !== 'string' || !r.brand.trim() || r.brand.length > 120) return `${n}: brand is required`;
      if (r.location != null && !LOCATIONS.includes(r.location)) return `${n}: location must be ${LOCATIONS.join(' or ')}`;
      if (!Number.isInteger(r.stars) || r.stars < 1 || r.stars > 5) return `${n}: stars must be a whole number from 1 to 5`;
      if (r.name != null && (typeof r.name !== 'string' || r.name.length > 80)) return `${n}: name must be text, 80 characters at most`;
      if (r.comment != null && (typeof r.comment !== 'string' || r.comment.length > 1000)) return `${n}: comment must be text, 1000 characters at most`;
    }
    return null;
  }

  // Removes contact details and long number runs from free text (names and comments).
  function scrub(text) {
    let s = String(text == null ? '' : text);
    s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[removed]');
    s = s.replace(/\+?\d[\d\s().-]{6,}\d/g, m => (m.replace(/\D/g, '').length >= 9 ? '[removed]' : m));
    s = s.replace(/\d{9,}/g, '[removed]');
    return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Keep only the fields we store, with zero counts filled in.
  function clean(r) {
    const stars = {};
    for (const k of STAR_KEYS) stars[k] = (r.stars && r.stars[k]) || 0;
    return { date: r.date, channel: r.channel, brand: r.brand.trim(), location: r.location || null, stars };
  }

  // Keep only the fields we store, with contact details scrubbed out of the text.
  function cleanItem(r) {
    return {
      id: r.id,
      date: r.date,
      channel: r.channel,
      brand: r.brand.trim(),
      location: r.location || null,
      stars: r.stars,
      name: scrub(r.name).slice(0, 80),
      comment: scrub(r.comment).slice(0, 1000)
    };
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

  // Same rule for review items, and an id that comes back twice keeps the newer copy.
  function mergeItems(items, p) {
    const fresh = p.items.map(cleanItem);
    const days = new Set(fresh.map(r => r.date));
    const kept = (items || []).filter(r => !(r.channel === p.channel && days.has(r.date)));
    const byId = new Map();
    for (const r of kept.concat(fresh)) byId.set(r.id, r);
    return [...byId.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
  }

  // Star counts derived from review items, in the row shape merge() takes, so the
  // counts and the list always agree.
  function countsFromItems(items) {
    const out = new Map();
    for (const r of items) {
      const k = [r.date, r.channel, r.brand, r.location || ''].join('|');
      if (!out.has(k)) out.set(k, { date: r.date, channel: r.channel, brand: r.brand, location: r.location || null, stars: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 } });
      out.get(k).stars[String(r.stars)]++;
    }
    return [...out.values()];
  }

  // The earliest date kept, RETAIN_DAYS before today (YYYY-MM-DD).
  function retainFrom(today) {
    return new Date(Date.parse(today + 'T00:00:00Z') - RETAIN_DAYS * 864e5).toISOString().slice(0, 10);
  }

  // Items older than the retention window are dropped.
  function purgeItems(items, today) {
    const from = retainFrom(today);
    return items.filter(r => r.date >= from);
  }

  // A month document whose last possible day is before the window holds nothing to keep.
  function monthExpired(month, today) {
    return month + '-31' < retainFrom(today);
  }

  // Filters review items for a read. Newest first.
  function filterItems(items, o = {}) {
    const out = items.filter(r =>
      (!o.from || r.date >= o.from) &&
      (!o.to || r.date <= o.to) &&
      (!o.channel || r.channel === o.channel) &&
      (!o.brand || r.brand === o.brand) &&
      (!o.negative || r.stars <= 3)
    );
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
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

  return {
    CHANNELS, STAR_KEYS, POSITIVE, NEGATIVE, RETAIN_DAYS, MAX_ITEMS,
    validate, validateItems, scrub, clean, cleanItem, merge, mergeItems, countsFromItems,
    purgeItems, monthExpired, retainFrom, filterItems, summary, byDay, monthsBetween, validDay
  };
});
