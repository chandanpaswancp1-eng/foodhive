// The timing helper logs slow steps by name and passes values through unchanged.
const assert = require('assert');
const { timed, SLOW_MS } = require('../api/_lib/timing.js');
(async () => {
  const lines = []; const warn = console.warn; console.warn = m => lines.push(m);
  try {
    assert.strictEqual(await timed('fast read', Promise.resolve(42)), 42);
    assert.strictEqual(lines.length, 0, 'a fast step logs nothing');
    const slow = new Promise(r => setTimeout(() => r('late'), SLOW_MS + 20));
    assert.strictEqual(await timed('slow read', slow), 'late');
    assert.ok(lines.some(l => /\[slow\] slow read took \d+ ms/.test(l)), 'the slow step is named');
    await assert.rejects(timed('bad read', Promise.reject(new Error('boom'))), /boom/);
  } finally { console.warn = warn; }
  console.log('ok   slow steps are named in the log; values and errors pass through\n\n1 passed');
})().catch(e => { console.error('FAIL', e.message); process.exitCode = 1; });
