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
// The app is one block that 28-live-refresh-boot.js closes: a part sorted after
// it cannot see $, S or show (1 Jan 2027: the assistant's file was 29-…).
const path = require('path');
const late = fs.readdirSync(path.join(__dirname, '..', 'src', 'app')).filter(f => f.endsWith('.js') && f > '28-live-refresh-boot.js');
assert.deepStrictEqual(late, [], 'src/app parts must sort before 28-live-refresh-boot.js');
console.log('ok   no part comes after the boot file');
console.log('\n2 passed');
