/* FoodHive sync into Neon project jolly-haze-86862905.
 *
 * Every 10 minutes (Function Trigger) it reads the live dashboard's public
 * APIs, which hold the GrubCENTER (Motor City) and Atlas / UrbanPiper
 * (Jaddaf) data, and writes them into this branch's tables in the same shape
 * the dashboard stores them (api/_lib/rows.js): orders, order_items and
 * item_events, one feed per source, grouped by Dubai day with a hash per day.
 *   - First run (a feed with no version yet): the whole history.
 *   - Then: the last 3 Dubai days of orders and line items (late
 *     cancellations and prep times), and the whole 86 log (small).
 * Only days whose hash changed are rewritten, each feed in one transaction.
 * Status of the last run is kept in documents."neon_sync.json".
 * GET / answers that status (no order data); POST /sync runs only for a
 * genuine trigger delivery. */
import crypto from "crypto";
import pg from "pg";
import { attachDatabasePool } from "@neon/functions";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import rowsLib from "../../api/_lib/rows.js";

const { TABLES, groupByDay, insertSql } = rowsLib;
const BASE = process.env.DASHBOARD_URL || "https://foodhive-ops-dashboard.vercel.app";
const FIRST_DAY = "2026-08-17";
const RECENT_DAYS = 3;
const CHUNK = 5000;

const dbUrl = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "").replace(/sslmode=(require|prefer|verify-ca)\b/, "sslmode=verify-full");
const pool = new pg.Pool({ connectionString: dbUrl, max: 3 });
attachDatabasePool(pool);

const dubaiDay = (ms) => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// The dashboard's data endpoints need a sign-in; this copy signs in with the
// dashboard's CRON_SECRET (set the same value in this function's environment).
async function getJSON(path) {
  const token = process.env.CRON_SECRET || "";
  if (token.length < 16) throw new Error("CRON_SECRET is not set on this function (same value as the dashboard's)");
  const res = await fetch(BASE + path, { headers: { "user-agent": "foodhive-neon-sync/1", authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function hasFeed(spec, feed) {
  const { rows } = await pool.query('SELECT 1 FROM "feed_versions" WHERE "kind" = $1 AND "feed" = $2', [spec.kind, feed]);
  return rows.length > 0;
}

// Replace the listed days of one feed with recs' rows for those days (a day
// with no records is emptied). Days outside the list are left alone; with
// days = null every day is in scope (full copy).
async function writeDays(spec, feed, recs, days) {
  const groups = groupByDay(spec, recs);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`fh:${spec.kind}:${feed}`]);
    const { rows: hs } = await c.query('SELECT "day", "hash" FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2', [spec.kind, feed]);
    const have = new Map(hs.map((h) => [h.day, h.hash]));
    const scope = days ? new Set(days) : new Set([...groups.keys(), ...have.keys()]);
    const changed = [...scope].filter((d) => groups.has(d) && have.get(d) !== groups.get(d).hash);
    const emptied = [...scope].filter((d) => !groups.has(d) && have.has(d));
    if (!changed.length && !emptied.length) { await c.query("COMMIT"); return { days: 0, rows: 0 }; }
    await c.query(`DELETE FROM "${spec.table}" WHERE "feed" = $1 AND "day" = ANY($2::text[])`, [feed, changed.concat(emptied)]);
    const out = changed.flatMap((d) => groups.get(d).rows);
    for (let i = 0; i < out.length; i += CHUNK) await c.query(insertSql(spec), [feed, JSON.stringify(out.slice(i, i + CHUNK))]);
    if (emptied.length) await c.query('DELETE FROM "feed_days" WHERE "kind" = $1 AND "feed" = $2 AND "day" = ANY($3::text[])', [spec.kind, feed, emptied]);
    if (changed.length) {
      await c.query(
        'INSERT INTO "feed_days" ("kind", "feed", "day", "hash", "rows", "updated_at") ' +
          'SELECT $1, $2, r."day", r."hash", r."rows", now() FROM jsonb_to_recordset($3::jsonb) AS r("day" text, "hash" text, "rows" integer) ' +
          'ON CONFLICT ("kind", "feed", "day") DO UPDATE SET "hash" = EXCLUDED."hash", "rows" = EXCLUDED."rows", "updated_at" = now()',
        [spec.kind, feed, JSON.stringify(changed.map((d) => ({ day: d, hash: groups.get(d).hash, rows: groups.get(d).rows.length })))]);
    }
    await c.query(
      'INSERT INTO "feed_versions" ("kind", "feed", "version", "updated_at") VALUES ($1, $2, 1, now()) ' +
        'ON CONFLICT ("kind", "feed") DO UPDATE SET "version" = "feed_versions"."version" + 1, "updated_at" = now()',
      [spec.kind, feed]);
    await c.query("COMMIT");
    return { days: changed.length + emptied.length, rows: out.length };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const feedOf = (rec) => (rec.source === "urbanpiper" ? "urbanpiper" : "grubcenter");
const eventFeed = (e) => (/jaddaf/i.test(e.location || "") || /atlas|urbanpiper/i.test(e.source || "") ? "urbanpiper" : "grubcenter");
const split = (arr, fn) => { const m = { grubcenter: [], urbanpiper: [] }; for (const x of arr) m[fn(x)].push(x); return m; };

async function syncOnce() {
  const today = dubaiDay(Date.now());
  const recent = []; for (let i = RECENT_DAYS - 1; i >= 0; i--) recent.push(addDays(today, -i));
  const report = { startedAt: new Date().toISOString(), feeds: {} };

  // Orders
  const fullOrders = !(await hasFeed(TABLES.orders, "grubcenter")) || !(await hasFeed(TABLES.orders, "urbanpiper"));
  const o = await getJSON(fullOrders ? "/api/orders" : `/api/orders?from=${recent[0]}&to=${today}`);
  const orders = split(o.orders || [], feedOf);
  for (const feed of ["grubcenter", "urbanpiper"]) report.feeds[`orders:${feed}`] = await writeDays(TABLES.orders, feed, orders[feed], fullOrders ? null : recent);

  // Line items (the API tags each with its source; the dashboard stores them without it)
  const fullItems = !(await hasFeed(TABLES.orderItems, "grubcenter"));
  const li = await getJSON(`/api/order-items?from=${fullItems ? FIRST_DAY : recent[0]}&to=${today}`);
  const lines = split((li.items || []).map((x) => { const { source, ...rest } = x; return { ...rest, __feed: source }; }), (x) => (x.__feed === "urbanpiper" ? "urbanpiper" : "grubcenter"));
  for (const feed of ["grubcenter", "urbanpiper"]) {
    const recs = lines[feed].map(({ __feed, ...x }) => x);
    report.feeds[`order_items:${feed}`] = await writeDays(TABLES.orderItems, feed, recs, fullItems ? null : recent);
  }

  // 86 log: whole list each time (a few hundred events)
  const av = await getJSON("/api/availability");
  const ev = split(av.items || [], eventFeed);
  for (const feed of ["grubcenter", "urbanpiper"]) report.feeds[`item_events:${feed}`] = await writeDays(TABLES.itemEvents, feed, ev[feed], null);

  report.mode = fullOrders || fullItems ? "full" : "recent";
  report.counts = { orders: (o.orders || []).length, lines: (li.items || []).length, events: (av.items || []).length };
  report.finishedAt = new Date().toISOString();
  return report;
}

async function saveStatus(doc) {
  const json = JSON.stringify(doc);
  await pool.query(
    'INSERT INTO "documents" ("key", "data", "hash", "updated_at") VALUES ($1, $2::jsonb, $3, now()) ' +
      'ON CONFLICT ("key") DO UPDATE SET "data" = EXCLUDED."data", "hash" = EXCLUDED."hash", "updated_at" = now()',
    ["neon_sync.json", json, crypto.createHash("sha1").update(json).digest("hex")]);
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const { rows } = await pool.query('SELECT "data" FROM "documents" WHERE "key" = $1', ["neon_sync.json"]);
      const d = rows[0] ? rows[0].data : null;
      return Response.json(d ? { ok: d.ok, mode: d.mode, startedAt: d.startedAt, finishedAt: d.finishedAt, error: d.error || null } : { ok: null, note: "not run yet" });
    }
    if (request.method !== "POST" || url.pathname !== "/sync") return new Response("Not found", { status: 404 });
    const parsed = await parseTriggerDelivery(request);
    if (!parsed.ok) return new Response(parsed.error, { status: parsed.error === "invalid_body" ? 400 : 401 });
    try {
      const report = await syncOnce();
      await saveStatus({ ok: true, ...report });
      return Response.json({ ok: true, mode: report.mode });
    } catch (e) {
      const error = String((e && e.message) || e).slice(0, 300);
      console.error("fhsync failed:", error);
      await saveStatus({ ok: false, error, at: new Date().toISOString() }).catch(() => {});
      return Response.json({ ok: false, error }, { status: 500 });
    }
  },
};
