// GrubCENTER calls answer inside Vercel's limits (8 Dec 2026: /api/live was
// killed at 30 s and /api/sync-line-items at 60 s while GrubCENTER was slow).
// No network: fetch is stubbed. Run: node scripts/test-grubcenter-timeouts.js
const assert = require('assert');
const G = require('../api/_lib/grubcenter.js');
const S = require('../public/sources.js');

let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } }

(async () => {
  await t('withDeadline resolves a fast promise', async () => assert.strictEqual(await G.withDeadline(Promise.resolve(7), 100, 'x'), 7));
  await t('withDeadline rejects a slow one with code DEADLINE', async () => {
    const t0 = Date.now();
    await assert.rejects(G.withDeadline(new Promise(r => setTimeout(r, 2000)), 100, 'slow call'), e => e.code === 'DEADLINE' && /slow call took over/.test(e.message));
    assert.ok(Date.now() - t0 < 500);
  });
  await t('a hung GrubCENTER request is aborted at the per-request timeout', async () => {
    const real = global.fetch;
    global.fetch = (url, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason || new Error('aborted'))));
    const t0 = Date.now();
    try {
      await assert.rejects(G.fetchOnePage('https://example.invalid', 'orders', '1', {}, { idToken: 't' }, { attempts: 1, retries: 2, timeoutMs: 150 }), /network error/);
    } finally { global.fetch = real; }
    assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  });
  await t('worst case of the live settings fits under its deadline and 30 s', async () => {
    const p = G.LIMITS.livePage;
    const worst = p.attempts * (p.retries * p.timeoutMs + 1500 * (p.retries - 1));
    assert.ok(worst <= G.LIMITS.liveMs + 1000 && G.LIMITS.liveMs < 30_000 - 5_000, `${worst} / ${G.LIMITS.liveMs}`);
    assert.ok(G.LIMITS.lineItemsMs <= 50_000, 'line items leave 10 s of the 60 s to save');
  });
  await t('Data Sources note: last day synced, failure, quiet', async () => {
    const n = Date.parse('2026-12-07T16:00:00Z'); // 20:00 Dubai, open
    assert.match(S.lineItemsNote({ lastSync: n - 600e3, lastAttempt: n - 600e3, lastDay: '2026-12-07' }, n), /2026-12-07 synced/);
    assert.match(S.lineItemsNote({ lastSync: n - 3600e3, lastAttempt: n - 60e3, lastError: 'took over 40 s' }, n), /last run failed/);
    assert.match(S.lineItemsNote({ lastSync: n - 3 * 3600e3, lastAttempt: n - 3 * 3600e3, lastDay: '2026-12-07' }, n), /none synced since/);
    const night = Date.parse('2026-12-07T01:00:00Z'); // 05:00 Dubai, closed
    assert.match(S.lineItemsNote({ lastSync: night - 3 * 3600e3, lastAttempt: night - 3 * 3600e3, lastDay: '2026-12-06' }, night), /synced/);
    assert.strictEqual(S.lineItemsNote(null), null);
  });
  await t('yesterday counts as pulled whole only from 02:00 Dubai', async () => {
    const at = h => Date.parse(`2026-12-07T${String(h).padStart(2, '0')}:00:00Z`) - 4 * 3600e3; // Dubai hour h on 7 Dec
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(0) + 10 * 60e3), false, '00:10: still open');
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(1) + 59 * 60e3), false, '01:59');
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(2)), true, '02:00');
    assert.strictEqual(G.closesDay('2026-12-05', '2026-12-07', '2026-12-06', at(0)), true, 'older day');
    assert.strictEqual(G.closesDay('2026-12-07', '2026-12-07', '2026-12-06', at(23)), false, 'today never');
  });
  // Reading checks (8 Dec 2026 data audit).
  const N = require('../public/normalize.js');
  await t('the same dish twice in one page stays two lines; a repeat on the next page is skipped', async () => {
    const line = { orderId: 'o1', recipeName: 'Lemon Pepper Grill', quantity: 1, itemTotalPrice: 58 };
    const p1 = G.pageKeys(G.CFG.orderItemsPath, [line, { ...line }, { orderId: 'o1', recipeName: 'Rice' }]);
    assert.strictEqual(new Set(p1).size, 3);
    const p2 = G.pageKeys(G.CFG.orderItemsPath, [{ ...line }]);
    assert.ok(p1.includes(p2[0]), 'an overlapping row matches its first copy');
    const o = G.pageKeys(G.CFG.ordersPath, [{ orderId: '9' }, { orderId: '9' }]);
    assert.strictEqual(new Set(o).size, 1, 'orders still dedupe by id');
  });
  await t('a failed cancellation report never un-cancels a stored order', async () => {
    const prev = { id: '1', receivedAt: 1, cancelled: true, reason: 'Customer change the mind', postCancelled: true };
    const next = { id: '1', receivedAt: 1, cancelled: false, reason: '', postCancelled: false };
    assert.deepStrictEqual(N.keepCancellation(prev, next, () => false), { ...next, cancelled: true, reason: prev.reason, postCancelled: true });
    assert.strictEqual(N.keepCancellation(prev, next, () => true), next, 'a report that came back can clear it (reopened)');
    assert.strictEqual(N.keepCancellation(null, next, () => false), next);
  });
  await t('live view: no cancellation report means no cancellation fields', async () => {
    const sale = { orderId: 'L1', brandName: 'Bagel Bloom', orderChannel: 'Talabat', orderCreatedTime: '2026-12-08T10:00:00Z', grossPrice: 50, netPrice: 47.62 };
    const off = G.liveNormalize([sale], null, null);
    assert.strictEqual(off.length, 1); assert.strictEqual(off[0].cancelled, null);
    const on = G.liveNormalize([sale], [{ orderId: 'L1', reason: 'Out of stock' }], null);
    assert.strictEqual(on[0].cancelled, true);
  });
  await t('brands missing from the official list are reported', async () => {
    const d = G.droppedBrandsOf([{ brand: 'Smash & Stack' }, { brand: 'Smash & Stack' }, { brand: 'Bagel Bloom' }, { brand: 'TEST BRAND' }], new Set(['bagel bloom']));
    assert.deepStrictEqual(d, [{ brand: 'Smash & Stack', orders: 2 }]);
    assert.match(S.droppedBrandsNote(d), /Smash & Stack \(2\)/);
    assert.strictEqual(S.droppedBrandsNote([]), null);
    const list = require('../data/official_foodhive_brands.json').map(b => b.toLowerCase());
    ['the healthy society', 'house of healthy bowl', 'smash & stack'].forEach(b => assert.ok(list.includes(b), b));
  });
  await t('an empty line pull keeps a day that already has lines', async () => {
    const at = Date.parse('2026-12-17T10:00:00Z');
    assert.strictEqual(G.emptyPullKeepsLines([], [{ at }], '2026-12-17'), true);
    assert.strictEqual(G.emptyPullKeepsLines([], [{ at }], '2026-12-18'), false, 'other days are not kept');
    assert.strictEqual(G.emptyPullKeepsLines([{ at }], [{ at }], '2026-12-17'), false, 'a real pull replaces the day');
    assert.strictEqual(G.emptyPullKeepsLines([], [], '2026-12-17'), false, 'nothing stored: an empty day is fine');
  });
  await t('import dates without a zone are Dubai time, whatever the viewer\'s zone', () => {
    const N = require('../public/normalize.js');
    const z = '2026-11-15T19:50:00.000Z';
    for (const v of ['2026-11-15 23:50', '2026-11-15T23:50:00', '15/11/2026 23:50']) assert.strictEqual(new Date(N.toDate(v)).toISOString(), z, v);
    assert.strictEqual(new Date(N.toDate(46341.5)).toISOString(), '2026-11-15T08:00:00.000Z', 'Excel serial, noon Dubai');
    assert.strictEqual(new Date(N.toDate('2026-11-15T23:50:00Z')).toISOString(), '2026-11-15T23:50:00.000Z', 'a zone is kept');
    // An Excel date cell (SheetJS cellDates) is built in the reader's zone: its wall clock is Dubai.
    assert.strictEqual(new Date(N.toDate(new Date(2026, 10, 15, 23, 50))).toISOString(), z, 'Date cell');
    // Day first, before Date.parse (which reads 05/12 as 12 May).
    assert.strictEqual(new Date(N.toDate('05/12/2026 22:00')).toISOString(), '2026-12-05T18:00:00.000Z', 'dd/mm');
    assert.strictEqual(new Date(N.toDate('05/12/2026 10:00 PM')).toISOString(), '2026-12-05T18:00:00.000Z', 'dd/mm with PM');
    assert.strictEqual(new Date(N.toDate('Dec 5, 2026 10:00 PM')).toISOString(), '2026-12-05T18:00:00.000Z', 'month-name text');
    assert.strictEqual(new Date(N.toDate('Sat, 05 Dec 2026 18:00:00 GMT')).toISOString(), '2026-12-05T18:00:00.000Z', 'GMT text kept');
    assert.strictEqual(new Date(N.toDate('5-Dec-2026 22:00')).toISOString(), '2026-12-05T18:00:00.000Z', 'a dash in the date is not a zone');
    assert.strictEqual(new Date(N.toDate('2026-12-05T22:00:00+04:00')).toISOString(), '2026-12-05T18:00:00.000Z', 'offset kept');
  });
  await t('formulaNet restates an old stored netSales from the receipt', () => {
    const N = require('../public/normalize.js');
    assert.strictEqual(N.formulaNet({ receiptTotal: 93, discount: 30, netSales: 59.945 }).netSales, 60);
    const same = { receiptTotal: 105, discount: 0, netSales: 100 };
    assert.strictEqual(N.formulaNet(same), same, 'already right: same object');
    const noReceipt = { netSales: 5 };
    assert.strictEqual(N.formulaNet(noReceipt), noReceipt, 'no receipt: keeps netSales');
  });
  await t('a GrubCENTER reply in an unknown shape is a failure, not an empty day', async () => {
    assert.deepStrictEqual(G.rowsOf({ rows: [1] }), [1]);
    assert.deepStrictEqual(G.rowsOf({ data: [] }), []);
    assert.deepStrictEqual(G.rowsOf(null), []);
    assert.throws(() => G.rowsOf({ message: 'gateway', status: 'ok' }), /no rows/);
  });
  await t('a fresh order without prep times keeps the stored ones', async () => {
    const N = require('../public/normalize.js');
    const prev = { id: 'a', startedAt: 1000, preparedAt: 2000, stdAt: 2600, deliveredAt: 3000 };
    const next = { id: 'a', startedAt: null, preparedAt: 2500, stdAt: null };
    assert.deepStrictEqual(N.keepTimes(prev, next), { id: 'a', startedAt: 1000, preparedAt: 2500, stdAt: 2600, deliveredAt: 3000 });
    assert.strictEqual(N.keepTimes(null, next), next);
  });
  await t('a pull past its deadline starts no day and lists every day as failed (stored rows kept)', async () => {
    const real = global.fetch; let calls = 0;
    global.fetch = () => { calls++; return Promise.reject(new Error('should not fetch')); };
    try {
      const r = await G.fetchPaged('orders', '2026-12-20', '2026-12-22', 25, { claims: { partnerId: '1' }, idToken: 't' }, Date.now() - 1);
      assert.strictEqual(calls, 0);
      assert.strictEqual(r.length, 0);
      assert.ok(r.cutShort);
      assert.deepStrictEqual(r.failedDays, ['2026-12-22', '2026-12-21', '2026-12-20']); // newest first
    } finally { global.fetch = real; }
  });
  await t('line items: an outage gap is pulled oldest first, one day at a time', async () => {
    const P = G.lineItemPlan;
    assert.deepStrictEqual(P('2026-12-24', '2026-12-26', '2026-12-25').day, '2026-12-25'); // normal: yesterday
    assert.strictEqual(P('2026-12-25', '2026-12-26', '2026-12-25').day, '2026-12-26');     // closed: today
    assert.strictEqual(P('2026-12-21', '2026-12-26', '2026-12-25').day, '2026-12-22');     // gap: oldest first
    assert.strictEqual(P(null, '2026-12-26', '2026-12-25').day, '2026-12-25');             // first run
    const old = P('2026-12-01', '2026-12-26', '2026-12-25');                               // past 7 days: given up, named
    assert.strictEqual(old.day, '2026-12-19');
    assert.deepStrictEqual(old.skipped, ['2026-12-02', '2026-12-18']);
  });
  console.log(`\n${pass} passed${fail ? `, ${fail} failed` : ''}`);
  process.exit(fail ? 1 : 0);
})();
