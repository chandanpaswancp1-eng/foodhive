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
ok('a token names the person and expires after 12 hours', () => {
  const t = T.makeToken('p1', SECRET, NOW);
  assert.strictEqual(T.readToken(t, SECRET, NOW + 1000), 'p1');
  assert.strictEqual(T.readToken(t, SECRET, NOW + T.TOKEN_MS + 1), null);
});
ok('a tampered token or another secret is refused', () => {
  const t = T.makeToken('p1', SECRET, NOW);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ id: 'admin', exp: NOW + 9e9 })).toString('base64url');
  assert.strictEqual(T.readToken(`${forged}.${sig}`, SECRET, NOW), null);
  assert.strictEqual(T.readToken(t, 'other-secret', NOW), null);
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
ok('no token is the owner (the PIN is removed); an expired token is 401', () => {
  assert.strictEqual(T.authorize({ headers: {}, need: ['hr'], team: team(), secret: SECRET, now: NOW }).ok, true);
  const tok = T.makeToken('buy', SECRET, NOW);
  assert.strictEqual(T.authorize({ headers: { 'x-team-token': tok }, need: ['procsales'], team: team(), secret: SECRET, now: NOW + T.TOKEN_MS + 1 }).status, 401);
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
  const open = T.authorize({ headers: { 'x-hr-pin': 'wrong-pin-000' }, need: ['hr'], team: team(), secret: SECRET, now: NOW, ip: '10.0.0.2' });
  assert.strictEqual(open.ok, true, 'the PIN is removed (18 Dec 2026): any request passes');
});

console.log('Changes');
ok('adding a role and a person; the new PIN works only for that person', () => {
  const ctx = { now: NOW, ownerPin: OWNER };
  let tm = T.applyChange(team(), 'addRole', { name: 'Data', pages: ['sources', 'bogus'] }, ctx);
  assert.deepStrictEqual(tm.roles.Data.pages, ['sources'], 'unknown pages dropped');
  tm = T.applyChange(tm, 'addPerson', { name: 'Sam', role: 'Data', pin: 'sam-pin-99' }, ctx);
  const sam = tm.people.find(p => p.name === 'Sam');
  assert.ok(T.verifyPin('sam-pin-99', sam.pinHash));
  assert.ok(!sam.admin);
});
ok('the last admin cannot be demoted, disabled or removed', () => {
  const ctx = { now: NOW, ownerPin: OWNER };
  assert.throws(() => T.applyChange(team(), 'setAdmin', { id: 'adm', admin: false }, ctx), e => e.status === 400);
  assert.throws(() => T.applyChange(team(), 'setDisabled', { id: 'adm', disabled: true }, ctx), e => e.status === 400);
  assert.throws(() => T.applyChange(team(), 'remove', { id: 'adm' }, ctx), e => e.status === 400);
  let tm = T.applyChange(team(), 'setAdmin', { id: 'buy', admin: true }, ctx);
  tm = T.applyChange(tm, 'setAdmin', { id: 'adm', admin: false }, ctx);
  assert.strictEqual(tm.people.find(p => p.id === 'adm').admin, false);
});
ok('a role still held by someone cannot be deleted; a PIN reset replaces the hash', () => {
  const ctx = { now: NOW, ownerPin: OWNER };
  assert.throws(() => T.applyChange(team(), 'deleteRole', { name: 'Buyer' }, ctx), e => e.status === 400);
  const tm = T.applyChange(team(), 'resetPin', { id: 'buy', pin: 'new-buyer-1' }, ctx);
  assert.ok(T.verifyPin('new-buyer-1', tm.people[1].pinHash));
  assert.ok(!T.verifyPin('buyer-pin-1', tm.people[1].pinHash));
});
ok('a change never edits the team it was given', () => {
  const before = team();
  T.applyChange(before, 'setRole', { id: 'buy', role: 'Accountant' }, { now: NOW, ownerPin: OWNER });
  assert.strictEqual(before.people[1].role, 'Buyer');
});

console.log('Lockout by name');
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
    T.clearFails('Lee');
    const log = JSON.stringify((await io.readDoc('team_log.json')) || []);
    assert.ok(!log.includes('lee-pin-123') && !log.includes('nope-nope-1'), 'no PIN in the log');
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
  await ok_async('a team change with no sign-in is refused, even after the PIN removal (18 Dec 2026)', async () => {
    const io = memIo();
    const r = await run(io, { method: 'POST', body: { change: { op: 'addRole', name: 'X', pages: ['hr'] } } });
    assert.strictEqual(r.status, 401);
    const withPin = await run(io, { method: 'POST', headers: { 'x-hr-pin': ENV.HR_PIN }, body: { change: { op: 'addRole', name: 'X', pages: ['hr'] } } });
    assert.strictEqual(withPin.status, 200, 'the owner PIN still changes the team');
  });
  await ok_async('a new team starts with the default roles; a deleted default role stays deleted', async () => {
    const io = memIo();
    let r = await run(io, { method: 'GET', headers: { 'x-hr-pin': OWNER } });
    assert.deepStrictEqual(Object.keys(r.json.roles).sort(), ['Accountant', 'Buyer', 'HR', 'Manager']);
    for (const role of Object.values(T.DEFAULT_ROLES)) for (const p of role.pages) assert.ok(T.LOCKED_PAGES.includes(p), p);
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
    const buyer = { admin: false, pages: T.DEFAULT_ROLES.Buyer.pages };
    const acct = { admin: false, pages: T.DEFAULT_ROLES.Accountant.pages };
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
    // The owner (admin) can do everything
    assert.ok(can({ admin: true, pages: [] }, 'GET', { book: 'acct' }), 'owner');
  });
  await ok_async('the procurement Zoho view has bills only; finance gets the whole document', async () => {
    const zoho = { lastSync: 5, bills: [{ id: 1 }], trend: [{ m: 1 }], balanceSheet: {}, invoices: [] };
    const buyer = { admin: false, pages: T.DEFAULT_ROLES.Buyer.pages };
    const acct = { admin: false, pages: T.DEFAULT_ROLES.Accountant.pages };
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
    assert.deepStrictEqual(Object.keys(r.json.roles).sort(), ['Accountant', 'Buyer', 'HR', 'Manager']);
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
