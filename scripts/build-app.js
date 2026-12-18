#!/usr/bin/env node
/* Builds public/app.js from src/app/*.js, joined in file-name order. The parts
 * are exact slices of the dashboard script, so the joined output is
 * byte-identical to it. Edit src/app/ and run `npm run build:app`.
 * Run: node scripts/build-app.js          (writes public/app.js)
 *      node scripts/build-app.js --check  (fails if public/app.js is out of date) */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'app');
const OUT = path.join(__dirname, '..', 'public', 'app.js');

function build() {
  const files = fs.readdirSync(SRC).filter(f => f.endsWith('.js')).sort();
  if (!files.length) throw new Error('no parts in src/app');
  return Buffer.concat(files.map(f => fs.readFileSync(path.join(SRC, f))));
}

module.exports = { build, OUT };

if (require.main === module) {
  const out = build();
  if (process.argv.includes('--check')) {
    if (!fs.readFileSync(OUT).equals(out)) {
      console.error('public/app.js is out of date with src/app/: run npm run build:app');
      process.exit(1);
    }
    console.log('public/app.js matches src/app/');
  } else {
    fs.writeFileSync(OUT, out);
    console.log(`wrote public/app.js (${out.length} bytes)`);
  }
}
