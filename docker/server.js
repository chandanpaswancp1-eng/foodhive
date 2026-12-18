#!/usr/bin/env node
/* FoodHive production server for Docker (Coolify).
 *
 * Runs the same api/*.js handlers Vercel runs, against the same Neon
 * database, so production behaviour does not change with the host. It is
 * not server.js: that one is the local server and keeps its data in data/
 * files on purpose, so it never writes to production.
 *
 * What it reproduces from Vercel (vercel.json):
 *  - routes: /api/<name> -> api/<name>.js (nested: api/accounting/refresh.js),
 *    / -> public/index.html, anything else -> public/<path>
 *  - the security headers in vercel.json "headers"
 *  - the Vercel request/response helpers the handlers use: req.query,
 *    req.body (JSON parsed, 4.5 MB cap), res.status(), res.json(), res.send()
 *  - the two crons ("crons"): each calls its endpoint with
 *    Authorization: Bearer $CRON_SECRET, as Vercel does
 *  - gzip on text responses
 *
 * Unlike Vercel there is no 60 s function limit, and waitUntil() work simply
 * keeps running in this long-lived process.
 *
 * Env: PORT (3000), HOST (0.0.0.0), FH_CRON=0 turns the in-process crons
 * off (e.g. when Coolify's own scheduled tasks call the endpoints instead).
 * Plus the app's own variables (.env.example). */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const API_DIR = path.join(ROOT, 'api');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_BODY = 4.5 * 1024 * 1024; // Vercel's request body limit

process.on('uncaughtException', e => console.error('[uncaughtException]', e));
process.on('unhandledRejection', e => console.error('[unhandledRejection]', e));

// ---------- vercel.json: headers and crons ----------
let vercel = {};
try { vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')); } catch (e) { console.warn('[boot] vercel.json not read:', e.message); }
// Every rule in vercel.json applies to "/(.*)"; any other source is matched as a regex.
const HEADER_RULES = (vercel.headers || []).map(h => ({ re: new RegExp('^' + h.source + '$'), headers: h.headers || [] }));
const headersFor = p => HEADER_RULES.filter(r => r.re.test(p)).flatMap(r => r.headers);

// ---------- API routes: every api/**/*.js except _lib ----------
const ROUTES = new Map();
(function scan(dir, prefix) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) scan(full, `${prefix}/${e.name}`);
    else if (e.name.endsWith('.js')) ROUTES.set(`${prefix}/${e.name.slice(0, -3)}`, full);
  }
})(API_DIR, '/api');

const handlers = new Map();
function handlerFor(route) {
  if (!handlers.has(route)) {
    const mod = require(ROUTES.get(route));
    handlers.set(route, typeof mod === 'function' ? mod : mod.default);
  }
  return handlers.get(route);
}

// ---------- Vercel-style request/response helpers ----------
function queryOf(url) {
  const q = {};
  for (const [k, v] of url.searchParams) {
    if (!(k in q)) q[k] = v;
    else q[k] = [].concat(q[k], v);
  }
  return q;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const onData = c => {
      size += c.length;
      if (size <= MAX_BODY) { chunks.push(c); return; }
      // Answer 413 and discard the rest (destroying the socket would drop the answer too).
      req.off('data', onData);
      req.resume();
      const e = new Error('Request body is too large'); e.status = 413; reject(e);
    };
    req.on('data', onData);
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Like Vercel: JSON bodies come parsed; a body that is not valid JSON stays a
// string, so the handlers' own JSON.parse answers 400. Form bodies are parsed,
// other text stays text, binary stays a Buffer. No body: undefined.
function parseBody(buf, type) {
  if (!buf.length) return undefined;
  const t = String(type || '').split(';')[0].trim().toLowerCase();
  const text = () => buf.toString('utf8');
  if (t === 'application/json' || t.endsWith('+json')) { try { return JSON.parse(text()); } catch (_) { return text(); } }
  if (t === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(text()));
  if (t.startsWith('text/')) return text();
  return buf;
}

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml)|image\/svg)/;
function sendBody(req, res, body) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const type = String(res.getHeader('Content-Type') || '');
  if (buf.length > 1024 && COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !res.getHeader('Content-Encoding')) {
    buf = zlib.gzipSync(buf, { level: 6 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.setHeader('Content-Length', buf.length);
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function decorate(req, res) {
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    sendBody(req, res, JSON.stringify(obj));
    return res;
  };
  res.send = body => {
    if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) return res.json(body);
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', Buffer.isBuffer(body) ? 'application/octet-stream' : 'text/html; charset=utf-8');
    sendBody(req, res, body == null ? '' : body);
    return res;
  };
  res.redirect = (a, b) => {
    const [code, loc] = typeof a === 'number' ? [a, b] : [307, a];
    res.statusCode = code; res.setHeader('Location', loc); res.end();
    return res;
  };
}

async function serveApi(req, res, url, route) {
  decorate(req, res);
  try {
    if (!['GET', 'HEAD'].includes(req.method)) {
      req.body = parseBody(await readBody(req), req.headers['content-type']);
    }
  } catch (e) {
    if (e.status === 413) res.setHeader('Connection', 'close');
    res.status(e.status || 400).json({ ok: false, error: e.status === 413 ? 'Request body is too large (over 4.5 MB)' : 'Request body could not be read' });
    return;
  }
  req.query = queryOf(url);
  req.cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf('=');
    return i < 0 ? [s, ''] : [s.slice(0, i), decodeURIComponent(s.slice(i + 1))];
  }));
  try {
    await handlerFor(route)(req, res);
  } catch (e) {
    console.error(`[api] ${route} failed:`, e);
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'Internal server error' });
    else if (!res.writableEnded) res.end();
  }
}

// ---------- static files from public/ ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.pdf': 'application/pdf'
};

function notFound(req, res) {
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(req.method === 'HEAD' ? undefined : 'Not found');
}

function serveStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) { res.statusCode = 405; res.setHeader('Allow', 'GET, HEAD'); res.end(); return; }
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (_) { notFound(req, res); return; }
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel.startsWith('/public/')) rel = rel.slice('/public'.length); // Vercel also served the real path
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || rel.includes('\0')) { notFound(req, res); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { notFound(req, res); return; }
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate'); // Vercel's default for static files
    res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return; }
    fs.readFile(file, (e2, buf) => {
      if (e2) { res.statusCode = 500; res.end(); return; }
      sendBody(req, res, buf);
    });
  });
}

// ---------- server ----------
const server = http.createServer((req, res) => {
  const started = Date.now();
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (_) { res.statusCode = 400; res.end(); return; }
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  for (const h of headersFor(url.pathname)) res.setHeader(h.key, h.value);
  res.on('finish', () => {
    if (pathname.startsWith('/api/')) console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
  });

  // Liveness for Docker/Coolify; touches nothing outside the process.
  if (pathname === '/healthz') { res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true}'); return; }
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (ROUTES.has(pathname)) { serveApi(req, res, url, pathname); return; }
    res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); res.end('{"ok":false,"error":"Not found"}'); return;
  }
  serveStatic(req, res, url.pathname);
});
server.keepAliveTimeout = 65_000; // above the proxy's idle timeout
server.headersTimeout = 66_000;
server.requestTimeout = 0;        // full re-syncs may run long, as they cannot on Vercel

// ---------- crons from vercel.json ----------
// Standard 5-field cron, UTC (Vercel's crons run in UTC). Fields: numbers,
// "*", "*/n", "a-b", "a,b".
function cronField(spec, min, max) {
  const set = new Set();
  for (const part of spec.split(',')) {
    const [range, step = '1'] = part.split('/');
    const [lo, hi] = range === '*' ? [min, max] : range.includes('-') ? range.split('-').map(Number) : [+range, step !== '1' ? max : +range];
    for (let v = lo; v <= hi; v += +step) set.add(v);
  }
  return set;
}
function cronMatcher(expr) {
  const [mi, h, dom, mon, dow] = expr.trim().split(/\s+/);
  const f = [cronField(mi, 0, 59), cronField(h, 0, 23), cronField(dom, 1, 31), cronField(mon, 1, 12), cronField(dow, 0, 6)];
  return d => f[0].has(d.getUTCMinutes()) && f[1].has(d.getUTCHours()) && f[2].has(d.getUTCDate()) && f[3].has(d.getUTCMonth() + 1) && f[4].has(d.getUTCDay());
}

function startCrons() {
  const crons = (vercel.crons || []).map(c => ({ ...c, match: cronMatcher(c.schedule), running: false }));
  if (!crons.length) return;
  if (process.env.FH_CRON === '0') { console.log('[cron] off (FH_CRON=0)'); return; }
  if (!process.env.CRON_SECRET) { console.warn('[cron] CRON_SECRET is not set: scheduled syncs will not run'); return; }
  console.log('[cron] ' + crons.map(c => `${c.path} "${c.schedule}" UTC`).join(', '));
  let last = -1;
  const tick = () => {
    const now = new Date();
    const minute = Math.floor(now.getTime() / 60_000);
    if (minute === last) return;
    last = minute;
    for (const c of crons) {
      if (!c.match(now) || c.running) continue;
      c.running = true;
      const t0 = Date.now();
      fetch(`http://127.0.0.1:${PORT}${c.path}`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}`, 'User-Agent': 'foodhive-cron/1.0' } })
        .then(async r => console.log(`[cron] ${c.path} -> ${r.status} in ${Math.round((Date.now() - t0) / 1000)}s ${(await r.text()).slice(0, 300)}`))
        .catch(e => console.error(`[cron] ${c.path} failed:`, e.message))
        .finally(() => { c.running = false; });
    }
  };
  setInterval(tick, 15_000).unref();
}

server.listen(PORT, HOST, () => {
  console.log(`FoodHive server on http://${HOST}:${PORT} (${ROUTES.size} API routes)`);
  if (!process.env.DATABASE_URL) console.warn('[boot] DATABASE_URL is not set: every data endpoint will fail');
  startCrons();
});

// Coolify stops the old container with SIGTERM on each deploy: finish open requests first.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[shutdown] ${sig}`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 25_000).unref();
  });
}

module.exports = { cronMatcher, parseBody, queryOf, server };
