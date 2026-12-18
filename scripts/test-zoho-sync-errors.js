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

  await t('a busy lock skips the run instead of failing it', async () => {
    lockError = new Error('Jaddaf data is being updated by another request; try again in a minute');
    const r = await Z.syncOnce();
    assert.deepStrictEqual(r, { skipped: true, reason: 'sync already running' });
    lockError = null;
  });

  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
