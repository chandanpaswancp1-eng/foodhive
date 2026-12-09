#!/usr/bin/env node
/**
 * Import the procurement team's PO & invoice trackers (GRPO workbooks).
 *
 *   node scripts/import-grpo.js <file.xlsx…>            dry run: what each month holds, what Zoho already has
 *   node scripts/import-grpo.js <file.xlsx…> --local    writes data/entries/ (node server.js)
 *   node scripts/import-grpo.js <file.xlsx…> --prod     writes the production database
 *
 * Same rules as the dashboard's ⤒ Upload GRPO (public/grpo.js): the header
 * row is found by its labels, each workbook is one month (title row, file
 * name, else its dates), and saving a month replaces it. The whole workbook
 * is kept; which invoices are already Zoho bills is decided when the
 * dashboard reads it, so this report only says what would show as new today.
 * The workbooks are only read.
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx-js-style');
const FHGrpo = require('../public/grpo.js');
const { handle } = require('../api/entries.js');

(async () => {
  const a = process.argv.slice(2);
  const files = a.filter(x => !x.startsWith('--'));
  if (!files.length) { console.error('Give one or more GRPO .xlsx files'); process.exit(1); }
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
  // Zoho's bill list, to report what is already there (production's when --prod).
  let bills = [];
  try {
    if (PROD) { const z = await io.readDoc('zoho.json'); bills = (z && z.bills) || []; }
    else bills = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'zoho_cache.json'), 'utf8')).bills || [];
  } catch (_) { bills = []; }
  console.log(`Zoho bills to compare against: ${bills.length}${bills.length ? '' : ' (none found: every invoice would read as new)'}`);

  const seen = new Set();
  for (const file of files) {
    const wb = XLSX.readFile(file);
    const sheets = {};
    wb.SheetNames.forEach(n => { sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); });
    const p = FHGrpo.parse(sheets, path.basename(file));
    if (p.error) { console.log(`✗ ${path.basename(file)}: ${p.error}`); process.exitCode = 1; continue; }
    if (!p.month) { console.log(`✗ ${path.basename(file)}: month not found`); process.exitCode = 1; continue; }
    if (seen.has(p.month)) { console.log(`✗ ${path.basename(file)}: a second workbook for ${p.month} (saving replaces the month)`); process.exitCode = 1; continue; }
    seen.add(p.month);
    const body = { grpo: { month: p.month, fileName: path.basename(file), lines: FHGrpo.clean({ month: p.month, lines: p.lines }, 0).lines } };
    const err = FHGrpo.validate(body);
    if (err) { console.log(`✗ ${path.basename(file)}: ${err}`); process.exitCode = 1; continue; }
    const d = FHGrpo.dedupe(FHGrpo.invoices(p.lines), bills);
    const pos = FHGrpo.purchaseOrders(p.lines, []);
    const v = FHGrpo.variance(p.lines);
    const newNet = d.notInZoho.reduce((n, x) => n + x.net, 0);
    console.log(`\n✓ ${path.basename(file)} → ${p.month} (from ${p.monthFrom}; sheet ${p.sheets.join(', ')})`);
    console.log(`    ${p.lines.length} lines · ${d.invoices.length} invoices: ${d.inZoho.length} already in Zoho (left out), ${d.notInZoho.length} new (AED ${newNet.toFixed(2)} ex-VAT), ${d.drafts.length} draft · ${pos.length} POs`);
    console.log(`    PO vs invoice: ${v.compared} lines compared, AED ${v.above.toFixed(2)} invoiced above PO price, ${v.short} short, ${v.over} over`);
    d.notInZoho.forEach(x => console.log(`      new: ${x.date || '—'}  ${x.supplier}  ${x.invNo}  ${x.net.toFixed(2)}${x.credit ? ' (credit note)' : ''}`));
    p.fixedDates.forEach(f => console.log(`      date corrected: ${f.supplier} ${f.no} ${f.field} ${f.from} → ${f.to}`));
    if (!io) continue;
    const out = await handle({ method: 'POST', body }, io);
    if (out.status !== 200) { console.log(`    ✗ not saved: ${out.json && out.json.error}`); process.exitCode = 1; continue; }
    console.log(`    saved (${PROD ? 'production' : 'local'})`);
  }
  if (!io) console.log('\nDry run. Add --local or --prod to save.');
  if (PROD) process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
