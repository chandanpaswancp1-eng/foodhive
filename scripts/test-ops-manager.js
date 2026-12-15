// AI Operations Manager: the manager's rules, proposals, validation, the log,
// and the save path (with an in-memory store). Expected numbers are worked out
// by hand. Run: node scripts/test-ops-manager.js
const assert = require('assert');
const M = require('../public/ops-manager.js');
const { apply } = require('../api/ops-manager.js');

let passed = 0;
async function t(name, fn) { await fn(); passed++; console.log('ok  ', name); }
const S = { foodCostTarget: 30, labourTarget: 25, spendLimit: 500 };

(async () => {
  await t('food cost: 30.0% passes, 30.1% is rejected with a fixed version', () => {
    assert.strictEqual(M.review({ id: 'a', foodCostAfter: 30.0, fix: 'Cut the discount.' }, S).decision, 'approve');
    const r = M.review({ id: 'a', foodCostAfter: 30.1, fix: 'Cut the discount.' }, S);
    assert.strictEqual(r.decision, 'reject');
    assert.match(r.reason, /30\.1%/);
    assert.strictEqual(r.fix, 'Cut the discount.');
  });

  await t('labour: 25.0% passes, 25.1% is rejected', () => {
    assert.strictEqual(M.review({ labourAfter: 25 }, S).decision, 'approve');
    assert.strictEqual(M.review({ labourAfter: 25.1 }, S).decision, 'reject');
  });

  await t('spend: AED 500 passes, AED 501 goes to the owner', () => {
    assert.strictEqual(M.review({ spend: 500 }, S).decision, 'approve');
    assert.strictEqual(M.review({ spend: 501 }, S).decision, 'escalate');
  });

  await t('labour over target with no saving figure goes to the owner, never approved', () => {
    const ps = M.propose({ day: '2026-12-15', labourPct: 27.1 }, S);
    const lab = ps.find(p => p.kind === 'labour');
    assert.ok(lab, 'labour proposal exists');
    assert.strictEqual(M.review(lab, S).decision, 'escalate');
  });

  await t('labour over target with a saving that brings it to target is approved', () => {
    const ps = M.propose({ day: '2026-12-15', labourPct: 27.1, shiftSavingPct: 2.5 }, S);
    const lab = ps.find(p => p.kind === 'labour');
    assert.strictEqual(lab.labourAfter, 24.6);
    assert.strictEqual(M.review(lab, S).decision, 'approve');
  });

  await t('labour over target with a saving that is not enough is rejected', () => {
    const ps = M.propose({ day: '2026-12-15', labourPct: 27.1, shiftSavingPct: 1 }, S);
    assert.strictEqual(M.review(ps.find(p => p.kind === 'labour'), S).decision, 'reject');
  });

  await t('owner triggers: legal, staff conflict and illness or hygiene all escalate', () => {
    assert.strictEqual(M.review({ flags: { legal: true } }, S).decision, 'escalate');
    assert.strictEqual(M.review({ flags: { staffConflict: true } }, S).decision, 'escalate');
    assert.strictEqual(M.review({ flags: { illnessOrHygiene: true } }, S).decision, 'escalate');
  });

  await t('owner trigger beats a reject: an illness review is never auto-rejected', () => {
    assert.strictEqual(M.review({ flags: { illnessOrHygiene: true, offBrand: true } }, S).decision, 'escalate');
  });

  await t('food safety, labour rules and off-brand are rejected', () => {
    ['foodSafety', 'labourRule', 'offBrand'].forEach(k => {
      assert.strictEqual(M.review({ flags: { [k]: true }, fix: 'Fixed.' }, S).decision, 'reject', k);
    });
  });

  await t('hygiene words: a sick or hair mention matches; a normal review does not', () => {
    assert.ok(M.HYGIENE_WORDS.test('I got sick after the falafel'));
    assert.ok(M.HYGIENE_WORDS.test('there was a hair in my wrap'));
    assert.ok(!M.HYGIENE_WORDS.test('great falafel, fast delivery'));
    assert.ok(!M.HYGIENE_WORDS.test('the sickle of lemon was nice'), 'whole words only');
  });

  await t('proposals: labour over target, low ratings and a hygiene review each become a proposal', () => {
    const ps = M.propose({ day: '2026-12-15', labourPct: 27, lowRated: [{ brand: 'X', rating: 3.8, count: 12 }],
      reviewTexts: [{ text: 'I was sick after eating', brand: 'X' }, { text: 'lovely', brand: 'X' }] }, S);
    const kinds = ps.map(p => p.kind).sort();
    assert.deepStrictEqual(kinds, ['hygiene-review', 'labour', 'low-rating']);
    const hyg = ps.find(p => p.kind === 'hygiene-review');
    assert.strictEqual(M.review(hyg, S).decision, 'escalate');
  });

  await t('proposal ids are stable for the same inputs and day', () => {
    const a = M.propose({ day: '2026-12-15', offNow: ['Falafel'] }, S)[0].id;
    const b = M.propose({ day: '2026-12-15', offNow: ['Falafel'] }, S)[0].id;
    assert.strictEqual(a, b);
    assert.notStrictEqual(a, M.propose({ day: '2026-12-16', offNow: ['Falafel'] }, S)[0].id);
  });

  await t('no inputs means no proposals: blanks are never guessed', () => {
    assert.deepStrictEqual(M.propose({ day: '2026-12-15', foodCostPct: null, labourPct: null }, S), []);
  });

  await t('validate: a good decision passes; unknown fields, bad agents and long text are refused', () => {
    const good = { op: 'decide', id: 'x', agent: 'Staff', action: 'Move a shift', decision: 'approve', reason: '', overridden: false, by: '' };
    assert.strictEqual(M.validate(good), null);
    assert.match(M.validate({ ...good, evil: 1 }), /Unknown field/);
    assert.match(M.validate({ ...good, agent: 'Bot' }), /Unknown agent/);
    assert.match(M.validate({ ...good, reason: 'x'.repeat(301) }), /too long/);
    assert.match(M.validate({ ...good, decision: 'delete' }), /decision/);
  });

  await t('validate: settings are range-checked and phone numbers keep digits only', () => {
    assert.strictEqual(M.validate({ op: 'settings', settings: { foodCostTarget: 30, ownerWhatsApp: '+971 50 123 4567' } }), null);
    assert.match(M.validate({ op: 'settings', settings: { foodCostTarget: 101 } }), /0-100/);
    assert.match(M.validate({ op: 'settings', settings: { spendLimit: -1 } }), /0 or more/);
    assert.match(M.validate({ op: 'settings', settings: { ownerWhatsApp: 'call me' } }), /digits/);
    assert.match(M.validate({ op: 'settings', settings: { role: 'admin' } }), /Unknown setting/);
  });

  await t('merge: the log is capped at 500 and keeps the newest', () => {
    let d = M.empty();
    for (let i = 0; i < 505; i++) {
      d = M.merge(d, { op: 'decide', id: 'i' + i, agent: 'Staff', action: 'a' + i, decision: 'approve', reason: '', overridden: false, by: '' }, i);
    }
    assert.strictEqual(d.log.length, M.LOG_MAX);
    assert.strictEqual(d.log[0].action, 'a5');
    assert.strictEqual(d.log[d.log.length - 1].action, 'a504');
  });

  await t('merge: settings change keeps the other settings and writes a log line', () => {
    const d = M.merge(M.empty(), { op: 'settings', settings: { spendLimit: 800 } }, 1);
    assert.strictEqual(M.settingsOf(d).spendLimit, 800);
    assert.strictEqual(M.settingsOf(d).foodCostTarget, 30);
    assert.strictEqual(d.log.length, 1);
  });

  // ---- the save path, with an in-memory store -----------------------------------
  const memory = () => {
    let doc = null, locks = 0;
    return {
      read: async () => doc,
      write: async d => { doc = JSON.parse(JSON.stringify(d)); },
      withLock: async (name, fn) => { locks++; return fn(); },
      get locks() { return locks; },
    };
  };

  await t('API: GET with no saved document returns the empty document', async () => {
    const r = await apply('GET', {}, memory());
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.decisions, {});
  });

  await t('API: POST a decision saves it inside the lock', async () => {
    const io = memory();
    const r = await apply('POST', { op: 'decide', id: 'a', agent: 'Finance', action: 'Review', decision: 'approve', reason: 'ok', overridden: false, by: '' }, io);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.doc.decisions.a.decision, 'approve');
    assert.strictEqual(io.locks, 1);
  });

  await t('API: a bad body is refused with 400 and nothing is written', async () => {
    const io = memory();
    const r = await apply('POST', { op: 'decide', id: 'a', evil: true }, io);
    assert.strictEqual(r.status, 400);
    assert.strictEqual(await io.read(), null);
  });

  await t('API: other methods are refused with 405', async () => {
    assert.strictEqual((await apply('DELETE', {}, memory())).status, 405);
  });

  await t('API: two saves in turn both stay in the log', async () => {
    const io = memory();
    await apply('POST', { op: 'decide', id: 'a', agent: 'Staff', action: 'one', decision: 'approve', reason: '', overridden: false, by: '' }, io);
    await apply('POST', { op: 'decide', id: 'b', agent: 'Staff', action: 'two', decision: 'reject', reason: '', overridden: true, by: '' }, io);
    const doc = await io.read();
    assert.strictEqual(doc.log.length, 2);
    assert.ok(doc.decisions.a && doc.decisions.b);
  });

  console.log(`test-ops-manager: ${passed} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
