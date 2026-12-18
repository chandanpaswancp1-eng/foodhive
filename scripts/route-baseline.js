#!/usr/bin/env node
/* Records what GET routes answer, so a refactor can prove nothing changed.
 * Start the server with frozen data first: FH_NO_SYNC=1 PORT=3101 node server.js
 * Capture:  node scripts/route-baseline.js capture <out.json> [base-url]
 * Compare:  node scripts/route-baseline.js compare <base.json> [base-url]
 * Set ROUTE_PIN to the dashboard PIN to test the PIN-guarded routes too.
 * Compare exits 1 when any route's status, type or decoded body changed. */
const fs = require('fs');
const crypto = require('crypto');

const ROUTES = [
  '/api/status', '/api/availability', '/api/sources', '/api/competitors',
  '/api/brand-status', '/api/brand-ratings', '/api/ops-review', '/api/auth-config',
  '/api/attendance', '/api/hr', '/api/entries?index=1', '/api/accounting',
  '/api/orders', '/api/order-items', '/api/team?whoami=1', '/api/cached-exports',
];

async function fetchRoute(base, route) {
  // fetch decodes gzip itself, so the body is the plain JSON either way
  // ROUTE_PIN (the dashboard PIN, from the environment) lets the guarded routes answer for real
  const headers = { 'Accept-Encoding': 'gzip' };
  if (process.env.ROUTE_PIN) headers['X-HR-Pin'] = process.env.ROUTE_PIN;
  const r = await fetch(base + route, { headers });
  let buf = Buffer.from(await r.arrayBuffer());
  // Clock readings change on every call (e.g. sources' checkedAt and ageMs); leave them out of the hash.
  const VOLATILE = new Set(['checkedAt', 'ageMs']);
  const strip = v => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !VOLATILE.has(k)).map(([k, x]) => [k, strip(x)])) : v;
  let body = buf;
  if ((r.headers.get('content-type') || '').includes('json')) { try { body = Buffer.from(JSON.stringify(strip(JSON.parse(buf.toString('utf8'))))); } catch (_) { /* not JSON after all: hash as is */ } }
  return { route, status: r.status, type: r.headers.get('content-type') || '', bytes: buf.length, sha: crypto.createHash('sha256').update(body).digest('hex') };
}

async function capture(base) {
  const out = [];
  for (const route of ROUTES) out.push(await fetchRoute(base, route));
  return out;
}

(async () => {
  const [mode, file, base = 'http://127.0.0.1:3101'] = process.argv.slice(2);
  if (mode === 'capture') {
    fs.writeFileSync(file, JSON.stringify(await capture(base), null, 2) + '\n');
    console.log(`wrote ${ROUTES.length} routes to ${file}`);
  } else if (mode === 'compare') {
    const was = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = await capture(base);
    const diffs = was.filter((w, i) => JSON.stringify(w) !== JSON.stringify(now[i]));
    for (const d of diffs) console.log(`DIFF ${d.route}\n  was ${JSON.stringify(d)}\n  now ${JSON.stringify(now.find(n => n.route === d.route))}`);
    console.log(diffs.length ? `${diffs.length} of ${was.length} routes changed` : `all ${was.length} routes unchanged`);
    process.exit(diffs.length ? 1 : 0);
  } else {
    console.error('usage: route-baseline.js capture|compare <file> [base-url]');
    process.exit(2);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
