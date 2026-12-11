#!/usr/bin/env node
/*
 * Reads the chef recipe cards (ORC workbooks) into the dashboard's recipe sheet.
 * Only cards the team's match marked "exact" are read (--fuzzy adds the close
 * matches, which need checking first). A card with any line that cannot be read
 * is left out whole, and a dish name that two brands cook differently is a
 * conflict and is left out too.
 *
 *   node scripts/import-recipe-cards.js                  dry run: writes data/recipe-import/
 *   node scripts/import-recipe-cards.js --local         saves to data/entries/ (node server.js)
 *   node scripts/import-recipe-cards.js --prod          saves to the production database
 *   options: --folder <dir>  (default: the Individual_ORC_By_Cuisine folder)  --fuzzy
 *
 * A save MERGES: dishes already in the saved recipe sheet stay, and only the
 * dishes this run imports are replaced. (A plain upload replaces the whole sheet.)
 */
const fs = require('fs');
const path = require('path');
const X = require('xlsx-js-style');
const FHErp = require('../public/erp.js');
const FHEntries = require('../public/finance-entries.js');
const { handle } = require('../api/entries.js');
const { parseCardSheet, mergeCards } = require('./recipe-cards-lib.js');

const DEFAULT_FOLDER = '/Users/chandanpaswan/Documents/Work/Food Hive/08 Kitchen SOPs & Recipe Cards/Food Hive SOP & ORC Cards/ORC/FoodHive_2026_Brands_Option_2_SOP_Cards 5/Individual_ORC_By_Cuisine';
const OUT_DIR = path.join(__dirname, '..', 'data', 'recipe-import');

function workbooks(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.xlsx$/i.test(e.name) && !e.name.startsWith('~$')) out.push(p);
    }
  })(dir);
  return out.sort();
}

const cell = v => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const csv = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;

// The MENU INDEX sheet lists every item with the team's match status.
function menuIndex(wb) {
  if (!wb.SheetNames.includes('MENU INDEX')) return null;
  const rows = X.utils.sheet_to_json(wb.Sheets['MENU INDEX'], { header: 1, blankrows: false, defval: '' });
  const h = rows.findIndex(r => r.some(c => cell(c) === 'Item') && r.some(c => cell(c) === 'Status'));
  if (h < 0) return null;
  const iItem = rows[h].findIndex(c => cell(c) === 'Item'), iStatus = rows[h].findIndex(c => cell(c) === 'Status');
  return rows.slice(h + 1).map(r => ({ item: cell(r[iItem]), status: cell(r[iStatus]) })).filter(x => x.item);
}

function sheetFor(wb, item) {
  const names = wb.SheetNames;
  return names.find(n => n === item) || names.find(n => n === item.slice(0, 31))
    || names.find(n => n.toLowerCase() === item.toLowerCase());
}

function run(folder, fuzzy) {
  const review = [], cards = [];
  for (const file of workbooks(folder)) {
    const brand = path.basename(file).replace(/_ORC\.xlsx$/i, '').replace(/\.xlsx$/i, '');
    let wb;
    try { wb = X.readFile(file, { cellDates: true }); } catch (e) { review.push({ brand, workbook: path.basename(file), dish: '', status: 'unreadable', result: e.message }); continue; }
    const index = menuIndex(wb);
    if (!index) continue;
    for (const { item, status } of index) {
      if (status !== 'exact' && !(fuzzy && status === 'fuzzy')) continue;
      const base = { brand, workbook: path.basename(file), dish: item, status };
      const sheet = sheetFor(wb, item);
      if (!sheet) { review.push({ ...base, ingredients: 0, problems: '', result: 'excluded: no sheet with this name' }); continue; }
      const rows = X.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, blankrows: false, defval: '' });
      if (rows.some(r => /NEEDS RECIPE/i.test(r.map(cell).join(' ')))) { review.push({ ...base, ingredients: 0, problems: '', result: 'excluded: card says NEEDS RECIPE' }); continue; }
      const r = parseCardSheet(rows);
      const problems = (r.problems || []).map(p => `row ${p.row}${p.ingredient ? ` ${p.ingredient}` : ''}: ${p.why}`).join('; ');
      if (r.error) { review.push({ ...base, ingredients: 0, problems, result: `excluded: ${r.error}` }); continue; }
      if (r.problems.length) { review.push({ ...base, ingredients: r.ingredients.length, problems, result: 'excluded: lines that cannot be read (costing would be understated)' }); continue; }
      cards.push({ brand, item, ingredients: r.ingredients, notes: r.ingredients.filter(i => i.note).map(i => i.ingredient) });
      review.push({ ...base, ingredients: r.ingredients.length, problems: '', result: 'read' });
    }
  }
  const merged = mergeCards(cards);
  const conflicting = new Set(merged.conflicts.map(c => c.item.toLowerCase()));
  merged.conflicts.forEach(c => review.push({ brand: c.brands.join(' / '), workbook: '', dish: c.item, status: 'conflict', ingredients: 0, problems: '', result: 'excluded: brands cook this name differently' }));
  review.forEach(x => { if (x.result === 'read' && conflicting.has(String(x.dish).toLowerCase())) x.result = 'excluded: conflict'; });
  const rows = merged.rows.filter(r => FHErp.validRecipeRow(r));
  return { rows, review, conflicts: merged.conflicts, cards: cards.length };
}

async function main() {
  const a = process.argv.slice(2);
  const arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const folder = arg('--folder') || DEFAULT_FOLDER;
  const fuzzy = a.includes('--fuzzy'), PROD = a.includes('--prod'), LOCAL = a.includes('--local');
  if (!fs.existsSync(folder)) { console.error(`Folder not found: ${folder}`); process.exit(1); }

  const r = run(folder, fuzzy);
  const dishes = new Set(r.rows.map(x => x.item.toLowerCase()));
  const byResult = {};
  r.review.forEach(x => { const k = x.result.startsWith('excluded') ? x.result.split(':').slice(0, 2).join(':') : 'read'; byResult[k] = (byResult[k] || 0) + 1; });
  console.log(`cards read: ${r.cards} · dishes to import: ${dishes.size} · recipe lines: ${r.rows.length} · conflicts: ${r.conflicts.length}`);
  Object.entries(byResult).sort((x, y) => y[1] - x[1]).forEach(([k, v]) => console.log(`  ${String(v).padStart(5)}  ${k}`));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'review.csv'), ['brand,workbook,dish,match,ingredients,result,problems']
    .concat(r.review.map(x => [x.brand, x.workbook, x.dish, x.status, x.ingredients, x.result, x.problems].map(csv).join(',')))
    .join('\n') + '\n');
  fs.writeFileSync(path.join(OUT_DIR, 'recipes.json'), JSON.stringify({ rows: r.rows, builtAt: new Date().toISOString(), folder, fuzzy }, null, 1));
  console.log(`review: ${path.join(OUT_DIR, 'review.csv')}`);

  if (!PROD && !LOCAL) { console.log('\nDry run. Add --local or --prod to save (merged with the saved recipe sheet).'); process.exit(0); }
  if (!r.rows.length) { console.error('Nothing to save.'); process.exit(1); }

  let io;
  if (PROD) {
    for (const f of ['.env', '.env.local']) {
      const p = path.join(__dirname, '..', f);
      if (!fs.existsSync(p)) continue;
      for (const l of fs.readFileSync(p, 'utf8').split('\n')) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
    }
    const store = require('../api/_lib/store');
    io = { readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock(n, fn) };
  } else {
    const dir = path.join(__dirname, '..', 'data', 'entries');
    io = {
      readDoc: async k => { try { return JSON.parse(fs.readFileSync(path.join(dir, k), 'utf8')); } catch (_) { return null; } },
      writeDoc: async (k, d) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, k), JSON.stringify(d)); },
      withLock: (n, fn) => fn()
    };
  }
  const key = FHEntries.REF_KEYS.recipes;
  const saved = ((await io.readDoc(key)) || {}).rows || [];
  const replaced = new Set(dishes);
  const kept = saved.filter(x => !replaced.has(String(x.item).toLowerCase()));
  const rowsOut = kept.concat(r.rows);
  console.log(`saved sheet: ${saved.length} rows · kept ${kept.length} (other dishes) · replacing ${saved.length - kept.length} rows of ${dishes.size} dishes · total ${rowsOut.length}`);
  const out = await handle({ method: 'POST', body: { ref: 'recipes', rows: rowsOut, fileName: 'chef recipe cards (ORC, exact matches)' } }, io);
  if (out.status !== 200) throw new Error(`recipes: ${out.json.error}`);
  console.log(`saved ${out.json.rows} recipe rows (${PROD ? 'production' : 'local'})`);
  process.exit(0);
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
