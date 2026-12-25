// Checks for the audit fixes: body size cap, plain server errors, button types.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { readJsonBody, MAX_BYTES } = require('../api/_lib/body.js');
const { serverError } = require('../api/_lib/errors.js');

async function* stream(chunks) { for (const c of chunks) yield c; }
(async () => {
  let n = 0;
  const t = async (name, fn) => { await fn(); n++; console.log('ok   ' + name); };

  await t('a normal JSON body is read', async () => {
    const body = await readJsonBody(stream([Buffer.from('{"a":'), Buffer.from('1}')]));
    assert.deepStrictEqual(body, { a: 1 });
  });
  await t('an empty body reads as an empty object', async () => {
    assert.deepStrictEqual(await readJsonBody(stream([])), {});
  });
  await t('a body over 4 MB is refused with 413', async () => {
    const big = Buffer.alloc(MAX_BYTES + 1, 0x20);
    await assert.rejects(readJsonBody(stream([big])), e => e.status === 413);
  });
  await t('a body exactly at the cap is accepted', async () => {
    const ok = Buffer.concat([Buffer.from('{"a":"'), Buffer.alloc(MAX_BYTES - 8, 0x61), Buffer.from('"}')]);
    assert.strictEqual(ok.length, MAX_BYTES);
    assert.strictEqual((await readJsonBody(stream([ok]))).a.length, MAX_BYTES - 8);
  });
  await t('a server error returns a plain message, never the exception text', () => {
    const origErr = console.error; console.error = () => {};
    try {
      const msg = serverError(new Error('relation "orders" does not exist (SQLSTATE 42P01)'), 'test');
      assert.ok(!/SQLSTATE|relation|orders/.test(msg), 'leaked: ' + msg);
    } finally { console.error = origErr; }
  });
  await t('every button in the page has an explicit type', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const bare = (html.match(/<button\b[^>]*>/g) || []).filter(b => !/\btype=/.test(b));
    assert.strictEqual(bare.length, 0, bare.length + ' buttons without a type');
  });
  // Two server instances share one lockout store: a fresh instance must still see the lock.
  const TG = require('../api/_lib/team-guard.js');
  const shared = {}; const store = { readDoc: async k => (shared[k] === undefined ? null : JSON.parse(JSON.stringify(shared[k]))), writeDoc: async (k, d) => { shared[k] = JSON.parse(JSON.stringify(d)); }, withLock: async (_n, fn) => fn() };
  const env = { HR_PIN: 'owner-passphrase-123', TEAM_SECRET: 'team-secret-for-tests-only' };
  const freshInstance = () => { for (const m of ['team-guard', 'team', 'pin']) delete require.cache[require.resolve('../api/_lib/' + m + '.js')]; const g = require('../api/_lib/team-guard.js'); g.useTeamIo(store); return g; };
  await t('wrong PINs locked across instances: a new instance refuses even the right PIN', async () => {
    let g = freshInstance();
    for (let i = 0; i < 5; i++) {
      const r = await g.checkAccess({ 'x-hr-pin': 'wrong-pin-attempt' }, '198.51.100.9', undefined, env);
      assert.strictEqual(r.refusal.status, 401);
    }
    const sixth = await g.checkAccess({ 'x-hr-pin': 'wrong-pin-attempt' }, '198.51.100.9', undefined, env);
    assert.strictEqual(sixth.refusal.status, 429, 'locked after five');
    g = freshInstance(); // a second instance, with no memory of the failures
    const right = await g.checkAccess({ 'x-hr-pin': env.HR_PIN }, '198.51.100.9', undefined, env);
    assert.strictEqual(right.refusal.status, 429, 'the lock is shared, so the right PIN is refused too');
    const other = await g.checkAccess({ 'x-hr-pin': env.HR_PIN }, '203.0.113.50', undefined, env);
    assert.strictEqual(other.refusal, null, 'other addresses are not locked');
  });
  await t('a person-name lock is shared and ends after 15 minutes', async () => {
    const g = freshInstance();
    for (let i = 0; i < 5; i++) await g.noteFail('name:sam', 1000);
    assert.ok(await g.lockedUntil('name:sam', 2000) > 0, 'locked');
    assert.strictEqual(await g.lockedUntil('name:sam', 1000 + 16 * 60 * 1000), 0, 'released after 15 minutes');
  });

  await t('Sync Now needs a sign-in (RBAC, 19 Dec 2026), but no extra PIN for the full re-sync', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'api', 'refresh.js'), 'utf8');
    assert.ok(src.includes('guardRead('), 'Sync Now checks the sign-in');
    assert.ok(!src.includes('guardPages('), 'the full=1 re-sync has no PIN check');
  });
  await t('/api/status and the local server cap cachedCount at 100000', async () => {
    assert.ok(/cachedCount = Math\.min\(\(await readOrders\(\)\)\.length, 100000\)/.test(fs.readFileSync(path.join(__dirname, '..', 'api', 'status.js'), 'utf8')), 'api/status.js caps it');
    assert.ok(/cachedCount: Math\.min\(STORE\.ordersArray\.length, 100000\)/.test(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8')), 'server.js caps it');
  });
  await t('text Postgres jsonb refuses is cleaned before a save (NUL, half an emoji)', () => {
    const { pgJson } = require('../api/_lib/store.js');
    assert.deepStrictEqual(JSON.parse(pgJson([{ reason: 'Late\u0000', item: 'Pizza \ud83d', ok: 'Fries 🍟' }])), [{ reason: 'Late', item: 'Pizza \ufffd', ok: 'Fries 🍟' }]);
  });
  await t('ops-report times are stored as epoch ms, and a text time stored earlier is converted', () => {
    for (const f of ['api/_lib/grubcenter.js', 'server.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      assert.ok(/if \(typeof o\[k\] === 'string'\) o\[k\] = N\.toDate\(o\[k\]\);/.test(src) && /o\[k\] = N\.toDate\(op\[from\]\)/.test(src), f);
      assert.ok(!/o\.acceptedAt = op\.acceptedAt/.test(src), f + ' copies a raw time');
    }
    assert.strictEqual(typeof require('../public/normalize.js').toDate('2026-12-24 13:05:00'), 'number');
  });
  console.log(`\n${n} passed`);
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
