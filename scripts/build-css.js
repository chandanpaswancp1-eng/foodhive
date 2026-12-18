#!/usr/bin/env node
/* Builds public/style.css from src/css/*.css, joined in file-name order. The parts
 * are exact slices of the stylesheet, so the joined output is byte-identical to it.
 * Edit src/css/ and run `npm run build:css`.
 * Run: node scripts/build-css.js          (writes public/style.css)
 *      node scripts/build-css.js --check  (fails if public/style.css is out of date) */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'css');
const OUT = path.join(__dirname, '..', 'public', 'style.css');

function build() {
  const files = fs.readdirSync(SRC).filter(f => f.endsWith('.css')).sort();
  if (!files.length) throw new Error('no parts in src/css');
  return Buffer.concat(files.map(f => fs.readFileSync(path.join(SRC, f))));
}

module.exports = { build, OUT };

if (require.main === module) {
  const out = build();
  if (process.argv.includes('--check')) {
    if (!fs.readFileSync(OUT).equals(out)) {
      console.error('public/style.css is out of date with src/css/: run npm run build:css');
      process.exit(1);
    }
    console.log('public/style.css matches src/css/');
  } else {
    fs.writeFileSync(OUT, out);
    console.log(`wrote public/style.css (${out.length} bytes)`);
  }
}
