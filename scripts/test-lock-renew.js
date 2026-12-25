#!/usr/bin/env node
/* A lock holder that is still working renews its row, so another request
 * cannot take the lock over after its lifetime; a dead holder can be.
 * The database is an in-memory stand-in. Run: node scripts/test-lock-renew.js */
const assert = require('assert');
const rows = new Map();
const lock = {
  create: async ({ data }) => { if (rows.has(data.name)) { const e = new Error('dup'); e.code = 'P2002'; throw e; } const r = { name: data.name, acquiredAt: new Date() }; rows.set(data.name, r); return { ...r }; },
  deleteMany: async ({ where }) => { const r = rows.get(where.name); const old = where.acquiredAt && where.acquiredAt.lt; const hit = r && (old ? r.acquiredAt < old : +r.acquiredAt === +where.acquiredAt); if (hit) rows.delete(where.name); return { count: hit ? 1 : 0 }; },
  updateMany: async ({ where, data }) => { const r = rows.get(where.name); if (r && +r.acquiredAt === +where.acquiredAt) { r.acquiredAt = data.acquiredAt; return { count: 1 }; } return { count: 0 }; }
};
const dbPath = require.resolve('../api/_lib/db.js');
let queries = 0;
// A feed with no version row is read whole: one query, slow enough to overlap.
const $queryRawUnsafe = async sql => { queries++; await new Promise(r => setTimeout(r, 50)); return []; };
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: () => ({ lock, $queryRawUnsafe }) } };
const { withLock, readOrders } = require('../api/_lib/store.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // Holder A works for 5 s with a 3 s lifetime; B tries after 3.2 s with a short wait.
  const a = withLock('t', async () => { await sleep(5000); return 'A'; }, { ttlMs: 3000, waitMs: 0 });
  await sleep(3200);
  await assert.rejects(withLock('t', async () => 'B', { ttlMs: 3000, waitMs: 500 }), /being updated/, 'a working holder is not taken over');
  assert.strictEqual(await a, 'A');
  assert.strictEqual(rows.size, 0, 'released after the work, renewed row included');
  // A dead holder (row never renewed) is taken over after its lifetime.
  rows.set('t', { name: 't', acquiredAt: new Date(Date.now() - 5000) });
  assert.strictEqual(await withLock('t', async () => 'C', { ttlMs: 3000, waitMs: 2000 }), 'C');
  // Readers of one feed at the same time share one database read, and each
  // gets its own copy.
  queries = 0;
  const [x, y] = await Promise.all([readOrders(), readOrders()]);
  assert.strictEqual(queries, 2, 'version + rows once, not once per reader');
  assert.notStrictEqual(x, y);
  console.log('test-lock-renew: ok');
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
