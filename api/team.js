// Team access API: sign-in with a personal PIN, "who am I", the admin list and
// admin changes (people, roles, PIN resets). Logic is in api/_lib/team.js; the
// same handle() runs on Vercel and in server.js (with data/team.json).
const T = require('./_lib/team.js');
const G = require('./_lib/team-guard.js');
const { ipOf } = require('./_lib/pin.js');

const LOG_MAX = 500;
let DUMMY_HASH = null;
const dummyHash = () => (DUMMY_HASH ||= T.hashPin('not-a-real-pin-' + Math.random()));
const NAME_ALL_MAX = 30; // wrong PINs for one name from every address before it locks

// The people list for admins: never the PIN hash.
function publicTeam(t) {
  return {
    people: (t.people || []).map(p => ({ id: p.id, name: p.name, role: p.role, admin: !!p.admin, superadmin: T.isSuper(t, p), disabled: !!p.disabled, createdAt: p.createdAt, pinSetAt: p.pinSetAt })),
    // perms per role, plus the page list older screens read (any level).
    roles: Object.fromEntries(Object.entries(t.roles || {}).map(([k, r]) => { const perms = T.rolePerms(r); return [k, { perms, pages: Object.keys(perms) }]; })),
  };
}

// What the browser needs about the person signed in.
const whoOf = a => ({ name: a.name, admin: !!a.admin, superadmin: !!a.superadmin, recovery: !!a.recovery, perms: a.perms, pages: a.pages, owner: a.id === 'owner' });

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
  if (!env.HR_PIN) return { status: 503, json: { ok: false, error: 'The PIN is not set on the server (env HR_PIN, at least 6 characters).' } };
  const readTeam = async () => (await io.readDoc('team.json')) || T.freshTeam();

  if (method === 'GET') {
    // Who is signed in: the owner PIN, or a person's token. Any role counts.
    if (query.whoami) {
      const { refusal, access: a } = await G.checkAccess(headers, ip, undefined, env, await readTeam());
      if (refusal) return refusal;
      return { status: 200, json: { ok: true, who: whoOf(a) } };
    }
    // The admin view: people (no PIN hashes), roles, and the recent log.
    const { refusal } = await G.checkAccess(headers, ip, null, env, await readTeam());
    if (refusal) return refusal;
    const log = ((await io.readDoc('team_log.json')) || []).slice(-100).reverse();
    return { status: 200, json: { ok: true, ...publicTeam(await readTeam()), pages: T.LOCKED_PAGES, catalogue: T.PAGES, log } };
  }

  if (method !== 'POST') return { status: 405, allow: 'GET, POST', json: { ok: false, error: 'Method not allowed' } };
  const b = body || {};

  // The owner signs in with the owner PIN and gets a token like a person's, so the
  // browser keeps the sign-in (user, 19 Dec 2026) and never stores the PIN itself.
  if (b.signin && b.signin.owner) {
    if (!sec) return { status: 503, json: { ok: false, error: 'Owner sign-in needs TEAM_SECRET on the server.' } };
    if (await G.pinLocked(ip)) return { status: 429, json: { ok: false, error: 'Too many wrong PINs. Try again in 15 minutes.' } };
    const r = T.authorize({ headers: { 'x-hr-pin': String(b.signin.pin || '') }, ip, need: undefined, team: T.freshTeam(), secret: sec, env, now: Date.now() });
    if (!r.ok) {
      if (r.error === 'Wrong PIN') await G.pinFailed(ip); // an empty PIN is refused, not counted
      return { status: r.status, json: { ok: false, error: r.error } };
    }
    await G.clearKey('pin:' + ip);
    await appendLog(io, { at: Date.now(), who: 'Owner', what: 'signed in' });
    return { status: 200, json: { ok: true, token: T.makeOwnerToken(sec, env, Date.now()), who: whoOf(r.access) } };
  }

  if (b.signin) {
    const name = String(b.signin.name || '').trim();
    const pin = String(b.signin.pin || '');
    if (!name) return { status: 400, json: { ok: false, error: 'Name is required' } };
    // Names are at most 60 characters (addPerson); a longer one would only bloat the lockout keys.
    if (name.length > 60 || pin.length > 64) return { status: 400, json: { ok: false, error: 'Name or PIN is not right' } };
    if (!sec) return { status: 503, json: { ok: false, error: 'Team sign-in needs TEAM_SECRET on the server.' } };
    // Locked per name and address, so a stranger cannot lock someone out; 30
    // wrong tries from anywhere still lock the name against spread-out guessing.
    const who = name.toLowerCase() + '|' + ip, nameKey = 'name:' + who, nameAllKey = 'name:' + name.toLowerCase(), ipKey = 'signin:' + ip;
    if (T.nameLocked(who) || (await G.lockedUntil(nameKey)) || (await G.lockedUntil(nameAllKey)) || (await G.lockedUntil(ipKey))) return { status: 429, json: { ok: false, error: 'Too many wrong PINs for this name. Try again in 15 minutes.' } };
    const t = await readTeam();
    const p = (t.people || []).find(x => x.name.toLowerCase() === name.toLowerCase());
    // An unknown name takes as long as a known one (scrypt either way), so the
    // reply time does not tell which names exist.
    const good = T.verifyPin(pin, p ? p.pinHash : dummyHash()) && p && !p.disabled;
    if (!good) {
      if (!p) {
        // Made-up names write no lockout key of their own (any name can be
        // sent, so the lockout document would only grow); the address counts.
        await G.noteFail(ipKey, Date.now(), NAME_ALL_MAX);
        return { status: 401, json: { ok: false, error: 'Name or PIN is not right' } };
      }
      T.failSignIn(who);
      await G.noteFail(nameKey);
      const n = await G.noteFail(nameAllKey, Date.now(), NAME_ALL_MAX);
      // Once per name per lockout window (and when it locks), so wrong tries
      // cannot push the admin history out of the 500-entry log.
      if (n === 1 || n === NAME_ALL_MAX) await appendLog(io, { at: Date.now(), who: p.name, what: n === 1 ? 'sign-in failed' : `sign-in locked after ${n} wrong PINs` });
      return { status: 401, json: { ok: false, error: 'Name or PIN is not right' } };
    }
    T.clearFails(who);
    await G.clearKey(nameKey);
    await appendLog(io, { at: Date.now(), who: p.name, what: 'signed in' });
    const a = T.accessFor(t, p.id);
    return { status: 200, json: { ok: true, token: T.makeToken(p.id, sec, Date.now(), p.pinSetAt || 0), who: whoOf(a) } };
  }

  if (b.change) {
    const { refusal, access: who } = await G.checkAccess(headers, ip, null, env, await readTeam(), 'edit');
    if (refusal) return refusal;
    const r = { access: who };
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
