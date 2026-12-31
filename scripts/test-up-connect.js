/* Checks for the Atlas session hand-over (api/up-connect.js -> connect() in
   api/_lib/atlas-sync.js). No network: fetch is stubbed and the store is an
   in-memory io. Run: node scripts/test-up-connect.js */
const assert = require('assert');
delete process.env.ATLAS_BIZ_ID; // exercise the default business id

process.env.HR_PIN = 'test-pin-up-connect-123456'; // the route needs the PIN or a sign-in
const teamDocs = {};
const TG = require('../api/_lib/team-guard.js');
TG.useTeamIo({ readDoc: async k => (teamDocs[k] === undefined ? null : JSON.parse(JSON.stringify(teamDocs[k]))), writeDoc: async (k, d) => { teamDocs[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() });
const AS = require('../api/_lib/atlas-sync.js');
const handler = require('../api/up-connect.js');

const DAY = 864e5;

// The bookmark reads the sign-in's end time by the same rule as claimTime.
{
  const src = require('fs').readFileSync(require('path').join(__dirname, '../public/atlas-capture.js'), 'utf8');
  const line = src.split('\n').find(l => l.trim().startsWith('function endsAt(t)'));
  assert.ok(line, 'bookmark has endsAt');
  const endsAt = new Function(line + '; return endsAt;')();
  const tok = p => 'x.' + Buffer.from(JSON.stringify(p)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.y';
  for (const p of [{ exp: 1798467157 }, { exp: 1798467157730 }, { expires_on: '2026-11-20 12:29:03.203480' }, { biz_id: 1 }]) {
    assert.strictEqual(endsAt(tok(p)), AS.claimTime(p.expires_on || p.exp), 'endsAt ' + JSON.stringify(p));
  }
  assert.strictEqual(endsAt('not a token'), null);
  assert.ok(!/(^|[^:])\/\/ /m.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'bookmark has no // comments');
}
const NOW = Date.parse('2026-12-08T10:00:00Z');
const FAKE_SIG = 'c2lnbmF0dXJl'; // signature is never verified here

// Build an unsigned JWT-shaped token with the given payload.
function jwt(payload) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.${FAKE_SIG}`;
}
const goodPayload = (over = {}) => ({ biz_id: 37055789, sub: 'session', exp: Math.floor((NOW + 30 * DAY) / 1000), ...over });

function memIo() {
  const st = { conn: null, meta: {}, writes: 0 };
  return {
    st,
    readConn: async () => st.conn,
    writeConn: async c => { st.conn = JSON.parse(JSON.stringify(c)); st.writes++; },
    readMeta: async () => st.meta,
    writeMeta: async m => { st.meta = m; }
  };
}

// Replace global fetch with a stub. `reply(url, body)` returns { status, body } or throws.
let fetchCalls = 0;
const realFetch = global.fetch;
function stubFetch(reply) {
  fetchCalls = 0;
  global.fetch = async (url, opts) => {
    fetchCalls++;
    const r = await reply(url, JSON.parse(opts.body || '{}'));
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body
    };
  };
}
const atlasAccepts = () => stubFetch(() => ({ status: 200, body: { data: { ordersV2: { results: [] } } } }));
const atlasRejects200 = () => stubFetch(() => ({ status: 200, body: { errors: [{ message: 'Not Allowed' }] } }));
const atlasHttp401 = () => stubFetch(() => ({ status: 401, body: {} }));
const atlasDown = () => stubFetch(() => { throw new Error('socket hang up'); });

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('ok  ', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
  finally { global.fetch = realFetch; }
}

// Minimal Express-like response for the route handler.
function mockRes() {
  const res = { headers: {}, code: null, body: null };
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.status = c => { res.code = c; return res; };
  res.json = b => { res.body = b; return res; };
  return res;
}

(async () => {
  await t('default business id is FoodHive\'s 37055789 when ATLAS_BIZ_ID is unset', async () => {
    assert.strictEqual(AS.EXPECTED_BIZ_ID, '37055789');
  });

  await t('a valid token for FoodHive, accepted by Atlas, is stored and the reply has no token', async () => {
    atlasAccepts();
    const io = memIo();
    const token = jwt(goodPayload());
    const r = await AS.connect(token, io, NOW);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.connected, true);
    assert.strictEqual(io.st.writes, 1, 'stored once');
    assert.strictEqual(io.st.conn.token, token, 'the token is stored privately');
    assert.strictEqual(io.st.conn.bizId, '37055789');
    assert.strictEqual(io.st.conn.connectedAt, NOW);
    assert.strictEqual(io.st.meta.atlasConnectedAt, NOW, 'meta records the connect time');
    assert.strictEqual(io.st.meta.atlasError, null, 'a previous error is cleared');
    assert.ok(!JSON.stringify(r.json).includes(token), 'the response never echoes the token');
    assert.ok(!JSON.stringify(r.json).includes(FAKE_SIG), 'nor any part of it');
    assert.ok(!('token' in r.json), 'no token field at all');
  });

  await t('the stored session is capped at 7 days even when the token lives longer', async () => {
    atlasAccepts();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload({ exp: Math.floor((NOW + 30 * DAY) / 1000) })), io, NOW);
    assert.strictEqual(r.json.useUntil, NOW + AS.CONNECT_TTL_MS, 'useUntil = connect + 7 days');
    assert.strictEqual(AS.CONNECT_TTL_MS, 7 * DAY);
    assert.strictEqual(AS.connectionState(io.st.conn, NOW + 7 * DAY - 1).connected, true, 'still usable just before 7 days');
    assert.strictEqual(AS.connectionState(io.st.conn, NOW + 7 * DAY).connected, false, 'expired at 7 days');
    assert.strictEqual(AS.connectionState(io.st.conn, NOW + 7 * DAY).expired, true);
  });

  await t('a token that expires sooner than 7 days ends the session at its own expiry', async () => {
    atlasAccepts();
    const io = memIo();
    const exp = NOW + 12 * 3600e3; // inside the one-day renewal warning
    const r = await AS.connect(jwt(goodPayload({ exp: Math.floor(exp / 1000) })), io, NOW);
    assert.strictEqual(r.json.useUntil, Math.floor(exp / 1000) * 1000);
    assert.strictEqual(r.json.expiresSoon, true, 'within a day of the end it warns to reconnect');
    const far = await AS.connect(jwt(goodPayload({ exp: Math.floor((NOW + 5 * DAY) / 1000) })), memIo(), NOW);
    assert.strictEqual(far.json.expiresSoon, false, 'no warning while more than a day is left');
  });

  await t('a token whose expiry has already passed is refused without asking Atlas', async () => {
    atlasAccepts();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload({ exp: Math.floor((NOW - 60e3) / 1000) })), io, NOW);
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /already expired/);
    assert.strictEqual(fetchCalls, 0);
    assert.strictEqual(io.st.writes, 0);
  });

  await t('a missing token is refused (undefined, null, empty string)', async () => {
    for (const v of [undefined, null, '']) {
      atlasAccepts();
      const io = memIo();
      const r = await AS.connect(v, io, NOW);
      assert.strictEqual(r.status, 400, `input ${JSON.stringify(v)}`);
      assert.strictEqual(r.json.ok, false);
      assert.strictEqual(fetchCalls, 0, 'Atlas is not called');
      assert.strictEqual(io.st.writes, 0);
    }
  });

  await t('malformed tokens are refused: wrong part count, bad payload, not a string, too long', async () => {
    const bad = [
      'abc', 'a.b', 'a.b.c.d', 'x'.repeat(40),
      'aaa.!!!.ccc',                                   // payload is not base64 JSON
      Buffer.from('not json').toString('base64') + '.' + Buffer.from('\u0000').toString('base64') + '.sig',
      12345,
      { token: 'x' },
      jwt(goodPayload()) + 'x'.repeat(10000)            // over 10,000 characters
    ];
    for (const v of bad) {
      atlasAccepts();
      const io = memIo();
      const r = await AS.connect(v, io, NOW);
      assert.strictEqual(r.status, 400, `input ${String(v).slice(0, 30)}`);
      assert.strictEqual(fetchCalls, 0, 'Atlas is not called for a malformed token');
      assert.strictEqual(io.st.writes, 0);
    }
  });

  await t('a token for another business is refused with 403 and never stored', async () => {
    atlasAccepts();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload({ biz_id: 999 })), io, NOW);
    assert.strictEqual(r.status, 403);
    assert.match(r.json.error, /another business \(999\)/);
    assert.strictEqual(fetchCalls, 0);
    assert.strictEqual(io.st.writes, 0);
  });

  await t('app_biz_id is accepted in place of biz_id when it is FoodHive\'s', async () => {
    atlasAccepts();
    const io = memIo();
    const payload = goodPayload(); delete payload.biz_id;
    const r = await AS.connect(jwt({ ...payload, app_biz_id: 37055789 }), io, NOW);
    assert.strictEqual(r.status, 200);
    const other = await AS.connect(jwt({ ...payload, app_biz_id: 1 }), memIo(), NOW);
    assert.strictEqual(other.status, 403);
  });

  await t('Atlas rejecting the token with HTTP 200 "Not Allowed" is refused and nothing is stored', async () => {
    atlasRejects200();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload()), io, NOW);
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /Not Allowed/);
    assert.strictEqual(fetchCalls, 1, 'an auth rejection is not retried');
    assert.strictEqual(io.st.writes, 0, 'no connection stored');
  });

  await t('Atlas answering HTTP 401 is refused, not retried, nothing stored', async () => {
    atlasHttp401();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload()), io, NOW);
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /rejected the session \(401\)/);
    assert.strictEqual(fetchCalls, 1);
    assert.strictEqual(io.st.writes, 0);
  });

  await t('Atlas unreachable (network error) is retried, then refused without storing', async () => {
    atlasDown();
    const io = memIo();
    const r = await AS.connect(jwt(goodPayload()), io, NOW);
    assert.strictEqual(r.status, 400);
    assert.match(r.json.error, /socket hang up/);
    assert.strictEqual(fetchCalls, 2, 'two attempts in the connect check');
    assert.strictEqual(io.st.writes, 0);
  });

  await t('connectionState: no stored token means not connected, with the bookmark hint', async () => {
    assert.strictEqual(AS.connectionState(null, NOW).connected, false);
    assert.match(AS.connectionState({}, NOW).reason, /Click the Atlas bookmark/);
  });

  // Route handler: only paths that never reach the real store.
  await t('the route answers 405 with Allow: POST for other methods', async () => {
    const res = mockRes();
    await handler({ method: 'GET', headers: {} }, res);
    assert.strictEqual(res.code, 405);
    assert.strictEqual(res.headers['allow'], 'POST');
    assert.strictEqual(res.body.ok, false);
    assert.match(res.headers['cache-control'], /no-store/);
  });

  await t('the route answers 400 when the body is not JSON', async () => {
    const res = mockRes();
    await handler({ method: 'POST', headers: { 'x-hr-pin': process.env.HR_PIN }, body: '{not json' }, res);
    assert.strictEqual(res.code, 400);
    assert.match(res.body.error, /not valid JSON/);
  });

  await t('the route refuses a POST with no token before touching the store', async () => {
    atlasAccepts();
    const res = mockRes();
    await handler({ method: 'POST', headers: { 'x-hr-pin': process.env.HR_PIN }, body: { token: '' } }, res);
    assert.strictEqual(res.code, 400);
    assert.strictEqual(res.body.ok, false);
    assert.strictEqual(fetchCalls, 0);
  });

  await t('a one-off "Token Expired" keeps the session when a recheck still works', async () => {
    let n = 0;
    stubFetch((url, body) => { n++; return n === 1 ? { status: 200, body: { errors: [{ message: 'Token Expired' }] } } : { status: 200, body: { data: { brands: { count: 79 } } } }; });
    assert.strictEqual(await AS.sessionStillValid('t', 0), true);
  });

  await t('a session Atlas refuses on every recheck is dead', async () => {
    atlasRejects200();
    assert.strictEqual(await AS.sessionStillValid('t', 0), false);
    assert.strictEqual(fetchCalls, 3);
  });

  await t('a network failure on recheck is not proof the session is dead', async () => {
    atlasDown();
    assert.strictEqual(await AS.sessionStillValid('t', 0), true);
  });

  await t('syncAtlas keeps the connection after a one-off refusal and says so', async () => {
    let n = 0;
    stubFetch((url, body) => { n++; return /brands\(limit:1\)/.test(body.query) ? { status: 200, body: { data: { brands: { count: 79 } } } } : { status: 200, body: { errors: [{ message: 'Token Expired' }] } }; });
    const st = { conn: { token: 'a.b.c', connectedAt: Date.now() - 3600e3, expiresAt: Date.now() + 86400e3 }, meta: {}, writes: 0 };
    const io = { readConn: async () => st.conn, writeConn: async c => { st.conn = c; st.writes++; }, readMeta: async () => st.meta, writeMeta: async m => { st.meta = m; } };
    const r = await AS.syncAtlas(io, { recheckWaitMs: 0 });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.needsConnect, false);
    assert.ok(st.conn && st.conn.token, 'session kept');
    assert.match(st.meta.atlasError, /session still works/);
  });

  await t('a dying sync never clears a session connected during its recheck', async () => {
    atlasRejects200();
    const st = { conn: { token: 'old.b.c', connectedAt: Date.now() - 3600e3, expiresAt: Date.now() + 86400e3 }, meta: { atlasError: null } };
    let reads = 0;
    const io = { readConn: async () => (++reads === 1 ? st.conn : { ...st.conn, token: 'new.b.c' }), writeConn: async c => { st.conn = c; }, readMeta: async () => st.meta, writeMeta: async m => { st.meta = m; } };
    const r = await AS.syncAtlas(io, { recheckWaitMs: 0 });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.needsConnect, false);
    assert.ok(st.conn, 'new session not cleared');
    assert.strictEqual(st.meta.atlasError, null, 'new session keeps clean meta');
  });

  await t('Atlas window: a long gap is read 7 days a run and moves forward (Vercel 60 s)', async () => {
    const now = Date.parse('2026-12-28T08:00:00Z');
    const w = AS.syncWindow({ atlasSyncTo: '2026-12-01' }, now, undefined, undefined, 7);
    assert.deepStrictEqual([w.from, w.to, w.partial], ['2026-11-29', '2026-12-05', true]);
    const w2 = AS.syncWindow({ atlasSyncTo: w.to }, now, undefined, undefined, 7);
    assert.strictEqual(w2.from, '2026-12-03');
    const near = AS.syncWindow({ atlasSyncTo: '2026-12-27' }, now, undefined, undefined, 7);
    assert.deepStrictEqual([near.from, near.to, near.partial], ['2026-12-25', '2026-12-28', false]);
    assert.strictEqual(AS.syncWindow({ atlasSyncTo: '2026-12-01' }, now, undefined, undefined, Infinity).to, '2026-12-28'); // no limit off Vercel
  });

  console.log(`test-up-connect: ${pass} passed${fail ? `, ${fail} failed` : ''}`);
  process.exit(fail ? 1 : 0);
})();
