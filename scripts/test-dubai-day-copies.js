#!/usr/bin/env node
/* The inline Dubai-day copies that were re-pointed to api/_lib/dubai-calendar.js
 * give the same day as the old inline formulas at the day edges, and the
 * re-pointed call sites still compute from Date.now() only (never a bad time).
 * Run: node scripts/test-dubai-day-copies.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { dubaiDateKey, DUBAI_OFFSET_MS, pad2 } = require('../api/_lib/dubai-calendar.js');

const ROOT = path.join(__dirname, '..');
let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok   ' + name); };

// The old inline formulas, verbatim, taking the time as an argument.
// sources.js: new Date(Date.now() + 4 * 36e5).toISOString().slice(0, 10)
const oldSources = ms => new Date(ms + 4 * 36e5).toISOString().slice(0, 10);
// zoho.js dubaiToday(): Date.now() + DUBAI_OFFSET_MS, then the local parts
const oldZoho = ms => { const d = new Date(ms + DUBAI_OFFSET_MS); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; };

// Dubai wall-clock times (UTC+4) as epoch ms
const dubai = (day, hms) => Date.parse(`${day}T${hms}+04:00`);
const EDGES = [
  [dubai('2026-12-18', '23:59:59.999'), '2026-12-18'],
  [dubai('2026-12-18', '00:00:00.000'), '2026-12-18'],
  [dubai('2026-12-18', '03:59:59.999'), '2026-12-18'],
  [dubai('2026-12-18', '04:00:00.000'), '2026-12-18'],
  [dubai('2026-12-17', '23:59:59.999'), '2026-12-17'],
  [dubai('2026-12-19', '00:00:00.000'), '2026-12-19'],
  [dubai('2026-12-31', '23:59:59.999'), '2026-12-31'],
  [dubai('2027-01-01', '00:00:00.000'), '2027-01-01'],
];

t('dubaiDateKey matches the old inline formulas at the Dubai day edges', () => {
  for (const [ms, want] of EDGES) {
    assert.strictEqual(dubaiDateKey(ms), want, new Date(ms).toISOString());
    assert.strictEqual(oldSources(ms), want, 'sources copy ' + new Date(ms).toISOString());
    assert.strictEqual(oldZoho(ms), want, 'zoho copy ' + new Date(ms).toISOString());
  }
});

t('the re-pointed call sites only ever pass Date.now(), which is always a valid time', () => {
  assert.ok(Number.isFinite(Date.now()));
  // Invalid time: the zoho copy and the helper both give "NaN-NaN-NaN". The
  // sources copy throws RangeError instead, so the sources call site must
  // never see a bad time (it passes Date.now(), which is always valid).
  assert.strictEqual(oldZoho(NaN), dubaiDateKey(NaN));
  assert.ok(dubaiDateKey(NaN).includes('NaN'));
  assert.throws(() => oldSources(NaN), RangeError);
});

t('sources.js and zoho.js no longer carry the inline Dubai offset', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.ok(!/4 \* 36e5\)\.toISOString/.test(read('api/sources.js')), 'sources.js still inlines the offset');
  assert.ok(/dubaiDateKey\(Date\.now\(\)\)/.test(read('api/sources.js')), 'sources.js uses the helper');
  assert.ok(!/pad2\(d\.getUTCMonth/.test(read('api/_lib/zoho.js')), 'zoho.js still formats its own day');
  assert.ok(/dubaiToday = \(\) => dubaiDateKey\(Date\.now\(\)\)/.test(read('api/_lib/zoho.js')), 'zoho.js uses the helper');
});

console.log(`\ntest-dubai-day-copies: ${passed} passed`);
