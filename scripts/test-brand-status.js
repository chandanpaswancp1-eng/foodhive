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
const mem = {};
const stub = (rel, exports) => { const p = require.resolve(path.join(__dirname, '..', rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub('api/_lib/store.js', {
  readBrandStatus: async () => (mem.status === undefined ? null : JSON.parse(JSON.stringify(mem.status))),
  writeBrandStatus: async d => { mem.status = JSON.parse(JSON.stringify(d)); }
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
  await ok('a new capture replaces only that channel, and keeps the others', async () => {
    let d = S.merge(null, CAP, T0);
    d = S.merge(d, { channel: 'Deliveroo', capturedAt: T0, rows: [{ brand: 'Bagel Bloom', state: 'online' }] }, T0);
    d = S.merge(d, { channel: 'Talabat', capturedAt: T0 + 1000, rows: [{ brand: 'Bagel Bloom', location: 'Motor City', state: 'paused' }] }, T0);
    assert.strictEqual(d.byChannel.Talabat.rows.length, 1);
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
    assert.strictEqual(t.liveEverywhere, 1);
    assert.strictEqual(t.withOffline, 2);
    assert.strictEqual(t.offlineListings, 2);
    assert.strictEqual(t.oldestCapture, T0);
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
  await ok('GET is open and returns the empty document before any capture', async () => {
    const r = await call({ method: 'GET' });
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

  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
