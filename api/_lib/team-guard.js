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
function useTeamIo(local) { io = local; }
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
async function checkAccess(headers, ip, need, env = process.env, team) {
  const sec = secret(env);
  if (!env.HR_PIN) return { refusal: { status: 503, json: { ok: false, error: 'The PIN is not set on the server (env HR_PIN, at least 6 characters).' } }, access: null };
  // The team is read only for a person's token: the owner PIN needs no storage.
  const hasToken = !!(headers && headers['x-team-token']);
  const t = team || (hasToken && (await active().readDoc('team.json'))) || T.freshTeam();
  const r = T.authorize({ headers: headers || {}, ip, need, team: t, secret: sec, env, now: Date.now() });
  if (r.ok) return { refusal: null, access: r.access };
  return { refusal: { status: r.status, json: { ok: false, error: r.error } }, access: null };
}

async function checkRequest(headers, ip, need, env = process.env, team) {
  return (await checkAccess(headers, ip, need, env, team)).refusal;
}

// Vercel handlers: true when the request may go on (req.teamAccess is set);
// otherwise the refusal is sent and false is returned.
async function guardPages(req, res, need) {
  const r = await checkAccess(req.headers, T.ipOf(req), need);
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
  return checkRequest(headers, ip, undefined, env, team);
}
async function guardRead(req, res) {
  const no = await readRefusal(req.headers, T.ipOf(req));
  if (!no) return true;
  res.setHeader('Cache-Control', 'no-store');
  res.status(no.status).json(no.json);
  return false;
}

module.exports = { guardPages, guardRead, readRefusal, checkRequest, checkAccess, secret, useTeamIo, active, storeIo };
