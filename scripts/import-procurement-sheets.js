#!/usr/bin/env node
/*
 * Loads the procurement team's two reference sheets into the dashboard, the
 * same as Procurement & Sales → Payables & Terms → ⤒ Terms sheet / ⤒ Price list:
 *
 *   node scripts/import-procurement-sheets.js [--terms tracker.xlsx] [--prices pricelist.xlsx]          dry run
 *   node scripts/import-procurement-sheets.js ... --local    writes data/entries/ (node server.js)
 *   node scripts/import-procurement-sheets.js ... --prod     writes the production database
 *
 * Parsing is FHEntries.parseSupplierTerms / parsePriceList and the write goes
 * through api/entries.js handle(), so cheque numbers are never stored.
 */
const fs = require('fs');
const path = require('path');
const X = require('xlsx-js-style');
const FHEntries = require('../public/finance-entries.js');
const { handle } = require('../api/entries.js');

function pick(file, kind) {
  const wb = X.readFile(file, { cellDates: true });
  let best = null, err = '';
  const names = wb.SheetNames.slice().sort((a, b) => (kind === 'terms' ? (/terms master/i.test(b) - /terms master/i.test(a)) : 0));
  for (const n of names) {
    const rows = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' });
    const r = kind === 'terms' ? FHEntries.parseSupplierTerms(rows) : FHEntries.parsePriceList(rows);
    if (r.error) { err = r.error; continue; }
    r.sheet = n;
    if (kind === 'terms' && /terms master/i.test(n)) return r;
    if (!best || r.rows.length > best.rows.length) best = r;
  }
  if (!best) throw new Error(`${path.basename(file)}: ${err || 'no usable sheet'}`);
  return best;
}

async function main() {
  const a = process.argv.slice(2);
  const arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const files = { terms: arg('--terms'), prices: arg('--prices') };
  if (!files.terms && !files.prices) { console.error('Give --terms <xlsx> and/or --prices <xlsx>'); process.exit(1); }
  const PROD = a.includes('--prod'), LOCAL = a.includes('--local');
  let io = null;
  if (PROD) {
    for (const f of ['.env', '.env.local']) {
      const p = path.join(__dirname, '..', f);
      if (!fs.existsSync(p)) continue;
      for (const l of fs.readFileSync(p, 'utf8').split('\n')) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
    }
    const store = require('../api/_lib/store');
    io = { readDoc: k => store.readDoc(k, null), writeDoc: (k, d) => store.writeDoc(k, d), withLock: (n, fn) => store.withLock(n, fn) };
  } else if (LOCAL) {
    const dir = path.join(__dirname, '..', 'data', 'entries');
    io = {
      readDoc: async k => { try { return JSON.parse(fs.readFileSync(path.join(dir, k), 'utf8')); } catch (_) { return null; } },
      writeDoc: async (k, d) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, k), JSON.stringify(d)); },
      withLock: (n, fn) => fn()
    };
  }
  for (const kind of ['terms', 'prices']) {
    if (!files[kind]) continue;
    const r = pick(files[kind], kind);
    const priced = kind === 'prices' ? r.rows.filter(x => x.lowest > 0).length : null;
    console.log(`${kind}: ${r.rows.length} rows from sheet "${r.sheet}"${priced != null ? ` (${priced} with a price)` : ''}`);
    if (kind === 'terms') r.rows.forEach(t => console.log(`   ${t.supplier.padEnd(42)} ${String(t.terms).padEnd(28)} limit ${t.creditLimit || '–'}${t.security ? ' · SC ' + t.security : ''}${t.pdc ? ' · PDC' : ''}`));
    if (!io) continue;
    const out = await handle({ method: 'POST', body: { ref: kind, rows: r.rows, fileName: path.basename(files[kind]) } }, io);
    if (out.status !== 200) throw new Error(`${kind}: ${out.json.error}`);
    console.log(`   saved ${out.json.rows} (${PROD ? 'production' : 'local'})`);
  }
  if (!io) console.log('\nDry run. Add --local or --prod to save.');
  process.exit(0);
}
main().catch(e => { console.error(e.message); process.exit(1); });
