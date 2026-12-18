/* Atlas sync's Dubai day uses the shared helper and still throws on a bad time.
   Run: node scripts/test-atlas-dubai-day.js */
const assert = require('assert');
const { dubaiDay } = require('../api/_lib/atlas-sync.js');

// 22:00 UTC is 02:00 the next day in Dubai (UTC+4).
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T22:00:00Z')), '2026-12-09');
assert.strictEqual(dubaiDay(Date.parse('2026-12-08T19:59:00Z')), '2026-12-08');

// A missing or invalid time must throw, never return "NaN-NaN-NaN".
assert.throws(() => dubaiDay(undefined), RangeError);
assert.throws(() => dubaiDay(NaN), RangeError);

console.log('test-atlas-dubai-day: ok');
