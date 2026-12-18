// A preview deployment must never write to the database it shares with production.
// Tests call only the guard itself (assertWritable), never a real write, so
// nothing can reach the database from this test.
const assert = require('assert');
const store = require('../api/_lib/store.js');

const saved = process.env.VERCEL_ENV;
try {
  process.env.VERCEL_ENV = 'preview';
  assert.throws(() => store.assertWritable(), /Preview deployments are read-only/, 'preview writes refused');
  console.log('ok   a preview deployment refuses writes');

  process.env.VERCEL_ENV = 'production';
  assert.doesNotThrow(() => store.assertWritable(), 'production is not blocked by the preview guard');
  console.log('ok   production writes are not blocked by the preview guard');
  console.log('\n2 passed');
} finally {
  if (saved === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved;
}
