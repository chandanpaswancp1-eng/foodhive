/* Atlas sync's Dubai day uses the shared helper and still throws on a bad time.
   Run: node scripts/test-atlas-dubai-day.js */
const assert = require('assert');
const { dubaiDay, listCheck, listIds, settleMerge } = require('../api/_lib/atlas-sync.js');
const FHAtlas = require('../public/atlas.js');

// 22:00 UTC is 02:00 the next day in Dubai (UTC+4).
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T22:00:00Z')), '2026-12-09');
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T19:59:00Z')), '2026-12-08');

// A missing or invalid time must throw, never return "NaN-NaN-NaN".
assert.throws(() => dubaiDay(undefined), RangeError);
assert.throws(() => dubaiDay(NaN), RangeError);

// catalogEvents: with the previous capture's off list, an item still off makes
// no new event on a later day; an item that goes off does.
{
  const cat = off => [{ title: 'Fries', brand: 'B', enabled: !off.includes('Fries') }, { title: 'Wrap', brand: 'B', enabled: !off.includes('Wrap') }];
  const d1 = Date.parse('2026-12-20T08:00:00Z'), d2 = Date.parse('2026-12-21T08:00:00Z');
  const e1 = FHAtlas.catalogEvents([], cat(['Fries']), d1, undefined);
  assert.deepStrictEqual(e1.map(e => e.item), ['Fries'], 'first capture: what is off');
  const e2 = FHAtlas.catalogEvents(e1, cat(['Fries', 'Wrap']), d2, FHAtlas.offKeys(cat(['Fries'])));
  assert.deepStrictEqual(e2.map(e => e.item), ['Fries', 'Wrap'], 'Fries stayed off: no second event; Wrap went off');
  const e3 = FHAtlas.catalogEvents([], cat(['Fries']), d2, undefined);
  assert.strictEqual(e3.length, 1, 'no previous list: one event per day as before');
}

// settleMerge: an order no longer listed is dropped only when it was placed
// before the list was read; a webhook order that arrived meanwhile stays, as
// does its later webhook status; lines without an order go.
{
  const t0 = Date.parse('2026-12-24T10:00:00Z');
  const o = (id, at) => ({ id, receivedAt: at, status: 'ACKNOWLEDGED' });
  const r = {
    orders: [o('up_1', t0 - 3600e3), o('up_2', t0 - 3600e3), o('up_3', t0 + 20e3)],
    lines: [{ orderId: 'up_1' }, { orderId: 'up_2' }, { orderId: 'up_3' }, { orderId: 'up_9' }],
  };
  const wh = { up_1: { statuses: [{ status: 'FOOD_READY', created: '2026-12-24 14:01:00' }] } };
  const out = settleMerge(r, new Set(['up_1']), { from: '2026-12-24', to: '2026-12-24' }, t0, wh);
  assert.deepStrictEqual(out.removed.map(x => x.id), ['up_2'], 'only the old unlisted order is removed');
  assert.deepStrictEqual(out.orders.map(x => x.id), ['up_1', 'up_3'], 'the order that arrived during the sync stays');
  assert.strictEqual(out.orders[0].status, 'FOOD_READY', 'webhook status moves forward again');
  assert.deepStrictEqual(out.lines.map(l => l.orderId), ['up_1', 'up_3'], 'lines of removed or missing orders go');
}

// The order list asks for Atlas's count. If the query text ever changes so the insert misses, the count is silently never asked for.
assert.ok(FHAtlas.QUERIES.list.includes('hasNext nextCursor objects'), 'list query still has the anchor the count is inserted at');
// A count that differs from what we listed is recorded; no count, or the same number, records nothing.
assert.strictEqual(listCheck(10, 10, 1), null, 'same count: nothing recorded');
assert.strictEqual(listCheck(10, null, 1), null, 'no count from Atlas: nothing recorded');
assert.deepStrictEqual(listCheck(10, 12, 1), { listed: 10, atlasCount: 12, at: 1 }, 'a difference is recorded');

// Atlas rejects the count field: the list is read again without it, and the
// session check is not confused with the schema error. Stubbed fetch, no network.
(async () => {
  const realFetch = global.fetch;
  const reply = body => ({ ok: true, status: 200, json: async () => body });
  const page = (objects, hasNext) => ({ data: { ordersV2: { hasNext, nextCursor: hasNext ? 'c1' : null, objects } } });
  const seen = [];
  global.fetch = async (url, init) => {
    const q = JSON.parse(init.body).query;
    const withCount = q.includes('nextCursor count');
    seen.push(withCount);
    // Atlas sends this with HTTP 400 (seen 25 Dec 2026), not 200.
    if (withCount) return { ok: false, status: 400, json: async () => ({ errors: [{ message: 'Cannot query field "count" on type "OrdersCursorList".' }] }) };
    return reply(page([{ id: 1 }, { id: 2 }], false));
  };
  try {
    const r = await listIds('tok', '2026-12-01', '2026-12-02');
    assert.deepStrictEqual(r, { ids: [1, 2], total: null }, 'falls back to the list without the count');
    // gql tries a failing query 3 times, so the count is asked 3 times, then never again.
    assert.deepStrictEqual(seen, [true, true, true, false], 'count tried 3 times, then the plain list');
    await listIds('tok', '2026-12-01', '2026-12-02');
    assert.deepStrictEqual(seen.slice(4), [false], 'after the fallback, the plain query is used');
    // An auth rejection is never treated as a missing field.
    global.fetch = async () => reply({ errors: [{ message: 'Not Allowed' }] });
    let threw = null;
    try { await listIds('tok', '2026-12-01', '2026-12-02'); } catch (e) { threw = e; }
    assert.ok(threw && /rejected the session/.test(threw.message), 'an auth rejection still refuses the sync');
  } finally { global.fetch = realFetch; }
  console.log('test-atlas-dubai-day: ok (list count fallback)');
})();

