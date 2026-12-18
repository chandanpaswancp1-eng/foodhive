#!/usr/bin/env node
/* public/style.css must be exactly what src/css/*.css builds to. Fails if someone
 * edits one and not the other. Run: node scripts/test-css-build.js */
const assert = require('assert');
const fs = require('fs');
const { build, OUT } = require('./build-css.js');

const built = build();
assert.ok(built.length > 100000, 'the parts look incomplete');
assert.ok(built.equals(fs.readFileSync(OUT)), 'public/style.css is out of date with src/css/ (run npm run build:css)');
console.log('ok   public/style.css is built from src/css/*.css');
console.log('\n1 passed');
