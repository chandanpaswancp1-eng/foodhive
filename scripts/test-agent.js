#!/usr/bin/env node
/* The dashboard assistant (api/agent.js, api/_lib/agent.js): tools per role,
 * request checks, limits, and the endpoint against a stubbed Claude.
 * Offline. Run: node scripts/test-agent.js */
const assert = require('assert');
process.env.HR_PIN = 'owner-passphrase-123';
process.env.TEAM_SECRET = 'team-secret-for-tests-only';
const T = require('../api/_lib/team.js');
const TG = require('../api/_lib/team-guard.js');
const A = require('../api/_lib/agent.js');
const handler = require('../api/agent.js');

const team = {
  roles: { Viewer: { perms: { sales: 'view' } }, HR: { perms: { hr: 'view' } }, Fin: { perms: { acctsales: 'view', sources: 'view' } } },
  people: [{ id: 'vw', name: 'Vee', role: 'Viewer', pinSetAt: 0 }, { id: 'hr', name: 'Har', role: 'HR', pinSetAt: 0 }, { id: 'fn', name: 'Fin', role: 'Fin', pinSetAt: 0 }],
};
TG.useTeamIo({ readDoc: async k => (k === 'team.json' ? team : null), writeDoc: async () => {}, withLock: async (_n, fn) => fn() });
const tok = id => ({ 'x-team-token': T.makeToken(id, process.env.TEAM_SECRET) });
const accessOf = async id => (await TG.checkAccess(tok(id), '1.1.1.1')).access;

const docs = {};
const store = { readDoc: async k => docs[k] || null, writeDoc: async (k, v) => { docs[k] = v; }, withLock: async (_n, fn) => fn() };
let sent = [], replies = [], fail = null;
const client = { beta: { messages: { create: async p => { sent.push(p); if (fail) throw fail; return replies.shift(); } } } };
const reset = () => { handler._setDeps({ client: () => client, store: () => store }); sent = []; replies = []; fail = null; for (const k of Object.keys(docs)) delete docs[k]; };
const call = async (headers, body, method = 'POST') => {
  const out = { status: 0, json: null };
  const res = { setHeader() {}, status(c) { out.status = c; return this; }, json(j) { out.json = j; return this; } };
  await handler({ method, headers, body, socket: {} }, res);
  return out;
};
const ask = text => ({ messages: [{ role: 'user', content: text }] });

(async () => {
  let n = 0;
  const t = async (name, fn) => { await fn(); n++; console.log('ok   ' + name); };

  await t('a Viewer gets only the open pages and no staff or data-sources tool', async () => {
    const a = await accessOf('vw');
    const pages = A.pagesFor(a), names = A.toolsFor(a).map(x => x.name);
    assert.ok(pages.includes('sales') && pages.includes('cancel'));
    for (const p of ['acctsales', 'ebitda', 'hr', 'payables', 'sources']) assert.ok(!pages.includes(p), p);
    assert.ok(!names.includes('staff') && !names.includes('data_sources'));
    assert.deepStrictEqual(A.toolsFor(a).find(x => x.name === 'read_page').input_schema.properties.page.enum, pages);
  });
  await t('an HR role gets the staff tool; a finance role gets its page and data sources, not HR', async () => {
    assert.ok(A.toolsFor(await accessOf('hr')).some(x => x.name === 'staff'));
    const f = await accessOf('fn');
    assert.ok(A.pagesFor(f).includes('acctsales') && !A.pagesFor(f).includes('hr') && !A.pagesFor(f).includes('ebitda'));
    assert.ok(A.toolsFor(f).some(x => x.name === 'data_sources') && !A.toolsFor(f).some(x => x.name === 'staff'));
  });
  await t('the owner gets every page; Team & Access is never one', async () => {
    const a = (await TG.checkAccess({ 'x-hr-pin': process.env.HR_PIN }, '1.1.1.1')).access;
    assert.deepStrictEqual(A.pagesFor(a).sort(), Object.keys(A.PAGE_NAMES).sort());
    assert.ok(!A.pagesFor(a).includes('team'));
    for (const p of T.ALL_PAGES) assert.ok(A.PAGE_NAMES[p], 'no name for page ' + p);
  });
  await t('no tool changes stored data', () => {
    const names = A.toolsFor({ superadmin: true }).map(x => x.name).sort();
    assert.deepStrictEqual(names, ['data_sources', 'definition', 'download', 'open_page', 'query_orders', 'read_page', 'staff', 'sync_now']);
  });
  await t('request checks', () => {
    assert.strictEqual(A.validate(ask('hi')), null);
    assert.ok(A.validate({}));
    assert.ok(A.validate({ messages: [{ role: 'assistant', content: 'x' }] }));
    assert.ok(A.validate({ messages: [{ role: 'user', content: 'a' }, { role: 'system', content: 'b' }] }));
    assert.ok(A.validate({ messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }));
    assert.ok(A.validate(ask('x'.repeat(700 * 1024))));
    assert.ok(A.validate({ messages: Array.from({ length: 81 }, () => ({ role: 'user', content: 'a' })) }));
  });
  await t('limits: 30 in 10 minutes, 200 a day, tool rounds not counted', () => {
    const m = new Map();
    for (let i = 0; i < 30; i++) assert.ok(A.allowWindow(m, 'a', 1000 + i));
    assert.ok(!A.allowWindow(m, 'a', 2000));
    assert.ok(A.allowWindow(m, 'b', 2000));
    assert.ok(A.allowWindow(m, 'a', 1000 + 10 * 60 * 1000 + 1));
    assert.deepStrictEqual(A.countDay(null, 'a'), { counts: { a: 1 } });
    assert.strictEqual(A.countDay({ counts: { a: 200 } }, 'a'), null);
    assert.ok(A.isQuestion(ask('hi')));
    assert.ok(!A.isQuestion({ messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x' }] }] }));
  });

  await t('no sign-in -> 401; a GET -> 405; no key -> 503, Claude not called', async () => {
    reset();
    delete process.env.ANTHROPIC_API_KEY;
    assert.strictEqual((await call({}, ask('hi'))).status, 401);
    assert.strictEqual((await call(tok('vw'), undefined, 'GET')).status, 405);
    assert.strictEqual((await call(tok('vw'), ask('hi'))).status, 503);
    assert.strictEqual(sent.length, 0);
  });
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  await t('two tool rounds: the role\'s tools go to Claude, the question is counted once', async () => {
    reset();
    replies = [
      { content: [{ type: 'tool_use', id: 't1', name: 'query_orders', input: { from: '2026-12-01', to: '2026-12-31', group_by: 'channel' } }], stop_reason: 'tool_use' },
      { content: [{ type: 'text', text: 'Talabat sold most.' }], stop_reason: 'end_turn' },
    ];
    const q = ask('December by channel');
    const r1 = await call(tok('vw'), q);
    assert.strictEqual(r1.status, 200); assert.strictEqual(r1.json.stop_reason, 'tool_use');
    q.messages.push({ role: 'assistant', content: r1.json.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}' }] });
    const r2 = await call(tok('vw'), q);
    assert.strictEqual(r2.json.content[0].text, 'Talabat sold most.');
    assert.strictEqual(sent[0].model, 'claude-opus-5-6');
    assert.ok(!sent[0].tools.some(x => x.name === 'staff'));
    assert.strictEqual(sent[1].messages.length, 3);
    assert.strictEqual(sent[0].system[0].text, A.SYSTEM);
    assert.deepStrictEqual(Object.values(docs)[0], { counts: { vw: 1 } });
  });
  await t('the instructions carry no date or name, so they stay cached', () => {
    assert.ok(!/20\d\d-\d\d-\d\d/.test(A.SYSTEM));
    assert.strictEqual(JSON.stringify(A.toolsFor({ superadmin: true })), JSON.stringify(A.toolsFor({ superadmin: true })));
  });
  await t('the daily limit answers 429 before Claude is called', async () => {
    reset();
    const day = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);
    docs[`agent_usage_${day}.json`] = { counts: { vw: 200 } };
    assert.strictEqual((await call(tok('vw'), ask('hi'))).status, 429);
    assert.strictEqual(sent.length, 0);
  });
  await t('an error from the AI service is cleaned before it reaches the browser', async () => {
    reset();
    fail = Object.assign(new Error('401 from https://api.anthropic.com/v1/messages request 0123456789abcdef0123'), { status: 401 });
    const r = await call(tok('vw'), ask('hi'));
    assert.strictEqual(r.status, 502);
    assert.ok(!/https?:|anthropic\.com|0123456789abcdef/.test(r.json.error), r.json.error);
  });
  await t('a bad body -> 400', async () => {
    reset();
    assert.strictEqual((await call(tok('vw'), { messages: [] })).status, 400);
  });
  console.log(`\n${n} passed`);
})().catch(e => { console.error(e); process.exit(1); });
