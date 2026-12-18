// Sign-in guards what the dashboard holds back: Data Sources, Sync Now and the
// local export list. The order, availability, live and status reads are open
// again for the Sales and Operations pages (the owner's choice, 18 Dec 2026).
// The Neon copy function sends CRON_SECRET as a bearer token to the dashboard.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const TG = require('../api/_lib/team-guard.js');
const { readRefusal } = TG;
// Shared lockouts are stored through the team store; tests use an in-memory one.
const docs = {};
TG.useTeamIo({ readDoc: async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k]))), writeDoc: async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() });

const env = { HR_PIN: 'owner-passphrase-123', TEAM_SECRET: 'team-secret-for-tests-only', CRON_SECRET: 'cron-secret-of-16-chars-or-more' };
const IP = '203.0.113.7';
// Still behind sign-in. Adding one here means a sign-in check must be in its handler.
const GUARDED_ENDPOINTS = ['sources', 'refresh'];
// Open on purpose: the Sales and Operations pages read them without a sign-in.
const OPEN_ENDPOINTS = ['orders', 'order-items', 'availability', 'live', 'status', 'sync-line-items'];

(async () => {
  let passed = 0;
  const t = async (name, fn) => { await fn(); passed++; console.log('ok   ' + name); };

  await t('no credentials: refused with 401', async () => {
    const r = await readRefusal({}, IP, env);
    assert.ok(r && r.status === 401, 'got ' + JSON.stringify(r));
  });
  await t('the owner PIN lets the read through', async () => {
    assert.strictEqual(await readRefusal({ 'x-hr-pin': env.HR_PIN }, IP, env), null);
  });
  await t('a wrong PIN is refused', async () => {
    const r = await readRefusal({ 'x-hr-pin': 'not-the-pin-at-all' }, IP, env);
    assert.ok(r && r.status === 401);
  });
  await t('CRON_SECRET as a bearer token lets the copy function read', async () => {
    assert.strictEqual(await readRefusal({ authorization: 'Bearer ' + env.CRON_SECRET }, IP, env), null);
  });
  await t('a wrong bearer token is refused', async () => {
    const r = await readRefusal({ authorization: 'Bearer ' + 'x'.repeat(env.CRON_SECRET.length) }, IP, env);
    assert.ok(r && r.status === 401);
  });
  await t('a short CRON_SECRET never works as a bearer token', async () => {
    const weak = Object.assign({}, env, { CRON_SECRET: 'short' });
    const r = await readRefusal({ authorization: 'Bearer short' }, IP, weak);
    assert.ok(r && r.status === 401);
  });
  await t('guarded endpoints check sign-in inside their handler, before they read anything', () => {
    for (const name of GUARDED_ENDPOINTS) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'api', name + '.js'), 'utf8');
      const guard = src.indexOf('guardRead(req, res)');
      assert.ok(guard > 0, name + ' has no sign-in check');
      const handler = src.indexOf('module.exports = async (req, res) => {');
      assert.ok(handler >= 0 && guard > handler, name + ': the check must be inside the handler');
    }
  });
  await t('the open endpoints do not check sign-in, so the Sales and Operations pages load', () => {
    for (const name of OPEN_ENDPOINTS) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'api', name + '.js'), 'utf8');
      assert.ok(!src.includes('guardRead'), name + ' must not require a sign-in');
    }
  });
  console.log(`\n${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
