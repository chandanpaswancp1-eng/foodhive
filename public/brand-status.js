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

  // A capture replaces the rows of the kitchens it covers for its channel. A
  // capture with a row that has no kitchen covers every kitchen. Rows from an
  // earlier capture for the other kitchen are kept, so a Motor City capture
  // never makes Jaddaf "not in capture" (and never leaves an old no-kitchen
  // row speaking for a kitchen the new capture reported on).
  function merge(doc, p, now = Date.now()) {
    const d = { ...empty(), ...(doc || {}) };
    const capturedAt = Math.min(+p.capturedAt || now, now);
    const rows = p.rows.map(r => ({
      brand: r.brand.trim(), location: r.location || null, store: r.store ? r.store.trim() : null, state: r.state
    }));
    const pc = d.byChannel[p.channel] || {};
    const prev = pc.rows || [];
    const coversAll = rows.some(r => !r.location);
    const kept = coversAll ? [] : prev.filter(r => r.location && !rows.some(n => n.location === r.location));
    // Capture time per kitchen: Jaddaf refreshes from Atlas while Motor City is
    // captured by hand, so one channel time would make old rows look fresh.
    // The channel's capturedAt is the oldest kitchen's.
    const atBy = {};
    for (const r of kept) atBy[r.location] = (pc.atBy && pc.atBy[r.location]) || pc.capturedAt || capturedAt;
    for (const loc of coversAll ? LOCATIONS : rows.map(r => r.location)) atBy[loc] = capturedAt;
    d.byChannel = { ...d.byChannel, [p.channel]: { capturedAt: Math.min(...Object.values(atBy)), atBy, rows: [...kept, ...rows] } };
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
    const at = (c.atBy && c.atBy[location]) || c.capturedAt;
    const stale = now - at > STALE_MS;
    // A row for this kitchen wins; a row with no kitchen covers both.
    const row = c.rows.find(r => r.brand === brand && r.location === location)
      || c.rows.find(r => r.brand === brand && !r.location);
    if (!row) return { state: 'notListed', capturedAt: at, stale, store: null };
    return { state: row.state, capturedAt: at, stale, store: row.store || null };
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

  // Tiles: counts over the matrix rows, using only fresh states. A stale or
  // uncaptured channel is unknown, so it never counts as live. A row "lives
  // everywhere" when every channel is fresh, at least one lists it, and every
  // listing is online.
  function summary(m) {
    let liveEverywhere = 0, withOffline = 0, offlineListings = 0, listings = 0, unknown = 0;
    for (const r of m.rows) {
      const cells = Object.values(r.cells);
      const known = cells.filter(c => c.state !== 'notCaptured' && !c.stale);
      const listed = known.filter(c => c.state === 'online' || c.state === 'offline' || c.state === 'paused');
      const off = listed.filter(c => c.state !== 'online').length;
      unknown += cells.length - known.length;
      listings += listed.length;
      offlineListings += off;
      if (off) withOffline++;
      if (listed.length && !off && known.length === cells.length) liveEverywhere++;
    }
    const caps = m.channels.filter(c => c.captured).map(c => c.capturedAt);
    return { liveEverywhere, withOffline, offlineListings, listings, unknown, oldestCapture: caps.length ? caps.reduce((a, b) => Math.min(a, b)) : null };
  }

  // Talabat outlets that trade from Jaddaf and carry no kitchen in their name
  // (CLAUDE.md: first paid 26 Nov 2026 without a "Motor City" suffix).
  const TALABAT_JADDAF = ['republic of pizza', 'the burger company', 'manakeesh corner', 'world of pizza'];
  // A store's kitchen: the name's own kitchen, a "- J" suffix, the Talabat list,
  // else null (the user picks; a null row would cover both kitchens).
  function kitchenOf(channel, store, brand, fromName) {
    if (fromName) return fromName;
    if (/\s-\s*j$/i.test(String(store || '').trim())) return 'Jaddaf';
    if (channel === 'Talabat' && TALABAT_JADDAF.includes(norm(brand))) return 'Jaddaf';
    return null;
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

  // Atlas brandLocations → status rows per channel (Jaddaf runs on UrbanPiper).
  // Only platforms whose Atlas state matched the portals (26 Dec 2026: Talabat
  // 11 of 11, Keeta 70 of 71). Deliveroo "Enabled" covered 77 brands against 9
  // real Jaddaf sites, so Deliveroo, Careem and noon stay with the portal capture.
  // "Enabled" is online; "Not live" covers both off and not on the platform, so
  // it is left out (the page shows "not listed").
  const ATLAS_CHANNELS = { talabat: 'Talabat', keeta: 'Keeta 2.0' };
  function fromAtlas(objects, location) {
    const out = {};
    for (const ch of Object.values(ATLAS_CHANNELS)) out[ch] = [];
    for (const o of objects || []) {
      const brand = o && o.brand && String(o.brand.name || '').trim();
      if (!brand) continue;
      for (const p of o.associatedPlatforms || []) {
        const ch = ATLAS_CHANNELS[p.platformName];
        if (ch && p.state === 'Enabled' && !out[ch].some(r => r.brand === brand)) out[ch].push({ brand, location, store: null, state: 'online' });
      }
    }
    return out;
  }

  return { ATLAS_CHANNELS, fromAtlas, CHANNELS, LOCATIONS, STATES, STALE_MS, OLD_ORDER_MS, QUIET_MS, empty, norm, stateOf, validate, merge, cellOf, matrix, summary, crossCheck, openAt, kitchenOf };
});
