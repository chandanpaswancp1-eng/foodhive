#!/usr/bin/env node
/* Re-pulls the last few days from every source into the database in
 * DATABASE_URL, the way the nightly cron does but wider and run locally
 * (no 60 s limit). Use it after restoring the database from an older copy,
 * e.g. the Blob copy after the Neon outage of 30 Nov 2026.
 *
 *   node --env-file=.env --env-file=.env.local scripts/refill-recent.js [--days 3]
 *
 * GrubCENTER orders for the window, line items day by day, the 86 snapshot,
 * Jaddaf from Atlas (needs a connected Atlas session), and Zoho. Each step
 * saves only what its source returned cleanly; a failed step leaves the
 * stored data as it was. */
const args = process.argv.slice(2);
const days = Math.max(1, Math.min(7, Number(args.includes('--days') ? args[args.indexOf('--days') + 1] : 3) || 3));

const G = require('../api/_lib/grubcenter');
const Z = require('../api/_lib/zoho');
const { syncAtlasOnce } = require('../api/_lib/atlas-sync');
const upIo = require('../api/_lib/up-blob-io');
const { foldOnce } = require('../api/_lib/up-webhooks');
const { db } = require('../api/_lib/db');

const t0 = Date.now();
const log = (step, r) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${step.padEnd(22)} ${typeof r === 'string' ? r : JSON.stringify(r).slice(0, 220)}`);
const run = async (step, fn) => { try { log(step, await fn()); } catch (e) { log(step, 'FAILED: ' + e.message); } };

(async () => {
  const from = G.dubaiDateKey(Date.now() - (days - 1) * 864e5), to = G.dubaiDateKey(Date.now());
  console.log(`Refilling ${from} to ${to}`);
  await run('GrubCENTER orders', () => G.syncOnce(from, to));
  for (let d = days - 1; d >= 0; d--) {
    const day = G.dubaiDateKey(Date.now() - d * 864e5);
    await run('line items ' + day, () => G.syncLineItems({ day }));
  }
  await run('86 snapshot', () => G.syncItems());
  await run('Jaddaf webhooks fold', () => foldOnce(upIo));
  await run('Jaddaf (Atlas)', () => syncAtlasOnce(upIo, { from }));
  await run('Zoho', () => (Z.configured() ? Z.syncOnce() : 'not configured'));
  await db().$disconnect();
})().catch(e => { console.error('Failed:', e.message); process.exit(1); });
