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
const accGroups = src.slice(src.indexOf('const ACCOUNTING_GROUPS = ['), src.indexOf('];', src.indexOf('const ACCOUNTING_GROUPS = [')));
// Tile names: every quoted string inside a cluster's tile list.
const names = new Set();
[block, accGroups].forEach(b => {
  const re = /\[\s*(['"])(?:[^'"\\]|\\.)*\1\s*,\s*\[([^\]]*)\]\s*\]/g;
  let m;
  while ((m = re.exec(b))) (m[2].match(/(['"])((?:[^'"\\]|\\.)*)\1/g) || []).forEach(q => names.add(q.slice(1, -1).replace(/\\'/g, "'")));
});
ok(names.size > 100, `found ${names.size} tiles`);
names.forEach(n => ok(!!M.get(n), `tile "${n}" has a definition`));
M.LIST.forEach(m => ok(m.formula && m.area && M.AREAS.includes(m.area) && m.pages.length, `"${m.label}" is complete`));
const labels = M.LIST.map(m => m.label.toLowerCase());
ok(labels.length === new Set(labels).size, 'labels are unique');
ok(/Net Sales/.test(M.tip('Net Sales')), 'tooltip text');
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
