#!/usr/bin/env node
/* Every data endpoint refuses a request with no sign-in before it reads
 * anything (RBAC, 19 Dec 2026), and lets a signed-in person through.
 * Offline: the handlers stop at the guard; nothing reaches storage or GrubCENTER.
 * Run: node scripts/test-endpoint-guards.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
process.env.HR_PIN = 'owner-passphrase-123';
process.env.TEAM_SECRET = 'team-secret-for-tests-only';
process.env.CRON_SECRET = 'cron-secret-of-16-chars-or-more';
const T = require('../api/_lib/team.js');
const TG = require('../api/_lib/team-guard.js');
const A = require('../api/_lib/attendance.js');

// A store that fails the test if anything reads or writes it.
const touched = [];
const noStore = { readDoc: async k => { touched.push(k); return null; }, writeDoc: async k => { touched.push(k); }, withLock: async (_n, fn) => fn() };
TG.useTeamIo(noStore);

// Each handler: (no sign-in) -> 401, from its own module, before any read.
const READS = ['orders', 'order-items', 'availability', 'live', 'status', 'sync-line-items', 'refresh', 'attendance', 'reviews', 'competitors', 'brand-ratings', 'brand-status'];
// Guarded on GET only (their POST takes the Data Sources page check instead).
const GET_ONLY = ['reviews', 'competitors', 'brand-ratings', 'brand-status'];
const call = async (name, headers = {}, method = 'GET') => {
  const out = { status: 0, json: null };
  const res = { setHeader() {}, status(c) { out.status = c; return this; }, json(j) { out.json = j; return this; }, end() { return this; } };
  await require(`../api/${name}.js`)({ method, url: `/api/${name}`, query: {}, headers, socket: {} }, res);
  return out;
};

const team = {
  roles: { Viewer: { perms: { sales: 'view', hrattend: 'view' } }, Clerk: { perms: { hrattend: 'edit' } }, Cook: { perms: { sales: 'view' } }, Compliance: { perms: { kitchendocs: 'view' } }, Safety: { perms: { foodsafety: 'view' } }, Docs: { perms: { hrdocs: 'view' } }, Payroll: { perms: { hr: 'view' } } },
  people: [
    { id: 'vw', name: 'Vee', role: 'Viewer', pinSetAt: 0 },
    { id: 'clk', name: 'Clerk', role: 'Clerk', pinSetAt: 0 },
    { id: 'cook', name: 'Cook', role: 'Cook', pinSetAt: 0 },
    { id: 'kd', name: 'Kay', role: 'Compliance', pinSetAt: 0 },
    { id: 'fs', name: 'Fay', role: 'Safety', pinSetAt: 0 },
    { id: 'dc', name: 'Dee', role: 'Docs', pinSetAt: 0 },
    { id: 'py', name: 'Pye', role: 'Payroll', pinSetAt: 0 },
  ],
};
const tok = id => ({ 'x-team-token': T.makeToken(id, process.env.TEAM_SECRET) });

(async () => {
  let n = 0;
  const t = async (name, fn) => { await fn(); n++; console.log('ok   ' + name); };

  for (const name of READS) {
    await t(`${name}: no sign-in -> 401, nothing read`, async () => {
      touched.length = 0;
      const r = await call(name);
      assert.strictEqual(r.status, 401, `${name} answered ${r.status}`);
      assert.deepStrictEqual(touched, [], `${name} read storage before refusing`);
    });
  }
  await t('agent: no sign-in -> 401 on GET and POST, nothing read', async () => {
    for (const m of ['GET', 'POST']) {
      touched.length = 0;
      assert.strictEqual((await call('agent', {}, m)).status, 401, m);
      assert.deepStrictEqual(touched, []);
    }
  });
  await t('every guarded handler checks sign-in as its first step', () => {
    for (const name of READS.filter(x => x !== 'attendance' && !GET_ONLY.includes(x))) {
      const src = fs.readFileSync(path.join(__dirname, '..', 'api', name + '.js'), 'utf8');
      const body = src.slice(src.indexOf('module.exports = async (req, res) => {'));
      assert.ok(/^module\.exports = async \(req, res\) => \{\n(\s*\/\/.*\n)*\s*if \(!\(await guardRead\(req, res\)\)\) return;/.test(body), name);
    }
  });
  await t('a signed-in person, the owner PIN or CRON_SECRET pass the read guard', async () => {
    assert.strictEqual(await TG.readRefusal(tok('cook'), '10.0.0.1', process.env, team), null);
    assert.strictEqual(await TG.readRefusal({ 'x-hr-pin': process.env.HR_PIN }, '10.0.0.2', process.env, team), null);
    assert.strictEqual(await TG.readRefusal({ authorization: 'Bearer ' + process.env.CRON_SECRET }, '10.0.0.3', process.env, team), null);
    assert.strictEqual((await TG.readRefusal({ 'x-team-token': 'forged.token' }, '10.0.0.4', process.env, team)).status, 401);
  });
  await t('in recovery mode the owner PIN reads no data', async () => {
    const env = { ...process.env, FH_OWNER_RECOVERY: '1' };
    assert.strictEqual((await TG.readRefusal({ 'x-hr-pin': process.env.HR_PIN }, '10.0.0.9', env, team)).status, 403);
    assert.strictEqual(await TG.readRefusal(tok('cook'), '10.0.0.10', env, team), null, 'people still read');
  });
  await t('attendance: view reads, edit marks, no page refused', async () => {
    noStore.readDoc = async k => (k === 'team.json' ? team : null);
    const get = h => A.handleAttendance({ method: 'GET', headers: h, ip: '10.0.0.5' }, noStore);
    const post = h => A.handleAttendance({ method: 'POST', headers: h, body: { absence: { month: '2026-12', staffId: 'X', set: {} } }, ip: '10.0.0.6' }, noStore);
    assert.strictEqual((await get(tok('vw'))).status, 200, 'view reads');
    assert.strictEqual((await post(tok('vw'))).status, 403, 'view cannot mark');
    assert.notStrictEqual((await post(tok('clk'))).status, 403, 'edit passes the guard (then validation)');
    assert.strictEqual((await get(tok('cook'))).status, 403, 'no attendance page');
  });
  await t('Kitchen Compliance alone opens its documents, never the salary roster', async () => {
    const HR = require('../api/hr.js');
    const read = [];
    const io = { readDoc: async k => { read.push(k); return k === 'team.json' ? team : null; }, writeDoc: async () => {}, withLock: async (_n, fn) => fn() };
    const roster = await HR.handle({ method: 'GET', headers: tok('kd'), query: {}, ip: '10.0.0.7' }, io);
    assert.strictEqual(roster.status, 403, 'roster refused');
    assert.ok(!read.some(k => /hr_roster/.test(k)), 'roster never read');
    const kd = await HR.handle({ method: 'GET', headers: tok('kd'), query: { kdocs: '1' }, ip: '10.0.0.8' }, io);
    assert.notStrictEqual(kd.status, 403, 'kitchen documents allowed');
  });
  await t('attendance through /api/hr needs the Attendance page', async () => {
    const HR = require('../api/hr.js');
    const read = [];
    const io = { readDoc: async k => { read.push(k); return k === 'team.json' ? team : null; }, writeDoc: async () => {}, withLock: async (_n, fn) => fn() };
    const r = await HR.handle({ method: 'GET', headers: tok('fs'), query: { absence: '1' }, ip: '10.0.0.9' }, io);
    assert.strictEqual(r.status, 403, 'a Food Safety role is refused');
    assert.ok(!read.some(k => /hr_absence/.test(k)), 'attendance never read');
  });
  await t('roster: pay only for Staff & Payroll; Staff Documents without pay; Food Safety names only', async () => {
    const HR = require('../api/hr.js');
    const roster = { version: 1, months: ['2026-11'], staff: [{ id: 'S1', firstName: 'Ann', lastName: 'B', team: 'DMC', location: 'Motor City', joiningDate: '2026-01-01', role: 'Cook', visaStatus: 'Done', basic: 2000, total: 3000, paid: { '2026-11': 3000 } }], sheetTotals: { '2026-11': 3000 } };
    const io = { readDoc: async k => (k === 'team.json' ? team : /hr_roster/.test(k) ? JSON.parse(JSON.stringify(roster)) : null), writeDoc: async () => {}, withLock: async (_n, fn) => fn() };
    const get = async id => (await HR.handle({ method: 'GET', headers: tok(id), query: {}, ip: '10.3.0.1' }, io)).json.roster;
    assert.strictEqual((await get('py')).staff[0].total, 3000, 'payroll sees pay');
    const d = await get('dc');
    assert.ok(d.staff[0].visaStatus === 'Done' && d.staff[0].total === undefined && d.staff[0].paid === undefined && !d.sheetTotals, 'documents: no pay');
    const f = await get('fs');
    assert.deepStrictEqual(Object.keys(f.staff[0]).sort(), ['firstName', 'id', 'joiningDate', 'lastName', 'location', 'team'], 'food safety: names only');
  });
  await t('owner PIN: locks for everyone after 30 wrong from many addresses; a wrong PIN beside a token counts', async () => {
    const docs = {};
    const mem = { readDoc: async k => (k === 'team.json' ? team : docs[k] ? JSON.parse(docs[k]) : null), writeDoc: async (k, d) => { docs[k] = JSON.stringify(d); }, withLock: async (_n, fn) => fn() };
    TG.useTeamIo(mem);
    // A wrong PIN sent with a valid token: the request passes, the wrong PIN is counted.
    const r1 = await TG.checkAccess(Object.assign({ 'x-hr-pin': 'wrong-guess-0' }, tok('vw')), '10.1.0.1', ['sales'], process.env, team);
    assert.strictEqual(r1.refusal, null, 'token still works');
    assert.ok(JSON.parse(docs['lockouts.json'])['pin:*'].n === 1, 'counted company-wide');
    for (let i = 1; i < 30; i++) await TG.checkAccess({ 'x-hr-pin': 'wrong-guess-' + i }, '10.2.' + i + '.1', ['sales'], process.env, team);
    const fresh = await TG.checkAccess({ 'x-hr-pin': process.env.HR_PIN }, '10.9.9.9', ['sales'], process.env, team);
    assert.strictEqual(fresh.refusal && fresh.refusal.status, 429, 'locked from a new address too, even with the right PIN');
    TG.useTeamIo(noStore);
  });
  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
