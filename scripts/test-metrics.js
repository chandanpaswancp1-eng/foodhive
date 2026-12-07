// Every KPI tile listed in KPI_CLUSTERS (public/app.js) has a definition in
// public/metrics.js (FHMetrics), and every definition is complete.
// Run: node scripts/test-metrics.js
const fs = require('fs');
const path = require('path');
const M = require('../public/metrics.js');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const block = src.slice(src.indexOf('const KPI_CLUSTERS = {'), src.indexOf('Object.entries(KPI_CLUSTERS).forEach'));
// Tile names: every quoted string inside a cluster's tile list.
const names = new Set();
[block].forEach(b => {
  const re = /\[\s*(['"])(?:[^'"\\]|\\.)*\1\s*,\s*\[([^\]]*)\]\s*\]/g;
  let m;
  while ((m = re.exec(b))) (m[2].match(/(['"])((?:[^'"\\]|\\.)*)\1/g) || []).forEach(q => names.add(q.slice(1, -1).replace(/\\'/g, "'")));
});
ok(names.size > 100, `found ${names.size} tiles`);
names.forEach(n => ok(!!M.get(n), `tile "${n}" has a definition`));
M.LIST.forEach(m => ok(m.formula && m.area && M.AREAS.includes(m.area) && m.pages.length, `"${m.label}" is complete`));
// Every page a definition names is a real page (RENDER in app.js).
const renderBlock = src.slice(src.indexOf('const RENDER = {'), src.indexOf('};', src.indexOf('const RENDER = {')));
const pagesOk = new Set((renderBlock.match(/\b([a-z]+):\s*render/g) || []).map(x => x.split(':')[0]));
ok(pagesOk.size > 20, `found ${pagesOk.size} pages`);
M.LIST.forEach(m => m.pages.forEach(pg => ok(pagesOk.has(pg), `"${m.label}" names page "${pg}", which exists`)));
// The procurement officer board's tiles (feProcBoard T('…')) have definitions too.
const board = src.slice(src.indexOf('function feProcBoard('), src.indexOf('\n}\n', src.indexOf('function feProcBoard(')));
const boardTiles = (board.match(/\bT\('([^']+)'/g) || []).map(x => x.slice(3, -1));
ok(boardTiles.length > 30, `found ${boardTiles.length} board tiles`);
boardTiles.forEach(n => ok(!!M.get(n), `board tile "${n}" has a definition`));
const labels = M.LIST.map(m => m.label.toLowerCase());
ok(labels.length === new Set(labels).size, 'labels are unique');
ok(/Net Sales/.test(M.tip('Net Sales')), 'tooltip text');
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
