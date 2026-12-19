/* Checks for the nightly job (api/sync-cron.js): who may run it, what it
   calls, and that one failing step is reported without hiding the others.
   Every step is stubbed, so there is no network and no storage.
   Run: node scripts/test-sync-cron.js */
const assert = require('assert');

// The handler destructures its steps when it loads, so the stubs go onto the
// module objects first and the handler is required after that.
const G = require('../api/_lib/grubcenter.js');
const Z = require('../api/_lib/zoho.js');
const AS = require('../api/_lib/atlas-sync.js');
const UW = require('../api/_lib/up-webhooks.js');
const MS = require('../api/_lib/mail-sync.js');

const CRON_SECRET = 'test-cron-secret-not-real';
const NOW = Date.parse('2026-12-08T10:00:00Z'); // 14:00 Dubai, 8 Dec

let log = [];
let behave = {};
function reset() {
  log = [];
  behave = {
    orders: async () => ({ ok: true, count: 3 }),
    lineItems: async () => ({ ok: true, day: '2026-12-07' }),
    zoho: async () => ({ ok: true, bills: 2 }),
    atlas: async () => ({ ok: true, orders: 5 }),
    retry: async () => ({ skipped: true }),
    fold: async () => ({ ok: true, folded: 0 }),
    mail: async () => ({ ok: true, rows: 4 })
  };
}
const step = name => async (...args) => { log.push([name, ...args]); return behave[name](...args); };

G.syncOnce = (from, to) => step('orders')(from, to);
G.syncLineItems = opts => step('lineItems')(opts);
Z.syncOnce = () => step('zoho')();
AS.syncAtlasOnce = (io, opts) => step('atlas')(io && typeof io === 'object' ? 'io' : io, opts);
UW.retryFailed = io => step('retry')(io ? 'io' : io);
UW.foldOnce = io => step('fold')(io ? 'io' : io);
MS.mailSyncForRefresh = o => step('mail')(o && o.io && typeof o.source === 'function' && typeof o.configured === 'function' ? 'io' : o);

const handler = require('../api/sync-cron.js');

function mockRes() {
  const res = { code: null, body: null };
  res.status = c => { res.code = c; return res; };
  res.json = b => { res.body = b; return res; };
  return res;
}
const names = () => log.map(l => l[0]);

// Run the handler at a fixed clock so the date windows are checkable.
async function run(headers = {}) {
  const realNow = Date.now;
  Date.now = () => NOW;
  const res = mockRes();
  try { await handler({ method: 'POST', headers }, res); }
  finally { Date.now = realNow; }
  return res;
}

let pass = 0, fail = 0;
async function t(name, fn) {
  reset();
  const savedSecret = process.env.CRON_SECRET;
  try { await fn(); pass++; console.log('ok  ', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
  finally {
    if (savedSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = savedSecret;
  }
}

(async () => {
  await t('with CRON_SECRET set, a request with no Authorization header is refused and no step runs', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({});
    assert.strictEqual(res.code, 401);
    assert.deepStrictEqual(res.body, { error: 'Unauthorized' });
    assert.deepStrictEqual(log, [], 'no sync step was called');
  });

  await t('a wrong bearer secret is refused', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({ authorization: 'Bearer wrong' });
    assert.strictEqual(res.code, 401);
    assert.deepStrictEqual(log, []);
  });

  await t('the secret without the "Bearer " prefix is refused', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({ authorization: CRON_SECRET });
    assert.strictEqual(res.code, 401);
    assert.deepStrictEqual(log, []);
  });

  await t('the right bearer secret runs the job', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.ok(names().includes('orders') && names().includes('zoho') && names().includes('atlas'));
  });

  await t('with CRON_SECRET unset the job is refused (503) and no step runs', async () => {
    delete process.env.CRON_SECRET;
    const res = await run({});
    assert.strictEqual(res.code, 503);
    assert.strictEqual(names().length, 0);
  });

  await t('the seven-day order window, yesterday\'s line items and the 6-day Atlas window use Dubai dates', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    const orders = log.find(l => l[0] === 'orders');
    assert.deepStrictEqual([orders[1], orders[2]], ['2026-12-01', '2026-12-08'], '7 days back to today');
    const li = log.find(l => l[0] === 'lineItems');
    assert.deepStrictEqual(li[1], { day: '2026-12-07' }, 'line items for yesterday only');
    const atlas = log.find(l => l[0] === 'atlas');
    assert.strictEqual(atlas[2].from, '2026-12-02', 'Atlas window starts 6 days back');
  });

  await t('orders, line items, Zoho and the start of the Atlas chain all start before any of them finishes', async () => {
    // The Atlas leg is retry -> fold -> sync in series, so only its first
    // step (retry) takes part in the barrier.
    process.env.CRON_SECRET = CRON_SECRET;
    const legs = ['orders', 'lineItems', 'zoho', 'retry', 'mail'];
    let entered = 0, release;
    const gate = new Promise(r => { release = r; });
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('steps ran one after another')), 1500));
    const barrier = async () => { entered++; if (entered === legs.length) release(); await Promise.race([gate, timeout]); return { ok: true }; };
    for (const n of legs) behave[n] = barrier;
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200, JSON.stringify(res.body));
    assert.strictEqual(entered, legs.length);
  });

  await t('a failing line-items step is reported in lineItems and the other steps still answer', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.lineItems = async () => { throw new Error('GrubCENTER timed out'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.lineItems, { ok: false, error: 'GrubCENTER timed out' });
    assert.strictEqual(res.body.zoho.ok, true);
    assert.strictEqual(res.body.ok, true, 'orders result is spread into the reply');
    assert.strictEqual(res.body.count, 3);
  });

  await t('the mailbox report is read nightly with the store and Gmail, and its result is in the reply', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(log.find(l => l[0] === 'mail'), ['mail', 'io']);
    assert.deepStrictEqual(res.body.mail, { ok: true, rows: 4 });
  });

  await t('a failing mailbox read is reported as mail {ok:false} and the other steps still answer', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.mail = async () => { throw new Error('Gmail 401'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.mail, { ok: false, error: 'Gmail 401' });
    assert.strictEqual(res.body.zoho.ok, true);
    assert.strictEqual(res.body.atlas.ok, true);
  });

  await t('a failing Zoho step is reported as zoho.error and Atlas still runs', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.zoho = async () => { throw new Error('Zoho 500'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.zoho, { error: 'Zoho 500' });
    assert.strictEqual(res.body.atlas.ok, true);
    assert.strictEqual(res.body.lineItems.ok, true);
  });

  await t('a failing Atlas sync is reported as atlas {ok:false}, with the webhook retry and fold results kept', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.atlas = async () => { throw new Error('Atlas session expired'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.strictEqual(res.body.atlas.ok, false);
    assert.strictEqual(res.body.atlas.error, 'Atlas session expired');
    assert.deepStrictEqual(res.body.atlas.fold, { ok: true, folded: 0 });
    assert.strictEqual(res.body.zoho.ok, true);
  });

  await t('a failing UrbanPiper retry is reported as webhookRetry.error and Atlas still syncs', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.retry = async () => { throw new Error('UrbanPiper 503'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 200);
    assert.deepStrictEqual(res.body.atlas.webhookRetry, { error: 'UrbanPiper 503' });
    assert.strictEqual(res.body.atlas.ok, true);
  });

  await t('a failing order sync makes the reply 500, but the other steps were still started', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.orders = async () => { throw new Error('orders boom'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 500);
    assert.deepStrictEqual(res.body, { error: 'The server could not finish this. Try again; the details are in the server log.' }); // the raw error goes to the log, not the reply
    // The reply does not wait for the Atlas chain (retry -> fold -> sync), so
    // only its first call is checked here.
    assert.ok(names().includes('lineItems') && names().includes('zoho') && names().includes('retry'), 'the other steps were started');
  });

  await t('a failing webhook fold is not caught inside the Atlas step: reply 500 and the Atlas sync is skipped (current behaviour; not fixed here)', async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    behave.fold = async () => { throw new Error('fold failed'); };
    const res = await run({ authorization: `Bearer ${CRON_SECRET}` });
    assert.strictEqual(res.code, 500);
    assert.deepStrictEqual(res.body, { error: 'The server could not finish this. Try again; the details are in the server log.' }); // the raw error goes to the log, not the reply
    assert.ok(!names().includes('atlas'), 'syncAtlasOnce is not reached after a fold failure');
  });

  console.log(`test-sync-cron: ${pass} passed${fail ? `, ${fail} failed` : ''}`);
  process.exit(fail ? 1 : 0);
})();
