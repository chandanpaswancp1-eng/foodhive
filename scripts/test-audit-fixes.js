#!/usr/bin/env node
/* Regression tests for the audit fixes (16 Dec 2026): the write endpoints and
 * the sync trigger need the dashboard PIN, and a plain Sync Now cannot start a
 * second GrubCENTER pull straight away. Handlers run with storage, GrubCENTER
 * and Atlas stubbed in memory (no network, no database).
 * Run: node scripts/test-audit-fixes.js */
const assert = require('assert');
const path = require('path');
const fs = require('fs');

const PIN = 'test-pin-123456';
process.env.HR_PIN = PIN;

const root = path.join(__dirname, '..');
const stub = (rel, exports) => {
  const p = require.resolve(path.join(root, rel));
  require.cache[p] = { id: p, filename: p, loaded: true, exports };
};
const mem = {};
stub('api/_lib/store.js', {
  readBrandRatings: async () => mem.ratings || null,
  writeBrandRatings: async d => { mem.ratings = d; },
  readCompetitors: async () => mem.comp || null,
  writeCompetitors: async d => { mem.comp = d; },
  readUpMeta: async () => ({}),
  readDoc: async () => null,
  writeDoc: async () => {},
  withLock: async (n, fn) => fn()
});
stub('api/_lib/up-blob-io.js', {});
stub('api/_lib/up-webhooks.js', { foldOnce: async () => {} });
stub('api/_lib/atlas-sync.js', { syncAtlasOnce: async () => ({ ok: true }), connect: async () => ({ status: 200, json: {} }) });
let syncCalls = [];
stub('api/_lib/grubcenter.js', {
  configured: () => true,
  dubaiDateKey: ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10),
  syncOnce: async (from, to) => { syncCalls.push([from, to]); await new Promise(r => setTimeout(r, 20)); return { ok: true }; },
  readLiMeta: async () => ({})
});
const vf = require.resolve('@vercel/functions');
require.cache[vf] = { id: vf, filename: vf, loaded: true, exports: { waitUntil: p => p } };

const brandRatings = require(path.join(root, 'api/brand-ratings.js'));
const competitors = require(path.join(root, 'api/competitors.js'));
const upImport = require(path.join(root, 'api/up-import.js'));
const refresh = require(path.join(root, 'api/refresh.js'));

// Calls a Vercel-style handler and resolves with the first status/json it sends.
function call(handler, { method = 'GET', url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = { method, url, headers, body };
    const res = {
      code: 200,
      setHeader() {},
      status(c) { this.code = c; return this; },
      json(b) { resolve({ code: this.code, body: b }); return this; }
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

const RATINGS = { channel: 'Talabat', rows: [{ brand: 'Bagel Bloom', rating: 4.5, count: 10 }] };
const COMP = { competitor: 'Test Rival', items: [{ item: 'Chicken wrap', price: 20 }] };

(async () => {
  let n = 0;
  const ok = async (name, fn) => { await fn(); n++; console.log('  ✓ ' + name); };

  console.log('PIN on the write endpoints (api/brand-ratings.js, api/competitors.js, api/up-import.js)');
  await ok('brand-ratings POST without the PIN: 401, nothing saved', async () => {
    const r = await call(brandRatings, { method: 'POST', body: RATINGS });
    assert.strictEqual(r.code, 401);
    assert.strictEqual(mem.ratings, undefined);
  });
  await ok('brand-ratings POST with the PIN: saved', async () => {
    const r = await call(brandRatings, { method: 'POST', headers: { 'x-hr-pin': PIN }, body: RATINGS });
    assert.strictEqual(r.code, 200, JSON.stringify(r.body));
    assert.ok(mem.ratings, 'ratings written');
  });
  await ok('brand-ratings GET stays open (the Ratings page reads it)', async () => {
    const r = await call(brandRatings, { method: 'GET' });
    assert.strictEqual(r.code, 200);
  });
  await ok('competitors POST without the PIN: 401, nothing saved', async () => {
    const r = await call(competitors, { method: 'POST', body: COMP });
    assert.strictEqual(r.code, 401);
    assert.strictEqual(mem.comp, undefined);
  });
  await ok('competitors GET stays open', async () => {
    const r = await call(competitors, { method: 'GET' });
    assert.strictEqual(r.code, 200);
  });
  await ok('up-import POST without the PIN: 401 (refused before it reads the body)', async () => {
    const r = await call(upImport, { method: 'POST', body: { kind: 'orders', orders: [] } });
    assert.strictEqual(r.code, 401);
  });
  await ok('a wrong PIN is refused too', async () => {
    const r = await call(brandRatings, { method: 'POST', headers: { 'x-hr-pin': 'not-the-pin-000' }, body: RATINGS });
    assert.strictEqual(r.code, 401);
  });

  console.log('Sync Now (api/refresh.js)');
  await ok('full=1 without the PIN: 401, no GrubCENTER pull starts', async () => {
    syncCalls = [];
    const r = await call(refresh, { url: '/api/refresh?full=1' });
    assert.strictEqual(r.code, 401);
    assert.strictEqual(syncCalls.length, 0);
  });
  await ok('plain Sync Now starts one sync', async () => {
    syncCalls = [];
    const r = await call(refresh, { url: '/api/refresh' });
    assert.strictEqual(r.code, 200);
    assert.strictEqual(r.body.message, 'Sync started');
    await new Promise(x => setTimeout(x, 40));
    assert.strictEqual(syncCalls.length, 1);
  });
  await ok('a second Sync Now within a minute does not start another pull', async () => {
    const r = await call(refresh, { url: '/api/refresh' });
    assert.strictEqual(r.code, 200);
    assert.ok(/already running/.test(r.body.message), r.body.message);
    assert.strictEqual(syncCalls.length, 1);
  });

  // Local server: the same guards live in server.js, so check the source too.
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  console.log('Local server (server.js) keeps the same guards');
  await ok("the PIN list in server.js includes /api/up-import", async () => {
    assert.ok(/'\/api\/up-import': 'data'/.test(server), 'up-import is guarded by the data pages');
  });
  await ok('server.js checks the PIN on brand-ratings and competitors POST and on full re-sync', async () => {
    const block = (start) => server.slice(server.indexOf(start), server.indexOf(start) + 900);
    assert.ok(/checkRequest\(req\.headers/.test(block("if (u.pathname === '/api/competitors')")));
    assert.ok(/checkRequest\(req\.headers/.test(block("if (u.pathname === '/api/brand-ratings')")));
    assert.ok(/checkRequest\(req\.headers/.test(block("if (u.pathname === '/api/refresh')")));
  });

  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
