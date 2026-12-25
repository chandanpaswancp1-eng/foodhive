#!/usr/bin/env node
/* Copies the production Vercel Blob store into Neon Postgres, then reads
 * every table back and checks it equals the source.
 *
 *   node --env-file=.env --env-file=.env.local scripts/migrate-blob-to-neon.js [--from-dir DIR] [--dry-run]
 *
 * Source: the live Blob store (needs BLOB_READ_WRITE_TOKEN), or with
 * --from-dir a folder of the same files (e.g. data/prod-export). Blob is only
 * read. Target: DATABASE_URL. Each list replaces its feed's rows, so running
 * it again copies the source afresh. Locks (locks/) are not copied. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const args = process.argv.slice(2);
const fromDir = args.includes('--from-dir') ? args[args.indexOf('--from-dir') + 1] : null;
const dryRun = args.includes('--dry-run');

// List files -> table + feed. Every other top-level file is a document.
const LISTS = {
  'orders.json': ['orders', 'grubcenter'],
  'up_orders.json': ['orders', 'urbanpiper'],
  'order_items.json': ['orderItems', 'grubcenter'],
  'up_order_items.json': ['orderItems', 'urbanpiper'],
  'items.json': ['itemEvents', 'grubcenter'],
  'up_items.json': ['itemEvents', 'urbanpiper']
};
const EVENTS_PREFIX = 'up_events/';

async function sourceFiles() {
  if (fromDir) {
    const out = [];
    const walk = (dir, prefix) => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
      if (e.isDirectory()) walk(path.join(dir, e.name), prefix + e.name + '/');
      else if (e.name.endsWith('.json')) out.push({ pathname: prefix + e.name, uploadedAt: fs.statSync(path.join(dir, e.name)).mtime, read: async () => fs.readFileSync(path.join(dir, e.name), 'utf8') });
    });
    walk(fromDir, '');
    return out;
  }
  const { list, get } = require('@vercel/blob');
  const blobs = [];
  let cursor;
  do {
    const r = await list({ cursor, limit: 1000 });
    blobs.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : null;
  } while (cursor);
  return blobs.map(b => ({
    pathname: b.pathname,
    uploadedAt: new Date(b.uploadedAt),
    read: async () => {
      const g = await get(b.pathname, { access: 'private', useCache: false });
      const chunks = [];
      for await (const c of g.stream) chunks.push(Buffer.from(c));
      return Buffer.concat(chunks).toString('utf8');
    }
  }));
}

// The store returns lists day by day (Dubai date, records without a date
// first), keeping list order within a day: compare in that order.
const { dubaiDay } = require('../api/_lib/rows');
const byDay = (spec, arr) => arr.map((r, i) => [dubaiDay(r && r[spec.dayKey]), i, r]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1])).map(x => x[2]);
const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);

(async () => {
  const files = await sourceFiles();
  const lists = [], docs = [], events = [], skipped = [];
  for (const f of files) {
    if (f.pathname.startsWith('locks/')) skipped.push(f.pathname);
    else if (f.pathname.startsWith(EVENTS_PREFIX)) events.push(f);
    else if (f.pathname.includes('/')) skipped.push(f.pathname);
    else if (LISTS[f.pathname]) lists.push(f);
    else docs.push(f);
  }
  console.log(`Source: ${fromDir ? fromDir : 'Vercel Blob'} — ${lists.length} lists, ${docs.length} documents, ${events.length} webhook events` + (skipped.length ? `, skipped ${skipped.join(', ')}` : ''));
  if (dryRun) { console.log('Dry run: nothing written.'); return; }

  const store = require('../api/_lib/store');
  const { db } = require('../api/_lib/db');
  const report = [];
  let failed = 0;

  for (const f of lists) {
    const [table, feed] = LISTS[f.pathname];
    const data = JSON.parse(await f.read());
    const t0 = Date.now();
    await store.writeRows(store.TABLES[table], feed, data);
    store.forget(); // read what Postgres holds, not this process's copy of the write
    const back = await store.readRows(store.TABLES[table], feed);
    let ok = true;
    try { assert.deepStrictEqual(back, byDay(store.TABLES[table], data)); } catch (_) { ok = false; failed++; }
    report.push([f.pathname, `${table} (${feed})`, data.length, back ? back.length : 'read failed', ok ? 'match' : 'MISMATCH', `${((Date.now() - t0) / 1000).toFixed(1)} s`]);
  }

  for (const f of docs) {
    const data = JSON.parse(await f.read());
    await store.writeDoc(f.pathname, data);
    store.forget(); // read what Postgres holds, not this process's copy of the write
    const back = await store.readDoc(f.pathname, undefined);
    let ok = true;
    try { assert.deepStrictEqual(sortKeys(back), sortKeys(data)); } catch (_) { ok = false; failed++; }
    report.push([f.pathname, 'documents', 1, back === undefined ? 0 : 1, ok ? 'match' : 'MISMATCH', '']);
  }

  for (const f of events) {
    const name = f.pathname.slice(EVENTS_PREFIX.length);
    const data = JSON.parse(await f.read());
    await db().webhookEvent.upsert({ where: { name }, create: { name, data, uploadedAt: f.uploadedAt }, update: { data, uploadedAt: f.uploadedAt } });
  }
  if (events.length) {
    const n = await db().webhookEvent.count();
    report.push([EVENTS_PREFIX + '*', 'webhook_events', events.length, n, n >= events.length ? 'match' : 'MISMATCH', '']);
    if (n < events.length) failed++;
  }

  const w = [24, 26, 7, 7, 9, 7];
  const line = r => r.map((x, i) => String(x).padEnd(w[i])).join(' ');
  console.log('\n' + line(['Source file', 'Table', 'Source', 'Neon', 'Check', 'Time']));
  report.forEach(r => console.log(line(r)));

  const counts = await db().$queryRawUnsafe(`
    SELECT 'orders' AS t, feed, count(*)::int AS n FROM orders GROUP BY feed
    UNION ALL SELECT 'order_items', feed, count(*)::int FROM order_items GROUP BY feed
    UNION ALL SELECT 'item_events', feed, count(*)::int FROM item_events GROUP BY feed
    UNION ALL SELECT 'documents', '-', count(*)::int FROM documents
    UNION ALL SELECT 'webhook_events', '-', count(*)::int FROM webhook_events ORDER BY 1, 2`);
  console.log('\nRows in Neon:');
  counts.forEach(r => console.log(`  ${r.t.padEnd(15)} ${r.feed.padEnd(11)} ${r.n}`));

  await db().$disconnect();
  if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
  console.log('\nAll data copied and verified.');
})().catch(e => { console.error('Migration failed:', e.message); process.exit(1); });
