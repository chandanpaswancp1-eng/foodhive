// The one check every guarded endpoint calls: the owner PIN (pin.js) or a
// person's signed token (team.js). The team document is read from the store on
// Vercel, or from data/team.json when server.js calls useTeamIo().
const crypto = require('crypto');
const T = require('./team.js');

let io = null;
const storeIo = () => {
  const store = require('./store.js');
  return { readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock('team_' + n, fn) };
};
function useTeamIo(local) { io = local; lockCache = { at: 0, doc: {} }; }
const active = () => io || storeIo();

// The token signing secret: TEAM_SECRET only. It used to fall back to a key
// derived from the owner PIN, so anyone with a token could brute-force the PIN
// offline. Without it nobody can sign in as a person; the owner PIN still works.
function secret(env = process.env) { return env.TEAM_SECRET || null; }

// The check itself, for handlers that answer with { status, json } (hr.js, the
// local server): null when the request may go on, else the refusal.
// need: array of pages, null = admins only, undefined = any signed-in person.
// { refusal, access }: refusal is null when the request may go on; access is who
// is calling (the owner counts as an admin with every page).
// Wrong-PIN lockouts shared by every server instance, kept in one document.
// Each instance used to count in memory, so a guesser spread over instances got
// more tries. Keys: 'pin:<address>' (owner PIN) and 'name:<person>' (team PIN).
// 5 wrong tries in 15 minutes lock the key for 15 minutes. The read is cached for
// 5 s per instance: a lock is minutes long, so a few seconds late is fine.
const LOCK_DOC = 'lockouts.json', LOCK_MS = 15 * 60 * 1000, MAX_FAILS = 5, LOCK_CACHE_MS = 5000;
let lockCache = { at: 0, doc: {} };
async function lockDoc(fresh) {
  if (!fresh && Date.now() - lockCache.at < LOCK_CACHE_MS) return lockCache.doc;
  const d = (await active().readDoc(LOCK_DOC)) || {};
  lockCache = { at: Date.now(), doc: d };
  return d;
}
async function lockedUntil(key, now = Date.now()) {
  const r = (await lockDoc())[key];
  return r && r.until > now ? r.until : 0;
}
async function noteFail(key, now = Date.now(), max = MAX_FAILS) {
  const io = active();
  let count = 0; // wrong tries for this key in the window, 0 when it could not be saved
  try {
    await io.withLock('lockouts', async () => {
      const d = (await io.readDoc(LOCK_DOC)) || {};
      for (const k of Object.keys(d)) if (d[k].until <= now && now - d[k].first >= LOCK_MS) delete d[k];
      const f = d[key];
      const r = f && now - f.first < LOCK_MS ? f : { n: 0, first: now, until: 0 };
      r.n++;
      if (r.n >= max) r.until = now + LOCK_MS;
      d[key] = r;
      await io.writeDoc(LOCK_DOC, d);
      count = r.n;
    });
  } catch (e) { console.error('[lockout] could not record a wrong PIN:', e.message); }
  lockCache = { at: 0, doc: {} };
  return count;
}
async function clearKey(key) {
  const io = active();
  try {
    await io.withLock('lockouts', async () => {
      const d = (await io.readDoc(LOCK_DOC)) || {};
      if (d[key]) { delete d[key]; await io.writeDoc(LOCK_DOC, d); }
    });
  } catch (e) { console.error('[lockout] could not clear a lockout:', e.message); }
  lockCache = { at: 0, doc: {} };
}

// The owner PIN opens everything, so besides 5 wrong per address it locks for
// everyone after PIN_ALL_MAX wrong from anywhere in 15 minutes (addresses are
// cheap to rotate). A signed-in person keeps their token meanwhile.
const PIN_ALL_KEY = 'pin:*', PIN_ALL_MAX = 30;
async function pinLocked(ip) { return (await lockedUntil('pin:' + ip)) || (await lockedUntil(PIN_ALL_KEY)); }
async function pinFailed(ip) { await noteFail('pin:' + ip); await noteFail(PIN_ALL_KEY, Date.now(), PIN_ALL_MAX); }

// action: 'view' (default) or 'edit'; see T.canUse.
async function checkAccess(headers, ip, need, env = process.env, team, action = 'view') {
  const sec = secret(env);
  if (!env.HR_PIN) return { refusal: { status: 503, json: { ok: false, error: 'The PIN is not set on the server (env HR_PIN, at least 6 characters).' } }, access: null };
  // The team is read only for a person's token: the owner PIN needs no storage.
  const hasToken = !!(headers && headers['x-team-token']);
  const t = team || (hasToken && (await active().readDoc('team.json'))) || T.freshTeam();
  const pinGiven = !!(headers && headers['x-hr-pin']);
  if (pinGiven && (await pinLocked(ip))) return { refusal: { status: 429, json: { ok: false, error: 'Too many wrong PINs. Try again in 15 minutes.' } }, access: null };
  const r = T.authorize({ headers: headers || {}, ip, need, action, team: t, secret: sec, env, now: Date.now() });
  // A wrong PIN counts even when a valid token let the request in.
  if (pinGiven && r.pinWrong) await pinFailed(ip);
  if (r.ok) return { refusal: null, access: r.access };
  return { refusal: { status: r.status, json: { ok: false, error: r.error } }, access: null };
}

async function checkRequest(headers, ip, need, env = process.env, team, action = 'view') {
  return (await checkAccess(headers, ip, need, env, team, action)).refusal;
}

// Vercel handlers: true when the request may go on (req.teamAccess is set);
// otherwise the refusal is sent and false is returned.
// A write (any method but GET/HEAD) needs 'edit' on one of the pages.
async function guardPages(req, res, need, action = T.actionOf(req.method)) {
  const r = await checkAccess(req.headers, T.ipOf(req), need, process.env, undefined, action);
  if (!r.refusal) { req.teamAccess = r.access; return true; }
  res.setHeader('Cache-Control', 'no-store');
  res.status(r.refusal.status).json(r.refusal.json);
  return false;
}

// Reading the dashboard's data needs any sign-in (the owner PIN or a person's
// token). The Neon copy function (neon-sync) reads the same endpoints with
// CRON_SECRET as a bearer token; a CRON_SECRET shorter than 16 characters never
// counts. null when the read may go on, else the refusal.
function machineOk(headers, env) {
  const want = String(env.CRON_SECRET || '');
  const h = headers && (headers.authorization || headers.Authorization);
  if (want.length < 16 || !h) return false;
  const a = Buffer.from(String(h)), b = Buffer.from('Bearer ' + want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function readRefusal(headers, ip, env = process.env, team) {
  if (machineOk(headers, env)) return null;
  const r = await checkAccess(headers, ip, undefined, env, team);
  // Recovery mode (FH_OWNER_RECOVERY=1) opens Team & Access only, never the data.
  if (!r.refusal && r.access && r.access.recovery) return { status: 403, json: { ok: false, error: 'The owner PIN is for recovery only: sign in as a superadmin' } };
  return r.refusal;
}
async function guardRead(req, res) {
  const no = await readRefusal(req.headers, T.ipOf(req));
  if (!no) return true;
  res.setHeader('Cache-Control', 'no-store');
  res.status(no.status).json(no.json);
  return false;
}

module.exports = { guardPages, guardRead, readRefusal, checkRequest, checkAccess, secret, useTeamIo, active, storeIo, lockedUntil, noteFail, clearKey, pinLocked, pinFailed };
