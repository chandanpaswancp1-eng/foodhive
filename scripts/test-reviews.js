#!/usr/bin/env node
/* Daily aggregator reviews: the rules in public/reviews.js. Synthetic data only.
 * Run: node scripts/test-reviews.js */
const assert = require('assert');
const R = require('../public/reviews.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

const row = (over = {}) => Object.assign({ date: '2026-12-10', channel: 'Talabat', brand: 'Bagel Bloom', location: 'Motor City', stars: { '5': 4, '4': 2, '3': 1, '2': 0, '1': 3 } }, over);
const cap = (rows, channel = 'Talabat') => ({ channel, rows });

t('the review purge day is the Dubai day (02:00 Dubai is the next day in UTC terms)', () => {
  const { dubaiDateKey } = require('../api/_lib/dubai-calendar.js');
  // 22:00 UTC on 14 Dec is 02:00 on 15 Dec in Dubai.
  assert.strictEqual(dubaiDateKey(Date.parse('2026-12-14T22:00:00Z')), '2026-12-15');
  assert.strictEqual(dubaiDateKey(Date.parse('2026-12-14T19:59:59Z')), '2026-12-14');
});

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


// ---- review items (names and comments) ----
const crypto = require('crypto');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const item = (over = {}) => Object.assign({ id: sha('portal-review-1'), date: '2026-12-10', channel: 'Talabat', brand: 'Bagel Bloom', location: 'Motor City', stars: 2, name: 'Sara A.', comment: 'Cold food' }, over);
const icap = (items, channel = 'Talabat') => ({ channel, items });

t('scrub blanks emails, phone numbers and long digit runs', () => {
  assert.strictEqual(R.scrub('mail me at sara@example.com now'), 'mail me at [removed] now');
  assert.strictEqual(R.scrub('call +971 50 123 4567 please'), 'call [removed] please');
  assert.strictEqual(R.scrub('order 123456789012'), 'order [removed]');
  assert.strictEqual(R.scrub('cold at 10:30 on 2026-12-10'), 'cold at 10:30 on 2026-12-10', 'times and dates stay');
  assert.strictEqual(R.scrub('  a\n\tb  '), 'a b');
});

t('validateItems accepts a well formed capture', () => {
  assert.strictEqual(R.validateItems(icap([item()])), null);
});

t('validateItems refuses fields outside the list, a bad id, stars out of range, long text', () => {
  assert.ok(R.validateItems(icap([item({ phone: '0501234567' })])).includes('not allowed'));
  assert.ok(R.validateItems(icap([item({ id: 'abc' })])).includes('id'));
  assert.ok(R.validateItems(icap([item({ stars: 6 })])).includes('stars'));
  assert.ok(R.validateItems(icap([item({ stars: 0 })])).includes('stars'));
  assert.ok(R.validateItems(icap([item({ name: 'x'.repeat(81) })])).includes('name'));
  assert.ok(R.validateItems(icap([item({ comment: 'x'.repeat(1001) })])).includes('comment'));
});

t('cleanItem scrubs name and comment and keeps only stored fields', () => {
  const c = R.cleanItem(item({ name: 'Sara 971501234567', comment: 'ring me sara@x.io' }));
  assert.strictEqual(c.name, 'Sara [removed]');
  assert.strictEqual(c.comment, 'ring me [removed]');
  assert.deepStrictEqual(Object.keys(c).sort(), ['brand', 'channel', 'comment', 'date', 'id', 'location', 'name', 'stars']);
});

t('mergeItems replaces the channel days a capture covers and dedupes by id', () => {
  const old = [item({ id: sha('a'), date: '2026-12-09' }), item({ id: sha('b'), date: '2026-12-10' }), item({ id: sha('c'), channel: 'Deliveroo', date: '2026-12-10', brand: 'X' })];
  const merged = R.mergeItems(old, icap([item({ id: sha('d'), date: '2026-12-10' }), item({ id: sha('d'), date: '2026-12-10', comment: 'newer' })]));
  const ids = merged.map(r => r.id).sort();
  assert.ok(!ids.includes(sha('b')), 'the replaced day loses its old review');
  assert.ok(ids.includes(sha('a')) && ids.includes(sha('c')), 'other days and channels are kept');
  assert.strictEqual(merged.filter(r => r.id === sha('d')).length, 1, 'a repeated id is kept once');
  assert.strictEqual(merged.find(r => r.id === sha('d')).comment, 'newer', 'the later copy wins');
});

t('counts derived from items match the list exactly', () => {
  const items = [item({ id: sha('1'), stars: 5 }), item({ id: sha('2'), stars: 1 }), item({ id: sha('3'), stars: 3 })];
  const counts = R.countsFromItems(items.map(R.cleanItem));
  const s = R.summary(counts);
  assert.strictEqual(s.positive, 1);
  assert.strictEqual(s.negative, 2);
  assert.strictEqual(s.total, items.length);
});

t('retention: purgeItems keeps 365 days, monthExpired drops whole old months', () => {
  const today = '2026-12-18';
  assert.strictEqual(R.retainFrom(today), '2025-12-18');
  const kept = R.purgeItems([item({ date: '2025-12-17' }), item({ date: '2025-12-18' })], today);
  assert.deepStrictEqual(kept.map(r => r.date), ['2025-12-18']);
  assert.strictEqual(R.monthExpired('2025-11', today), true);
  assert.strictEqual(R.monthExpired('2025-12', today), false, 'December 2025 still holds days in the window');
});

t('filterItems narrows by range, channel, brand and negative, newest first', () => {
  const items = [
    item({ id: sha('1'), date: '2026-12-09', stars: 2 }),
    item({ id: sha('2'), date: '2026-12-11', stars: 5 }),
    item({ id: sha('3'), date: '2026-12-10', stars: 1, channel: 'Deliveroo', brand: 'Y' })
  ];
  assert.deepStrictEqual(R.filterItems(items, { from: '2026-12-10', to: '2026-12-31' }).map(r => r.date), ['2026-12-11', '2026-12-10']);
  assert.deepStrictEqual(R.filterItems(items, { negative: true }).map(r => r.id), [sha('3'), sha('1')]);
  assert.strictEqual(R.filterItems(items, { channel: 'Deliveroo' }).length, 1);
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
    handler(Object.assign({ method: 'GET', url: '/api/reviews', headers: { 'x-hr-pin': process.env.HR_PIN }, socket: { remoteAddress: '10.1.1.1' } }, req), res);
  });
}

(async () => {
  await (async function () {
    const refused = await call({ method: 'POST', body: null, headers: {} });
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
  const anon = await call({ method: 'GET', url: '/api/reviews?from=2026-11-01&to=2026-12-31', headers: {} });
  assert.strictEqual(anon.code, 401, 'reading needs a sign-in');
  passed++; console.log('ok   a read without a sign-in is refused');
  const bad = await call({ method: 'GET', url: '/api/reviews?from=2026-12-31&to=2026-12-01' });
  assert.strictEqual(bad.code, 400, 'reversed range is refused');
  passed++; console.log('ok   a reversed range is refused');
  // ---- items through the endpoint ----
  const posted = await new Promise(resolve => {
    const { Readable } = require('stream');
    const body = JSON.stringify({ channel: 'Keeta 2.0', items: [
      { id: sha('k1'), date: '2026-12-12', channel: 'Keeta 2.0', brand: 'Yo Pasta', location: 'Motor City', stars: 1, name: 'Omar K', comment: 'Late. call 0501234567' },
      { id: sha('k2'), date: '2026-12-12', channel: 'Keeta 2.0', brand: 'Yo Pasta', location: 'Motor City', stars: 5, name: 'Lina', comment: 'Great' }
    ] });
    const stream = Readable.from([Buffer.from(body)]);
    stream.headers = { 'x-hr-pin': process.env.HR_PIN, 'content-type': 'application/json' };
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
    handler(Object.assign(stream, { method: 'POST', url: '/api/reviews', headers: stream.headers, socket: { remoteAddress: '10.1.1.3' } }), res);
  });
  assert.strictEqual(posted.code, 200, JSON.stringify(posted.body));
  assert.strictEqual(posted.body.items, 2);
  const stored = docs['review_items_2026-12.json'].items;
  assert.strictEqual(stored.length, 2, 'both reviews stored');
  assert.ok(stored.every(r => !('phone' in r)), 'no extra fields');
  assert.ok(stored.find(r => r.stars === 1).comment.includes('[removed]'), 'phone number scrubbed from the comment');
  const withItems = await call({ method: 'GET', url: '/api/reviews?from=2026-12-01&to=2026-12-31&negative=1' });
  assert.strictEqual(withItems.code, 200);
  assert.strictEqual(withItems.body.items.length, 1, 'negative filter keeps the 1-star review');
  assert.strictEqual(withItems.body.items[0].name, 'Omar K');
  assert.strictEqual(withItems.body.summary.total, 10 + 2, 'December: the Talabat row (10) plus the two Keeta reviews (2)');
  passed++; console.log('ok   a review capture stores names, scrubs the comment and reads back with the negative filter');

  // Retention: an item far in the past is dropped when a capture is saved.
  const oldDate = '2020-03-04';
  const { Readable: R2 } = require('stream');
  const oldBody = JSON.stringify({ channel: 'Noon', items: [{ id: sha('old'), date: oldDate, channel: 'Noon', brand: 'Y', stars: 2, name: 'Old', comment: '' }] });
  const s2 = R2.from([Buffer.from(oldBody)]); s2.headers = { 'x-hr-pin': process.env.HR_PIN, 'content-type': 'application/json' };
  await new Promise(resolve => {
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve(b); return this; } };
    handler(Object.assign(s2, { method: 'POST', url: '/api/reviews', headers: s2.headers, socket: { remoteAddress: '10.1.1.4' } }), res);
  });
  assert.deepStrictEqual(docs['review_items_' + oldDate.slice(0, 7) + '.json'].items, [], 'a review past 12 months is not kept');
  passed++; console.log('ok   a review past the 12-month window is not kept');

  // A capture with both items and rows is refused.
  const both = await new Promise(resolve => {
    const { Readable: R3 } = require('stream');
    const b = JSON.stringify({ channel: 'Noon', items: [{ id: sha('x'), date: '2026-12-01', channel: 'Noon', brand: 'Y', stars: 3 }], rows: [] });
    const st = R3.from([Buffer.from(b)]); st.headers = { 'x-hr-pin': process.env.HR_PIN, 'content-type': 'application/json' };
    const res = { headers: {}, code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(x) { resolve({ code: this.code, body: x }); return this; } };
    handler(Object.assign(st, { method: 'POST', url: '/api/reviews', headers: st.headers, socket: { remoteAddress: '10.1.1.5' } }), res);
  });
  assert.strictEqual(both.code, 400);
  passed++; console.log('ok   items and rows in one capture are refused');

  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });

