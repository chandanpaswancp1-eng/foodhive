#!/usr/bin/env node
/* Tests api/sync-mail.js with the store stubbed in memory (no database, no Gmail).
 * Run: node scripts/test-sync-mail-endpoint.js */
const assert = require('assert');
const path = require('path');

const SECRET = 'test-cron-secret-not-real';
const mem = {};
const storePath = require.resolve(path.join(__dirname, '../api/_lib/store.js'));
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))),
  writeDoc: async (k, v) => { mem[k] = JSON.parse(JSON.stringify(v)); },
  withLock: async (n, fn) => fn()
} };
const handler = require('../api/sync-mail.js');

const CSV = [
  'tx_date,month,bank,advice_type,ref,aggregator,brand,description,amount,currency,status',
  '2026-12-15,2026-12,Emirates NBD,Bank Credit Advice,A1,Talabat,Mankousha,"Balance Net Online sales till 11th Dec-2026   Mankousha",2108.49,AED,Reconciled (Bank + Aggregator)',
  ''
].join('\r\n');

function call({ auth, body, query } = {}) {
  return new Promise(resolve => {
    const req = { headers: auth === undefined ? {} : { authorization: auth }, body, query: query || {} };
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    handler(req, res);
  });
}

(async () => {
  let n = 0;
  const ok = (name, fn) => Promise.resolve(fn()).then(() => { n++; console.log('  ✓ ' + name); });
  process.env.CRON_SECRET = SECRET;
  delete process.env.GMAIL_REFRESH_TOKEN;

  console.log('Mailbox report endpoint (api/sync-mail.js)');
  await ok('no secret configured: refuses (503)', async () => {
    const saved = process.env.CRON_SECRET; delete process.env.CRON_SECRET;
    const r = await call({ auth: 'Bearer x' }); process.env.CRON_SECRET = saved;
    assert.strictEqual(r.code, 503);
  });
  await ok('wrong or missing secret: refused (401), nothing saved', async () => {
    assert.strictEqual((await call({ auth: 'Bearer wrong', body: { csv: CSV } })).code, 401);
    assert.strictEqual((await call({ body: { csv: CSV } })).code, 401);
    assert.strictEqual(mem['agg_mailbox.json'], undefined);
  });
  await ok('pushed report over 2 MB: refused (413)', async () => {
    const r = await call({ auth: 'Bearer ' + SECRET, body: { csv: 'x'.repeat(2 * 1024 * 1024 + 1) } });
    assert.strictEqual(r.code, 413);
  });
  await ok('no body and no Gmail settings: refused (503), not a silent no-op', async () => {
    const r = await call({ auth: 'Bearer ' + SECRET });
    assert.strictEqual(r.code, 503);
    assert.match(r.body.error, /Gmail is not configured/);
  });
  await ok('pushed report is saved; the same report again changes nothing', async () => {
    const first = await call({ auth: 'Bearer ' + SECRET, body: { messageId: 'm-1', csv: CSV } });
    assert.strictEqual(first.code, 200, JSON.stringify(first.body));
    assert.strictEqual(first.body.changed, true);
    assert.strictEqual(mem['mail_sync.json'].lastMessageId, 'm-1');
    const again = await call({ auth: 'Bearer ' + SECRET, body: { messageId: 'm-1', csv: CSV } });
    assert.strictEqual(again.code, 200);
    assert.strictEqual(again.body.changed, false);
  });
  await ok('a bad pushed report is refused (502) and the saved data stays', async () => {
    const before = JSON.stringify(mem['agg_mailbox.json']);
    const r = await call({ auth: 'Bearer ' + SECRET, body: { messageId: 'm-2', csv: CSV.replace('AED', 'USD') } });
    assert.strictEqual(r.code, 502);
    assert.strictEqual(JSON.stringify(mem['agg_mailbox.json']), before);
  });
  console.log(`\n${n} endpoint tests passed`);
})().catch(e => { console.error('✗ ' + e.message); process.exit(1); });
