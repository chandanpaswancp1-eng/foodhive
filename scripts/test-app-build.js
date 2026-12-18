#!/usr/bin/env node
/* public/app.js must be exactly what src/app/*.js builds to. Fails if someone
 * edits one and not the other. Run: node scripts/test-app-build.js */
const assert = require('assert');
const fs = require('fs');
const { build, OUT } = require('./build-app.js');

const built = build();
assert.ok(built.length > 1000000, 'the parts look incomplete');
assert.ok(built.equals(fs.readFileSync(OUT)), 'public/app.js is out of date with src/app/ (run npm run build:app)');
console.log('ok   public/app.js is built from src/app/*.js');
console.log('\n1 passed');
