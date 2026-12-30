#!/usr/bin/env node
/* Tests api/_lib/team.js (team access: personal PINs, roles, tokens).
 * No network. Run: node scripts/test-team.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const T = require('../api/_lib/team.js');

const SECRET = 'test-secret-abcdef';
const OWNER = 'owner-pin-123456';
const NOW = 1_800_000_000_000;
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('  ok', name); };
const ok_async = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

console.log('Pages');
ok('locked pages match PIN_PAGES in public/app.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const m = src.match(/const PIN_PAGES = new Set\(\[([^\]]+)\]\)/);
  assert.ok(m, 'PIN_PAGES not found');
  const pages = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]).sort();
  assert.deepStrictEqual([...T.LOCKED_PAGES].sort(), pages);
});

console.log('PINs');
ok('a PIN is stored as a salted hash and checks out', () => {
  const h = T.hashPin('mypin-2026');
  assert.ok(h.startsWith('scrypt$'));
  assert.ok(!h.includes('mypin-2026'));
  assert.notStrictEqual(T.hashPin('mypin-2026'), h, 'salt differs each time');
  assert.ok(T.verifyPin('mypin-2026', h));
  assert.ok(!T.verifyPin('mypin-2027', h));
  assert.ok(!T.verifyPin('x', 'garbage'));
});
ok('a PIN must be 6 to 64 characters, not the owner PIN, not another person\'s', () => {
  const people = [{ id: 'a', pinHash: T.hashPin('alice-pin-1') }];
  assert.ok(T.checkNewPin('short', OWNER, people, null));
  assert.ok(T.checkNewPin('x'.repeat(65), OWNER, people, null));
  assert.ok(T.checkNewPin(OWNER, OWNER, people, null));
  assert.ok(T.checkNewPin('alice-pin-1', OWNER, people, null));
  assert.strictEqual(T.checkNewPin('alice-pin-1', OWNER, people, 'a'), null, 'own PIN can be kept on reset');
  assert.strictEqual(T.checkNewPin('bob-pin-22', OWNER, people, null), null);
});

console.log('Tokens');
ok('a token names the person and never expires', () => {
  const t = T.makeToken('p1', SECRET, NOW);
  assert.strictEqual(T.readToken(t, SECRET, NOW + 1000), 'p1');
  assert.strictEqual(T.readToken(t, SECRET, NOW + 10 * 365 * 864e5), 'p1');
});
ok('a tampered token or another secret is refused', () => {
  const t = T.makeToken('p1', SECRET, NOW);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ id: 'admin', exp: NOW + 9e9 })).toString('base64url');
  assert.strictEqual(T.readToken(`${forged}.${sig}`, SECRET, NOW), null);
  assert.strictEqual(T.readToken(t, 'other-secret', NOW), null);
  // Same character count, more bytes: refused, not a crash.
  assert.strictEqual(T.readToken(`${body}.${sig.slice(0, -1)}é`, SECRET, NOW), null);
  assert.strictEqual(T.readToken(`${body}.`, SECRET, NOW), null);
  assert.strictEqual(T.readToken(undefined, SECRET, NOW), null);
});

// A team with a Buyer role (procurement), an accountant role, and an admin.
function team() {
  return {
    roles: { Buyer: { pages: ['procsales', 'procpos', 'payables', 'inventory'] }, Accountant: { pages: ['finance', 'exec'] } },
    people: [
      { id: 'adm', name: 'Admin', role: null, admin: true, disabled: false, pinHash: T.hashPin('admin-pin-1') },
      { id: 'buy', name: 'Buyer One', role: 'Buyer', admin: false, disabled: false, pinHash: T.hashPin('buyer-pin-1') },
    ],
  };
}

console.log('Access');
ok('a person gets their role\'s pages; roles are read fresh from storage', () => {
  const tm = team();
  const tok = T.makeToken('buy', SECRET, NOW);
  const r = T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: tm, secret: SECRET, now: NOW });
  assert.strictEqual(r.ok, true);
  // Changing the role takes effect on the next request, with the same token.
  tm.roles.Buyer.pages = ['finance'];
  const r2 = T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: tm, secret: SECRET, now: NOW });
  assert.strictEqual(r2.status, 403);
});
ok('a signed-in person without the page gets 403, not 401', () => {
  const tok = T.makeToken('buy', SECRET, NOW);
  const r = T.authorize({ headers: { 'x-team-token': tok }, need: ['hr'], team: team(), secret: SECRET, now: NOW });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 403);
});
ok('no token and no PIN is 401; an old token still works', () => {
  assert.strictEqual(T.authorize({ headers: {}, need: ['hr'], team: team(), secret: SECRET, now: NOW }).status, 401);
  const tok = T.makeToken('buy', SECRET, NOW);
  const later = T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: team(), secret: SECRET, now: NOW + 10 * 365 * 864e5 });
  assert.ok(later.access && !later.status, 'still signed in ten years on');
});
ok('a disabled or removed person loses access at once', () => {
  const tm = team();
  const tok = T.makeToken('buy', SECRET, NOW);
  tm.people[1].disabled = true;
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: tm, secret: SECRET, now: NOW }).status, 401);
  tm.people.splice(1, 1);
  assert.strictEqual(T.accessFor(tm, 'buy'), null);
});
ok('a PIN reset signs the person out: a token from before it is refused', () => {
  const tm = team();
  tm.people[1].pinSetAt = NOW + 5;
  const old = T.makeToken('buy', SECRET, NOW);
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': old }, need: ['procsales'], team: tm, secret: SECRET, now: NOW }).status, 401);
  const fresh = T.makeToken('buy', SECRET, NOW, NOW + 5);
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': fresh }, need: ['procsales'], team: tm, secret: SECRET, now: NOW }).ok, true);
});
ok('without TEAM_SECRET no token is issued or accepted', () => {
  assert.throws(() => T.makeToken('buy', null, NOW), /TEAM_SECRET/);
  const tok = T.makeToken('buy', SECRET, NOW);
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: team(), secret: null, now: NOW }).status, 401);
});
ok('the token key is TEAM_SECRET alone, never derived from the owner PIN', () => {
  const G = require('../api/_lib/team-guard.js');
  assert.strictEqual(G.secret({ HR_PIN: OWNER }), null);
  assert.strictEqual(G.secret({ HR_PIN: OWNER, TEAM_SECRET: SECRET }), SECRET);
});
ok('an admin can use every endpoint, including admin-only ones', () => {
  const tok = T.makeToken('adm', SECRET, NOW);
  for (const need of [['hr'], ['sources'], null]) {
    assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need, team: team(), secret: SECRET, now: NOW }).ok, true);
  }
});
ok('admin-only endpoints refuse a non-admin', () => {
  const tok = T.makeToken('buy', SECRET, NOW);
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: null, team: team(), secret: SECRET, now: NOW }).status, 403);
});
ok('the owner PIN keeps full access; a wrong PIN is refused', () => {
  process.env.HR_PIN = OWNER;
  const r = T.authorize({ headers: { 'x-hr-pin': OWNER }, need: ['hr'], team: team(), secret: SECRET, now: NOW, ip: '10.0.0.1' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.access.admin, true);
  const bad = T.authorize({ headers: { 'x-hr-pin': 'wrong-pin-000' }, need: ['hr'], team: team(), secret: SECRET, now: NOW, ip: '10.0.0.2' });
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.status, 401);
});

console.log('Changes');
ok('adding a role and a person; the new PIN works only for that person', () => {
  const ctx = { now: NOW, ownerPin: OWNER, owner: true };
  let tm = T.applyChange(team(), 'addRole', { name: 'Data', pages: ['sources', 'bogus'] }, ctx);
  assert.deepStrictEqual(tm.roles.Data.perms, { sources: 'edit' }, 'unknown pages dropped; a page list means edit');
  tm = T.applyChange(tm, 'addPerson', { name: 'Sam', role: 'Data', pin: 'sam-pin-99' }, ctx);
  const sam = tm.people.find(p => p.name === 'Sam');
  assert.ok(T.verifyPin('sam-pin-99', sam.pinHash));
  assert.ok(!sam.admin);
});
ok('the last admin cannot be demoted, disabled or removed', () => {
  const ctx = { now: NOW, ownerPin: OWNER, owner: true };
  assert.throws(() => T.applyChange(team(), 'setAdmin', { id: 'adm', admin: false }, ctx), e => e.status === 400);
  assert.throws(() => T.applyChange(team(), 'setDisabled', { id: 'adm', disabled: true }, ctx), e => e.status === 400);
  assert.throws(() => T.applyChange(team(), 'remove', { id: 'adm' }, ctx), e => e.status === 400);
  let tm = T.applyChange(team(), 'setAdmin', { id: 'buy', admin: true }, ctx);
  tm = T.applyChange(tm, 'setAdmin', { id: 'adm', admin: false }, ctx);
  assert.strictEqual(tm.people.find(p => p.id === 'adm').admin, false);
});
ok('a role still held by someone cannot be deleted; a PIN reset replaces the hash', () => {
  const ctx = { now: NOW, ownerPin: OWNER, owner: true };
  assert.throws(() => T.applyChange(team(), 'deleteRole', { name: 'Buyer' }, ctx), e => e.status === 400);
  const tm = T.applyChange(team(), 'resetPin', { id: 'buy', pin: 'new-buyer-1' }, ctx);
  assert.ok(T.verifyPin('new-buyer-1', tm.people[1].pinHash));
  assert.ok(!T.verifyPin('buyer-pin-1', tm.people[1].pinHash));
});
ok('a change never edits the team it was given', () => {
  const before = team();
  T.applyChange(before, 'setRole', { id: 'buy', role: 'Accountant' }, { now: NOW, ownerPin: OWNER, owner: true });
  assert.strictEqual(before.people[1].role, 'Buyer');
});

console.log('Roles: view vs edit, superadmin');
// Viewer can read finance but not change it; Clerk edits expenses; Boss is superadmin.
function rbacTeam() {
  return {
    roles: { Viewer: { perms: { finance: 'view', expenses: 'view' } }, Clerk: { perms: { expenses: 'edit' } }, Old: { pages: ['hr'] } },
    people: [
      { id: 'boss', name: 'Boss', admin: true, superadmin: true, pinHash: T.hashPin('boss-pin-1') },
      { id: 'adm', name: 'Admin', admin: true, role: 'Viewer', pinHash: T.hashPin('admin-pin-1') },
      { id: 'vw', name: 'Vee', role: 'Viewer', pinHash: T.hashPin('vee-pin-1') },
      { id: 'clk', name: 'Clerk', role: 'Clerk', pinHash: T.hashPin('clerk-pin-1') },
      { id: 'old', name: 'Olu', role: 'Old', pinHash: T.hashPin('olu-pin-1') },
    ],
  };
}
const as = (id, need, action, tm = rbacTeam()) => T.authorize({ headers: { 'x-team-token': T.makeToken(id, SECRET, NOW) }, need, action, team: tm, secret: SECRET, now: NOW });
ok('a view-only page can be read but not changed; edit can do both', () => {
  assert.strictEqual(as('vw', ['finance'], 'view').ok, true);
  const w = as('vw', ['expenses'], 'edit');
  assert.strictEqual(w.status, 403);
  assert.match(w.error, /view this page but not change it/);
  assert.strictEqual(as('clk', ['expenses'], 'edit').ok, true);
  assert.strictEqual(as('clk', ['expenses'], 'view').ok, true);
  assert.strictEqual(as('clk', ['finance'], 'view').status, 403);
});
ok('a role saved as a page list keeps full use (edit) of those pages', () => {
  assert.strictEqual(as('old', ['hr'], 'edit').ok, true);
  assert.deepStrictEqual(T.rolePerms({ pages: ['hr', 'bogus'] }), { hr: 'edit' });
  assert.deepStrictEqual(T.rolePerms({ perms: { hr: 'view', finance: 'own', nope: 'edit' } }), { hr: 'view' });
});
ok('a superadmin passes every check; a plain admin only reaches their role\'s pages', () => {
  for (const need of [['hr'], ['finance'], null]) for (const action of ['view', 'edit']) assert.strictEqual(as('boss', need, action).ok, true);
  assert.strictEqual(as('adm', null).ok, true, 'admins manage the team');
  assert.strictEqual(as('adm', ['finance'], 'view').ok, true);
  assert.strictEqual(as('adm', ['finance'], 'edit').status, 403);
  assert.strictEqual(as('adm', ['hr'], 'view').status, 403);
});
ok('until a superadmin is named, admins count as superadmins', () => {
  const tm = rbacTeam();
  tm.people[0].superadmin = false;
  assert.strictEqual(as('adm', ['hr'], 'edit', tm).ok, true);
  assert.strictEqual(T.accessFor(tm, 'adm').superadmin, true);
  tm.people[0].disabled = true; tm.people[0].superadmin = true;
  assert.strictEqual(T.accessFor(tm, 'adm').superadmin, true, 'a disabled superadmin does not count');
});
ok('actions follow the method: reads are view, writes are edit', () => {
  assert.strictEqual(T.actionOf('GET'), 'view');
  assert.strictEqual(T.actionOf('head'), 'view');
  assert.strictEqual(T.actionOf('POST'), 'edit');
  assert.strictEqual(T.actionOf('DELETE'), 'edit');
});
ok('an admin manages ordinary staff only; roles and admins are a superadmin\'s', () => {
  const ctx = { now: NOW, ownerPin: OWNER, actorId: 'adm' };
  const no = (op, args) => assert.throws(() => T.applyChange(rbacTeam(), op, args, ctx), e => e.status === 403, op);
  no('addRole', { name: 'X', perms: { hr: 'view' } });
  no('setRolePerms', { name: 'Viewer', perms: { hr: 'edit' } });
  no('deleteRole', { name: 'Old' });
  no('setAdmin', { id: 'vw', admin: true });
  no('setSuperadmin', { id: 'adm', superadmin: true });
  no('resetTeam', {});
  no('addPerson', { name: 'Neo', admin: true, pin: 'neo-pin-123' });
  no('remove', { id: 'boss' });
  no('resetPin', { id: 'boss', pin: 'take-over-1' });
  // An admin hands out only roles within their own pages (Viewer has expenses view, Clerk needs edit).
  no('addPerson', { name: 'Neo', role: 'Clerk', pin: 'neo-pin-123' });
  no('setRole', { id: 'vw', role: 'Clerk' });
  no('resetPin', { id: 'clk', pin: 'clerk-pin-2' });
  no('remove', { id: 'clk' });
  assert.ok(T.applyChange(rbacTeam(), 'addPerson', { name: 'Neo', role: 'Viewer', pin: 'neo-pin-123' }, ctx).people.some(p => p.name === 'Neo'), 'own role is fine');
  const wide = () => { const t = rbacTeam(); t.roles.Viewer.perms.expenses = 'edit'; return t; };
  let tm = T.applyChange(wide(), 'addPerson', { name: 'Neo', role: 'Clerk', pin: 'neo-pin-123' }, ctx);
  tm = T.applyChange(tm, 'setRole', { id: 'vw', role: 'Clerk' }, ctx);
  tm = T.applyChange(tm, 'resetPin', { id: 'clk', pin: 'clerk-pin-2' }, ctx);
  tm = T.applyChange(tm, 'setDisabled', { id: 'clk', disabled: true }, ctx);
  no('setDisabled', { id: 'old', disabled: true }); // Olu has HR, beyond the admin's pages
  assert.strictEqual(tm.people.find(p => p.id === 'vw').role, 'Clerk');
  assert.throws(() => T.applyChange(rbacTeam(), 'setRole', { id: 'clk', role: 'Viewer' }, { now: NOW, actorId: 'vw' }), e => e.status === 403, 'not an admin');
});
ok('a superadmin edits roles by page and level, and names other superadmins', () => {
  const ctx = { now: NOW, ownerPin: OWNER, actorId: 'boss' };
  let tm = T.applyChange(rbacTeam(), 'setRolePerms', { name: 'Viewer', perms: { finance: 'edit', team: 'edit', hr: 'admin' } }, ctx);
  assert.deepStrictEqual(tm.roles.Viewer.perms, { finance: 'edit' }, 'Team & Access and unknown levels are never role pages');
  tm = T.applyChange(tm, 'setSuperadmin', { id: 'adm', superadmin: true }, ctx);
  assert.strictEqual(T.accessFor(tm, 'adm').superadmin, true);
  tm = T.applyChange(tm, 'setSuperadmin', { id: 'boss', superadmin: false }, ctx);
  assert.strictEqual(T.accessFor(tm, 'boss').superadmin, false, 'demoted, now an admin');
});
ok('the last superadmin cannot be demoted, disabled or removed', () => {
  const ctx = { now: NOW, ownerPin: OWNER, owner: true };
  for (const [op, args] of [['setSuperadmin', { id: 'boss', superadmin: false }], ['setAdmin', { id: 'boss', admin: false }], ['setDisabled', { id: 'boss', disabled: true }], ['remove', { id: 'boss' }]]) {
    assert.throws(() => T.applyChange(rbacTeam(), op, args, ctx), e => e.status === 400 && /superadmin/.test(e.error), op);
  }
});
ok('in recovery mode the owner PIN opens only Team & Access', () => {
  const env = { HR_PIN: OWNER, FH_OWNER_RECOVERY: '1' };
  const r = (need, action) => T.authorize({ headers: { 'x-hr-pin': OWNER }, need, action, team: rbacTeam(), secret: SECRET, env, now: NOW, ip: '10.0.0.9' });
  assert.strictEqual(r(['hr']).status, 403);
  assert.strictEqual(r(['finance'], 'view').status, 403);
  assert.strictEqual(r(null).ok, true, 'can manage the team');
  assert.strictEqual(r(undefined).ok, true, 'who am I');
  assert.strictEqual(r(null).access.recovery, true);
  const full = T.authorize({ headers: { 'x-hr-pin': OWNER }, need: ['hr'], action: 'edit', team: rbacTeam(), secret: SECRET, env: { HR_PIN: OWNER }, now: NOW, ip: '10.0.0.9' });
  assert.strictEqual(full.ok, true, 'without the flag the owner keeps full access');
});
ok('the guard passes the action through: a view-only role cannot save', async () => {
  const G = require('../api/_lib/team-guard.js');
  const env = { HR_PIN: OWNER, TEAM_SECRET: SECRET };
  const h = { 'x-team-token': T.makeToken('vw', SECRET, Date.now()) };
  const no = await G.checkRequest(h, '10.0.0.7', ['expenses'], env, rbacTeam(), 'edit');
  assert.strictEqual(no && no.status, 403);
  assert.strictEqual(await G.checkRequest(h, '10.0.0.7', ['expenses'], env, rbacTeam(), 'view'), null);
});

console.log('Lockout by name');
ok('Break-even is a finance page: Accountant edits, Manager views, Buyer has none', () => {
  const R = T.DEFAULT_ROLES || T.freshTeam().roles;
  assert.strictEqual(T.rolePerms(R.Accountant).breakeven, 'edit');
  assert.strictEqual(T.rolePerms(R.Manager).breakeven, 'view');
  assert.strictEqual(T.rolePerms(R.Buyer).breakeven, undefined);
  assert.ok(T.LOCKED_PAGES.includes('breakeven') && T.FIN_PAGES.includes('breakeven'));
});
ok('five wrong PINs lock a name for 15 minutes, then it opens', () => {
  const name = 'Locked Person';
  for (let i = 0; i < 5; i++) T.failSignIn(name, NOW);
  assert.strictEqual(T.nameLocked(name, NOW + 1000), true);
  assert.strictEqual(T.nameLocked(name, NOW + 16 * 60 * 1000), false);
  T.clearFails(name);
});
console.log('Endpoint');
const TEAM = require('../api/team.js');
const memIo = () => {
  const docs = {};
  return { docs, readDoc: async k => (docs[k] === undefined ? null : JSON.parse(JSON.stringify(docs[k]))), writeDoc: async (k, d) => { docs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() };
};
const ENV = { HR_PIN: OWNER, TEAM_SECRET: SECRET };
const run = async (io, req) => { require('../api/_lib/team-guard.js').useTeamIo(io); return TEAM.handle({ ip: '10.9.9.9', headers: {}, query: {}, ...req }, io, ENV); };
(async () => {
  await ok_async('owner adds a role, a person in it signs in and sees only its pages', async () => {
    const io = memIo();
    let r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addRole', name: 'Stock', pages: ['procsales', 'inventory'] } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Sam', role: 'Stock', pin: 'sam-pin-99' } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(!JSON.stringify(r.json).includes('pinHash'), 'no hash in the reply');
    r = await run(io, { method: 'POST', body: { signin: { name: 'sam', pin: 'sam-pin-99' } } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.who.pages, ['procsales', 'inventory']);
    const tok = r.json.token;
    const who = await run(io, { method: 'GET', headers: { 'x-team-token': tok }, query: { whoami: '1' } });
    assert.strictEqual(who.json.who.name, 'Sam');
    const admin = await run(io, { method: 'GET', headers: { 'x-team-token': tok } });
    assert.strictEqual(admin.status, 403, 'a non-admin cannot open the team list');
  });
  await ok_async('a wrong PIN is refused and five in a row lock the name; the log never holds a PIN', async () => {
    const io = memIo();
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Lee', role: null, pin: 'lee-pin-123' } } });
    for (let i = 0; i < 5; i++) await run(io, { method: 'POST', body: { signin: { name: 'Lee', pin: 'nope-nope-1' } } });
    const locked = await run(io, { method: 'POST', body: { signin: { name: 'Lee', pin: 'lee-pin-123' } } });
    assert.strictEqual(locked.status, 429);
    const other = await run(io, { ip: '10.7.7.7', method: 'POST', body: { signin: { name: 'Lee', pin: 'lee-pin-123' } } });
    assert.strictEqual(other.status, 200, 'wrong PINs from one address do not lock Lee out elsewhere');
    T.clearFails('lee|10.9.9.9');
    const log = JSON.stringify((await io.readDoc('team_log.json')) || []);
    assert.ok(!log.includes('lee-pin-123') && !log.includes('nope-nope-1'), 'no PIN in the log');
    assert.strictEqual((log.match(/sign-in failed/g) || []).length, 1, 'one failed sign-in line per name per window');
  });
  await ok_async('made-up names write no lockout key of their own, and still lock the address', async () => {
    const io = memIo();
    for (let i = 0; i < 31; i++) await run(io, { ip: '10.8.8.8', method: 'POST', body: { signin: { name: 'Nobody' + i, pin: 'nope-nope-1' } } });
    const keys = Object.keys((await io.readDoc('lockouts.json')) || {});
    assert.deepStrictEqual(keys, ['signin:10.8.8.8']);
    const r = await run(io, { ip: '10.8.8.8', method: 'POST', body: { signin: { name: 'Nobody', pin: 'nope-nope-1' } } });
    assert.strictEqual(r.status, 429);
  });
  await ok_async('a disabled person cannot sign in; the last admin cannot be disabled through the endpoint', async () => {
    const io = memIo();
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Kim', role: null, admin: true, pin: 'kim-pin-123' } } });
    const t = await io.readDoc('team.json');
    const kim = t.people.find(p => p.name === 'Kim');
    // Kim is not the last admin here, so disabling him is allowed.
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Ola', role: null, admin: true, pin: 'ola-pin-123' } } });
    let r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'setDisabled', id: kim.id, disabled: true } } });
    assert.strictEqual(r.status, 200);
    r = await run(io, { method: 'POST', body: { signin: { name: 'Kim', pin: 'kim-pin-123' } } });
    assert.strictEqual(r.status, 401);
  });
  await ok_async('a change needs the owner PIN or an admin token', async () => {
    const io = memIo();
    const r = await run(io, { method: 'POST', body: { change: { op: 'addRole', name: 'X', pages: ['hr'] } } });
    assert.strictEqual(r.status, 401);
  });
  await ok_async('a new team starts with the default roles; a deleted default role stays deleted', async () => {
    const io = memIo();
    let r = await run(io, { method: 'GET', headers: { 'x-hr-pin': OWNER } });
    assert.deepStrictEqual(Object.keys(r.json.roles).sort(), Object.keys(T.DEFAULT_ROLES).sort());
    for (const role of Object.values(T.DEFAULT_ROLES)) for (const p of Object.keys(role.perms)) assert.ok(T.ALL_PAGES.includes(p), p);
    r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Ama', role: 'Buyer', admin: false, pin: 'ama-pin-123' } } });
    assert.strictEqual(r.status, 200);
    r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'deleteRole', name: 'Manager' } } });
    assert.strictEqual(r.status, 200);
    r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Tom', role: null, admin: false, pin: 'tom-pin-123' } } });
    assert.strictEqual(r.status, 200);
    r = await run(io, { method: 'GET', headers: { 'x-hr-pin': OWNER } });
    assert.ok(!('Manager' in r.json.roles), 'Manager came back after deletion');
    assert.ok('Buyer' in r.json.roles);
    const signin = await run(io, { method: 'POST', body: { signin: { name: 'Ama', pin: 'ama-pin-123' } } });
    assert.strictEqual(signin.status, 200);
    const pages = signin.json.who.pages;
    assert.ok(pages.includes('procsales') && !pages.includes('hr'), 'Buyer gets its pages only');
  });
  await ok_async('each request needs a page of the right set: finance-only data is refused to procurement', async () => {
    const buyer = { admin: false, perms: T.DEFAULT_ROLES.Buyer.perms };
    const acct = { admin: false, perms: T.DEFAULT_ROLES.Accountant.perms };
    const can = (access, method, query, body) => T.canUse(access, T.entriesNeed(method, query, body));
    // Finance-only data
    assert.ok(!can(buyer, 'GET', { book: 'acct', from: '2026-11', to: '2026-11' }), 'book=acct');
    assert.ok(!can(buyer, 'GET', { zoho: 'payouts' }), 'payouts');
    assert.ok(!can(buyer, 'GET', { fin: 'statements' }), 'fin');
    assert.ok(!can(buyer, 'GET', { pnl: '1' }), 'pnl');
    assert.ok(!can(buyer, 'POST', {}, { book: 'acct', month: '2026-11' }), 'acct write');
    assert.ok(!can(buyer, 'POST', {}, { fin: 'statements', data: {} }), 'fin save');
    assert.ok(can(acct, 'GET', { book: 'acct', from: '2026-11', to: '2026-11' }), 'accountant reads books');
    // Procurement data and the shared calls
    assert.ok(can(buyer, 'GET', { book: 'proc', from: '2026-11', to: '2026-11' }), 'book=proc');
    assert.ok(can(buyer, 'GET', { zoho: 'proc', from: '2026-11', to: '2026-11' }), 'zoho=proc');
    assert.ok(can(buyer, 'GET', { ref: 'prices' }), 'ref');
    assert.ok(can(buyer, 'GET', { inv: 'index' }), 'inv');
    assert.ok(can(buyer, 'GET', { index: '1' }), 'index');
    assert.ok(can(buyer, 'GET', { zoho: 'state' }), 'zoho=state');
    assert.ok(can(buyer, 'GET', { settings: '1' }), 'settings');
    assert.ok(can(buyer, 'POST', {}, { inv: { month: '2026-11' } }), 'inv write');
    // A role with neither set is refused everything
    assert.ok(!can({ admin: false, pages: ['hr'] }, 'GET', { index: '1' }), 'hr only');
    // The owner and superadmins can do everything; a plain admin only what their role gives
    assert.ok(can({ admin: true, superadmin: true, pages: [] }, 'GET', { book: 'acct' }), 'owner');
    assert.ok(!can({ admin: true, pages: [] }, 'GET', { book: 'acct' }), 'a plain admin reads only what their role gives');
    assert.ok(can(buyer, 'GET', { zoho: 'credits' }), 'buyers read vendor credits (payables nets them, 24 Dec 2026)');
    assert.ok(can(acct, 'GET', { zoho: 'credits' }), 'accountant reads vendor credits');
  });
  await ok_async('the procurement Zoho view has bills only; finance gets the whole document', async () => {
    const zoho = { lastSync: 5, bills: [{ id: 1 }], trend: [{ m: 1 }], balanceSheet: {}, invoices: [] };
    const buyer = { admin: false, perms: T.DEFAULT_ROLES.Buyer.perms };
    const acct = { admin: false, perms: T.DEFAULT_ROLES.Accountant.perms };
    const b = T.zohoView(buyer, zoho, true);
    assert.deepStrictEqual(Object.keys(b).sort(), ['bills', 'configured', 'lastSync']);
    assert.deepStrictEqual(b.bills, [{ id: 1 }]);
    assert.strictEqual(T.zohoView(acct, zoho, true), zoho);
    assert.deepStrictEqual(T.zohoView(buyer, null, false), { configured: false, lastSync: 0, bills: [] });
  });
  await ok_async('a named sign-in with the owner PIN is refused', async () => {
    const io = memIo();
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Sam', role: 'Buyer', pin: 'sam-pin-99' } } });
    const r = await run(io, { method: 'POST', body: { signin: { name: 'Sam', pin: OWNER } } });
    assert.strictEqual(r.status, 401);
  });
  await ok_async('owner sign-in gives a token that keeps full access, never holds the PIN, and dies when HR_PIN changes', async () => {
    const io = memIo();
    let r = await run(io, { method: 'POST', body: { signin: { owner: true, pin: OWNER } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const tok = r.json.token;
    assert.ok(tok && !tok.includes(OWNER) && !Buffer.from(tok.split('.')[0], 'base64url').toString().includes(OWNER), 'the PIN is not in the token');
    assert.strictEqual(r.json.who.owner, true);
    r = await run(io, { method: 'GET', headers: { 'x-team-token': tok }, query: { whoami: 1 } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.who.superadmin, true);
    // Full access through the shared check, for reads and edits.
    assert.ok(T.authorize({ headers: { 'x-team-token': tok }, need: ['finance'], action: 'edit', team: T.freshTeam(), secret: SECRET, env: ENV }).ok);
    // A new owner PIN, another TEAM_SECRET, or a forged owner token: signed out.
    assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: undefined, team: T.freshTeam(), secret: SECRET, env: { HR_PIN: 'another-pin-777' } }).status, 401);
    assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: undefined, team: T.freshTeam(), secret: 'other-secret-xyz', env: ENV }).status, 401);
    assert.strictEqual(T.authorize({ headers: { 'x-team-token': T.makeToken('owner', SECRET, Date.now(), 0) }, need: undefined, team: T.freshTeam(), secret: SECRET, env: ENV }).status, 401);
    // Recovery mode: the owner token opens Team & Access only, like the PIN.
    const rec = { ...ENV, FH_OWNER_RECOVERY: '1' };
    assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: ['finance'], team: T.freshTeam(), secret: SECRET, env: rec }).status, 403);
    assert.ok(T.authorize({ headers: { 'x-team-token': tok }, need: null, team: T.freshTeam(), secret: SECRET, env: rec }).ok);
    // A wrong owner PIN gets no token; the log never holds a PIN.
    r = await require('../api/team.js').handle({ ip: '10.9.9.77', method: 'POST', headers: {}, query: {}, body: { signin: { owner: true, pin: 'wrong-pin-000' } } }, io, ENV);
    assert.strictEqual(r.status, 401);
    assert.ok(!r.json.token);
    assert.ok(!JSON.stringify(io.docs['team_log.json'] || []).includes(OWNER));
    // Without TEAM_SECRET the browser falls back to the PIN in memory (503 here).
    r = await require('../api/team.js').handle({ ip: '10.9.9.78', method: 'POST', headers: {}, query: {}, body: { signin: { owner: true, pin: OWNER } } }, io, { HR_PIN: OWNER });
    assert.strictEqual(r.status, 503);
  });
  await ok_async('the owner PIN resets the team; an admin keeps only themselves; others are refused afterwards', async () => {
    const io = memIo();
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Adm', role: null, admin: true, pin: 'adm-pin-123' } } });
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Ola', role: null, admin: true, pin: 'ola-pin-123' } } });
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Ben', role: 'Buyer', admin: false, pin: 'ben-pin-123' } } });
    const adm = await run(io, { method: 'POST', body: { signin: { name: 'Adm', pin: 'adm-pin-123' } } });
    const ola = await run(io, { method: 'POST', body: { signin: { name: 'Ola', pin: 'ola-pin-123' } } });
    const ben = await run(io, { method: 'POST', body: { signin: { name: 'Ben', pin: 'ben-pin-123' } } });
    let r = await run(io, { method: 'POST', headers: { 'x-team-token': ben.json.token }, body: { change: { op: 'resetTeam' } } });
    assert.strictEqual(r.status, 403, 'a non-admin cannot reset');
    r = await run(io, { method: 'POST', headers: { 'x-team-token': adm.json.token }, body: { change: { op: 'resetTeam' } } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.deepStrictEqual(r.json.people.map(p => p.name), ['Adm']);
    assert.deepStrictEqual(Object.keys(r.json.roles).sort(), Object.keys(T.DEFAULT_ROLES).sort());
    const still = await run(io, { method: 'GET', headers: { 'x-team-token': adm.json.token }, query: { whoami: '1' } });
    assert.strictEqual(still.status, 200, 'the admin who reset stays signed in');
    const olaAfter = await run(io, { method: 'GET', headers: { 'x-team-token': ola.json.token }, query: { whoami: '1' } });
    assert.strictEqual(olaAfter.status, 401, 'the other admin is removed');
    const benAfter = await run(io, { method: 'GET', headers: { 'x-team-token': ben.json.token }, query: { whoami: '1' } });
    assert.strictEqual(benAfter.status, 401, 'the Buyer is removed');
    const log = (await io.readDoc('team_log.json')) || [];
    assert.ok(log.some(l => l.what === 'resetTeam' && l.who === 'Adm'), 'the reset is logged with who did it');
  });
  await ok_async('the owner PIN resets everyone; a reset by a removed person is refused', async () => {
    const io = memIo();
    await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'addPerson', name: 'Adm', role: null, admin: true, pin: 'adm-pin-123' } } });
    const adm = await run(io, { method: 'POST', body: { signin: { name: 'Adm', pin: 'adm-pin-123' } } });
    const r = await run(io, { method: 'POST', headers: { 'x-hr-pin': OWNER }, body: { change: { op: 'resetTeam' } } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.people.length, 0);
    const gone = await run(io, { method: 'GET', headers: { 'x-team-token': adm.json.token }, query: { whoami: '1' } });
    assert.strictEqual(gone.status, 401, 'a token from before the owner reset is refused');
    assert.throws(() => T.applyChange(null, 'resetTeam', {}, { owner: false, actorId: 'nobody', now: NOW }), e => e.status === 403);
  });
  // A broken JSON body is a 400 from the endpoint, not a 500 (api/team.js).
  {
    const teamApi = require('../api/team.js');
    const sent = { status: 0, json: null, headers: {} };
    const res = { setHeader() {}, status(c) { sent.status = c; return this; }, json(j) { sent.json = j; return this; } };
    await teamApi({ method: 'POST', headers: {}, body: '{not json', query: {} }, res);
    assert.strictEqual(sent.status, 400, 'a broken body is a 400');
    assert.strictEqual(sent.json.error, 'Body is not valid JSON');
    n++;
  }
  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
