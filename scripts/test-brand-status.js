#!/usr/bin/env node
/* Tests public/brand-status.js (the Brand Status page's rules) and the
 * /api/brand-status handler with storage stubbed in memory.
 * Run: node scripts/test-brand-status.js */
const assert = require('assert');
const path = require('path');

const S = require('../public/brand-status.js');
const R = require('../public/ratings.js');

const PIN = 'test-pin-123456';
process.env.HR_PIN = PIN;
// Wrong-PIN lockouts are shared through the team store; this test uses an in-memory one.
const lockDocs = {};
require('../api/_lib/team-guard.js').useTeamIo({ readDoc: async k => (lockDocs[k] === undefined ? null : JSON.parse(JSON.stringify(lockDocs[k]))), writeDoc: async (k, d) => { lockDocs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() });
const mem = {};
const stub = (rel, exports) => { const p = require.resolve(path.join(__dirname, '..', rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub('api/_lib/store.js', {
  readBrandStatus: async () => (mem.status === undefined ? null : JSON.parse(JSON.stringify(mem.status))),
  writeBrandStatus: async d => { mem.status = JSON.parse(JSON.stringify(d)); },
  withLock: async (_n, fn) => fn()
});
const handler = require(path.join(__dirname, '..', 'api/brand-status.js'));

function call({ method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
    Promise.resolve(handler({ method, headers, body }, res)).catch(reject);
  });
}

const T0 = Date.UTC(2026, 11, 16, 9, 0); // 13:00 Dubai, opening hours
const CAP = { channel: 'Talabat', capturedAt: T0, rows: [
  { brand: 'Bagel Bloom', location: 'Motor City', store: 'Bagel Bloom - Motor City', state: 'online' },
  { brand: 'Simply Burgers', store: 'Simply Burgers', state: 'offline' },
  { brand: 'Smash & Stack', location: 'Jaddaf', state: 'paused' }
] };

(async () => {
  let n = 0;
  const ok = async (name, fn) => { await fn(); n++; console.log('  ✓ ' + name); };

  console.log('Channels and state words');
  await ok('the channel list matches the ratings channels', async () => {
    assert.deepStrictEqual(S.CHANNELS, R.CHANNELS);
  });
  await ok('portal state words map to online, offline or paused; anything else is refused', async () => {
    assert.strictEqual(S.stateOf('Open'), 'online');
    assert.strictEqual(S.stateOf('Closed'), 'offline');
    assert.strictEqual(S.stateOf('Busy'), 'paused');
    assert.strictEqual(S.stateOf('maybe'), null);
  });

  console.log('Validation and merge');
  await ok('a valid capture passes; a bad state, channel or empty list is refused', async () => {
    assert.strictEqual(S.validate(CAP), null);
    assert.ok(S.validate({ ...CAP, channel: 'Nowhere' }));
    assert.ok(S.validate({ ...CAP, rows: [] }));
    assert.ok(S.validate({ ...CAP, rows: [{ brand: 'X', state: 'sleeping' }] }));
    assert.ok(S.validate({ ...CAP, rows: [{ brand: 'X', state: 'online', location: 'Dubai' }] }));
  });
  await ok('a capture at 01:30 Dubai time is dated that Dubai day, not the day before', async () => {
    // 21:30 UTC on 14 Dec is 01:30 on 15 Dec in Dubai.
    const at = Date.parse('2026-12-14T21:30:00Z');
    const d = R.merge(null, { channel: 'Talabat', capturedAt: at, rows: [{ brand: 'Bagel Bloom', location: 'Motor City', rating: 4.6, count: 10 }] }, at + 60000);
    assert.strictEqual(d.history[0].date, '2026-12-15');
  });
  await ok('a new capture replaces only that channel, and keeps the others', async () => {
    let d = S.merge(null, CAP, T0);
    d = S.merge(d, { channel: 'Deliveroo', capturedAt: T0, rows: [{ brand: 'Bagel Bloom', state: 'online' }] }, T0);
    d = S.merge(d, { channel: 'Talabat', capturedAt: T0 + 1000, rows: [{ brand: 'Bagel Bloom', location: 'Motor City', state: 'paused' }] }, T0);
    const tal = d.byChannel.Talabat.rows;
    assert.strictEqual(tal.filter(r => r.location === 'Motor City').length, 1, 'Motor City rows replaced');
    assert.strictEqual(tal.find(r => r.location === 'Motor City').state, 'paused');
    assert.ok(tal.some(r => r.location === 'Jaddaf'), 'Jaddaf rows of the earlier capture kept');
    assert.ok(d.byChannel.Deliveroo, 'Deliveroo kept');
  });
  await ok('a future capture time is capped at now', async () => {
    const d = S.merge(null, { ...CAP, capturedAt: T0 + 9e9 }, T0);
    assert.strictEqual(d.byChannel.Talabat.capturedAt, T0);
  });

  console.log('Cell status');
  const doc = S.merge(null, CAP, T0);
  await ok('a listed brand shows its state at its kitchen', async () => {
    assert.strictEqual(S.cellOf(doc, 'Bagel Bloom', 'Motor City', 'Talabat', T0).state, 'online');
  });
  await ok('a brand with no kitchen on its row covers both kitchens', async () => {
    assert.strictEqual(S.cellOf(doc, 'Simply Burgers', 'Jaddaf', 'Talabat', T0).state, 'offline');
  });
  await ok('a brand the capture does not list is Not listed, not offline', async () => {
    assert.strictEqual(S.cellOf(doc, 'Bagel Bloom', 'Jaddaf', 'Talabat', T0).state, 'notListed');
  });
  await ok('a channel never captured is Not captured, never online', async () => {
    assert.strictEqual(S.cellOf(doc, 'Bagel Bloom', 'Motor City', 'Careem', T0).state, 'notCaptured');
  });
  await ok('a capture older than 6 h is flagged stale but keeps its state', async () => {
    const c = S.cellOf(doc, 'Bagel Bloom', 'Motor City', 'Talabat', T0 + S.STALE_MS + 1);
    assert.strictEqual(c.state, 'online');
    assert.strictEqual(c.stale, true);
    assert.strictEqual(S.cellOf(doc, 'Bagel Bloom', 'Motor City', 'Talabat', T0 + S.STALE_MS - 1).stale, false);
  });

  console.log('Matrix and tiles');
  await ok('the matrix has one cell per channel for each brand and kitchen pair', async () => {
    const m = S.matrix(doc, [{ brand: 'Bagel Bloom', location: 'Motor City' }], T0);
    assert.strictEqual(m.rows.length, 1);
    assert.deepStrictEqual(Object.keys(m.rows[0].cells), S.CHANNELS);
    assert.strictEqual(m.channels.find(c => c.channel === 'Talabat').captured, true);
  });
  await ok('tiles count offline listings and brands live on every channel that lists them', async () => {
    const m = S.matrix(doc, [
      { brand: 'Bagel Bloom', location: 'Motor City' },   // online on Talabat, not listed elsewhere
      { brand: 'Simply Burgers', location: 'Motor City' }, // offline on Talabat
      { brand: 'Smash & Stack', location: 'Jaddaf' }       // paused on Talabat
    ], T0);
    const t = S.summary(m);
    assert.strictEqual(t.liveEverywhere, 0, 'only Talabat is captured, so no brand is known live everywhere');
    assert.strictEqual(t.withOffline, 2);
    assert.strictEqual(t.offlineListings, 2);
    assert.strictEqual(t.oldestCapture, T0);
  });

  await ok('a brand is live everywhere only when every aggregator is captured and online', async () => {
    let d = S.empty();
    for (const ch of S.CHANNELS) d = S.merge(d, { channel: ch, capturedAt: T0, rows: [{ brand: 'Bagel Bloom', location: 'Motor City', state: 'online' }] }, T0);
    const t = S.summary(S.matrix(d, [{ brand: 'Bagel Bloom', location: 'Motor City' }], T0));
    assert.strictEqual(t.liveEverywhere, 1);
    assert.strictEqual(t.unknown, 0);
  });

  console.log('Kitchen of a store');
  await ok('a store takes its kitchen from its name, a "- J" suffix or the Talabat list; otherwise the user picks', async () => {
    assert.strictEqual(S.kitchenOf('Talabat', 'Republic of Pizza', 'Republic of Pizza', null), 'Jaddaf');
    assert.strictEqual(S.kitchenOf('Talabat', 'Smash & Stack - J', 'Smash & Stack', null), 'Jaddaf');
    assert.strictEqual(S.kitchenOf('Talabat', 'Bagel Bloom - Motor City', 'Bagel Bloom', 'Motor City'), 'Motor City');
    assert.strictEqual(S.kitchenOf('Deliveroo', 'Yo Pasta', 'Yo Pasta', null), null);
  });

  console.log('Cross-check against orders');
  await ok('online with no order for 3 h during opening hours reads as quiet', async () => {
    assert.strictEqual(S.crossCheck('online', T0 - 4 * 3600e3, T0), 'quiet');
    assert.strictEqual(S.crossCheck('online', T0 - 1 * 3600e3, T0), null);
  });
  await ok('no quiet flag outside opening hours', async () => {
    const night = Date.UTC(2026, 11, 15, 23, 0); // 03:00 Dubai
    assert.strictEqual(S.openAt(night), false);
    assert.strictEqual(S.crossCheck('online', night - 6 * 3600e3, night), null);
  });
  await ok('offline with an order in the last hour says the capture may be old', async () => {
    assert.strictEqual(S.crossCheck('offline', T0 - 20 * 60e3, T0), 'captureOld');
    assert.strictEqual(S.crossCheck('offline', T0 - 2 * 3600e3, T0), null);
  });

  console.log('API handler');
  await ok('GET needs a sign-in, then returns the empty document before any capture', async () => {
    assert.strictEqual((await call({ method: 'GET' })).code, 401);
    const r = await call({ method: 'GET', headers: { 'x-hr-pin': PIN } });
    assert.strictEqual(r.code, 200);
    assert.deepStrictEqual(r.body.byChannel, {});
  });
  await ok('POST without the PIN is refused and nothing is saved', async () => {
    const before = mem.status;
    const r = await call({ method: 'POST', body: CAP });
    assert.strictEqual(r.code, 401);
    assert.strictEqual(mem.status, before);
  });
  await ok('POST with the PIN saves the capture', async () => {
    const r = await call({ method: 'POST', headers: { 'x-hr-pin': PIN }, body: CAP });
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    assert.ok(mem.status.byChannel.Talabat);
  });
  await ok('POST with a bad body is refused with the reason', async () => {
    const r = await call({ method: 'POST', headers: { 'x-hr-pin': PIN }, body: { channel: 'Talabat', rows: [] } });
    assert.strictEqual(r.code, 400);
    assert.ok(/non-empty/.test(r.body.error));
  });

  // Regression: a capture for one kitchen keeps the other kitchen's rows.
  {
    const now = T0;
    let d = S.merge(null, { channel: 'Talabat', capturedAt: now, rows: [
      { brand: 'Bagel Bloom', location: 'Motor City', state: 'online' },
      { brand: 'Bagel Bloom', location: 'Jaddaf', state: 'offline' }] }, now);
    d = S.merge(d, { channel: 'Talabat', capturedAt: now, rows: [{ brand: 'Bagel Bloom', location: 'Motor City', state: 'online' }] }, now);
    assert.strictEqual(S.cellOf(d, 'Bagel Bloom', 'Jaddaf', 'Talabat', now).state, 'offline');
    // A capture with no kitchen replaces everything for that channel.
    d = S.merge(d, { channel: 'Talabat', capturedAt: now, rows: [{ brand: 'Bagel Bloom', state: 'paused' }] }, now);
    assert.strictEqual(S.cellOf(d, 'Bagel Bloom', 'Motor City', 'Talabat', now).state, 'paused');
    assert.strictEqual(S.cellOf(d, 'Bagel Bloom', 'Jaddaf', 'Talabat', now).state, 'paused');
  }
  // Regression: a brand is not "live everywhere" when most aggregators are not captured.
  {
    const now = T0;
    const d = S.merge(null, { channel: 'Talabat', capturedAt: now, rows: [{ brand: 'X', location: 'Motor City', state: 'online' }] }, now);
    assert.strictEqual(S.summary(S.matrix(d, [{ brand: 'X', location: 'Motor City' }], now)).liveEverywhere, 0);
  }
  // Regression: a stale online state never counts as live.
  {
    const now = T0;
    const old = now - S.STALE_MS - 60000;
    const d = S.merge(null, { channel: 'Talabat', capturedAt: old, rows: [{ brand: 'X', location: 'Motor City', state: 'online' }] }, old);
    const t = S.summary(S.matrix(d, [{ brand: 'X', location: 'Motor City' }], now));
    assert.strictEqual(t.liveEverywhere, 0);
    assert.strictEqual(t.unknown, 5);
  }

  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });

// Atlas brandLocations → Jaddaf rows: Enabled online, Not live left out, only Talabat and Keeta.
{
  const FHB = require('../public/brand-status.js');
  const assert = require('assert');
  const objs = [
    { brand: { name: 'Yo Pasta' }, associatedPlatforms: [{ platformName: 'talabat', state: 'Enabled' }, { platformName: 'keeta', state: 'Enabled' }, { platformName: 'deliveroo', state: 'Enabled' }] },
    { brand: { name: 'Pizza District' }, associatedPlatforms: [{ platformName: 'talabat', state: 'Not live' }, { platformName: 'keeta', state: 'Not live' }] },
    { brand: { name: '' }, associatedPlatforms: [{ platformName: 'talabat', state: 'Enabled' }] }
  ];
  const r = FHB.fromAtlas(objs, 'Jaddaf');
  assert.deepStrictEqual(Object.keys(r).sort(), ['Keeta 2.0', 'Talabat']);
  assert.deepStrictEqual(r.Talabat, [{ brand: 'Yo Pasta', location: 'Jaddaf', store: null, state: 'online' }]);
  assert.strictEqual(r['Keeta 2.0'].length, 1);
  r.Talabat.forEach(row => assert.strictEqual(FHB.validate({ channel: 'Talabat', rows: [row] }), null));
  // Saving Jaddaf keeps a Motor City capture of the same channel.
  const prev = FHB.merge(null, { channel: 'Talabat', rows: [{ brand: 'Yo Pasta', location: 'Motor City', state: 'online' }], capturedAt: 1 }, 2);
  const d = FHB.merge(prev, { channel: 'Talabat', rows: r.Talabat, capturedAt: 3 }, 4);
  assert.strictEqual(d.byChannel.Talabat.rows.length, 2);
  console.log('ok   Atlas brand states become Jaddaf Talabat/Keeta rows; Motor City rows are kept');
}

// Per-kitchen capture times: a Jaddaf refresh does not make Motor City look fresh.
{
  const FHB = require('../public/brand-status.js'), assert = require('assert');
  const H = 3600e3, t0 = Date.UTC(2026, 11, 26);
  let d = FHB.merge(null, { channel: 'Keeta 2.0', rows: [{ brand: 'A', location: 'Motor City', state: 'online' }, { brand: 'A', location: 'Jaddaf', state: 'online' }], capturedAt: t0 }, t0);
  d = FHB.merge(d, { channel: 'Keeta 2.0', rows: [{ brand: 'A', location: 'Jaddaf', state: 'online' }], capturedAt: t0 + 8 * H }, t0 + 8 * H);
  const now = t0 + 8 * H + 60e3;
  assert.strictEqual(FHB.cellOf(d, 'A', 'Jaddaf', 'Keeta 2.0', now).stale, false);
  assert.strictEqual(FHB.cellOf(d, 'A', 'Motor City', 'Keeta 2.0', now).stale, true);
  assert.strictEqual(d.byChannel['Keeta 2.0'].capturedAt, t0, 'channel time is the oldest kitchen');
  console.log('ok   capture times are kept per kitchen');
}
