#!/usr/bin/env node
/* Tests for public/hr.js (FHHR) and the HR API (api/hr.js handle()).
   Synthetic people only; no real staff data. Run: node scripts/test-hr.js */
const assert = require('assert');
const HR = require('../public/hr.js');
const E = require('../public/finance-entries.js');
const { handle } = require('../api/hr.js');
// Wrong-PIN lockouts are kept in the store; the tests use an in-memory one.
const lockDocs = {};
require('../api/_lib/team-guard.js').useTeamIo({ readDoc: async k => (lockDocs[k] === undefined ? null : JSON.parse(JSON.stringify(lockDocs[k]))), writeDoc: async (k, d) => { lockDocs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() });
const Deck = require('../public/hr-deck.js');
const O = require('../public/hr-ocr.js');

let pass = 0, fail = 0;
const atDate = async (iso, fn) => { const real = Date.now; Date.now = () => Date.parse(iso); try { await fn(); } finally { Date.now = real; } };
async function t(name, fn) {
  try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n    ', e.message); }
}
const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

const HEAD = ['Company MOL ID', 'MOL Number', 'Bank Account No.', 'First Name ', 'Last Name', 'Employee ID', 'Passport No.', 'EID No.', 'Designation ', 'Joining Date', 'Nationality ', 'Mobile no.', 'Basic Salary ', 'Housing Allowance', 'Travel Allowance', 'Other Allowances', 'Total ', 'Visa Status', 'Salary FTM Aug-2026', 'Salary FTM Sep-2026'];
const serial = d => Math.round((Date.parse(d + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
const row = (o) => [o.cmol ?? 1234567, o.mol ?? 31600000000001, o.iban ?? 'IBAN: AE000000000000000000001', o.first, o.last, o.id, o.pass ?? 'X1234567', o.eid ?? '784-1990-1234567-1', o.role || 'Commis Chef', serial(o.join), 'Testland', 971500000000, o.total * 0.4, o.total * 0.3, o.total * 0.2, o.total * 0.1, o.total, o.visa || 'Done', o.aug, o.sep];
const book = () => [
  { name: 'Staff', rows: [HEAD,
    row({ first: 'Alpha', last: 'One', id: 'T-1', join: '2026-08-01', total: 3000, aug: 3000, sep: 3000 }),
    row({ first: 'Beta', last: 'Two', id: 'T-2', join: '2026-08-17', total: 3200, aug: 1600, sep: 3200 }), // 15/30 of Aug
    row({ first: 'Gamma', last: 'Three', id: 'T-3', join: '2026-09-23', total: 2400, aug: 4680, sep: 640, iban: '', eid: 'N/A', mol: null, visa: 'Under Process' }), // paid before joining
    row({ first: 'Delta', last: 'Four', id: 'T-4', join: '2026-08-01', total: 5000, aug: null, sep: 5500 }), // Aug missing, Sep +500
    [null, null, null, null, null, null, null, null, null, null, null, 9e13, null, null, null, null, 13600, null, 11880, 12340]
  ] },
  { name: 'Teams', rows: [[null, 'Sr No.', null, 'DMC', 'Stations', 'Al Jaddaf Team', 'Stations', null, 'CK Team'], [null, null, null, 'Alpha', 'Oven Base', 'Bet', 'Burger Station', null, 'Zed', 'Ask HR']] }
];

(async () => {
  await t('parse: headers, pay months, total row kept aside, teams', () => {
    const r = HR.parseWorkbook(book(), { fileName: 'x.xlsx' });
    assert.ifError(r.error);
    assert.deepStrictEqual(r.months, ['2026-08', '2026-09']);
    assert.strictEqual(r.staff.length, 4);
    const a = r.staff[0];
    assert.deepStrictEqual([a.firstName, a.id, a.joiningDate, a.total, a.basic, a.paid['2026-08']], ['Alpha', 'T-1', '2026-08-01', 3000, 1200, 3000]);
    assert.deepStrictEqual([a.team, a.station], ['Motor City', 'Oven Base']);
    assert.deepStrictEqual([r.staff[1].team, r.staff[1].station], ['Jaddaf', 'Burger Station']); // "Bet" -> Beta (unique prefix)
    assert.deepStrictEqual(r.unmatched.map(u => [u.name, u.team, u.note]), [['Zed', 'Central Kitchen', 'Ask HR']]);
    assert.strictEqual(r.sheetTotals.package, 13600);
    assert.strictEqual(r.staff[3].paid['2026-08'], null);
  });
  await t('privacy: identity numbers reduced to on-file + last 4, nothing leaks', () => {
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    const s = JSON.stringify(doc);
    assert.ok(!/AE\d{2}|784-|\d{9,}|X1234567/.test(s), 'an identity number was kept');
    assert.deepStrictEqual(doc.staff[0].docs.iban, { onFile: true, last4: '0001' });
    assert.deepStrictEqual([doc.staff[2].docs.iban.onFile, doc.staff[2].docs.eid.onFile], [false, false]);
    assert.strictEqual(HR.validateRoster(doc), null);
    const bad = JSON.parse(s); bad.staff[0].iban = 'AE070331234567890123456';
    assert.ok(/not allowed/.test(HR.validateRoster(bad)));
    const bad2 = JSON.parse(s); bad2.staff[0].station = '784-1990-1234567-1';
    assert.ok(/identity/.test(HR.validateRoster(bad2)));
  });
  await t('checks: pro-rata, paid before joining, missing month, over package, documents, teams', () => {
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    const c = HR.checks(doc);
    const has = (who, re) => assert.ok(c.some(x => x.who.startsWith(who) && re.test(x.issue)), `${who} ${re}`);
    assert.ok(!c.some(x => x.who.startsWith('Beta') && x.area === 'Pay'), 'pro-rata joiner flagged');
    has('Gamma', /before joining/);
    has('Gamma', /No bank IBAN/); has('Gamma', /Emirates ID/); has('Gamma', /Under Process/);
    assert.ok(!c.some(x => x.who.startsWith('Gamma') && /Sep 2026: paid/.test(x.issue)), '8/30 pro-rata on a 30-day month');
    has('Delta', /No pay recorded for Aug/); has('Delta', /\+500/);
    assert.ok(c.some(x => x.area === 'Teams' && /Zed/.test(x.issue)));
    assert.ok(c.some(x => x.area === 'Sheet' && /Aug 2026 total is 11,880.00/.test(x.issue))); // rows add to 9,280
  });
  await t('expected pay accepts both day counts the sheet uses', () => {
    const p = { joiningDate: '2026-10-26', total: 2000 };
    const e = HR.expectedPay(p, '2026-10');
    assert.ok(e.amounts.some(a => Math.abs(a - 333.33) < 0.01)); // 30-day month: 5 days
    assert.ok(e.amounts.some(a => Math.abs(a - 400) < 0.01)); // calendar: 6 days
    assert.deepStrictEqual(HR.expectedPay(p, '2026-09').amounts, [0]);
    assert.deepStrictEqual(HR.expectedPay(p, '2026-11').amounts, [2000]);
  });
  await t('summary, totals, gratuity and leave estimates', () => {
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    assert.deepStrictEqual(HR.monthlyTotals(doc), { '2026-08': 9280, '2026-09': 12340 });
    const s = HR.summary(doc, '2026-09');
    assert.deepStrictEqual([s.headcount, s.joiners, s.package, s.paid, s.noIban, s.visaPending], [4, 1, 13600, 12340, 1, 1]);
    // Alpha: basic 1200, 61 days to 30 Sep -> 1200/30*21*61/365
    close(HR.gratuity(doc.staff[0], '2026-09-30'), 1200 / 30 * 21 * 61 / 365);
    assert.strictEqual(HR.probationEnd(doc.staff[0]), '2027-02-01');
    assert.strictEqual(HR.summary(doc, '2026-09', { team: 'Jaddaf' }).headcount, 1);
  });
  await t('finance: actual monthly pay replaces the flat payroll setting', () => {
    const st = Object.assign(E.defaultSettings(), { payrollActual: { '2026-08': 34016.67 } });
    assert.strictEqual(E.payrollFor(st, '2026-08'), 34016.67);
    assert.strictEqual(E.payrollFor(st, '2026-12'), 71700);
  });
  await t('deck: context figures, partial month, team filter, 11 PowerPoint slides', () => {
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    const c = Deck.context(doc, { month: '2026-09', netByMonth: { '2026-08': 1000, '2026-09': 24680 }, firstSalesDay: '2026-08-17' });
    assert.strictEqual(c.s.headcount, 4);
    assert.strictEqual(c.payPct['2026-08'], null); // order history starts mid-month
    close(c.payPct['2026-09'], 12340 / 24680);
    const live = Deck.context(doc, { month: '2026-09', netByMonth: { '2026-09': 24680 }, firstSalesDay: '2026-08-17', now: Date.parse('2026-09-20T10:00:00+04:00') });
    assert.strictEqual(live.payPct['2026-09'], null, 'no payroll % for the month still in progress');
    assert.deepStrictEqual(c.joiners.map(j => [j.name, j.ok]), [['Beta Two', true], ['Gamma Three', true]]);
    assert.ok(c.actions.some(a => a.area === 'WPS' && /Gamma Three/.test(a.action)));
    assert.ok(c.actions.some(a => a.area === 'Payroll' && /Delta Four/.test(a.action)));
    const j = Deck.context(doc, { month: '2026-09', team: ['Jaddaf'] });
    assert.deepStrictEqual([j.s.headcount, j.all, j.r.sheetTotals], [1, false, null]);
    // A stub PptxGenJS records what the deck adds.
    let slides = 0;
    const stubSlide = () => ({ addShape() {}, addText() {}, addChart() {}, addTable() {} });
    const px = { ShapeType: { rect: 'rect', roundRect: 'roundRect', line: 'line' }, ChartType: { bar: 'bar', line: 'line', doughnut: 'doughnut' }, addSlide() { slides++; return stubSlide(); } };
    assert.strictEqual(Deck.pptx(px, c), Deck.SLIDES);
    assert.strictEqual(slides, 11);
    assert.strictEqual(Deck.fileName(j), 'FoodHive-HR-Payroll-Sep-2026-Jaddaf.pptx');
  });
  await t('API: PIN required, wrong PIN refused, upload stores clean roster and totals', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const env = { HR_PIN: '482913' };
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    assert.strictEqual((await handle({ method: 'GET', headers: {}, ip: 'a' }, io, env)).status, 401);
    assert.strictEqual((await handle({ method: 'GET', headers: { 'x-hr-pin': '000000' }, ip: 'a' }, io, env)).status, 401);
    assert.strictEqual((await handle({ method: 'GET', headers: { 'x-hr-pin': '482913' }, ip: 'a' }, io, {})).status, 503); // not set
    let r = await handle({ method: 'POST', headers: { 'x-hr-pin': '482913' }, body: { roster: doc }, ip: 'a' }, io, env);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.deepStrictEqual(mem[HR.PAYROLL_KEY].months, { '2026-08': 9280, '2026-09': 12340 });
    assert.ok(!JSON.stringify(mem[HR.DOC_KEY]).includes('AE0'));
    r = await handle({ method: 'GET', headers: { 'x-hr-pin': '482913' }, ip: 'a' }, io, env);
    assert.strictEqual(r.json.roster.staff.length, 4);
    // Too many wrong tries from one address: locked out for a while.
    for (let i = 0; i < 6; i++) await handle({ method: 'GET', headers: { 'x-hr-pin': '1' }, ip: 'b' }, io, env);
    assert.strictEqual((await handle({ method: 'GET', headers: { 'x-hr-pin': '482913' }, ip: 'b' }, io, env)).status, 429);
  });
  await t('locations: from the team sheet, picked on the dashboard, kept on upload, used by filters', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'l' }, io, env);
    let r = await handle({ method: 'GET', headers: h, ip: 'l' }, io, env);
    const loc = () => Object.fromEntries(r.json.roster.staff.map(p => [p.id, [p.location, p.locationSet]]));
    const before = loc();
    r.json.roster.staff.forEach(p => assert.strictEqual(p.location, HR.teamLocation(p.team), 'default comes from the team sheet'));
    const ids = Object.keys(before);
    // Refused: unknown location, unknown person, Central Kitchen (only the two kitchens).
    for (const bad of [{ staffIds: [ids[0]], location: 'Central Kitchen' }, { staffIds: ['nope'], location: 'Jaddaf' }, { staffIds: [], location: 'Jaddaf' }]) {
      assert.strictEqual((await handle({ method: 'POST', headers: h, body: { setLocation: bad }, ip: 'l' }, io, env)).status, 400);
    }
    r = await handle({ method: 'POST', headers: h, body: { setLocation: { staffIds: [ids[0], ids[1]], location: 'Jaddaf' } }, ip: 'l' }, io, env);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'l' }, io, env); // a new sheet keeps the picks
    r = await handle({ method: 'GET', headers: h, ip: 'l' }, io, env);
    assert.deepStrictEqual([loc()[ids[0]], loc()[ids[1]]], [['Jaddaf', true], ['Jaddaf', true]]);
    // An upload cannot set locations itself.
    await handle({ method: 'POST', headers: h, body: { roster: Object.assign({}, doc, { locations: { [ids[2]]: 'Jaddaf' } }) }, ip: 'l' }, io, env);
    assert.strictEqual(mem[HR.DOC_KEY].locations[ids[2]], undefined);
    // '' goes back to the team sheet.
    await handle({ method: 'POST', headers: h, body: { setLocation: { staffIds: [ids[0]], location: '' } }, ip: 'l' }, io, env);
    r = await handle({ method: 'GET', headers: h, ip: 'l' }, io, env);
    assert.deepStrictEqual(loc()[ids[0]], before[ids[0]]);
    // The open attendance list carries the location, nothing more.
    const pub = HR.publicStaff(r.json.roster.staff[1]);
    assert.deepStrictEqual(Object.keys(pub).sort(), ['firstName', 'id', 'joiningDate', 'lastName', 'location', 'team']);
    assert.strictEqual(pub.location, 'Jaddaf');
    // The deck's Branch filter follows the location.
    const roster = HR.applyLocations(mem[HR.DOC_KEY]);
    const c = Deck.context(roster, { month: '2026-09', team: ['Jaddaf'] });
    assert.deepStrictEqual(c.r.staff.map(p => p.id).sort(), roster.staff.filter(p => p.location === 'Jaddaf').map(p => p.id).sort());
  });
  await t('edits: role, station and paid typed on the dashboard; kept on upload; payroll totals follow', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'e' }, io, env);
    const id = doc.staff[0].id, m = doc.months[doc.months.length - 1], sheetPaid = doc.staff[0].paid[m];
    const post = edit => handle({ method: 'POST', headers: h, body: { edit }, ip: 'e' }, io, env);
    for (const bad of [{ staffId: 'nope', role: 'Baker' }, { staffId: id, paid: { '2020-01': 5 } }, { staffId: id, paid: { [m]: -1 } }, { staffId: id, role: '' }, { staffId: id, station: '784-1990-1234567-1' }, { staffId: id }]) {
      assert.strictEqual((await post(bad)).status, 400, JSON.stringify(bad));
    }
    let r = await post({ staffId: id, role: 'Head Chef', station: 'Oven Base', paid: { [m]: 1234.5 } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.deepStrictEqual([r.json.person.role, r.json.person.station, r.json.person.paid[m], r.json.person.sheet.paid[m]], ['Head Chef', 'Oven Base', 1234.5, sheetPaid]);
    close(mem[HR.PAYROLL_KEY].months[m], HR.monthlyTotals(doc)[m] - (sheetPaid || 0) + 1234.5);
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'e' }, io, env); // new sheet keeps edits
    r = await handle({ method: 'GET', headers: h, ip: 'e' }, io, env);
    const p = r.json.roster.staff.find(x => x.id === id);
    assert.deepStrictEqual([p.role, p.paid[m], !!p.edited.paid[m]], ['Head Chef', 1234.5, true]);
    close(mem[HR.PAYROLL_KEY].months[m], HR.monthlyTotals(doc)[m] - (sheetPaid || 0) + 1234.5);
    // An upload cannot carry edits; setting back the sheet's value clears it; reset clears all.
    await handle({ method: 'POST', headers: h, body: { roster: Object.assign({}, doc, { edits: { [doc.staff[1].id]: { role: 'X' } } }) }, ip: 'e' }, io, env);
    assert.strictEqual(mem[HR.DOC_KEY].edits[doc.staff[1].id], undefined);
    await post({ staffId: id, paid: { [m]: null } });
    assert.strictEqual(mem[HR.DOC_KEY].edits[id].paid, undefined);
    await post({ staffId: id, reset: true });
    assert.strictEqual(mem[HR.DOC_KEY].edits[id], undefined);
    assert.deepStrictEqual(mem[HR.PAYROLL_KEY].months, HR.monthlyTotals(doc));
  });
  await t('API: removed team-sheet names stay removed after a new upload; restore brings them back', async () => {
    const mem = {};
    const io = { readDoc: async k => mem[k] || null, writeDoc: async (k, d) => { mem[k] = d; } };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const doc = HR.cleanRoster(HR.parseWorkbook(book()));
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'c' }, io, env);
    let r = await handle({ method: 'POST', headers: h, body: { removeUnmatched: ['zed'] }, ip: 'c' }, io, env);
    assert.deepStrictEqual([r.status, r.json.moved, mem[HR.DOC_KEY].unmatched.length], [200, ['Zed'], 0]);
    assert.ok(!HR.checks(mem[HR.DOC_KEY]).some(c => c.area === 'Teams' && /Zed/.test(c.issue)));
    await handle({ method: 'POST', headers: h, body: { roster: doc }, ip: 'c' }, io, env); // same sheet again
    assert.deepStrictEqual([mem[HR.DOC_KEY].unmatched.length, mem[HR.DOC_KEY].removedUnmatched[0].name], [0, 'Zed']);
    r = await handle({ method: 'POST', headers: h, body: { restoreUnmatched: ['Zed'] }, ip: 'c' }, io, env);
    assert.deepStrictEqual([r.status, mem[HR.DOC_KEY].unmatched.length, mem[HR.DOC_KEY].removedUnmatched.length], [200, 1, 0]);
  });
  await t('documents: status by expiry, missing by need, checks', () => {
    const r = HR.cleanRoster(HR.parseWorkbook(book()));
    const asOf = '2026-12-04';
    assert.deepStrictEqual(['2026-12-01', '2026-12-20', '2027-01-20', '2027-06-01', null].map(expiry => HR.docStatus({ type: 'passport', expiry }, asOf)), ['expired', 'soon30', 'soon60', 'valid', 'nodate']);
    assert.strictEqual(HR.docStatus({ type: 'contract' }, asOf), 'valid');
    const docs = [
      { id: 'a', staffId: 'T-1', type: 'passport', expiry: '2026-11-30', uploadedAt: 1 },
      { id: 'b', staffId: 'T-1', type: 'passport', expiry: '2031-11-30', uploadedAt: 2 }, // renewal beats the old copy
      { id: 'c', staffId: 'T-1', type: 'eid', expiry: '2026-12-15', uploadedAt: 3 },
      { id: 'd', staffId: 'T-1', type: 'photo', uploadedAt: 4 }
    ];
    const sm = HR.docSummary(r, docs, asOf);
    const one = sm.people.find(x => x.p.id === 'T-1');
    assert.deepStrictEqual([one.cells.passport.status, one.cells.passport.doc.id, one.cells.eid.status, one.cells.visa.status, one.photo.id], ['valid', 'b', 'soon30', 'missing', 'd']);
    const three = sm.people.find(x => x.p.id === 'T-3'); // visa under process: visa documents not needed yet
    assert.deepStrictEqual([three.cells.visa.status, three.cells.passport.status], ['na', 'missing']);
    assert.strictEqual(sm.counts.photos, 1);
    const ch = HR.checks(r, { asOf, docs });
    assert.ok(ch.some(c => c.area === 'Expiry' && c.id === 'T-1' && /Emirates ID expires/.test(c.issue)));
    assert.ok(!ch.some(c => c.area === 'Expiry' && /Passport expired/.test(c.issue)));
    assert.ok(ch.some(c => c.area === 'Scans' && c.id === 'T-2'));
    assert.ok(HR.validateDocMeta({ type: 'passport', label: 'N1234567 copy' }), 'a number in the label is refused');
    assert.ok(HR.validateDocMeta({ type: 'passport', issued: '2027-01-01', expiry: '2026-01-01' }));
    assert.strictEqual(HR.validateDocMeta({ type: 'visa', expiry: '2027-01-01', label: 'Renewed' }), null);
  });
  await t('food safety: certificates per person, old BFH "Other" counts, never "missing" on Staff Documents', () => {
    const r = HR.cleanRoster(HR.parseWorkbook(book()));
    const asOf = '2026-12-21';
    assert.strictEqual(HR.validateDocMeta({ type: 'foodsafety', issued: '2026-12-07', label: 'Basic Food Safety - Food Service · Al Salama' }), null);
    const docs = [
      { id: 'f1', staffId: 'T-1', type: 'foodsafety', issued: '2026-11-28', uploadedAt: 1 },
      { id: 'f2', staffId: 'T-1', type: 'foodsafety', issued: '2026-12-21', uploadedAt: 2 }, // the newer course counts
      { id: 'o1', staffId: 'T-2', type: 'other', label: 'Food handler certificate', fileName: 'X - BFH CERTIFICATE.pdf', uploadedAt: 3 },
      { id: 'o2', staffId: 'T-3', type: 'other', label: 'Police clearance', uploadedAt: 4 }
    ];
    const fs = HR.foodSafety(r.staff, docs, asOf);
    const by = id => fs.find(x => x.p.id === id);
    assert.deepStrictEqual([by('T-1').doc.id, by('T-1').status, by('T-2').doc.id, by('T-2').status, by('T-3').doc, by('T-3').status], ['f2', 'valid', 'o1', 'valid', null, 'missing']);
    assert.strictEqual(HR.foodSafety(r.staff, [{ id: 'e', staffId: 'T-1', type: 'foodsafety', expiry: '2026-12-01' }], asOf)[0].status, 'expired', 'an expiry typed later still counts');
    const sm = HR.docSummary(r, [], asOf);
    assert.ok(sm.people.every(x => x.cells.foodsafety.status === 'na'), 'not required on Staff Documents');
    assert.strictEqual(HR.validateDocMeta({ type: 'healthcard', issued: '2026-11-09', expiry: '2027-11-09', label: 'Occupational Health Certificate (Food Handlers)' }), null);
    assert.ok(!HR.isFoodSafety({ type: 'healthcard', label: 'Occupational Health Certificate (Food Handlers)' }), 'a health card is not a food safety certificate');
    assert.strictEqual(HR.docStatus({ type: 'healthcard', expiry: '2027-11-09' }, '2027-10-20'), 'soon30', 'health card expiry is tracked');
    assert.ok(!HR.checks(r, { asOf, docs: [] }).some(c => /Food safety/.test(c.issue)));
  });
  await t('API documents: PIN, type sniffing, size, upload/get/update/delete, photo replaces photo', async () => {
    const mem = {}, files = {};
    let lockDepth = 0;
    const io = {
      readDoc: async k => (mem[k] ? JSON.parse(JSON.stringify(mem[k])) : null), writeDoc: async (k, d) => { mem[k] = d; },
      putFile: async (pathname, buf) => { files[pathname] = buf; return { pathname }; },
      getFile: async d => files[d.pathname] || null, delFile: async d => { delete files[d.pathname]; },
      withLock: async (n, fn) => { lockDepth++; try { return await fn(); } finally { lockDepth--; } }
    };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    await handle({ method: 'POST', headers: h, body: { roster: HR.cleanRoster(HR.parseWorkbook(book())) }, ip: 'd' }, io, env);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 2)]);
    const up = (o, headers = h) => handle({ method: 'POST', headers, body: Object.assign({ docs: 'upload', staffId: 'T-1', fileName: 'x.png' }, o), ip: 'd' }, io, env);
    assert.strictEqual((await up({ type: 'passport', data: pdf.toString('base64') }, { 'x-hr-pin': 'nope00' })).status, 401);
    assert.strictEqual((await handle({ method: 'GET', headers: {}, query: { docs: 'file', id: 'x' }, ip: 'e' }, io, env)).status, 401);
    assert.strictEqual((await up({ type: 'passport', data: Buffer.from('<html>hello world</html>').toString('base64') })).status, 415);
    assert.strictEqual((await up({ type: 'photo', data: pdf.toString('base64') })).status, 415);
    assert.strictEqual((await up({ type: 'passport', staffId: 'NOPE', data: pdf.toString('base64') })).status, 400);
    assert.strictEqual((await up({ type: 'passport', data: Buffer.concat([pdf, Buffer.alloc(3.2 * 1048576)]).toString('base64') })).status, 413);
    const a = await up({ type: 'passport', expiry: '2030-01-01', fileName: 'pass.pdf', data: pdf.toString('base64') });
    assert.deepStrictEqual([a.status, a.json.doc.mime, 'pathname' in a.json.doc, 'url' in a.json.doc], [200, 'application/pdf', false, false]);
    const list = await handle({ method: 'GET', headers: h, query: { docs: '1' }, ip: 'd' }, io, env);
    assert.deepStrictEqual([list.json.docs.length, 'pathname' in list.json.docs[0]], [1, false]);
    const f = await handle({ method: 'GET', headers: h, query: { docs: 'file', id: a.json.doc.id }, ip: 'd' }, io, env);
    assert.ok(f.file.buffer.equals(pdf));
    const u = await handle({ method: 'POST', headers: h, body: { docs: 'update', id: a.json.doc.id, expiry: '2031-02-02', label: 'Renewed' }, ip: 'd' }, io, env);
    assert.deepStrictEqual([u.status, u.json.doc.expiry, u.json.doc.label, u.json.doc.type], [200, '2031-02-02', 'Renewed', 'passport']);
    const p1 = await up({ type: 'photo', data: png.toString('base64') });
    const p2 = await up({ type: 'photo', data: png.toString('base64') });
    assert.deepStrictEqual([p2.json.replaced, mem[HR.DOCS_KEY].docs.filter(d => d.type === 'photo').map(d => d.id), Object.keys(files).length], [1, [p2.json.doc.id], 2]);
    assert.ok(!Object.keys(files).some(k => k.includes(p1.json.doc.id)));
    const del = await handle({ method: 'POST', headers: h, body: { docs: 'delete', id: a.json.doc.id }, ip: 'd' }, io, env);
    assert.deepStrictEqual([del.status, mem[HR.DOCS_KEY].docs.length, Object.keys(files).length, lockDepth], [200, 1, 1, 0]);
  });
  await t('scan reading: MRZ (passport, ID card), OCR mix-ups, check digits, dates, type, person', () => {
    const p = O.parseMrz('REPUBLIC OF UTOPIA\nP<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10');
    assert.deepStrictEqual([p.kind, p.surname, p.given, p.nationality, p.birth, p.expiry, p.docLast4, p.checksOk], ['passport', 'ERIKSSON', 'ANNA MARIA', 'UTO', '1974-08-12', '2012-04-15', '02C3', true]);
    const fixed = O.parseMrz('P<UTOERIKSS0N<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UT07408I22F12O4159ZE184226B<<<<<10');
    assert.deepStrictEqual([fixed.surname, fixed.nationality, fixed.expiry, fixed.checksOk], ['ERIKSSON', 'UTO', '2012-04-15', true]);
    assert.deepStrictEqual(['given', 'surname'].map(k => O.parseMrz('P<LBRKROMAH<<MOHAMMED<K<KLLLLLLLLLLLLLLLLLLL\nZ1234567<0LBR8803151M3006209<<<<<<<<<<<<<<<6')[k]), ['MOHAMMED', 'KROMAH']);
    assert.strictEqual(O.parseMrz('P<UTOSMITH<<MARK<<<<<<<<<<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10').given, 'MARK');
    assert.strictEqual(O.interpret('ENTRY PERMIT\nName: Ravi Kumar\nExpiry Date: 01/01/2028', { staff: [{ id: 'A', firstName: 'Ravi', lastName: 'Kumar' }], asOf: '2026-12-04' }).person.id, 'A');
    const bad = O.parseMrz('P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204158ZE184226B<<<<<10');
    assert.strictEqual(bad.checksOk, false, 'a wrong expiry check digit is flagged');
    // Synthetic UAE-style ID card: the 784 number is in the optional field.
    const doc = '123456789', opt = '784199012345671';
    const l1 = ('ILARE' + doc + O.check(doc) + opt).padEnd(30, '<');
    const l2 = ('900101' + O.check('900101') + 'M' + '280315' + O.check('280315') + 'IND').padEnd(29, '<') + '0';
    const id = O.parseMrz(`${l1}\n${l2}\nKUMAR<<RAVI<<<<<<<<<<<<<<<<<<<`);
    assert.deepStrictEqual([id.kind, id.nationality, id.expiry, id.docLast4, id.surname, id.given], ['eid', 'IND', '2028-03-15', '5671', 'KUMAR', 'RAVI']);
    const asOf = '2026-12-04';
    assert.deepStrictEqual(O.findDates('Date of Birth: 12/08/1990\nDate of Issue: 10/01/2025\nDate of Expiry: 09 Jan 2027', asOf).expiry, '2027-01-09');
    assert.deepStrictEqual([O.findDates('Issue Date 2025/03/01 Expiry Date 2027/02/28', asOf).issued, O.findDates('Expiry Date 2027/02/28 Issue Date 2025/03/01', asOf).issued], ['2025-03-01', '2025-03-01']);
    assert.deepStrictEqual(O.findDates('Valid until\n15-06-2027\nborn 01.02.1988', asOf), { issued: null, expiry: '2027-06-15', all: ['1988-02-01', '2027-06-15'] });
    assert.strictEqual(O.findDates('Mar 5, 2028', asOf).expiry, '2028-03-05');
    assert.deepStrictEqual(['ENTRY PERMIT\nResidence', 'Ministry of Human Resources\nWork Permit', 'Health Insurance Card\nMember ID', 'EMPLOYMENT CONTRACT\nBasic salary', 'ab'].map(x => O.classify(x, null).type), ['visa', 'labour', 'insurance', 'contract', 'photo']);
    assert.strictEqual(O.classify('', p).type, 'passport');
    const staff = [{ id: 'A', firstName: 'Ravi', lastName: 'Kumar' }, { id: 'B', firstName: 'Ravi', lastName: 'Shankar' }, { id: 'C', firstName: 'Anna', lastName: 'Eriksson' }];
    assert.deepStrictEqual([O.matchPerson(staff, 'KUMAR RAVI'), O.matchPerson(staff, 'RAVI'), O.matchPerson(staff, 'ANNA MARIA ERIKSON')].map(m => m && m.id), ['A', null, 'C']);
    const r = O.interpret(`${l1}\n${l2}\nKUMAR<<RAVI<<<<<<<<<<<<<<<<<<<`, { staff, asOf });
    assert.deepStrictEqual([r.type, r.person.id, r.expiry, r.nationality, r.last4], ['eid', 'A', '2028-03-15', 'IND', '5671']);
    assert.ok(O.sameNationality('Indian', 'IND') && O.sameNationality('india', 'IND') && !O.sameNationality('Nepali', 'IND'));
  });
  await t('API: roster changes from scans need a filed document, survive a new sheet, go with the document', async () => {
    const mem = {}, files = {};
    const io = {
      readDoc: async k => (mem[k] ? JSON.parse(JSON.stringify(mem[k])) : null), writeDoc: async (k, d) => { mem[k] = d; },
      putFile: async (pathname, buf) => { files[pathname] = buf; return { pathname }; }, getFile: async d => files[d.pathname] || null, delFile: async d => { delete files[d.pathname]; },
      withLock: async (n, fn) => fn()
    };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const call = body => handle({ method: 'POST', headers: h, body, ip: 's' }, io, env);
    const sheet = HR.cleanRoster(HR.parseWorkbook(book()));
    await call({ roster: sheet });
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 2)]).toString('base64');
    const up = await call({ docs: 'upload', staffId: 'T-3', type: 'eid', expiry: '2028-03-15', fileName: 'eid.pdf', data: pdf });
    const docId = up.json.doc.id;
    assert.strictEqual((await call({ scanUpdate: { staffId: 'T-1', docId, visaStatus: 'Done' } })).status, 400, 'document filed for someone else');
    assert.strictEqual((await call({ scanUpdate: { staffId: 'T-3', docId, visaStatus: 'Cancelled' } })).status, 400);
    assert.strictEqual((await call({ scanUpdate: { staffId: 'T-3', docId, docs: { eid: { onFile: true, last4: '784199012345671' } } } })).status, 400, 'full numbers refused');
    assert.strictEqual((await call({ scanUpdate: { staffId: 'T-3', docId, iban: 'x' } })).status, 400);
    const ok = await call({ scanUpdate: { staffId: 'T-3', docId, visaStatus: 'Done', nationality: 'Indian', docs: { eid: { onFile: true, last4: '5671' } } } });
    assert.deepStrictEqual([ok.status, ok.json.person.visaStatus, ok.json.person.docs.eid.last4, ok.json.person.scan.length], [200, 'Done', '5671', 3]);
    const get = async () => (await handle({ method: 'GET', headers: h, ip: 's' }, io, env)).json.roster.staff.find(p => p.id === 'T-3');
    let g = await get();
    assert.deepStrictEqual([g.visaStatus, g.docs.eid.onFile, mem[HR.DOC_KEY].staff.find(p => p.id === 'T-3').visaStatus], ['Done', true, 'Under Process'], 'sheet value kept underneath');
    assert.ok(!HR.checks(HR.applyScans(mem[HR.DOC_KEY])).some(c => c.id === 'T-3' && (c.area === 'Visa' || /Emirates ID/.test(c.issue))));
    await call({ roster: sheet }); // the same sheet again
    g = await get();
    assert.strictEqual(g.visaStatus, 'Done', 'a new salary sheet keeps scan changes');
    await call({ docs: 'delete', id: docId });
    g = await get();
    assert.deepStrictEqual([g.visaStatus, g.docs.eid.onFile, g.scan], ['Under Process', false, undefined], 'deleting the document undoes its changes');
  });
  await t('attendance: month salary, sick bands, leave earned, checks', () => {
    const p = { id: 'X', firstName: 'Test', lastName: 'Person', joiningDate: '2025-01-10', total: 3100, paid: { '2026-10': 3100 } };
    const d = { '2026-10-01': 'A', '2026-10-02': 'H', '2026-10-03': 'U', '2026-10-04': 'L', '2026-10-05': 'O' };
    let r = HR.monthSalary(p, '2026-10', d);
    assert.deepStrictEqual([r.dim, r.daily, r.unpaid, r.deduction, r.salary, r.worked], [31, 103.33, 2.5, 258.33, 2841.67, 26.5], '31-day month: package ÷ 30, the same basis as the pro-rata');
    r = HR.monthSalary(p, '2026-11', { '2026-11-01': 'A' });
    assert.deepStrictEqual([r.dim, r.deduction], [30, 103.33], '30-day month: package ÷ 30');
    // a joiner: days before joining ignored, base is the pro-rata, deduction capped at base
    const j = { id: 'J', joiningDate: '2026-10-21', total: 3100, paid: {} };
    const all = {}; HR.monthDays('2026-10').forEach(x => { all[x] = 'A'; });
    r = HR.monthSalary(j, '2026-10', all);
    assert.deepStrictEqual([r.onRoll, r.days.A, r.salary >= 0, r.deduction <= r.base], [11, 11, true, true]);
    // sick: 15 full, 30 half, then unpaid per service year; unpaid in probation
    const sick = {}; for (let i = 0; i < 50; i++) sick[new Date(Date.UTC(2026, 1, 1) + i * 864e5).toISOString().slice(0, 10)] = 'S';
    const b = Object.values(HR.sickBands(p, sick));
    assert.deepStrictEqual([b.filter(x => x === 'full').length, b.filter(x => x === 'half').length, b.filter(x => x === 'unpaid').length], [15, 30, 5]);
    const yr = HR.sickBands(p, { '2025-12-01': 'S', '2026-01-15': 'S' });
    assert.strictEqual(yr['2026-01-15'], 'full', 'a new service year starts the count again');
    assert.strictEqual(HR.sickBands({ joiningDate: '2026-10-01' }, { '2026-11-02': 'S' })['2026-11-02'], 'unpaid', 'probation');
    r = HR.monthSalary(p, '2026-02', Object.fromEntries(Object.entries(sick).filter(([k]) => k < '2026-03-01')));
    assert.strictEqual(r.unpaid, 6.5, 'February: 28 sick days = 15 full + 13 half pay');
    // leave earned at 5, 8 and 14 months
    // leave earned: 30 days a year from the first day (the provision's rule)
    const L = { joiningDate: '2026-01-01' };
    assert.deepStrictEqual([HR.leaveEarned(L, '2026-06-15') === HR.leaveDays(L, '2026-06-15'), HR.leaveEarned(L, '2026-09-01') === HR.leaveDays(L, '2026-09-01'), HR.leaveEarned(L, '2027-03-01') > 30], [true, true, true]);
    // checks
    const roster = { staff: [Object.assign({}, p, { basic: 1240, housing: 930, travel: 620, other: 310, visaStatus: 'Done', team: 'Motor City', docs: Object.fromEntries(HR.DOCS.map(k => [k, { onFile: true, last4: '1234' }])) })], months: ['2026-10'] };
    const ch = HR.checks(roster, { absence: { days: { X: Object.assign({ '2026-10-06': 'A', '2026-10-07': 'A' }, d) } }, absenceMonths: ['2026-10'] });
    assert.ok(ch.some(c => c.area === 'Attendance' && /sheet paid/.test(c.issue)), 'sheet vs calculated');
    assert.ok(ch.some(c => c.area === 'Attendance' && /3 days absent/.test(c.issue)), 'repeated absence');
    // Annual leave before 6 months of service is flagged (it still accrues).
    const nw = { staff: [Object.assign({}, roster.staff[0], { id: 'NW', joiningDate: '2026-09-01', paid: {} })], months: ['2026-12'] };
    const early = HR.checks(nw, { absence: { days: { NW: { '2026-12-03': 'L', '2026-12-04': 'L' } } }, absenceMonths: ['2026-12'] });
    assert.ok(early.some(c => c.area === 'Attendance' && /2 days of annual leave before 6 months/.test(c.issue)), 'leave before 6 months');
    const later = HR.checks(nw, { absence: { days: { NW: { '2027-03-03': 'L' } } }, absenceMonths: ['2027-03'] });
    assert.ok(!later.some(c => /before 6 months/.test(c.issue)), 'leave after 6 months is fine');
  });
  await t('pay fixes: joiner on the 1st is a full month, deduction is the same in Feb and Jan, sick without joining date is unpaid', () => {
    const j1 = { id: 'J1', joiningDate: '2027-02-01', total: 3000, paid: {} };
    assert.deepStrictEqual([HR.expectedPay(j1, '2027-02').amounts, HR.monthSalary(j1, '2027-02', {}).base], [[3000], 3000], 'joined on the 1st: whole month');
    const p = { id: 'P', joiningDate: '2025-01-10', total: 3000, paid: {} };
    const feb = HR.monthSalary(p, '2027-02', { '2027-02-02': 'A' }).deduction, jan = HR.monthSalary(p, '2027-01', { '2027-01-02': 'A' }).deduction;
    assert.strictEqual(feb, jan, 'one absent day costs the same in every month');
    const nojoin = { id: 'N', total: 3000, paid: {} };
    const r = HR.monthSalary(nojoin, '2026-12', { '2026-12-03': 'S' });
    assert.ok(r.salary >= 0, 'no crash, no negative salary');
  });
  await t('HR API: a deck-only role reads the roster, but cannot change pay or read documents; changes are logged', async () => {
    const T = require('../api/_lib/team.js');
    const mem = { 'team.json': { roles: { Deck: { pages: ['hrdeck'] } }, people: [{ id: 'd1', name: 'Dana', role: 'Deck', admin: false, disabled: false, pinHash: 'x', pinSetAt: 0 }] } };
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913', TEAM_SECRET: 'team-secret-for-tests' };
    await handle({ method: 'POST', headers: { 'x-hr-pin': '482913' }, body: { roster: HR.cleanRoster(HR.parseWorkbook(book())) }, ip: 'a' }, io, env);
    const h = { 'x-team-token': T.makeToken('d1', env.TEAM_SECRET, Date.now(), 0) };
    assert.strictEqual((await handle({ method: 'GET', headers: h, query: {}, ip: 'b' }, io, env)).status, 200, 'the deck can read the roster');
    assert.strictEqual((await handle({ method: 'POST', headers: h, body: { edit: { staffId: 'T-1', role: 'X' } }, ip: 'b' }, io, env)).status, 403, 'the deck cannot edit pay or role');
    assert.strictEqual((await handle({ method: 'GET', headers: h, query: { docs: '1' }, ip: 'b' }, io, env)).status, 403, 'the deck cannot read documents');
    const log = mem['hr_log.json'] || [];
    assert.ok(log.length >= 1 && log[0].what === 'roster upload' && log[0].who === 'Owner', 'the owner upload is logged');
    assert.ok(!JSON.stringify(log).includes('Dana'), 'no names in the log');
  });
  await t('documents: an undated upload never hides a dated, expired one', () => {
    const roster = { staff: [{ id: 'D1', firstName: 'Doc', lastName: 'Person', joiningDate: '2025-01-10' }] };
    const docs = [
      { id: 'a', staffId: 'D1', type: 'passport', expiry: '2026-01-01', uploadedAt: 1 },
      { id: 'b', staffId: 'D1', type: 'passport', expiry: '', uploadedAt: 2 }];
    const sum = HR.docSummary(roster, docs, '2026-12-17');
    const cell = sum.people[0].cells.passport;
    assert.strictEqual(cell.status, 'expired');
  });

  await t('attendance API: PIN, validation, save and clear', () => atDate('2026-10-15T06:00:00Z', async () => {
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const call = body => handle({ method: 'POST', headers: h, body, ip: 'a' }, io, env);
    await call({ roster: HR.cleanRoster(HR.parseWorkbook(book())) });
    assert.strictEqual((await handle({ method: 'GET', headers: {}, query: { absence: '1' }, ip: 'att-nopin' }, io, env)).status, 401);
    const bad = async (u, why) => assert.strictEqual((await call({ absence: u })).status, 400, why);
    await bad({ month: '2026-10', staffId: 'T-1', set: { '2026-10-01': 'Z' } }, 'unknown code');
    await bad({ month: '2026-10', staffId: 'NOPE', set: { '2026-10-01': 'A' } }, 'not on roster');
    await bad({ month: '2026-09', staffId: 'T-3', set: { '2026-09-01': 'A' } }, 'before joining');
    await bad({ month: '2099-01', staffId: 'T-1', set: { '2099-01-01': 'A' } }, 'too far ahead');
    await bad({ staffId: 'T-1', set: { '2026-10-01': 'A' } }, 'no month');
    await bad({ month: '2026-10', staffId: 'T-1', set: { '2026-10-31': 'A', '2026-11-01': 'A' } }, 'one month per record');
    await bad({ month: '2026-10', staffId: 'T-1', set: {}, note: { month: '2026-10', text: '784-1990-1234567-1' } }, 'number-like note');
    let r = await call({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-01': 'A', '2026-10-02': 'S' }, note: { month: '2026-10', text: 'sick note received' } } });
    assert.deepStrictEqual([r.status, r.json.month, Object.keys(r.json.days).length, r.json.note], [200, '2026-10', 2, 'sick note received']);
    await call({ absence: { month: '2026-11', staffId: 'T-1', set: { '2026-11-03': 'L' } } });
    assert.deepStrictEqual([Object.keys(mem[HR.absenceKey('2026-10')].days['T-1']), Object.keys(mem[HR.absenceKey('2026-11')].days['T-1']), mem[HR.ABSENCE_INDEX].months], [['2026-10-01', '2026-10-02'], ['2026-11-03'], ['2026-10', '2026-11']], 'one record per month');
    let g = await handle({ method: 'GET', headers: h, query: { absence: '1' }, ip: 'a' }, io, env);
    const merged = HR.mergeAbsence(g.json.months);
    assert.deepStrictEqual([Object.keys(merged.days['T-1']).length, merged.notes['T-1']['2026-10']], [3, 'sick note received']);
    await call({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-01': null, '2026-10-02': null }, note: { month: '2026-10', text: '' } } });
    g = await handle({ method: 'GET', headers: h, query: { absence: '1' }, ip: 'a' }, io, env);
    assert.deepStrictEqual([g.json.months['2026-10'].days, g.json.months['2026-11'].days['T-1']], [{}, { '2026-11-03': 'L' }], 'clearing October leaves November');
  }));
  await t('attendance API: needs a sign-in, names only, change log with who, undo, rate limit', () => atDate('2026-10-15T06:00:00Z', async () => {
    const A = require('../api/_lib/attendance');
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    await handle({ method: 'POST', headers: h, body: { roster: HR.cleanRoster(HR.parseWorkbook(book())) }, ip: 'a' }, io, env);
    const ua = { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' };
    const post = (body, ip = 'o1') => A.handleAttendance({ method: 'POST', body, ip, headers: { ...ua, ...h }, env }, io);
    // No sign-in: refused, reading and marking alike
    assert.strictEqual((await A.handleAttendance({ method: 'GET', headers: {}, env }, io)).status, 401);
    assert.strictEqual((await A.handleAttendance({ method: 'POST', headers: ua, body: { absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-05': 'A' } } }, env }, io)).status, 401);
    // GET: only the whitelisted fields, whatever the roster holds
    let g = await A.handleAttendance({ method: 'GET', headers: h, env }, io);
    assert.strictEqual(g.status, 200);
    assert.ok(g.json.staff.length > 0, 'staff listed');
    g.json.staff.forEach(p => assert.deepStrictEqual(Object.keys(p).sort(), HR.PUBLIC_STAFF.slice().sort(), 'only id, names, team, joining date'));
    assert.ok(!/total|basic|role|nation|iban|passport|eid|mol|visa|salary|pay/i.test(JSON.stringify(g.json.staff).replace(/"(id|firstName|lastName|team|joiningDate)"/g, '')), 'no pay or identity words');
    // POST, logged with who and the device, and no address
    let r = await post({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-05': 'A', '2026-10-06': 'A' } } });
    assert.deepStrictEqual([r.status, Object.keys(r.json.days).length], [200, 2]);
    const e1 = r.json.entry;
    assert.deepStrictEqual(e1.changes, [{ date: '2026-10-05', from: null, to: 'A' }, { date: '2026-10-06', from: null, to: 'A' }]);
    assert.ok(/^Owner · Safari on iPhone · [0-9a-f]{6}$/.test(e1.device), 'device label ' + e1.device);
    assert.ok(!JSON.stringify(mem[A.LOG_KEY]).includes('o1') && !JSON.stringify(mem[A.LOG_KEY]).includes('Mozilla'), 'no address or user-agent stored');
    assert.strictEqual((await post({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-05': 'Z' } } })).status, 400, 'same validation');
    // undo puts the codes back; a second change blocks undo of the first
    r = await post({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-05': 'S' } } });
    const e2 = r.json.entry;
    assert.deepStrictEqual(e2.changes, [{ date: '2026-10-05', from: 'A', to: 'S' }]);
    assert.strictEqual((await post({ undo: e1.id })).status, 409, 'changed since');
    r = await post({ undo: e2.id });
    assert.deepStrictEqual([r.status, r.json.days['2026-10-05'], r.json.entry.undoOf], [200, 'A', e2.id]);
    r = await post({ undo: e1.id });
    assert.deepStrictEqual([r.status, r.json.days], [200, {}], 'both undone');
    assert.strictEqual((await post({ undo: 'nope' })).status, 404);
    g = await A.handleAttendance({ method: 'GET', headers: h, env }, io);
    assert.deepStrictEqual([g.json.log.length, g.json.log[0].undoOf], [4, e1.id], 'newest first');
    // the PIN route uses the same code
    assert.strictEqual((await handle({ method: 'POST', headers: h, body: { absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-07': 'L' } } }, ip: 'a' }, io, env)).json.entry.changes[0].to, 'L');
    // rate limit per address
    let last;
    for (let i = 0; i < 125; i++) last = await post({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-08': i % 2 ? 'A' : null } } }, 'flood');
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await post({ absence: { month: '2026-10', staffId: 'T-1', set: { '2026-10-09': 'A' } } }, 'other')).status, 200, 'other addresses unaffected');
  }));
  await t('attendance: past months closed, sick needs a joining date, notes only signed in', () => atDate('2026-12-17T06:00:00Z', async () => {
    const A = require('../api/_lib/attendance');
    const mem = {};
    const io = { readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; }, withLock: async (n, fn) => fn() };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    await handle({ method: 'POST', headers: h, body: { roster: HR.cleanRoster(HR.parseWorkbook(book())) }, ip: 'a' }, io, env);
    const post = (body, headers = h) => A.handleAttendance({ method: 'POST', body, ip: 'v1', headers, env }, io);
    // a closed month cannot change (November is before December 2026)
    assert.strictEqual((await post({ absence: { month: '2026-11', staffId: 'T-1', set: { '2026-11-03': 'A' } } })).status, 400, 'past month refused');
    assert.strictEqual((await post({ absence: { month: '2026-12', staffId: 'T-1', set: { '2026-12-03': 'A' } } })).status, 200, 'current month open');
    // sick leave needs a joining date on the roster
    const noJoin = HR.cleanRoster(HR.parseWorkbook(book()));
    noJoin.staff[0].joiningDate = null;
    assert.ok(HR.validateAbsenceUpdate({ month: '2026-12', set: { '2026-12-04': 'S' } }, noJoin.staff[0], '2026-12-17').includes('joining date'), 'sick mark refused without a joining date');
    // Inherited names ('constructor', 'toString') must not pass as absence codes.
    assert.ok(HR.validateAbsenceUpdate({ month: '2026-12', set: { '2026-12-04': 'constructor' } }, noJoin.staff[0], '2026-12-17').includes('Unknown code'), 'inherited name refused as an absence code');
    assert.ok(HR.validateAbsenceUpdate({ month: '2026-12', set: { '2026-12-04': 'toString' } }, noJoin.staff[0], '2026-12-17').includes('Unknown code'), 'inherited name refused as an absence code');
    // notes: the open GET leaves them out; HR with the PIN sees them and the log keeps the text
    await post({ absence: { month: '2026-12', staffId: 'T-1', set: {}, note: { month: '2026-12', text: 'private note' } } });
    const open = await A.handleAttendance({ method: 'GET', headers: {}, ip: 'g1', env }, io);
    assert.ok(open.status === 401 && !JSON.stringify(open.json).includes('private note'), 'no sign-in, no notes');
    process.env.HR_PIN = '482913';
    try {
      const hr = await A.handleAttendance({ method: 'GET', headers: { 'x-hr-pin': '482913' }, ip: 'g2' }, io);
      assert.ok(JSON.stringify(hr.json).includes('private note'), 'HR with the PIN sees the note');
      assert.ok(JSON.stringify(mem[A.LOG_KEY]).includes('private note'), 'the log keeps the note text');
    } finally { delete process.env.HR_PIN; }
  }));
  await t('auto-crop geometry: corners, outline checks, card/A4 sizes, face box', () => {
    const C = require('../public/hr-crop.js');
    const q = C.orderCorners([{ x: 90, y: 10 }, { x: 10, y: 80 }, { x: 5, y: 5 }, { x: 95, y: 85 }]);
    assert.deepStrictEqual(q.map(p => [p.x, p.y]), [[5, 5], [90, 10], [95, 85], [10, 80]], 'tl, tr, br, bl');
    assert.strictEqual(C.quadArea([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }]), 50);
    const W = 1000, H = 800;
    const rect = (x, y, w, h) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
    assert.ok(C.isPlausibleQuad(rect(100, 100, 600, 400), W, H), 'a card on a table');
    assert.ok(!C.isPlausibleQuad(rect(100, 100, 100, 100), W, H), 'too small');
    assert.ok(!C.isPlausibleQuad(rect(0, 0, 1000, 800), W, H), 'the picture border itself');
    assert.ok(!C.isPlausibleQuad([{ x: 100, y: 100 }, { x: 700, y: 100 }, { x: 150, y: 150 }, { x: 100, y: 600 }], W, H), 'not convex');
    let sz = C.targetSize(rect(0, 0, 856, 560));
    assert.ok(sz.snap === 'card' && sz.w === 856 && Math.abs(sz.w / sz.h - 85.6 / 54) < 0.01, 'ID card snapped to 85.6 × 54, at its own size');
    sz = C.targetSize(rect(0, 0, 300, 190));
    assert.deepStrictEqual([sz.w, sz.snap], [300, 'card'], 'a small card is not enlarged');
    sz = C.targetSize(rect(0, 0, 1100, 1530));
    assert.deepStrictEqual([sz.snap, sz.h > sz.w, Math.round(sz.h / sz.w * 100) / 100], ['a4', true, 1.41], 'A4 portrait');
    sz = C.targetSize(rect(0, 0, 3000, 1000));
    assert.deepStrictEqual([sz.snap, sz.w, sz.h], [null, 2400, 800], 'other shapes kept, long side at most 2400');
    const b = C.faceBox({ x: 400, y: 200, w: 200, h: 220 }, 1200, 1600);
    assert.deepStrictEqual([b.w / b.h, b.w, b.x + b.w / 2], [0.8, 440, 500], '4:5 around the face');
    const edge = C.faceBox({ x: 0, y: 0, w: 300, h: 300 }, 500, 500);
    assert.ok(edge.x >= 0 && edge.y >= 0 && edge.x + edge.w <= 500 && edge.y + edge.h <= 500 && Math.abs(edge.w / edge.h - 0.8) < 0.01, 'kept inside the picture');
    const c = C.centreBox(1000, 1000);
    assert.deepStrictEqual([c.w, c.h, c.x, c.y], [800, 1000, 100, 0]);
  });

  await t('documents API: original kept with the crop, recrop, delete removes both', async () => {
    const mem = {}, files = {};
    const io = {
      readDoc: async k => (mem[k] === undefined ? null : JSON.parse(JSON.stringify(mem[k]))), writeDoc: async (k, v) => { mem[k] = v; },
      putFile: async (pathname, buf) => { files[pathname] = buf; return { pathname }; }, getFile: async d => files[d.pathname] || null, delFile: async d => { delete files[d.pathname]; },
      withLock: async (n, fn) => fn()
    };
    const env = { HR_PIN: '482913' }, h = { 'x-hr-pin': '482913' };
    const call = body => handle({ method: 'POST', headers: h, body, ip: 'crop' }, io, env);
    const get = query => handle({ method: 'GET', headers: h, query, ip: 'crop' }, io, env);
    await call({ roster: HR.cleanRoster(HR.parseWorkbook(book())) });
    const jpg = n => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, n)]).toString('base64');
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 2)]).toString('base64');
    assert.strictEqual((await call({ docs: 'upload', staffId: 'T-1', type: 'passport', fileName: 'p.jpg', data: jpg(1), original: pdf })).status, 415, 'an original must be a picture');
    assert.strictEqual(Object.keys(files).length, 0, 'nothing left behind after a refusal');
    const up = await call({ docs: 'upload', staffId: 'T-1', type: 'passport', expiry: '2030-01-01', fileName: 'p.jpg', data: jpg(1), original: jpg(9) });
    const d = up.json.doc;
    assert.deepStrictEqual([up.status, d.hasOriginal, 'pathname' in d, 'orig' in d, Object.keys(files).length], [200, true, false, false, 2], 'original stored, no storage path sent');
    const ix = await get({ docs: '1' });
    assert.ok(!JSON.stringify(ix.json).includes('hr_docs/'), 'index never shows paths');
    assert.strictEqual((await get({ docs: 'file', id: d.id })).file.buffer[5], 1, 'the crop');
    assert.strictEqual((await get({ docs: 'file', id: d.id, original: '1' })).file.buffer[5], 9, 'the original');
    const rc = await call({ docs: 'recrop', id: d.id, data: jpg(3) });
    assert.deepStrictEqual([rc.status, (await get({ docs: 'file', id: d.id })).file.buffer[5], (await get({ docs: 'file', id: d.id, original: '1' })).file.buffer[5], Object.keys(files).length], [200, 3, 9, 2], 'recrop replaces the crop, keeps the original');
    // an older document with no original: its file becomes the original on the first crop
    const old = (await call({ docs: 'upload', staffId: 'T-1', type: 'visa', expiry: '2029-01-01', fileName: 'v.jpg', data: jpg(5) })).json.doc;
    assert.strictEqual(old.hasOriginal, false);
    assert.strictEqual((await get({ docs: 'file', id: old.id, original: '1' })).status, 404);
    await call({ docs: 'recrop', id: old.id, data: jpg(6) });
    assert.deepStrictEqual([(await get({ docs: 'file', id: old.id })).file.buffer[5], (await get({ docs: 'file', id: old.id, original: '1' })).file.buffer[5]], [6, 5]);
    // photos: a new photo removes both files of the old one
    await call({ docs: 'upload', staffId: 'T-1', type: 'photo', fileName: 'a.jpg', data: jpg(7), original: jpg(8) });
    const before = Object.keys(files).length;
    await call({ docs: 'upload', staffId: 'T-1', type: 'photo', fileName: 'b.jpg', data: jpg(7), original: jpg(8) });
    assert.strictEqual(Object.keys(files).length, before, 'old photo and its original gone');
    // delete removes both files
    await call({ docs: 'delete', id: d.id });
    assert.ok(!Object.keys(files).some(k => k.includes(d.id)), 'both files deleted');
    assert.strictEqual((await call({ docs: 'recrop', id: 'nope', data: jpg(1) })).status, 404);
  });
  await t('document import: type from the file name, person from the folder', () => {
    const { typeOf, personFor } = require('./hr-docs-import.js');
    const ty = f => { const r = typeOf(f); return r.skip ? 'skip:' + r.skip : r.type + (r.label ? ':' + r.label : ''); };
    assert.deepStrictEqual(['Asha Passport Cover.jpeg', 'ASHA - E Visa.pdf', 'Asha New Residency.pdf', 'Asha EID Back.jpeg', 'ASHA LABOR CARD.jpeg', 'Asha PP Cover.pdf', 'Offer Letter Asha.pdf', 'Asha Signed Offer.pdf', 'Asha Photo.jpeg', 'Certificate of Insurance - Asha.pdf', 'Asha Police Clearance.pdf', 'ASHA MEDICAL CERTIFICATE.pdf'].map(ty),
      ['passport', 'visa', 'visa', 'eid', 'labour', 'passport', 'contract', 'contract', 'photo', 'insurance', 'other:Police clearance', 'other:Medical fitness']);
    assert.deepStrictEqual(['Asha CV.pdf', 'Asha EID Old.jpeg', 'Asha Visa Cancellation.pdf', 'ASHA MOL CANCELATION.pdf', 'ASHA MB - UNSIGNED.pdf', 'Asha Resume.pdf'].map(ty),
      ['skip:CV', 'skip:old copy', 'skip:cancellation', 'skip:cancellation', 'skip:unsigned', 'skip:CV']);
    const staff = [{ id: 'S1', firstName: 'Asha', lastName: 'Kadthala' }, { id: 'S2', firstName: 'Ravi', lastName: 'Kumar Singh' }, { id: 'S3', firstName: 'Mohammed', lastName: 'Ali' }];
    assert.strictEqual(personFor('ASHA KATDALA', staff).id, 'S1', 'a last name two letters off');
    assert.strictEqual(personFor('RAVI KUMAR', staff).id, 'S2');
    assert.strictEqual(personFor('MUHAMMED ISMAIL', staff), null, 'first names must match exactly');
    assert.strictEqual(personFor('JAM MOHAMMAD', staff), null);
  });
  // Gratuity and leave are expensed as earned: a month's provision is the value
// at its end less the value at the previous end; nothing before joining.
t('provision: full month ~ 21 days gratuity + 2.5 days leave', () => {
  const v = HR.provisionFor({ joiningDate: '2024-01-01', basic: 6000, housing: 3000, total: 12000 }, '2026-12');
  if (Math.abs(v - 1136.72) > 0.05) throw new Error('got ' + v);
});
t('provision: none before joining', () => {
  if (HR.provisionFor({ joiningDate: '2026-12-15', basic: 6000, housing: 3000, total: 12000 }, '2026-11') !== 0) throw new Error('not zero');
});
t('provision: joining month accrues', () => {
  if (!(HR.provisionFor({ joiningDate: '2026-12-15', basic: 6000, housing: 3000, total: 12000 }, '2026-12') > 0)) throw new Error('zero');
});
console.log(`\n${pass} passed${fail ? `, ${fail} FAILED` : ''}`);
  process.exit(fail ? 1 : 0);
})();
