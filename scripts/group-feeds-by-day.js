#!/usr/bin/env node
/* One-off after migration 20261130000000_feed_days: regroups every list
 * (orders, line items, 86 events, both kitchens) by Dubai day and records
 * the day hashes, so readers fetch only changed days from then on. Each
 * feed is read once and written back unchanged; running it again writes
 * nothing. The store would do the same on each feed's next sync anyway.
 *
 *   node --env-file=.env scripts/group-feeds-by-day.js */
const store = require('../api/_lib/store');
const { db } = require('../api/_lib/db');

(async () => {
  for (const [table, spec] of Object.entries(store.TABLES)) {
    for (const feed of Object.values(store.FEEDS)) {
      const t0 = Date.now();
      const recs = await store.readRows(spec, feed);
      const r = await store.writeRows(spec, feed, recs);
      const [{ days, rows }] = await db().$queryRawUnsafe('SELECT count(*)::int AS days, coalesce(sum("rows"), 0)::int AS rows FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', spec.kind, feed);
      if (rows !== recs.length) throw new Error(`${table}/${feed}: ${recs.length} records but ${rows} rows in feed_days`);
      console.log(`${(table + '/' + feed).padEnd(24)} ${String(recs.length).padStart(6)} records, ${String(days).padStart(4)} days, rewrote ${r.wrote} (${Date.now() - t0} ms)`);
    }
  }
  await db().$disconnect();
})().catch(e => { console.error('Failed:', e.message); process.exit(1); });
