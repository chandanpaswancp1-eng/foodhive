/* Brand live status per aggregator (Talabat, Deliveroo, Careem, Keeta 2.0,
   Noon), shared by the server (/api/brand-status on Vercel and in server.js)
   and the browser, like ratings.js.

   No aggregator sends a switched-on/off feed to the dashboard, so each store's
   state comes from a capture: a bookmarklet run in a signed-in partner portal
   (or pasted by hand). A capture is a snapshot, so every state carries the
   time it was taken; a capture older than STALE_MS is flagged stale. A brand
   a channel's capture does not list is "Not listed", and a channel with no
   capture at all is "Not captured". Nothing is assumed online.

   One document holds the latest capture per channel:
   { updatedAt, aliases: { "<normalised store name>": "Brand" },
     byChannel: { Talabat: { capturedAt, rows: [{ brand, location, store, state }] } } } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHBrandStatus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Same list as FHRatings.CHANNELS; test-brand-status.js checks they agree.
  const CHANNELS = ['Talabat', 'Deliveroo', 'Careem', 'Keeta 2.0', 'Noon'];
  const LOCATIONS = ['Motor City', 'Jaddaf'];
  const STATES = ['online', 'offline', 'paused'];
  const STALE_MS = 6 * 60 * 60 * 1000;
  const MAX_ROWS = 1000;
  // Opening hours in Dubai (11:00 to 02:00), the window the cross-check uses.
  const OPEN_FROM = 11, OPEN_TO = 2, QUIET_MS = 3 * 60 * 60 * 1000, OLD_ORDER_MS = 60 * 60 * 1000;
  const DUBAI_MS = 4 * 60 * 60 * 1000;

  const empty = () => ({ updatedAt: 0, aliases: {}, byChannel: {} });

  // Same normalisation as FHRatings.norm: case, punctuation and "&" ignored.
  const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

  // Names a state word the portals use. Anything else is refused, not guessed.
  function stateOf(word) {
    const w = norm(word);
    if (/^(online|open|live|active|accepting orders|on)$/.test(w)) return 'online';
    if (/^(offline|closed|unavailable|inactive|off|not accepting orders)$/.test(w)) return 'offline';
    if (/^(paused|busy|temporarily closed|on hold)$/.test(w)) return 'paused';
    return null;
  }

  // { channel, capturedAt?, aliases?, rows: [{ brand, store?, location?, state }] }
  function validate(p) {
    if (!p || typeof p !== 'object') return 'Body must be a JSON object';
    if (!CHANNELS.includes(p.channel)) return `Unknown channel "${p.channel}". Use one of: ${CHANNELS.join(', ')}`;
    if (!Array.isArray(p.rows) || !p.rows.length) return 'rows must be a non-empty array';
    if (p.rows.length > MAX_ROWS) return `Too many rows (max ${MAX_ROWS})`;
    for (const [i, r] of p.rows.entries()) {
      if (!r || typeof r.brand !== 'string' || !r.brand.trim()) return `Row ${i + 1}: brand is required`;
      if (!STATES.includes(r.state)) return `Row ${i + 1} (${r.brand}): state must be online, offline or paused`;
      if (r.location != null && !LOCATIONS.includes(r.location)) return `Row ${i + 1} (${r.brand}): location must be ${LOCATIONS.join(' or ')}`;
      if (r.store != null && (typeof r.store !== 'string' || r.store.length > 160)) return `Row ${i + 1} (${r.brand}): store name is too long`;
    }
    if (p.capturedAt != null && !(Number.isFinite(+p.capturedAt) && +p.capturedAt > 0)) return 'capturedAt must be a timestamp';
    return null;
  }

  // The latest capture of a channel replaces that channel's rows only.
  function merge(doc, p, now = Date.now()) {
    const d = { ...empty(), ...(doc || {}) };
    const capturedAt = Math.min(+p.capturedAt || now, now);
    const rows = p.rows.map(r => ({
      brand: r.brand.trim(), location: r.location || null, store: r.store ? r.store.trim() : null, state: r.state
    }));
    d.byChannel = { ...d.byChannel, [p.channel]: { capturedAt, rows } };
    d.aliases = { ...d.aliases };
    for (const [k, v] of Object.entries(p.aliases || {})) if (typeof v === 'string' && v.trim()) d.aliases[norm(k)] = v.trim();
    d.updatedAt = now;
    return d;
  }

  // Status of one brand at one kitchen on one channel.
  //   state: online | offline | paused | notListed | notCaptured
  function cellOf(doc, brand, location, channel, now = Date.now()) {
    const c = doc && doc.byChannel && doc.byChannel[channel];
    if (!c) return { state: 'notCaptured', capturedAt: 0, stale: false, store: null };
    const stale = now - c.capturedAt > STALE_MS;
    // A row for this kitchen wins; a row with no kitchen covers both.
    const row = c.rows.find(r => r.brand === brand && r.location === location)
      || c.rows.find(r => r.brand === brand && !r.location);
    if (!row) return { state: 'notListed', capturedAt: c.capturedAt, stale, store: null };
    return { state: row.state, capturedAt: c.capturedAt, stale, store: row.store || null };
  }

  // Rows for the brand × kitchen pairs the caller passes (only pairs the
  // brand sells at). Every channel gets a cell, so the table lines up.
  function matrix(doc, pairs, now = Date.now()) {
    const d = doc || empty();
    const channels = CHANNELS.map(ch => {
      const c = d.byChannel && d.byChannel[ch];
      return { channel: ch, capturedAt: c ? c.capturedAt : 0, stale: c ? now - c.capturedAt > STALE_MS : false, captured: !!c };
    });
    const rows = pairs.map(({ brand, location }) => ({
      brand, location,
      cells: Object.fromEntries(CHANNELS.map(ch => [ch, cellOf(d, brand, location, ch, now)]))
    }));
    return { rows, channels };
  }

  // Tiles: counts over the matrix rows. A row "lives everywhere" when every
  // channel that lists it is online and at least one lists it.
  function summary(m) {
    let liveEverywhere = 0, withOffline = 0, offlineListings = 0, listings = 0;
    for (const r of m.rows) {
      const listed = Object.values(r.cells).filter(c => c.state === 'online' || c.state === 'offline' || c.state === 'paused');
      const off = listed.filter(c => c.state !== 'online').length;
      listings += listed.length;
      offlineListings += off;
      if (off) withOffline++;
      if (listed.length && !off) liveEverywhere++;
    }
    const caps = m.channels.filter(c => c.captured).map(c => c.capturedAt);
    return { liveEverywhere, withOffline, offlineListings, listings, oldestCapture: caps.length ? Math.min(...caps) : null };
  }

  // Dubai hour of a timestamp (no DST in the UAE).
  const dubaiHour = ms => new Date(ms + DUBAI_MS).getUTCHours();
  const openAt = ms => { const h = dubaiHour(ms); return h >= OPEN_FROM || h < OPEN_TO; };

  // Cross-check against the dashboard's own orders (never replaces the
  // capture). lastOrderAt is the newest non-cancelled order of this brand,
  // kitchen and channel. Returns a flag or null.
  function crossCheck(state, lastOrderAt, now = Date.now()) {
    if (state === 'online' && openAt(now) && (!lastOrderAt || now - lastOrderAt > QUIET_MS)) return 'quiet';
    if ((state === 'offline' || state === 'paused') && lastOrderAt && now - lastOrderAt < OLD_ORDER_MS) return 'captureOld';
    return null;
  }

  return { CHANNELS, LOCATIONS, STATES, STALE_MS, OLD_ORDER_MS, QUIET_MS, empty, norm, stateOf, validate, merge, cellOf, matrix, summary, crossCheck, openAt };
});
