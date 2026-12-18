#!/usr/bin/env node
/* One GrubCENTER order sync at a time across instances. The store lock is
 * a real flag here; GrubCENTER is never called (fetch throws if it is).
 * Run: node scripts/test-grubcenter-lock.js */
const assert = require('assert');
process.env.GRUBCENTER_EMAIL = 'test@example.invalid';
process.env.GRUBCENTER_PASSWORD = 'not-a-real-password';

const held = new Set();
const storePath = require.resolve('../api/_lib/store.js');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: {
  withLock: async (name, fn) => {
    if (held.has(name)) throw new Error('Jaddaf data is being updated by another request; try again in a minute');
    held.add(name);
    try { return await fn(); } finally { held.delete(name); }
  },
  readMeta: async () => { throw new Error('inner sync ran'); },
  readBlobJson: async () => { throw new Error('line inner ran'); }
} };
global.fetch = async () => { throw new Error('GrubCENTER must not be called in this test'); };
const G = require('../api/_lib/grubcenter.js');

let pass = 0;
const t = async (name, fn) => { await fn(); pass++; console.log('ok   ' + name); };

(async () => {
  await t('a sync that finds the lock held is skipped, and GrubCENTER is not called', async () => {
    held.add('grubcenter_sync');
    const r = await G.syncOnce();
    held.delete('grubcenter_sync');
    assert.deepStrictEqual(r, { skipped: true, reason: 'sync already running' });
  });

  await t('two syncs at the same moment: one runs, the other is skipped', async () => {
    let release;
    const gate = new Promise(res => { release = res; });
    const first = held.size; // (kept for clarity: lock is free here)
    assert.strictEqual(first, 0);
    // Hold the lock inside the first run until the second has tried.
    const realReadMeta = require.cache[storePath].exports.readMeta;
    require.cache[storePath].exports.readMeta = async () => { await gate; throw new Error('inner sync ran'); };
    const a = G.syncOnce();
    const b = G.syncOnce();
    const rb = await b;
    release();
    await assert.rejects(a, /inner sync ran/, 'the first run goes ahead');
    assert.deepStrictEqual(rb, { skipped: true, reason: 'sync already running' });
    require.cache[storePath].exports.readMeta = realReadMeta;
  });

  await t('a free lock runs the sync body', async () => {
    await assert.rejects(G.syncOnce(), /inner sync ran/);
    assert.strictEqual(held.size, 0, 'the lock is released after the run');
  });

  await t('a line-item pull that finds its lock held is skipped', async () => {
    held.add('li_sync');
    const r = await G.syncLineItems({ day: '2026-12-10' });
    held.delete('li_sync');
    assert.deepStrictEqual(r, { skipped: true, reason: 'line items already running' });
  });

  await t('a free line-item lock runs the pull, and the lock is released after', async () => {
    await assert.rejects(G.syncLineItems({ day: '2026-12-10' }), /line inner ran/);
    assert.strictEqual(held.size, 0);
  });

  console.log(`\n${pass} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
