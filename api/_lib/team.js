// Team access: one personal PIN and one role per person, next to the owner's
// shared PIN (env HR_PIN, see pin.js). Pure logic only: storage and HTTP live
// in api/team.js and the endpoints that call authorize(). Shared by Vercel and
// server.js; tested by scripts/test-team.js.
const crypto = require('crypto');
const { checkPin, ipOf } = require('./pin.js');

// Pages a role can open. Must match PIN_PAGES in public/app.js (test-team.js checks).
const LOCKED_PAGES = ['finance', 'commission', 'ebitda', 'acctsales', 'zoholive', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'hr', 'hrdocs', 'exec', 'weekly', 'hrdeck', 'pnlreport', 'sources', 'export', 'defs'];

// Finance and procurement page sets, for the shared data endpoints.
const FIN_PAGES = ['finance', 'commission', 'ebitda', 'acctsales', 'zoholive', 'expenses', 'exec', 'pnlreport'];
const PROC_PAGES = ['procsales', 'procpos', 'payables', 'inventory', 'itemcost'];
const FIN_OR_PROC = [...FIN_PAGES, ...PROC_PAGES];

// Which pages each guarded endpoint serves. null = admins only.
const ENDPOINT_PAGES = {
  entries: ['finance', 'commission', 'ebitda', 'acctsales', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'pnlreport', 'exec'],
  accounting: [...FIN_OR_PROC],
  'accounting-refresh': ['finance', 'commission', 'ebitda', 'acctsales', 'zoholive', 'expenses', 'exec', 'pnlreport'],
  'ops-review': ['weekly', 'exec'],
  hr: ['hr', 'hrdocs', 'hrdeck'],
  // Data Sources pages: imports, saves of ratings, competitors and status, full re-sync.
  data: ['sources'],
  team: null,
};

const MIN_PIN = 6, MAX_PIN = 64;
const TOKEN_MS = 12 * 60 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000, MAX_FAILS = 5;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

// PIN hashing: scrypt with a random salt. Stored as "scrypt$<salt>$<hash>" (hex).
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pin), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
function verifyPin(pin, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex'), want = Buffer.from(parts[2], 'hex');
  const key = crypto.scryptSync(String(pin || ''), salt, want.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

// Refuses a PIN that is too short, too long, or equal to the owner's PIN.
function checkNewPin(pin, ownerPin, people, exceptId) {
  if (typeof pin !== 'string' || pin.length < MIN_PIN || pin.length > MAX_PIN) return `PIN must be ${MIN_PIN} to ${MAX_PIN} characters`;
  if (ownerPin && pin === String(ownerPin)) return 'That PIN is the owner PIN; choose another';
  if (people.some(p => p.id !== exceptId && p.pinHash && verifyPin(pin, p.pinHash))) return 'Another person already has that PIN';
  return null;
}

// A signed token naming the person. The role is never in the token: it is read
// from storage on every request, so a change takes effect at once.
function tokenKey(secret) { return crypto.createHmac('sha256', 'team-token').update(String(secret)).digest(); }
// ps: when the person's PIN was last set. A PIN reset makes old tokens fail (authorize).
function makeToken(id, secret, now = Date.now(), ps = 0) {
  if (!secret) throw new Error('TEAM_SECRET is not set');
  const body = Buffer.from(JSON.stringify({ id, exp: now + TOKEN_MS, ps })).toString('base64url');
  const sig = crypto.createHmac('sha256', tokenKey(secret)).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function readPayload(token, secret, now = Date.now()) {
  if (!secret) return null;
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', tokenKey(secret)).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch (e) { return null; }
  if (!p || typeof p.id !== 'string' || !(p.exp > now)) return null;
  return p;
}
function readToken(token, secret, now = Date.now()) {
  const p = readPayload(token, secret, now);
  return p ? p.id : null;
}

// What a signed-in person may do right now, from the stored team. null when the
// person is gone or disabled, so their token stops working at once.
function accessFor(team, id) {
  const p = (team.people || []).find(x => x.id === id);
  if (!p || p.disabled) return null;
  const role = p.role && team.roles && team.roles[p.role];
  return { id: p.id, name: p.name, admin: !!p.admin, pages: role ? role.pages.slice() : [] };
}

// True when the access may use an endpoint that needs `need` pages (null = admins only).
function canUse(access, need) {
  if (!access) return false;
  if (access.admin) return true;
  if (need == null) return false;
  return need.some(p => access.pages.includes(p));
}

// The pages that may make one /api/entries request (any one of them is enough).
// Finance-only data (finance books, payouts, workbooks, the P&L report) needs a
// finance page. Everything else, including the lists both sides read, takes a
// finance or a procurement page.
function entriesNeed(method, query = {}, body = null) {
  if (method === 'GET') {
    if (query.pnl || query.fin || query.sheet || query.book === 'acct' || query.zoho === 'payouts' || query.zoho === 'credits') return FIN_PAGES;
    return FIN_OR_PROC;
  }
  if (body && (body.pnl || body.fin || body.book === 'acct')) return FIN_PAGES;
  return FIN_OR_PROC;
}

// Zoho figures for a person: finance pages get all of it, procurement only the bills.
function zohoView(access, zoho, configured) {
  if (canUse(access, FIN_PAGES)) return zoho || { configured, lastSync: 0 };
  return { configured, lastSync: (zoho && zoho.lastSync) || 0, bills: (zoho && zoho.bills) || [] };
}

// Name lockout, separate from the owner's per-address lockout in pin.js.
const failsByName = new Map();
function nameLocked(name, now = Date.now()) {
  const f = failsByName.get(String(name).toLowerCase());
  return !!(f && f.until > now);
}
function failSignIn(name, now = Date.now()) {
  const key = String(name).toLowerCase();
  const f = failsByName.get(key);
  const r = f && now - f.first < LOCK_MS ? f : { n: 0, first: now, until: 0 };
  r.n++;
  if (r.n >= MAX_FAILS) r.until = now + LOCK_MS;
  failsByName.set(key, r);
}
function clearFails(name) { failsByName.delete(String(name).toLowerCase()); }

// Request check. Returns { ok: true, access } or { ok: false, status, error }.
//   - X-HR-Pin with the owner's PIN: full access (exactly as before).
//   - X-Team-Token: the person's own access; 403 when their role lacks the page.
//   - neither: 401.
function authorize({ headers = {}, ip, need, team, secret, env = process.env, now = Date.now() }) {
  const pin = headers['x-hr-pin'];
  const tok = headers['x-team-token'];
  if (pin) {
    const r = checkPin(headers, ip, env);
    if (!r) return { ok: true, access: { id: 'owner', name: 'Owner', admin: true, pages: LOCKED_PAGES.slice() } };
    if (!tok) return { ok: false, status: r.status, error: r.json.error };
  }
  if (!tok) return { ok: false, status: 401, error: 'PIN required' };
  // The token must name a person whose PIN has not been set since it was issued.
  const p = readPayload(tok, secret, now);
  const person = p && ((team && team.people) || []).find(x => x.id === p.id);
  const id = person && (person.pinSetAt || 0) === (p.ps || 0) ? p.id : null;
  const access = id && accessFor(team || {}, id);
  if (!access) return { ok: false, status: 401, error: 'Sign in again' };
  // need undefined: signed in is enough ("who am I"); need null: admins only.
  if (need !== undefined && !canUse(access, need)) return { ok: false, status: 403, error: 'Your role does not include this page' };
  return { ok: true, access };
}

// Roles a new team starts with (only while team.json does not exist yet: once
// the team is saved, the roles as they are then are kept, edits and deletions too).
const DEFAULT_ROLES = {
  Buyer: { pages: ['procsales', 'procpos', 'payables', 'inventory', 'itemcost'] },
  Accountant: { pages: ['finance', 'ebitda', 'commission', 'acctsales', 'expenses', 'exec', 'weekly'] },
  HR: { pages: ['hr', 'hrdocs', 'hrdeck'] },
  Manager: { pages: ['exec', 'weekly', 'finance'] },
};
const freshTeam = () => ({ roles: JSON.parse(JSON.stringify(DEFAULT_ROLES)), people: [] });

// Admin changes. Pure: returns the new team or throws { status, error }.
function applyChange(team, op, args, ctx) {
  // The owner PIN clears the whole team: people, custom roles, and any token
  // issued before (a token names a person, who no longer exists).
  // An admin resets too, but keeps their own place (name, PIN, admin) so they are
  // not locked out of the page they pressed it on.
  if (op === 'resetTeam') {
    if (ctx.owner) return freshTeam();
    const me = ctx.actorId && (team && team.people || []).find(p => p.id === ctx.actorId);
    if (!me || !me.admin || me.disabled) throw { status: 403, error: 'Only an admin can reset the team' };
    const t = freshTeam();
    t.people = [me];
    return t;
  }
  const t = JSON.parse(JSON.stringify(team || freshTeam()));
  const find = id => { const p = t.people.find(x => x.id === id); if (!p) throw { status: 404, error: 'No such person' }; return p; };
  const adminsLeft = () => t.people.filter(p => p.admin && !p.disabled).length;
  const fail = (status, error) => { throw { status, error }; };
  if (op === 'addRole') {
    const name = String(args.name || '').trim();
    if (!name || name.length > 40) fail(400, 'Role name is required (40 characters at most)');
    if (t.roles[name]) fail(400, 'That role already exists');
    const pages = (args.pages || []).filter(p => LOCKED_PAGES.includes(p));
    if (!pages.length) fail(400, 'Choose at least one page');
    t.roles[name] = { pages: [...new Set(pages)] };
  } else if (op === 'setRolePages') {
    if (!t.roles[args.name]) fail(404, 'No such role');
    const pages = (args.pages || []).filter(p => LOCKED_PAGES.includes(p));
    if (!pages.length) fail(400, 'Choose at least one page');
    t.roles[args.name] = { pages: [...new Set(pages)] };
  } else if (op === 'addPerson') {
    const name = String(args.name || '').trim();
    if (!name || name.length > 60) fail(400, 'Name is required (60 characters at most)');
    if (t.people.some(p => p.name.toLowerCase() === name.toLowerCase())) fail(400, 'A person with that name already exists');
    if (args.role && !t.roles[args.role]) fail(400, 'No such role');
    const err = checkNewPin(args.pin, ctx.ownerPin, t.people, null);
    if (err) fail(400, err);
    const id = crypto.randomBytes(6).toString('hex');
    t.people.push({ id, name, role: args.role || null, admin: !!args.admin, disabled: false, pinHash: hashPin(args.pin), createdAt: ctx.now, pinSetAt: ctx.now });
  } else if (op === 'setRole') {
    const p = find(args.id);
    if (args.role && !t.roles[args.role]) fail(400, 'No such role');
    p.role = args.role || null;
  } else if (op === 'setAdmin') {
    const p = find(args.id);
    if (p.admin && !p.disabled && !args.admin && adminsLeft() <= 1) fail(400, 'Keep at least one admin');
    p.admin = !!args.admin;
  } else if (op === 'setDisabled') {
    const p = find(args.id);
    if (args.disabled && p.admin && !p.disabled && adminsLeft() <= 1) fail(400, 'Keep at least one admin');
    p.disabled = !!args.disabled;
  } else if (op === 'resetPin') {
    const p = find(args.id);
    const err = checkNewPin(args.pin, ctx.ownerPin, t.people, p.id);
    if (err) fail(400, err);
    p.pinHash = hashPin(args.pin); p.pinSetAt = ctx.now;
  } else if (op === 'remove') {
    const p = find(args.id);
    if (p.admin && !p.disabled && adminsLeft() <= 1) fail(400, 'Keep at least one admin');
    t.people = t.people.filter(x => x.id !== args.id);
  } else if (op === 'deleteRole') {
    if (!t.roles[args.name]) fail(404, 'No such role');
    if (t.people.some(p => p.role === args.name)) fail(400, 'People still have that role');
    delete t.roles[args.name];
  } else {
    fail(400, 'Unknown change');
  }
  return t;
}

module.exports = { LOCKED_PAGES, ENDPOINT_PAGES, DEFAULT_ROLES, freshTeam, FIN_PAGES, PROC_PAGES, entriesNeed, zohoView, hashPin, verifyPin, checkNewPin, makeToken, readToken, readPayload, accessFor, canUse, authorize, applyChange, nameLocked, failSignIn, clearFails, ipOf, TOKEN_MS };
