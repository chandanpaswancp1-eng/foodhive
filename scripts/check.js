#!/usr/bin/env node
/* One command before a commit or merge: the app build is current, every
 * script parses, the test suite passes, and (with --smoke) a running server
 * answers its main routes. Run: npm run check
 *   npm run check -- --smoke   also hits BASE_URL (default http://localhost:3000) */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { build, OUT } = require('./build-app.js');

const ROOT = path.join(__dirname, '..');
const failures = [];
const step = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

// 1. public/app.js is built from src/app/
const current = fs.existsSync(OUT) && fs.readFileSync(OUT).equals(build());
step('public/app.js matches src/app/', current, current ? '' : 'run npm run build:app');

// 2. every script parses (src/app parts are slices of one closure, so they are skipped)
function scriptsIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'app' ? [] : scriptsIn(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}
const files = ['server.js', ...scriptsIn(path.join(ROOT, 'api')), ...scriptsIn(path.join(ROOT, 'public')), ...scriptsIn(path.join(ROOT, 'scripts'))];
const bad = files.filter(f => spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }).status !== 0);
step(`${files.length} scripts parse`, bad.length === 0, bad.map(f => path.relative(ROOT, f)).join(', '));

// 3. the test suite
const t = spawnSync('npm', ['test', '--silent'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
step('npm test', t.status === 0, t.status === 0 ? '' : 'see npm test output');

// 3b. a changed app.js or style.css has a new ?v= in index.html (else browsers keep the old file)
{
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  const base = git('rev-parse', '--verify', '-q', 'origin/main');
  if (base.status === 0) {
    const tag = /(app\.js|style\.css)\?v=[\w.]+/g;
    const was = (git('show', 'origin/main:public/index.html').stdout || '').match(tag) || [];
    const now = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8').match(tag) || [];
    const stale = ['app.js', 'style.css'].filter(f => git('diff', '--quiet', 'origin/main', '--', 'public/' + f).status === 1 && was.find(t => t.startsWith(f)) === now.find(t => t.startsWith(f)));
    step('changed app.js / style.css have a new ?v= in index.html', stale.length === 0, stale.join(', '));
  }
}

// 4. (optional) a running server answers its main routes
if (process.argv.includes('--smoke')) {
  const base = process.env.BASE_URL || 'http://localhost:3000';
  // route -> statuses that count as healthy (data routes answer 401 when signed out)
  const routes = { '/': [200], '/api/status': [200, 401], '/api/orders': [200, 401], '/api/availability': [200, 401], '/api/sources': [200, 401], '/api/order-items': [200, 401] };
  return (async () => {
    for (const [route, okCodes] of Object.entries(routes)) {
      let code = 'no response';
      try { code = (await fetch(base + route)).status; } catch (_) { /* server not running */ }
      step(`GET ${route}`, okCodes.includes(code), `HTTP ${code}`);
    }
    finish();
  })();
}
finish();

function finish() {
  if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
  console.log('\nall checks passed');
}
