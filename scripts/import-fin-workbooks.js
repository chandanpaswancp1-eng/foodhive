#!/usr/bin/env node
/*
 * Loads the finance team's workbooks into the dashboard, the same as
 * Data Sources → Finance workbooks → ⤒ Pick workbooks:
 *
 *   node scripts/import-fin-workbooks.js <file.xlsx> [...]            dry run (checks and summary only)
 *   node scripts/import-fin-workbooks.js <file.xlsx> [...] --local    writes data/entries/ (node server.js)
 *   node scripts/import-fin-workbooks.js <file.xlsx> [...] --prod     writes the production database
 *
 * Each file is recognised by its sheets (statements, settlements or rates),
 * parsed and checked by FHBooks (public/fin-workbooks.js); a file with a
 * failed check is not saved. The write goes through api/entries.js handle(),
 * which cleans the data again, so notes, names and bank details are never stored.
 */
const fs = require('fs');
const path = require('path');
const X = require('xlsx-js-style');
const FHBooks = require('../public/fin-workbooks.js');
const { handle } = require('../api/entries.js');

async function main() {
  const a = process.argv.slice(2);
  const files = a.filter(x => !x.startsWith('--'));
  if (!files.length) { console.error('Give one or more workbook paths'); process.exit(1); }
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
  let failed = 0;
  for (const file of files) {
    const r = FHBooks.parse(FHBooks.sheetsFrom(X, X.readFile(file)));
    const name = path.basename(file);
    if (r.error) { console.log(`✗ ${name}: ${r.error}`); failed++; continue; }
    const bad = r.checks.filter(c => !c.ok);
    const data = FHBooks.clean(r.kind, r.data);
    console.log(`${bad.length ? '✗' : '✓'} ${name}: ${FHBooks.LABELS[r.kind]}, as of ${FHBooks.asOfOf(r.kind, data)} · ${FHBooks.summaryOf(r.kind, data)} · ${r.checks.length - bad.length}/${r.checks.length} checks`);
    bad.forEach(c => console.log(`    failed: ${c.label} (${c.detail})`));
    if (bad.length) { failed++; continue; }
    if (!io) continue;
    const out = await handle({ method: 'POST', body: { fin: r.kind, data, fileName: name } }, io);
    if (out.status !== 200) throw new Error(`${name}: ${out.json.error}`);
    console.log(`    saved (${PROD ? 'production' : 'local'})`);
  }
  if (!io) console.log('\nDry run. Add --local or --prod to save.');
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e.message); process.exit(1); });
