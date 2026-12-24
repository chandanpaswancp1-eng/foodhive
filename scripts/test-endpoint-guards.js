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
const READS = ['orders', 'order-items', 'availability', 'live', 'status', 'sync-line-items', 'refresh', 'attendance'];
const call = async (name, headers = {}, method = 'GET') => {
  const out = { status: 0, json: null };
  const res = { setHeader() {}, status(c) { out.status = c; return this; }, json(j) { out.json = j; return this; }, end() { return this; } };
  await require(`../api/${name}.js`)({ method, url: `/api/${name}`, query: {}, headers, socket: {} }, res);
  return out;
};

const team = {
  roles: { Viewer: { perms: { sales: 'view', hrattend: 'view' } }, Clerk: { perms: { hrattend: 'edit' } }, Cook: { perms: { sales: 'view' } }, Compliance: { perms: { kitchendocs: 'view' } } },
  people: [
    { id: 'vw', name: 'Vee', role: 'Viewer', pinSetAt: 0 },
    { id: 'clk', name: 'Clerk', role: 'Clerk', pinSetAt: 0 },
    { id: 'cook', name: 'Cook', role: 'Cook', pinSetAt: 0 },
    { id: 'kd', name: 'Kay', role: 'Compliance', pinSetAt: 0 },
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
  await t('every guarded handler checks sign-in as its first step', () => {
    for (const name of READS.filter(x => x !== 'attendance')) {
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
  console.log(`\n${n} passed`);
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
