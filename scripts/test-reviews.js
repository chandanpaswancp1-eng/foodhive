#!/usr/bin/env node
/* Daily aggregator reviews: the rules in public/reviews.js. Synthetic data only.
 * Run: node scripts/test-reviews.js */
const assert = require('assert');
const R = require('../public/reviews.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

const row = (over = {}) => Object.assign({ date: '2026-12-10', channel: 'Talabat', brand: 'Bagel Bloom', location: 'Motor City', stars: { '5': 4, '4': 2, '3': 1, '2': 0, '1': 3 } }, over);
const cap = (rows, channel = 'Talabat') => ({ channel, rows });

t('positive is 4 and 5 stars, negative is 1 to 3', () => {
  const s = R.summary([row()]);
  assert.strictEqual(s.positive, 6);
  assert.strictEqual(s.negative, 4);
  assert.strictEqual(s.total, 10);
  assert.strictEqual(s.negativePct, 0.4);
  assert.strictEqual(s.polarity, 0.2);
});

t('an empty range has no percentages (never NaN)', () => {
  const s = R.summary([]);
  assert.strictEqual(s.total, 0);
  assert.strictEqual(s.negativePct, null);
  assert.strictEqual(s.polarity, null);
});

t('a filter narrows the totals to one channel or brand', () => {
  const rows = [row(), row({ channel: 'Deliveroo', stars: { '5': 10, '4': 0, '3': 0, '2': 0, '1': 0 } })];
  assert.strictEqual(R.summary(rows, r => r.channel === 'Deliveroo').positive, 10);
  assert.strictEqual(R.summary(rows, r => r.channel === 'Talabat').negative, 4);
});

t('validate accepts a well formed capture', () => {
  assert.strictEqual(R.validate(cap([row()])), null);
});

t('validate refuses any field that could hold a customer detail', () => {
  for (const extra of ['comment', 'customer', 'name', 'orderId', 'text']) {
    const err = R.validate(cap([row({ [extra]: 'Ali' })]));
    assert.ok(err && err.includes('not allowed'), extra + ' should be refused');
  }
});

t('validate refuses an unknown channel, a bad date, a bad star key and a negative count', () => {
  assert.ok(R.validate(cap([row()], 'Uber')));
  assert.ok(R.validate(cap([row({ date: '10/12/2026' })])));
  assert.ok(R.validate(cap([row({ stars: { '6': 1 } })])));
  assert.ok(R.validate(cap([row({ stars: { '5': -1 } })])));
  assert.ok(R.validate(cap([row({ stars: { '5': 1.5 } })])));
});

t('validate refuses a row whose channel differs from the capture', () => {
  assert.ok(R.validate(cap([row({ channel: 'Keeta 2.0' })], 'Talabat')));
});

t('merge replaces only the days a capture covers, for that channel', () => {
  const old = [
    row({ date: '2026-12-09', stars: { '5': 1, '4': 0, '3': 0, '2': 0, '1': 0 } }),
    row({ date: '2026-12-10', stars: { '5': 9, '4': 0, '3': 0, '2': 0, '1': 0 } }),
    row({ channel: 'Deliveroo', date: '2026-12-10', stars: { '5': 7, '4': 0, '3': 0, '2': 0, '1': 0 } })
  ];
  const merged = R.merge(old, cap([row({ date: '2026-12-10', stars: { '5': 2, '4': 0, '3': 0, '2': 0, '1': 0 } })]));
  const talabat10 = merged.filter(r => r.channel === 'Talabat' && r.date === '2026-12-10');
  assert.strictEqual(talabat10.length, 1);
  assert.strictEqual(talabat10[0].stars['5'], 2, 'the 10 Dec day is replaced');
  assert.strictEqual(merged.filter(r => r.channel === 'Talabat' && r.date === '2026-12-09')[0].stars['5'], 1, 'other days are kept');
  assert.strictEqual(merged.filter(r => r.channel === 'Deliveroo')[0].stars['5'], 7, 'other channels are kept');
});

t('merging the same capture twice gives the same rows', () => {
  const c = cap([row()]);
  const once = R.merge([], c);
  assert.deepStrictEqual(R.merge(once, c), once);
});

t('clean keeps only known fields and fills missing star counts with 0', () => {
  const r = R.clean({ date: '2026-12-10', channel: 'Noon', brand: '  Yo Pasta ', location: null, stars: { '5': 3 } });
  assert.deepStrictEqual(r.stars, { '1': 0, '2': 0, '3': 0, '4': 0, '5': 3 });
  assert.strictEqual(r.brand, 'Yo Pasta');
  assert.strictEqual(r.location, null);
});

t('byDay gives one point per day, in date order', () => {
  const pts = R.byDay([row({ date: '2026-12-11' }), row({ date: '2026-12-09' }), row({ date: '2026-12-11' })]);
  assert.deepStrictEqual(pts.map(p => p.date), ['2026-12-09', '2026-12-11']);
  assert.strictEqual(pts[1].positive, 12);
});

t('monthsBetween lists each month in a range, across a year end', () => {
  assert.deepStrictEqual(R.monthsBetween('2026-11-20', '2027-01-03'), ['2026-11', '2026-12', '2027-01']);
  assert.deepStrictEqual(R.monthsBetween('2026-12-01', '2026-12-31'), ['2026-12']);
  assert.deepStrictEqual(R.monthsBetween('2026-12-31', '2026-12-01'), [], 'reversed range is empty');
  assert.deepStrictEqual(R.monthsBetween('bad', '2026-12-01'), []);
});


// The endpoint, with the store replaced by an in-memory one.
const path = require('path');
const docs = {};
const storePath = require.resolve('../api/_lib/store.js');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  readDoc: async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k]))),
  writeDoc: async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); },
  withLock: async (_n, fn) => fn(),
  assertWritable: () => {}
} };
process.env.HR_PIN = 'test-pin-reviews-123456';
const TG = require('../api/_lib/team-guard.js');
TG.useTeamIo({ readDoc: async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k]))), writeDoc: async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() });
const handler = require('../api/reviews.js');

function call(req) {
  return new Promise(resolve => {
    const res = { headers: {}, code: 200, body: null, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; resolve(this); return this; }, end() { resolve(this); } };
    handler(Object.assign({ method: 'GET', url: '/api/reviews', headers: {}, socket: { remoteAddress: '10.1.1.1' } }, req), res);
  });
}

(async () => {
  await (async function () {
    const refused = await call({ method: 'POST', body: null });
    assert.strictEqual(refused.code, 401, 'a capture needs the PIN');
    assert.ok(!('rows' in (refused.body || {})));
    passed++; console.log('ok   a capture without the PIN is refused');
  })();
  await (async function () {
    const body = JSON.stringify({ channel: 'Talabat', rows: [row({ date: '2026-12-10' }), row({ date: '2026-11-30', brand: 'Yo Pasta' })] });
    const { Readable } = require('stream');
    const stream = Readable.from([Buffer.from(body)]);
    stream.headers = { 'x-hr-pin': process.env.HR_PIN, 'content-type': 'application/json' };
    const saved = await new Promise(resolve => {
      const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
      handler(Object.assign(stream, { method: 'POST', url: '/api/reviews', headers: stream.headers, socket: { remoteAddress: '10.1.1.2' } }), res);
    });
    assert.strictEqual(saved.code, 200, JSON.stringify(saved.body));
    assert.deepStrictEqual(saved.body.saved.map(x => x.month).sort(), ['2026-11', '2026-12'], 'split by month');
    assert.ok(docs['reviews_2026-12.json'] && docs['reviews_2026-11.json'], 'one document per month');
    passed++; console.log('ok   a capture is saved per month, split at the month boundary');
  })();
  const out = await call({ method: 'GET', url: '/api/reviews?from=2026-11-01&to=2026-12-31' });
  assert.strictEqual(out.code, 200);
  assert.strictEqual(out.body.summary.total, 10 + 10, 'both months are read');
  assert.strictEqual(out.body.byChannel.Talabat.total, 20);
  assert.strictEqual(out.body.byChannel.Deliveroo.total, 0);
  passed++; console.log('ok   the read sums the saved months, by channel');
  const bad = await call({ method: 'GET', url: '/api/reviews?from=2026-12-31&to=2026-12-01' });
  assert.strictEqual(bad.code, 400, 'reversed range is refused');
  passed++; console.log('ok   a reversed range is refused');
  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });

