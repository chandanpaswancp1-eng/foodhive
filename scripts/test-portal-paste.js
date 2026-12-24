#!/usr/bin/env node
/* Tests for api/_lib/portal-paste.js: noon payment lines from a capture are
 * stored per month, replacing only Noon's rows in the covered months. In-memory
 * store and synthetic numbers only. Run: node scripts/test-portal-paste.js */
const assert = require('assert');
const { applyNoonCaptures } = require('../api/_lib/portal-paste.js');
const FHBooks = require('../public/fin-workbooks.js');
const FHEntries = require('../public/finance-entries.js');

let n = 0;
function test(name, fn) { return Promise.resolve(fn()).then(() => { n++; console.log('ok', name); }); }

function memoryIo(seed) {
  const m = new Map(Object.entries(seed || {}).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))]));
  return { m, readDoc: async k => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : null), writeDoc: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } };
}

const wallet = lines => ({ path: '/_food-restaurant/finance/wallet', method: 'POST', status: 200, body: { status: 'success', data: { lines } } });
const pay = (date, amount, ps, pe) => ({ entryType: 'payment', date, amount: -amount, periodStart: ps, periodEnd: pe, referenceNr: 'bt_0000000000000000' });

const decKey = FHBooks.portalMonthKey('2026-12');
const novKey = FHBooks.portalMonthKey('2026-11');
const seed = {
  [FHBooks.PORTAL_INDEX_KEY]: { months: ['2026-11', '2026-12'], asOf: '2026-12-01', portals: 'x', savedAt: 1 },
  [decKey]: { savedAt: 1, data: { payouts: [
    { channel: 'Noon', paidOn: '2026-12-02', paid: 111, periodFrom: '2026-11-20', periodTo: '2026-12-01' },
    { channel: 'Talabat', paidOn: '2026-12-03', paid: 222, periodFrom: '2026-11-25', periodTo: '2026-12-02' },
  ], itemised: [], open: [] } },
  [novKey]: { savedAt: 1, data: { payouts: [{ channel: 'Noon', paidOn: '2026-11-22', paid: 333, periodFrom: '2026-11-08', periodTo: '2026-11-22' }], itemised: [], open: [] } },
};

(async () => {
  await test('noon payment lines replace Noon rows in covered months only', async () => {
    const io = memoryIo(seed);
    const r = await applyNoonCaptures([wallet([pay('2026-12-07', 1000, '2026-11-23', '2026-12-07')])], 99, io);
    assert.strictEqual(r.payouts, 1);
    assert.deepStrictEqual(r.months, ['2026-12']);
    const dec = io.m.get(decKey).data.payouts.map(p => p.channel + ' ' + p.paidOn + ' ' + p.paid);
    assert.deepStrictEqual(dec, ['Noon 2026-12-07 1000', 'Talabat 2026-12-03 222']);
    // November was not in the paste, so its Noon row stays.
    assert.strictEqual(io.m.get(novKey).data.payouts[0].paid, 333);
  });

  await test('stored data has no bank reference and the index and stamp move', async () => {
    const io = memoryIo(seed);
    await applyNoonCaptures([wallet([pay('2026-12-07', 1000, '2026-11-23', '2026-12-07')])], 99, io);
    assert.ok(!JSON.stringify([...io.m.values()]).includes('bt_'), 'a bank reference was stored');
    assert.strictEqual(io.m.get(FHBooks.PORTAL_INDEX_KEY).savedAt, 99);
    assert.strictEqual(io.m.get(FHEntries.REF_INDEX_KEY).fin_portal, 99);
  });

  await test('a new month is created and added to the index', async () => {
    const io = memoryIo(seed);
    const r = await applyNoonCaptures([wallet([pay('2027-01-04', 500, '2026-12-08', '2027-01-04')])], 5, io);
    assert.deepStrictEqual(r.months, ['2027-01']);
    assert.deepStrictEqual(io.m.get(FHBooks.PORTAL_INDEX_KEY).months, ['2026-11', '2026-12', '2027-01']);
  });

  await test('captures that are not noon wallet payments change nothing', async () => {
    const io = memoryIo(seed);
    const before = JSON.stringify([...io.m.entries()]);
    const statementOnly = wallet([Object.assign(pay('2026-12-07', 1, '2026-11-23', '2026-12-07'), { entryType: 'statement' })]);
    const other = { path: '/api/orders', method: 'GET', status: 200, body: { lines: [] } };
    const r = await applyNoonCaptures([statementOnly, other], 9, io);
    assert.deepStrictEqual(r, { payouts: 0, months: [] });
    assert.strictEqual(JSON.stringify([...io.m.entries()]), before);
  });

  await test('a portal file import keeps the noon rows a capture saved when the file has no noon rows', async () => {
    const io = memoryIo(seed);
    io.withLock = (name, fn) => fn();
    await applyNoonCaptures([wallet([pay('2026-12-07', 1000, '2026-11-23', '2026-12-07')])], 99, io);
    const { handle } = require('../api/entries.js');
    const r = await handle({ method: 'POST', query: {}, body: { fin: 'portal', data: { asOf: '2026-12-23', portals: 'x',
      payouts: [{ channel: 'Talabat', periodFrom: '2026-12-04', periodTo: '2026-12-10', paidOn: '2026-12-14', paid: 444, ref: 't' }], itemised: [], open: [] } } }, io);
    assert.strictEqual(r.status, 200);
    const dec = io.m.get(decKey).data.payouts.map(p => p.channel + ' ' + p.paidOn + ' ' + p.paid).sort();
    assert.deepStrictEqual(dec, ['Noon 2026-12-07 1000', 'Talabat 2026-12-14 444']);
    assert.strictEqual(io.m.get(novKey).data.payouts[0].paid, 333, 'a month the file does not touch stays');
  });

  console.log(`\n${n} tests passed`);
})().catch(e => { console.error(e); process.exit(1); });
