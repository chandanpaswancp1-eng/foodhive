/* Atlas sync's Dubai day uses the shared helper and still throws on a bad time.
   Run: node scripts/test-atlas-dubai-day.js */
const assert = require('assert');
const { dubaiDay, listCheck, listIds } = require('../api/_lib/atlas-sync.js');
const FHAtlas = require('../public/atlas.js');

// 22:00 UTC is 02:00 the next day in Dubai (UTC+4).
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T22:00:00Z')), '2026-12-09');
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T19:59:00Z')), '2026-12-08');

// A missing or invalid time must throw, never return "NaN-NaN-NaN".
assert.throws(() => dubaiDay(undefined), RangeError);
assert.throws(() => dubaiDay(NaN), RangeError);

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
    if (withCount) return reply({ errors: [{ message: 'Cannot query field "count" on type "OrdersV2".' }] });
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

