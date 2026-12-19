#!/usr/bin/env node
/* The dashboard is open (owner decision, 19 Dec 2026): every guard lets the
 * request through, with or without a PIN or sign-in. Run: node scripts/test-read-access.js */
const assert = require('assert');
const TG = require('../api/_lib/team-guard.js');

(async () => {
  let passed = 0;
  const ok = (name, fn) => fn().then(() => { passed++; console.log('ok   ' + name); }, e => { console.error('FAIL ' + name); throw e; });

  await ok('readRefusal lets a request with no PIN or sign-in through', async () => {
    assert.strictEqual(await TG.readRefusal({}, '10.0.0.1', {}), null);
    assert.strictEqual(await TG.readRefusal({ 'x-hr-pin': 'wrong' }, '10.0.0.1', {}), null);
  });

  await ok('checkAccess returns the owner access with no refusal', async () => {
    const r = await TG.checkAccess({}, '10.0.0.2', ['hr']);
    assert.strictEqual(r.refusal, null);
    assert.strictEqual(r.access.admin, true);
  });

  await ok('guardRead and guardPages let a bare request on', async () => {
    const res = { headers: {}, setHeader() {}, status() { return this; }, json() { throw new Error('refused'); } };
    assert.strictEqual(await TG.guardRead({ headers: {}, socket: { remoteAddress: '10.0.0.3' } }, res), true);
    assert.strictEqual(await TG.guardPages({ headers: {}, socket: { remoteAddress: '10.0.0.3' } }, res, ['hr']), true);
  });

  console.log(`\n${passed} passed`);
})().catch(e => { console.error(e); process.exit(1); });
