// Team access: one personal PIN and one role per person, next to the owner's
// shared PIN (env HR_PIN, see pin.js). Pure logic only: storage and HTTP live
// in api/team.js and the endpoints that call authorize(). Shared by Vercel and
// server.js; tested by scripts/test-team.js.
const crypto = require('crypto');
const { checkPin, ipOf } = require('./pin.js');

// Pages a role can open. Must match PIN_PAGES in public/app.js (test-team.js checks).
const LOCKED_PAGES = ['kitchendocs', 'finance', 'breakeven', 'commission', 'ebitda', 'acctsales', 'payouts', 'zoholive', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'hr', 'hrdocs', 'foodsafety', 'exec', 'weekly', 'hrdeck', 'pnlreport', 'sources', 'export', 'defs'];

// Every page a role may hold, by menu section (index.html .nav-sec). 'team' is
// left out: Team & Access belongs to admins and superadmins, never to a role.
const PAGES = {
  sales: ['sales', 'comparison', 'targets'],
  operations: ['cancel', 'prep', 'delayed', 'ratings', 'brandstatus', 'kitchendocs'],
  menu: ['items', 'itemcost', 'competitors'],
  finance: ['finance', 'ebitda', 'breakeven', 'commission', 'zoholive', 'acctsales', 'payouts', 'expenses'],
  procurement: ['procsales', 'procpos', 'payables', 'inventory'],
  hr: ['hr', 'hrdocs', 'foodsafety', 'hrattend'],
  reports: ['pnlreport', 'exec', 'weekly', 'hrdeck'],
  data: ['sources', 'export', 'defs'],
};
const ALL_PAGES = Object.values(PAGES).flat();
const LEVELS = ['view', 'edit'];

// Finance and procurement page sets, for the shared data endpoints.
const FIN_PAGES = ['finance', 'commission', 'ebitda', 'breakeven', 'acctsales', 'payouts', 'zoholive', 'expenses', 'exec', 'pnlreport'];
const PROC_PAGES = ['procsales', 'procpos', 'payables', 'inventory', 'itemcost'];
const FIN_OR_PROC = [...FIN_PAGES, ...PROC_PAGES];

// Which pages each guarded endpoint serves. null = admins only.
const ENDPOINT_PAGES = {
  entries: ['finance', 'commission', 'ebitda', 'breakeven', 'acctsales', 'payouts', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'pnlreport', 'exec'],
  accounting: [...FIN_OR_PROC],
  'accounting-refresh': ['finance', 'commission', 'ebitda', 'breakeven', 'acctsales', 'payouts', 'zoholive', 'expenses', 'exec', 'pnlreport'],
  'ops-review': ['weekly', 'exec'],
  // Not kitchendocs: that page reads only its own documents (checked in api/hr.js);
  // listing it here let Viewer, Manager and Kitchen staff read the salary roster.
  hr: ['hr', 'hrdocs', 'foodsafety', 'hrdeck'],
  // Data Sources pages: imports, saves of ratings, competitors and status, full re-sync.
  data: ['sources'],
  team: null,
};

const MIN_PIN = 6, MAX_PIN = 64;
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
// No expiry (user, 21 Dec 2026): a token lasts until Lock, a PIN reset, the person's
// removal or disabling, or a change of TEAM_SECRET (or HR_PIN for the owner's).
function makeToken(id, secret, now = Date.now(), ps = 0) {
  if (!secret) throw new Error('TEAM_SECRET is not set');
  const body = Buffer.from(JSON.stringify({ id, ps })).toString('base64url');
  const sig = crypto.createHmac('sha256', tokenKey(secret)).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function readPayload(token, secret, now = Date.now()) {
  if (!secret) return null;
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', tokenKey(secret)).update(body).digest('base64url');
  const got = Buffer.from(sig), exp = Buffer.from(want); // byte lengths: a non-ASCII signature used to throw
  if (got.length !== exp.length || !crypto.timingSafeEqual(got, exp)) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString()); } catch (e) { return null; }
  if (!p || typeof p.id !== 'string') return null; // tokens made before 21 Dec 2026 still carry exp; it is ignored
  return p;
}
// The owner's token (id 'owner') carries a stamp of the owner PIN instead of a
// pinSetAt: changing env HR_PIN (or TEAM_SECRET) signs every owner token out.
function ownerStamp(secret, pin) { return crypto.createHmac('sha256', tokenKey(secret)).update('owner:' + String(pin)).digest('base64url').slice(0, 22); }
function makeOwnerToken(secret, env = process.env, now = Date.now()) {
  if (!env.HR_PIN) throw new Error('HR_PIN is not set');
  return makeToken('owner', secret, now, ownerStamp(secret, env.HR_PIN));
}
function readToken(token, secret, now = Date.now()) {
  const p = readPayload(token, secret, now);
  return p ? p.id : null;
}

// A role's permissions: { page: 'view' | 'edit' }. Roles saved before view/edit
// existed hold { pages: [...] }, which meant full use, so they read as 'edit'.
function rolePerms(role) {
  if (!role) return {};
  if (role.perms) return Object.fromEntries(Object.entries(role.perms).filter(([p, l]) => ALL_PAGES.includes(p) && LEVELS.includes(l)));
  return Object.fromEntries((role.pages || []).filter(p => ALL_PAGES.includes(p)).map(p => [p, 'edit']));
}

// Superadmins can do everything. Until the first superadmin is named, every
// admin counts as one, so a team saved before superadmins existed keeps working.
const live = p => p && !p.disabled;
function isSuper(team, p) {
  if (!live(p)) return false;
  if (p.superadmin) return true;
  return !!p.admin && !((team && team.people) || []).some(x => x.superadmin && live(x));
}

// What a signed-in person may do right now, from the stored team. null when the
// person is gone or disabled, so their token stops working at once.
function accessFor(team, id) {
  const p = (team.people || []).find(x => x.id === id);
  if (!live(p)) return null;
  const superadmin = isSuper(team, p);
  const perms = superadmin ? Object.fromEntries(ALL_PAGES.map(x => [x, 'edit'])) : rolePerms(p.role && team.roles && team.roles[p.role]);
  return { id: p.id, name: p.name, admin: !!p.admin || superadmin, superadmin, perms, pages: Object.keys(perms) };
}

// True when the access may use an endpoint that needs `need` pages (null = admins
// only) for `action`: 'view' passes on view or edit, 'edit' needs edit.
function canUse(access, need, action = 'view') {
  if (!access) return false;
  if (access.superadmin) return true;
  if (need == null) return !!access.admin;
  const perms = access.perms || Object.fromEntries((access.pages || []).map(p => [p, 'edit']));
  return need.some(p => perms[p] === 'edit' || (action === 'view' && perms[p] === 'view'));
}
// The action a request needs, from its method: reading is 'view', anything else 'edit'.
const actionOf = method => (['GET', 'HEAD', 'OPTIONS'].includes(String(method || 'GET').toUpperCase()) ? 'view' : 'edit');

// The pages that may make one /api/entries request (any one of them is enough).
// Finance-only data (finance books, payouts, workbooks, the P&L report) needs a
// finance page. Everything else, including the lists both sides read, takes a
// finance or a procurement page.
function entriesNeed(method, query = {}, body = null) {
  if (method === 'GET') {
    if (query.pnl || query.fin || query.book === 'acct' || query.zoho === 'payouts') return FIN_PAGES;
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
//   - X-HR-Pin with the owner's PIN: full access, or, with env FH_OWNER_RECOVERY=1,
//     only Team & Access (to name or restore a superadmin), never the data.
//   - X-Team-Token: the person's own access; 403 when their role lacks the page
//     or holds it as view only for a change.
//   - neither: 401.
function ownerAccess(env) {
  if (env.FH_OWNER_RECOVERY === '1') return { id: 'owner', name: 'Owner', admin: true, superadmin: false, recovery: true, perms: {}, pages: [] };
  return { id: 'owner', name: 'Owner', admin: true, superadmin: true, perms: Object.fromEntries(ALL_PAGES.map(p => [p, 'edit'])), pages: LOCKED_PAGES.slice() };
}
function authorize({ headers = {}, ip, need, action = 'view', team, secret, env = process.env, now = Date.now() }) {
  const pin = headers['x-hr-pin'];
  const tok = headers['x-team-token'];
  let pinWrong = false;
  if (pin) {
    const r = checkPin(headers, ip, env);
    pinWrong = !!r && r.json && r.json.error === 'Wrong PIN';
    if (!r) {
      const access = ownerAccess(env);
      if (need !== undefined && !canUse(access, need, action)) return { ok: false, status: 403, error: 'The owner PIN is for recovery only: sign in as a superadmin' };
      return { ok: true, access, pinWrong };
    }
    if (!tok) return { ok: false, status: r.status, error: r.json.error, pinWrong };
  }
  if (!tok) return { ok: false, status: 401, error: 'PIN required' };
  const p = readPayload(tok, secret, now);
  if (p && p.id === 'owner') {
    // The owner's token: valid while the owner PIN is the one it was issued for.
    if (!env.HR_PIN || typeof p.ps !== 'string' || p.ps !== ownerStamp(secret, env.HR_PIN)) return { ok: false, status: 401, error: 'Sign in again' };
    const access = ownerAccess(env);
    if (need !== undefined && !canUse(access, need, action)) return { ok: false, status: 403, error: 'The owner PIN is for recovery only: sign in as a superadmin' };
    return { ok: true, access, pinWrong };
  }
  // The token must name a person whose PIN has not been set since it was issued.
  const person = p && ((team && team.people) || []).find(x => x.id === p.id);
  const id = person && (person.pinSetAt || 0) === (p.ps || 0) ? p.id : null;
  const access = id && accessFor(team || {}, id);
  if (!access) return { ok: false, status: 401, error: 'Sign in again' };
  // need undefined: signed in is enough ("who am I"); need null: admins only.
  if (need !== undefined && !canUse(access, need, action)) {
    const viewOnly = action === 'edit' && need && canUse(access, need, 'view');
    return { ok: false, status: 403, error: viewOnly ? 'Your role can view this page but not change it' : 'Your role does not include this page' };
  }
  return { ok: true, access, pinWrong };
}

// Roles a new team starts with (only while team.json does not exist yet: once
// the team is saved, the roles as they are then are kept, edits and deletions too).
const edit = pages => Object.fromEntries(pages.map(p => [p, 'edit']));
const view = pages => Object.fromEntries(pages.map(p => [p, 'view']));
const DEFAULT_ROLES = {
  Buyer: { perms: edit(['procsales', 'procpos', 'payables', 'inventory', 'itemcost']) },
  Accountant: { perms: edit(['finance', 'ebitda', 'breakeven', 'commission', 'acctsales', 'payouts', 'expenses', 'exec', 'weekly']) },
  HR: { perms: edit(['hr', 'hrdocs', 'foodsafety', 'hrattend', 'hrdeck']) },
  Manager: { perms: { ...view(['finance', 'breakeven']), ...edit(['exec', 'weekly', 'kitchendocs']) } },
  // Read-only across the dashboard, except HR (personal data).
  Viewer: { perms: view(ALL_PAGES.filter(p => !PAGES.hr.includes(p) && p !== 'hrdeck')) },
  // Kitchen tablets: sales and operations to read, attendance to mark.
  'Kitchen staff': { perms: { ...view([...PAGES.sales, ...PAGES.operations, 'items']), hrattend: 'edit' } },
};
const freshTeam = () => ({ roles: JSON.parse(JSON.stringify(DEFAULT_ROLES)), people: [] });

// Permissions from a request: { page: 'view'|'edit' }, or the older list of
// pages (each 'edit'). Unknown pages and levels are dropped.
function permsFrom(args) {
  return rolePerms(args.perms ? { perms: args.perms } : { pages: args.pages || [] });
}

// Team changes. Pure: returns the new team or throws { status, error }.
// Who may do what:
//   - superadmin (or the owner PIN): everything, roles and admins included.
//   - admin: people without admin rights only (add, role, disable, PIN, remove).
//   - anyone else: nothing.
// After every change at least one live admin, and (once one is named) one live
// superadmin, must remain.
const SUPER_OPS = ['addRole', 'setRolePages', 'setRolePerms', 'deleteRole', 'setAdmin', 'setSuperadmin', 'resetTeam'];
function applyChange(team, op, args, ctx) {
  const fail = (status, error) => { throw { status, error }; };
  const me = !ctx.owner && ctx.actorId && ((team && team.people) || []).find(p => p.id === ctx.actorId);
  const tier = ctx.owner ? 'super' : isSuper(team, me) ? 'super' : live(me) && me.admin ? 'admin' : null;
  if (!tier) fail(403, 'Only an admin can change the team');
  if (tier !== 'super' && SUPER_OPS.includes(op)) fail(403, 'Only a superadmin can do that');

  // The owner PIN clears the whole team: people, custom roles, and any token
  // issued before (a token names a person, who no longer exists). A superadmin
  // resets too, but keeps their own place so they are not locked out.
  if (op === 'resetTeam') {
    if (ctx.owner) return freshTeam();
    const t = freshTeam();
    t.people = [me];
    return t;
  }
  const t = JSON.parse(JSON.stringify(team || freshTeam()));
  const find = id => { const p = t.people.find(x => x.id === id); if (!p) fail(404, 'No such person'); return p; };
  // An admin may not touch another admin or a superadmin.
  // An admin (not super) may only hand out or manage roles within their own
  // pages: otherwise they could add a person with the HR role, set its PIN and
  // sign in as them.
  const mine = tier === 'super' ? null : rolePerms(t.roles[me.role]);
  const RANK = { view: 1, edit: 2 };
  const within = roleName => {
    if (!mine || !roleName) return true;
    const want = rolePerms(t.roles[roleName]);
    return Object.keys(want).every(pg => (RANK[mine[pg]] || 0) >= (RANK[want[pg]] || 0));
  };
  const mayAssign = roleName => { if (!within(roleName)) fail(403, 'You can only give roles within your own pages'); };
  const target = id => {
    const p = find(id);
    if (tier !== 'super' && (p.admin || p.superadmin)) fail(403, 'Only a superadmin can change an admin');
    if (!within(p.role)) fail(403, 'Only a superadmin can change someone with pages beyond yours');
    return p;
  };
  if (op === 'addRole') {
    const name = String(args.name || '').trim();
    if (!name || name.length > 40) fail(400, 'Role name is required (40 characters at most)');
    if (t.roles[name]) fail(400, 'That role already exists');
    const perms = permsFrom(args);
    if (!Object.keys(perms).length) fail(400, 'Choose at least one page');
    t.roles[name] = { perms };
  } else if (op === 'setRolePages' || op === 'setRolePerms') {
    if (!t.roles[args.name]) fail(404, 'No such role');
    const perms = permsFrom(args);
    if (!Object.keys(perms).length) fail(400, 'Choose at least one page');
    t.roles[args.name] = { perms };
  } else if (op === 'addPerson') {
    const name = String(args.name || '').trim();
    if (!name || name.length > 60) fail(400, 'Name is required (60 characters at most)');
    if (t.people.some(p => p.name.toLowerCase() === name.toLowerCase())) fail(400, 'A person with that name already exists');
    if (args.role && !t.roles[args.role]) fail(400, 'No such role');
    if (tier !== 'super' && (args.admin || args.superadmin)) fail(403, 'Only a superadmin can add an admin');
    mayAssign(args.role);
    const err = checkNewPin(args.pin, ctx.ownerPin, t.people, null);
    if (err) fail(400, err);
    const id = crypto.randomBytes(6).toString('hex');
    t.people.push({ id, name, role: args.role || null, admin: !!args.admin || !!args.superadmin, superadmin: !!args.superadmin, disabled: false, pinHash: hashPin(args.pin), createdAt: ctx.now, pinSetAt: ctx.now });
  } else if (op === 'setRole') {
    const p = target(args.id);
    if (args.role && !t.roles[args.role]) fail(400, 'No such role');
    mayAssign(args.role);
    p.role = args.role || null;
  } else if (op === 'setAdmin') {
    const p = find(args.id);
    p.admin = !!args.admin;
    if (!p.admin) p.superadmin = false;
  } else if (op === 'setSuperadmin') {
    const p = find(args.id);
    p.superadmin = !!args.superadmin;
    if (p.superadmin) p.admin = true;
  } else if (op === 'setDisabled') {
    target(args.id).disabled = !!args.disabled;
  } else if (op === 'resetPin') {
    const p = target(args.id);
    const err = checkNewPin(args.pin, ctx.ownerPin, t.people, p.id);
    if (err) fail(400, err);
    p.pinHash = hashPin(args.pin); p.pinSetAt = ctx.now;
  } else if (op === 'remove') {
    target(args.id);
    t.people = t.people.filter(x => x.id !== args.id);
  } else if (op === 'deleteRole') {
    if (!t.roles[args.name]) fail(404, 'No such role');
    if (t.people.some(p => p.role === args.name)) fail(400, 'People still have that role');
    delete t.roles[args.name];
  } else {
    fail(400, 'Unknown change');
  }
  const before = (team && team.people) || [];
  const count = (people, f) => people.filter(p => live(p) && f(p)).length;
  if (count(before, p => p.admin || p.superadmin) && !count(t.people, p => p.admin || p.superadmin)) fail(400, 'Keep at least one admin');
  if (count(before, p => p.superadmin) && !count(t.people, p => p.superadmin)) fail(400, 'Keep at least one superadmin');
  return t;
}

module.exports = { makeOwnerToken, PAGES, ALL_PAGES, rolePerms, isSuper, actionOf, LOCKED_PAGES, ENDPOINT_PAGES, DEFAULT_ROLES, freshTeam, FIN_PAGES, PROC_PAGES, entriesNeed, zohoView, hashPin, verifyPin, checkNewPin, makeToken, readToken, readPayload, accessFor, canUse, authorize, applyChange, nameLocked, failSignIn, clearFails, ipOf };
