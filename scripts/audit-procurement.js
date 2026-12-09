#!/usr/bin/env node
/*
 * Read-only check that every Zoho bill and purchase order reached the
 * Procurement pages:
 *
 *   node scripts/audit-procurement.js          local files (data/, node server.js)
 *   node scripts/audit-procurement.js --prod   the live database (DATABASE_URL)
 *
 * Per month: Zoho's live bills vs bills stored with their lines, line totals
 * ex-VAT vs Zoho total / 1.05, purchases by category (lump sums placed by
 * supplier as the page does), bills missing from their month. Then bills at
 * a location naming no kitchen, and open POs (drafts, ordered vs not yet
 * invoiced). Exits 1 when a live bill is missing from its month document.
 * Nothing is written.
 */
const fs = require('fs');
const path = require('path');
const FHGrpo = require('../public/grpo.js');
const FE = require('../public/finance-entries.js');

const PROD = process.argv.includes('--prod');
let readDoc;
if (PROD) {
  for (const f of ['.env', '.env.local']) {
    const p = path.join(__dirname, '..', f);
    if (!fs.existsSync(p)) continue;
    for (const l of fs.readFileSync(p, 'utf8').split('\n')) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim()); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); }
  }
  const store = require('../api/_lib/store');
  readDoc = k => store.readDoc(k, null);
} else {
  const rd = (dir, k) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', ...dir, k), 'utf8')); } catch (_) { return null; } };
  readDoc = async k => (k === 'zoho.json' ? rd([], k) : rd(['zoho_finance'], k));
}

const n0 = x => Math.round(x).toLocaleString('en-US');
(async () => {
  const z = await readDoc('zoho.json');
  if (!z || !Array.isArray(z.bills)) { console.error('No Zoho bill list stored yet.'); process.exit(1); }
  const live = z.bills.filter(b => b.status !== 'void' && b.status !== 'draft' && /^\d{4}-\d{2}-\d{2}$/.test(b.date || ''));
  const months = [...new Set(live.map(b => b.date.slice(0, 7)))].sort();
  const docs = {};
  for (const m of months) docs[m] = await readDoc(`zoho_proc_${m}.json`);
  // The team's PO & invoice trackers give the kitchen of the bills they match
  // (the dashboard does the same: FHGrpo.billKitchens).
  const gIdx = (await readDoc(FHGrpo.INDEX_KEY)) || { months: {} };
  const gLines = [];
  for (const gm of Object.keys(gIdx.months || {})) { const gd = await readDoc(FHGrpo.docKey(gm)); (gd && gd.lines || []).forEach(l => gLines.push(l)); }
  const kitchens = FHGrpo.billKitchens(FHGrpo.dedupe(FHGrpo.invoices(gLines), z.bills));
  const billK = b => { const k = kitchens.get(String(b.bill_id || b.id)); return k ? Object.assign({}, b, { kitchen: k }) : b; };
  const allRows = [];
  months.forEach(m => Object.values((docs[m] && docs[m].bills) || {}).forEach(b => FE.zohoBillToPurchases(billK(b)).forEach(r => allRows.push(r))));
  const supCat = FE.supplierCategories(allRows);
  let missing = 0;
  console.log(`Zoho bills (${PROD ? 'production' : 'local'}): ${live.length} live of ${z.bills.length}\n`);
  console.log('month    bills  stored  missing  total incl VAT  lines ex-VAT  ÷1.05 gap  purchases');
  for (const m of months) {
    const list = live.filter(b => b.date.startsWith(m));
    const bills = (docs[m] && docs[m].bills) || {};
    const miss = list.filter(b => !bills[String(b.bill_id)]);
    missing += miss.length;
    const total = list.reduce((a, b) => a + (+b.total || 0), 0);
    const lines = Object.values(bills).reduce((a, b) => a + b.lines.reduce((x, l) => x + l.total, 0), 0);
    const rows = FE.applySupplierCategory(Object.values(bills).flatMap(b => FE.zohoBillToPurchases(billK(b))), supCat);
    const spend = rows.reduce((a, r) => a + r.qty * r.unitCost, 0);
    console.log(`${m}  ${String(list.length).padStart(5)}  ${String(Object.keys(bills).length).padStart(6)}  ${String(miss.length).padStart(7)}  ${n0(total).padStart(14)}  ${n0(lines).padStart(12)}  ${n0(lines - total / 1.05).padStart(9)}  ${n0(spend).padStart(9)}`);
    miss.slice(0, 5).forEach(b => console.log(`           missing: ${b.date} ${b.vendor_name} ${b.bill_number} ${b.total}`));
  }
  const cats = {};
  FE.applySupplierCategory(allRows, supCat).forEach(r => { const k = r.category + (r.catBy ? ' (by supplier)' : ''); cats[k] = (cats[k] || 0) + r.qty * r.unitCost; });
  console.log('\nPurchases by category: ' + Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${n0(v)}`).join(' · '));
  const byLoc = {};
  allRows.forEach(r => { byLoc[r.location] = (byLoc[r.location] || 0) + r.qty * r.unitCost; });
  console.log('Purchases by kitchen: ' + Object.entries(byLoc).map(([k, v]) => `${k} ${n0(v)}`).join(' · '));
  const nk = FE.zohoNoKitchen(z.bills);
  console.log(`Bills at a location naming no kitchen (counted as Motor City): ${nk.count} · AED ${n0(nk.amount)}${nk.count ? ' · ' + nk.locations.join(', ') : ''}`);
  const po = await readDoc('zoho_pos.json');
  if (!po) console.log('\nPurchase orders: none stored yet.');
  else if (po.error) console.log(`\nPurchase orders: ${po.error}`);
  else {
    const open = po.pos.filter(p => !FE.poIsDraft(p)), drafts = po.pos.filter(FE.poIsDraft);
    const br = {}; open.forEach(p => { br[p.branch] = (br[p.branch] || 0) + 1; });
    console.log(`\nPurchase orders: ${po.listed} listed, ${open.length} open (${Object.entries(br).map(([k, v]) => `${k} ${v}`).join(', ')}), ${drafts.length} drafts · ordered AED ${n0(open.reduce((a, p) => a + p.total, 0))} · not yet invoiced AED ${n0(open.reduce((a, p) => a + FE.poUnbilled(p), 0))} · without lines ${po.pos.filter(p => !p.lines).length} · checked ${new Date(po.checkedAt).toISOString()}`);
  }
  console.log(missing ? `\n${missing} live bill${missing === 1 ? '' : 's'} missing from their month: the next Zoho sync reads them again.` : '\nEvery live bill is stored with its lines.');
  process.exit(missing ? 1 : 0);
})().catch(e => { console.error(e.message); process.exit(1); });
