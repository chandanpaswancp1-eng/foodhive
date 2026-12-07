// GrubCENTER calls answer inside Vercel's limits (8 Dec 2026: /api/live was
// killed at 30 s and /api/sync-line-items at 60 s while GrubCENTER was slow).
// No network: fetch is stubbed. Run: node scripts/test-grubcenter-timeouts.js
const assert = require('assert');
const G = require('../api/_lib/grubcenter.js');
const S = require('../public/sources.js');

let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '-', e.message); } }

(async () => {
  await t('withDeadline resolves a fast promise', async () => assert.strictEqual(await G.withDeadline(Promise.resolve(7), 100, 'x'), 7));
  await t('withDeadline rejects a slow one with code DEADLINE', async () => {
    const t0 = Date.now();
    await assert.rejects(G.withDeadline(new Promise(r => setTimeout(r, 2000)), 100, 'slow call'), e => e.code === 'DEADLINE' && /slow call took over/.test(e.message));
    assert.ok(Date.now() - t0 < 500);
  });
  await t('a hung GrubCENTER request is aborted at the per-request timeout', async () => {
    const real = global.fetch;
    global.fetch = (url, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason || new Error('aborted'))));
    const t0 = Date.now();
    try {
      await assert.rejects(G.fetchOnePage('https://example.invalid', 'orders', '1', {}, { idToken: 't' }, { attempts: 1, retries: 2, timeoutMs: 150 }), /network error/);
    } finally { global.fetch = real; }
    assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  });
  await t('worst case of the live settings fits under its deadline and 30 s', async () => {
    const p = G.LIMITS.livePage;
    const worst = p.attempts * (p.retries * p.timeoutMs + 1500 * (p.retries - 1));
    assert.ok(worst <= G.LIMITS.liveMs + 1000 && G.LIMITS.liveMs < 30_000 - 5_000, `${worst} / ${G.LIMITS.liveMs}`);
    assert.ok(G.LIMITS.lineItemsMs <= 50_000, 'line items leave 10 s of the 60 s to save');
  });
  await t('Data Sources note: last day synced, failure, quiet', async () => {
    const n = Date.parse('2026-12-07T16:00:00Z'); // 20:00 Dubai, open
    assert.match(S.lineItemsNote({ lastSync: n - 600e3, lastAttempt: n - 600e3, lastDay: '2026-12-07' }, n), /2026-12-07 synced/);
    assert.match(S.lineItemsNote({ lastSync: n - 3600e3, lastAttempt: n - 60e3, lastError: 'took over 40 s' }, n), /last run failed/);
    assert.match(S.lineItemsNote({ lastSync: n - 3 * 3600e3, lastAttempt: n - 3 * 3600e3, lastDay: '2026-12-07' }, n), /none synced since/);
    const night = Date.parse('2026-12-07T01:00:00Z'); // 05:00 Dubai, closed
    assert.match(S.lineItemsNote({ lastSync: night - 3 * 3600e3, lastAttempt: night - 3 * 3600e3, lastDay: '2026-12-06' }, night), /synced/);
    assert.strictEqual(S.lineItemsNote(null), null);
  });
  await t('yesterday counts as pulled whole only from 02:00 Dubai', async () => {
    const at = h => Date.parse(`2026-12-07T${String(h).padStart(2, '0')}:00:00Z`) - 4 * 3600e3; // Dubai hour h on 7 Dec
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(0) + 10 * 60e3), false, '00:10: still open');
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(1) + 59 * 60e3), false, '01:59');
    assert.strictEqual(G.closesDay('2026-12-06', '2026-12-07', '2026-12-06', at(2)), true, '02:00');
    assert.strictEqual(G.closesDay('2026-12-05', '2026-12-07', '2026-12-06', at(0)), true, 'older day');
    assert.strictEqual(G.closesDay('2026-12-07', '2026-12-07', '2026-12-06', at(23)), false, 'today never');
  });
  console.log(`\n${pass} passed${fail ? `, ${fail} failed` : ''}`);
  process.exit(fail ? 1 : 0);
})();
