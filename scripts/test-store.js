#!/usr/bin/env node
/* End-to-end test of api/_lib/store.js against the Neon database in
 * DATABASE_URL. It writes only to its own feed ("test") and keys
 * ("test/..."), and removes them afterwards, so it is safe on production.
 *
 *   npm run test:store */
const assert = require('assert');
const store = require('../api/_lib/store');
const { db } = require('../api/_lib/db');

const FEED = 'test';
let passed = 0;
const ok = (name) => { passed++; console.log('  ✓ ' + name); };

(async () => {
  try {
    // Lists: write, read back, replace.
    const orders = [
      { id: 't1', receivedAt: 1795000000000, acceptedAt: null, brand: 'Burgero', netSales: 37.99976, cancelled: false, status: 'PLACED', deliveryCharges: null, futureField: { a: 1 } },
      { id: 't2', receivedAt: 1795000001000, acceptedAt: 1795000002000, brand: 'Zaataria', netSales: 12.5, cancelled: true }
    ];
    await store.writeRows(store.TABLES.orders, FEED, orders);
    assert.deepStrictEqual(await store.readRows(store.TABLES.orders, FEED, null), orders);
    ok('orders: write then read gives the same records (nulls, optional and unknown fields kept)');

    await store.writeRows(store.TABLES.orders, FEED, [orders[1]]);
    assert.deepStrictEqual(await store.readRows(store.TABLES.orders, FEED, null), [orders[1]]);
    ok('orders: a write replaces the feed');

    const lines = Array.from({ length: 12000 }, (_, i) => ({ orderId: 't' + (i % 50), item: 'Item ' + i, qty: 1, unitPrice: 6.3, lineTotal: 6.3, at: 1795000000000 + i }));
    const t0 = Date.now();
    await store.writeRows(store.TABLES.orderItems, FEED, lines);
    const back = await store.readRows(store.TABLES.orderItems, FEED, null);
    assert.strictEqual(back.length, lines.length);
    // Fields a record never had stay absent rather than coming back null.
    assert.deepStrictEqual(back, lines);
    ok(`order items: 12,000 rows written and read in order (${Date.now() - t0} ms)`);

    // Day grouping: writes touch only changed days, reads only fetch them.
    const DAY = 864e5, T0 = Date.UTC(2026, 10, 1, 8);
    const multi = [];
    for (let d = 0; d < 5; d++) for (let i = 0; i < 3; i++) multi.push({ id: `m${d}-${i}`, receivedAt: T0 + d * DAY + i * 60000, brand: 'B' + i, netSales: d + i / 10, cancelled: false });
    multi.push({ id: 'nodate', receivedAt: null, brand: 'X', netSales: 0, cancelled: false });
    let r = await store.writeRows(store.TABLES.orders, FEED, multi);
    assert.strictEqual(r.wrote, multi.length);
    const fresh = () => { delete require.cache[require.resolve('../api/_lib/store')]; return require('../api/_lib/store'); };
    const sameSet = (a, b) => assert.deepStrictEqual([...a].sort((x, y) => x.id.localeCompare(y.id)), [...b].sort((x, y) => x.id.localeCompare(y.id)));
    sameSet(await fresh().readRows(store.TABLES.orders, FEED), multi);
    ok('days: a new instance reads every record back (incl. one with no date)');

    r = await store.writeRows(store.TABLES.orders, FEED, multi);
    assert.strictEqual(r.wrote, 0);
    ok('days: writing the same list writes nothing');

    const edited = multi.map(o => (o.id === 'm2-1' ? { ...o, netSales: 99 } : o));
    r = await store.writeRows(store.TABLES.orders, FEED, edited);
    assert.deepStrictEqual(r.changed, ['2026-11-03']);
    assert.strictEqual(r.wrote, 3);
    const other = fresh();
    sameSet(await other.readRows(store.TABLES.orders, FEED), edited);
    ok('days: one edited order rewrites only its day (3 rows)');

    const dropped = edited.filter(o => !o.id.startsWith('m4-'));
    await store.writeRows(store.TABLES.orders, FEED, dropped);
    sameSet(await other.readRows(store.TABLES.orders, FEED), dropped);
    ok('days: a removed day disappears, and an instance holding the old copy sees it');

    // Rows left by the previous deployment (no day, no version) are read
    // whole and regrouped by the next write.
    await db().$executeRawUnsafe('DELETE FROM feed_versions WHERE feed = $1', FEED);
    await db().$executeRawUnsafe('DELETE FROM feed_days WHERE feed = $1', FEED);
    await db().$executeRawUnsafe(`UPDATE orders SET day = '' WHERE feed = $1`, FEED);
    sameSet(await fresh().readRows(store.TABLES.orders, FEED), dropped);
    r = await store.writeRows(store.TABLES.orders, FEED, dropped);
    assert.strictEqual(r.wrote, dropped.length);
    const [{ n: blank }] = await db().$queryRawUnsafe(`SELECT count(*)::int AS n FROM orders WHERE feed = $1 AND day = ''`, FEED);
    assert.strictEqual(blank, 1);
    ok('days: rows from before day grouping are read whole and regrouped on the next write');

    // Real feeds stay separate from the test feed.
    const gc = await store.readOrders();
    assert.ok(!gc.some(o => o.id === 't1' || o.id === 't2'));
    ok(`grubcenter feed untouched (${gc.length} orders)`);

    // Documents.
    await store.writeDoc('test/doc.json', { lastSync: 1, nested: { list: [1, 2] } });
    assert.deepStrictEqual(await store.readDoc('test/doc.json', null), { lastSync: 1, nested: { list: [1, 2] } });
    await store.writeDoc('test/doc.json', null);
    assert.strictEqual(await store.readDoc('test/doc.json', 'fallback'), null);
    assert.strictEqual(await store.readDoc('test/missing.json', 'fallback'), 'fallback');
    ok('documents: upsert, stored null, missing key gives the fallback');

    await store.writeDoc('test/big.json', { rows: [1, 2, 3] });
    const [{ at: at1 }] = await db().$queryRawUnsafe(`SELECT updated_at AS at FROM documents WHERE key = 'test/big.json'`);
    await store.writeDoc('test/big.json', { rows: [1, 2, 3] });
    const [{ at: at2 }] = await db().$queryRawUnsafe(`SELECT updated_at AS at FROM documents WHERE key = 'test/big.json'`);
    assert.strictEqual(+at2, +at1);
    const reader = fresh();
    assert.deepStrictEqual(await reader.readDoc('test/big.json', null), { rows: [1, 2, 3] });
    const held = await reader.readDoc('test/big.json', null);
    held.rows.push(4);
    assert.deepStrictEqual(await reader.readDoc('test/big.json', null), { rows: [1, 2, 3] });
    await store.writeDoc('test/big.json', { rows: [9] });
    assert.deepStrictEqual(await reader.readDoc('test/big.json', null), { rows: [9] });
    ok('documents: an unchanged write is skipped; a held copy is reused, never shared, and refreshed on change');

    // Webhook events.
    await store.putUpEvent('test-a.json', { biz_id: 1, order: { id: 1 } });
    await store.putUpEvent('test-b.json', { biz_id: 1, order: { id: 2 } });
    const names = (await store.listUpEvents()).map(e => e.name).filter(n => n.startsWith('test-'));
    assert.deepStrictEqual(names.sort(), ['test-a.json', 'test-b.json']);
    assert.deepStrictEqual(await store.readUpEvent('test-a.json'), { biz_id: 1, order: { id: 1 } });
    await store.delUpEvents(['test-a.json', 'test-b.json']);
    assert.strictEqual(await store.readUpEvent('test-a.json'), null);
    ok('webhook events: put, list, read, delete');

    // A document group: one read, unchanged parts not resent, a dropped part deleted.
    await store.writeDocGroup('test/grp', { a: { x: 1 }, b: { y: 2 } });
    assert.deepStrictEqual(await fresh().readDocGroup('test/grp'), { a: { x: 1 }, b: { y: 2 } });
    await store.writeDocGroup('test/grp', { a: { x: 1 }, c: { z: 3 } });
    assert.deepStrictEqual(await fresh().readDocGroup('test/grp'), { a: { x: 1 }, c: { z: 3 } });
    assert.deepStrictEqual(await store.readDocGroup('test/grp'), { a: { x: 1 }, c: { z: 3 } });
    ok('document group: parts written, read in one query, dropped part deleted');

    // Lock: a second holder waits for the first.
    const order = [];
    await Promise.all([
      store.withLock('test-lock', async () => { order.push('a+'); await new Promise(r => setTimeout(r, 1500)); order.push('a-'); }),
      new Promise(r => setTimeout(r, 200)).then(() => store.withLock('test-lock', async () => { order.push('b+'); order.push('b-'); }))
    ]);
    assert.deepStrictEqual(order, ['a+', 'a-', 'b+', 'b-']);
    ok('lock: holders run one at a time');

    // A read inside a lock does not join an outside read already in flight.
    const outside = store.readRows(store.TABLES.orders, FEED);
    const inside = await store.withLock('test-lock', () => store.readRows(store.TABLES.orders, FEED));
    assert.deepStrictEqual(inside, await outside);
    ok('lock: a read inside a lock is its own read');

    // A dead holder's lock is taken over after its ttl.
    await db().lock.create({ data: { name: 'test-stale', acquiredAt: new Date(Date.now() - 10 * 60 * 1000) } });
    assert.strictEqual(await store.withLock('test-stale', async () => 'ran'), 'ran');
    ok('lock: a stale lock is taken over');

    console.log(`\n${passed} checks passed.`);
  } finally {
    await db().$executeRawUnsafe(`DELETE FROM orders WHERE feed = $1`, FEED);
    await db().$executeRawUnsafe(`DELETE FROM order_items WHERE feed = $1`, FEED);
    await db().$executeRawUnsafe(`DELETE FROM item_events WHERE feed = $1`, FEED);
    await db().document.deleteMany({ where: { key: { startsWith: 'test/' } } });
    await db().webhookEvent.deleteMany({ where: { name: { startsWith: 'test-' } } });
    await db().lock.deleteMany({ where: { name: { startsWith: 'test-' } } });
    await db().$executeRawUnsafe('DELETE FROM feed_days WHERE feed = $1', FEED);
    await db().$executeRawUnsafe('DELETE FROM feed_versions WHERE feed = $1', FEED);
    await db().$disconnect();
  }
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });
