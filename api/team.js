const crypto = require('crypto');
// Team access API: sign-in with a personal PIN, "who am I", the admin list and
// admin changes (people, roles, PIN resets). Logic is in api/_lib/team.js; the
// same handle() runs on Vercel and in server.js (with data/team.json).
const T = require('./_lib/team.js');
const G = require('./_lib/team-guard.js');
const { ipOf } = require('./_lib/pin.js');

const LOG_MAX = 500;

// The people list for admins: never the PIN hash.
function publicTeam(t) {
  return {
    people: (t.people || []).map(p => ({ id: p.id, name: p.name, role: p.role, admin: !!p.admin, disabled: !!p.disabled, createdAt: p.createdAt, pinSetAt: p.pinSetAt })),
    roles: t.roles || {},
  };
}

// Serialised, so two requests cannot drop each other's entries.
async function appendLog(io, entry) {
  const write = async () => {
    const log = (await io.readDoc('team_log.json')) || [];
    log.push({ ...entry, who: entry.who && String(entry.who).slice(0, 60) });
    await io.writeDoc('team_log.json', log.slice(-LOG_MAX));
  };
  return io.withLock ? io.withLock('log', write) : write();
}

async function handle({ method, headers = {}, body, query = {}, ip = '' }, io, env = process.env) {
  const sec = G.secret(env);
  const readTeam = async () => (await io.readDoc('team.json')) || T.freshTeam();

  if (method === 'GET') {
    // Who is signed in: the owner PIN, or a person's token. Any role counts.
    if (query.whoami) {
      const r = T.authorize({ headers, ip, need: undefined, team: await readTeam(), secret: sec, now: Date.now() });
      if (!r.ok) return { status: r.status, json: { ok: false, error: r.error } };
      const a = r.access;
      return { status: 200, json: { ok: true, who: { name: a.name, admin: a.admin, pages: a.admin ? T.LOCKED_PAGES : a.pages, owner: a.id === 'owner' } } };
    }
    // The admin view: people (no PIN hashes), roles, and the recent log.
    const r = T.authorize({ headers, ip, need: null, team: await readTeam(), secret: sec, now: Date.now() });
    if (!r.ok) return { status: r.status, json: { ok: false, error: r.error } };
    const log = ((await io.readDoc('team_log.json')) || []).slice(-100).reverse();
    return { status: 200, json: { ok: true, ...publicTeam(await readTeam()), pages: T.LOCKED_PAGES, log } };
  }

  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  const b = body || {};

  if (b.signin) {
    const name = String(b.signin.name || '').trim();
    const pin = String(b.signin.pin || '');
    if (!name) return { status: 400, json: { ok: false, error: 'Name is required' } };
    if (!sec) return { status: 503, json: { ok: false, error: 'Team sign-in needs TEAM_SECRET on the server.' } };
    const nameKey = 'name:' + name.toLowerCase();
    if (T.nameLocked(name) || (await G.lockedUntil(nameKey))) return { status: 429, json: { ok: false, error: 'Too many wrong PINs for this name. Try again in 15 minutes.' } };
    const t = await readTeam();
    const p = (t.people || []).find(x => x.name.toLowerCase() === name.toLowerCase());
    const good = p && !p.disabled && T.verifyPin(pin, p.pinHash);
    if (!good) {
      T.failSignIn(name);
      await G.noteFail(nameKey);
      // Only a real person's name is logged: anyone can send any name.
      if (p) await appendLog(io, { at: Date.now(), who: p.name, what: 'sign-in failed' });
      return { status: 401, json: { ok: false, error: 'Name or PIN is not right' } };
    }
    T.clearFails(name);
    await G.clearKey(nameKey);
    await appendLog(io, { at: Date.now(), who: p.name, what: 'signed in' });
    const a = T.accessFor(t, p.id);
    return { status: 200, json: { ok: true, token: T.makeToken(p.id, sec, Date.now(), p.pinSetAt || 0), who: { name: a.name, admin: a.admin, pages: a.admin ? T.LOCKED_PAGES : a.pages } } };
  }

  if (b.change) {
    // Team changes keep the owner PIN (or an admin's sign-in); the rest of the dashboard is open.
    const given = String(headers['x-hr-pin'] || '');
    const want = String(env.HR_PIN || '');
    const sameAsOwner = !!given && want.length >= 6 && crypto.timingSafeEqual(crypto.createHash('sha256').update(given).digest(), crypto.createHash('sha256').update(want).digest());
    let r;
    if (sameAsOwner) r = { ok: true, access: { id: 'owner', name: 'Owner', admin: true, pages: T.LOCKED_PAGES.slice() } };
    else if (!headers['x-team-token']) return { status: 401, json: { ok: false, error: 'The owner PIN or an admin sign-in is needed to change the team' } };
    else r = T.authorize({ headers, ip, need: null, team: await readTeam(), secret: sec, now: Date.now() });
    if (!r.ok) return { status: r.status, json: { ok: false, error: r.error } };
    const { op, ...args } = b.change;
    const actor = r.access.name;
    const before = await readTeam();
    try {
      // One change at a time, under the team lock, so two admins cannot overwrite each other.
      const out = await io.withLock('doc', async () => {
        const next = T.applyChange(await readTeam(), op, args, { now: Date.now(), ownerPin: env.HR_PIN, owner: r.access.id === 'owner', actorId: r.access.id });
        await io.writeDoc('team.json', next);
        return next;
      });
      const who = (before.people || []).find(p => p.id === args.id);
      const target = args.name || (who && who.name) || '';
      await appendLog(io, { at: Date.now(), who: actor, what: op, target: String(target).slice(0, 60) });
      return { status: 200, json: { ok: true, ...publicTeam(out) } };
    } catch (e) {
      if (e && e.status) return { status: e.status, json: { ok: false, error: e.error } };
      throw e;
    }
  }

  return { status: 400, json: { ok: false, error: 'Nothing to do' } };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const io = G.storeIo();
  try {
    let body = null;
    if (req.method === 'POST') {
      try { body = typeof req.body === 'object' && req.body ? req.body : JSON.parse(req.body || '{}'); } catch (_) {
        res.status(400).json({ ok: false, error: 'Body is not valid JSON' });
        return;
      }
    }
    const ip = ipOf(req);
    const out = await handle({ method: req.method, headers: req.headers, body, query: req.query || {}, ip }, io);
    if (out.allow) res.setHeader('Allow', out.allow);
    res.status(out.status).json(out.json);
  } catch (e) {
    console.error('team:', e);
    res.status(500).json({ ok: false, error: 'Team access could not be read or saved. Try again.' });
  }
};
module.exports.handle = handle;
