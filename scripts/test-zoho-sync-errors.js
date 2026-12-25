#!/usr/bin/env node
/* A failed Zoho sync is recorded (zoho_meta lastError), a busy lock skips the
 * run, and nothing reaches the network: the store and fetch are stubbed.
 * Run: node scripts/test-zoho-sync-errors.js */
const assert = require('assert');
const path = require('path');

const storePath = require.resolve(path.join(__dirname, '../api/_lib/store.js'));
const meta = { written: [], current: { session: { token: 'x' } } };
let lockError = null;
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  readZoho: async () => null,
  writeZoho: async () => {},
  readZohoMeta: async () => meta.current,
  writeZohoMeta: async m => { meta.written.push(m); meta.current = m; },
  readDoc: async () => null,
  writeDoc: async () => {},
  withLock: async (name, fn) => { if (lockError) throw lockError; return fn(); }
} };
process.env.ZOHO_CLIENT_ID = 'id';
process.env.ZOHO_CLIENT_SECRET = 'secret';
process.env.ZOHO_REFRESH_TOKEN = 'refresh';
process.env.ZOHO_ORG_ID = '1';
global.fetch = async () => { throw new Error('offline (test)'); };

const Z = require('../api/_lib/zoho.js');

(async () => {
  let passed = 0;
  const t = async (name, fn) => { await fn(); passed++; console.log('ok   ' + name); };

  await t('a failed sync is recorded with its message, and the error is still thrown', async () => {
    await assert.rejects(Z.syncOnce(), /offline/);
    const last = meta.written[meta.written.length - 1];
    assert.strictEqual(last.lastError.message, 'offline (test)');
    assert.ok(last.lastError.at > 0);
  });

  await t('zoho.json compares equal when only its sync time changed (no rewrite)', () => {
    const a = { income: 5, trend: [{ key: '2026-11', income: 5, fetchedAt: 1 }], lastSync: 1 };
    assert.strictEqual(Z.sameZoho(a), Z.sameZoho({ lastSync: 2, trend: [{ fetchedAt: 1, income: 5, key: '2026-11' }], income: 5 }));
    assert.notStrictEqual(Z.sameZoho(a), Z.sameZoho({ ...a, income: 6 }));
  });

  await t('a busy lock skips the run instead of failing it', async () => {
    lockError = new Error('Jaddaf data is being updated by another request; try again in a minute');
    const r = await Z.syncOnce();
    assert.deepStrictEqual(r, { skipped: true, reason: 'sync already running' });
    lockError = null;
  });

  await t('a rate-limited Zoho call is retried, then succeeds', async () => {
    const saved = Z.RETRY.baseMs; Z.RETRY.baseMs = 1;
    let calls = 0;
    global.fetch = async () => { calls++; return calls < 3
      ? { ok: false, status: 429, headers: { get: () => null }, json: async () => ({ code: 2945, message: 'exceeded the maximum number of requests per minute' }) }
      : { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ code: 0, banktransactions: [] }) }; };
    const j = await Z.zget('/banktransactions', {}, { accessToken: 't' });
    assert.strictEqual(calls, 3); assert.deepStrictEqual(j.banktransactions, []);
    Z.RETRY.baseMs = saved;
  });
  await t('a rate limit that persists gives up after the retries', async () => {
    const saved = Z.RETRY.baseMs; Z.RETRY.baseMs = 1;
    let calls = 0;
    global.fetch = async () => { calls++; return { ok: false, status: 429, headers: { get: () => null }, json: async () => ({ message: 'maximum number of requests' }) }; };
    await assert.rejects(() => Z.zget('/bills', {}, { accessToken: 't' }), /Zoho 429/);
    assert.strictEqual(calls, Z.RETRY.max + 1);
    Z.RETRY.baseMs = saved;
  });
  await t('other Zoho errors are not retried', async () => {
    let calls = 0;
    global.fetch = async () => { calls++; return { ok: false, status: 401, headers: { get: () => null }, json: async () => ({ code: 57, message: 'not authorized' }) }; };
    await assert.rejects(() => Z.zget('/bills', {}, { accessToken: 't' }), /not authorized/);
    assert.strictEqual(calls, 1);
  });

  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
