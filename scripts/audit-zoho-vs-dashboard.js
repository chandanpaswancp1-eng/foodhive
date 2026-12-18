#!/usr/bin/env node
/*
 * Read-only check of Finance and Procurement figures against Zoho Books.
 *
 *   node scripts/audit-zoho-vs-dashboard.js          local files (data/zoho_cache.json, data/zoho_finance/)
 *   node scripts/audit-zoho-vs-dashboard.js --prod   the live database (DATABASE_URL)
 *
 * Per month from August 2026:
 *   P&L      Zoho operating and other expense accounts vs the dashboard's
 *            expense rows (FHEntries.zohoExpenseRows), split into booked,
 *            estimated and contract rows. Accounts the dashboard leaves out on
 *            purpose (platform charges, depreciation) are listed, not counted.
 *   Bills    Zoho live bill totals (ex-VAT) vs the purchase rows the pages use
 *            (FHEntries.zohoBillToPurchases), with the differences listed.
 *   Aging    Zoho receivables and payables aging totals as of the snapshot
 *            vs the open amounts the dashboard tiles use.
 *   Cash     Zoho bank and cash balances as of the snapshot.
 * Exits 1 when a booked expense account or a bill total differs.
 * Nothing is written, to the store or to Zoho.
 */
const fs = require('fs');
const path = require('path');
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
  readDoc = async k => {
    const file = k === 'zoho.json' ? path.join(__dirname, '..', 'data', 'zoho_cache.json') : path.join(__dirname, '..', 'data', 'zoho_finance', k);
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
  };
}

const money = x => (Number.isFinite(x) ? x : 0);
const f2 = x => money(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TOL = 0.5;
let bad = 0;

(async () => {
  const z = await readDoc('zoho.json');
  if (!z || !Array.isArray(z.trend)) { console.error('No Zoho summary stored yet (zoho.json / data/zoho_cache.json).'); process.exit(1); }
  const months = (z.trend || []).map(t => t.key).filter(k => k >= '2026-08');

  // ---- P&L: expense accounts ----
  console.log('P&L · expense accounts (opex + other), Zoho vs dashboard rows');
  for (const m of months) {
    const t = z.trend.find(x => x.key === m);
    if (!t || !t.accounts) { console.log(`  ${m}: no account detail in the Zoho snapshot`); continue; }
    const eom = `${m}-${String(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate()).padStart(2, '0')}`;
    const rows = FE.zohoExpenseRows(z.trend, `${m}-01`, eom, eom, FE.BRANCHES);
    const zAccts = (t.accounts.opex || []).concat(t.accounts.nonop || []);
    const dashBooked = rows.filter(r => !r.estimated && !r.contract);
    const dashEst = rows.filter(r => r.estimated || r.contract);
    const zCounted = zAccts.filter(a => FE.zohoAccountCategory(a.name) && a.amount);
    const zLeftOut = zAccts.filter(a => !FE.zohoAccountCategory(a.name) && a.amount);
    const zSum = zCounted.reduce((s, a) => s + a.amount, 0);
    const dSum = dashBooked.reduce((s, r) => s + r.monthAmount, 0);
    const diff = dSum - zSum;
    if (Math.abs(diff) > TOL) bad++;
    console.log(`  ${m}: Zoho ${f2(zSum)} (counted accounts), dashboard booked ${f2(dSum)}${Math.abs(diff) > TOL ? `  DIFF ${f2(diff)}` : '  ✓'}; estimated/contract ${f2(dashEst.reduce((s, r) => s + r.monthAmount, 0))}; left out ${f2(zLeftOut.reduce((s, a) => s + a.amount, 0))}`);
    // Same account, different amount.
    const byName = {};
    zCounted.forEach(a => { byName[a.name] = (byName[a.name] || 0) + a.amount; });
    const dByName = {};
    dashBooked.forEach(r => { dByName[r.account] = (dByName[r.account] || 0) + r.monthAmount; });
    Object.keys(byName).concat(Object.keys(dByName)).filter((v, i, a) => a.indexOf(v) === i).forEach(n => {
      const d = (dByName[n] || 0) - (byName[n] || 0);
      if (Math.abs(d) > TOL) console.log(`      ${n}: Zoho ${f2(byName[n] || 0)} vs dashboard ${f2(dByName[n] || 0)} (${f2(d)})`);
    });
    if (zLeftOut.length) console.log(`      left out on purpose: ${zLeftOut.map(a => `${a.name} ${f2(a.amount)}`).join('; ')}`);
  }

  // ---- Bills: Zoho lines (ex-VAT) = purchase rows + non-purchase accounts ----
  console.log('\nBills · Zoho bill lines (ex-VAT) split into purchase rows and non-purchase accounts');
  // A rejected bill is not a purchase (zohoBillToPurchases drops it), so it is left out of the tie as well.
  const live = (z.bills || []).filter(b => b.status !== 'void' && b.status !== 'draft' && !/rejected/i.test(b.status || '') && /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') && b.date >= '2026-08-01');
  const byMonth = {};
  live.forEach(b => { const k = b.date.slice(0, 7); (byMonth[k] = byMonth[k] || []).push(b); });
  for (const m of Object.keys(byMonth).sort()) {
    const doc = await readDoc(`zoho_proc_${m}.json`);
    const stored = (doc && doc.bills ? Object.values(doc.bills) : []).filter(b => !/rejected/i.test(b.status || ''));
    const storedIds = new Set(stored.map(b => String(b.id || b.bill_id)));
    const missing = byMonth[m].filter(b => !storedIds.has(String(b.bill_id || b.id)));
    let lines = 0, rows = 0, other = 0; const otherBy = {};
    stored.forEach(b => {
      (b.lines || []).forEach(l => {
        if (!l.total) return;
        const net = FE.billLineNet(b, l);
        lines += net;
        if (!FE.zohoLineCategory(l)) { other += net; otherBy[l.account] = (otherBy[l.account] || 0) + net; }
      });
      rows += FE.zohoBillToPurchases(b).reduce((x, r) => x + money(r.qty) * money(r.unitCost), 0);
    });
    const residual = lines - other - rows;
    const flag = Math.abs(residual) > Math.max(TOL, Math.abs(lines) * 0.001) || missing.length;
    if (flag) bad++;
    console.log(`  ${m}: ${byMonth[m].length} bills, lines ex-VAT ${f2(lines)} = purchases ${f2(rows)} + non-purchase accounts ${f2(other)}${Math.abs(residual) > TOL ? ` (residual ${f2(residual)}: bill discounts or unexplained)` : ''}${missing.length ? `, ${missing.length} bill(s) missing from the month document` : ''}${flag ? '  CHECK' : '  ✓'}`);
    if (Object.keys(otherBy).length) console.log(`      non-purchase accounts: ${Object.entries(otherBy).map(([k, v]) => `${k} ${f2(v)}`).join('; ')}`);
  }

  // ---- Payables: dashboard payables total vs Zoho AP aging ----
  console.log('\nPayables · dashboard payables (FHEntries.payables) vs Zoho AP aging');
  // The payables tile covers every bill with a balance, whatever the date filter.
  const allLive = (z.bills || []).filter(b => b.status !== 'void' && b.status !== 'draft' && /^\d{4}-\d{2}-\d{2}$/.test(b.date || ''));
  // Today in Dubai: the same day the dashboard uses for overdue and payables.
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
  const dashPay = FE.payables(allLive, null, todayKey, FE.BRANCHES);
  const dashTotal = (dashPay.suppliers || dashPay.rows || []).reduce((s, r) => s + money(r.open), 0);
  const aging = (z.apAging || []).reduce((s, r) => s + money(r.amount), 0);
  const rejected = (z.bills || []).filter(b => /rejected/i.test(b.status || '')).reduce((s, b) => s + money(+b.balance), 0);
  console.log(`  Dashboard open payables ${f2(dashTotal)}; Zoho AP aging ${f2(aging)}; difference ${f2(dashTotal - aging)}`);
  if (rejected) console.log(`      rejected bills in the bill list ${f2(rejected)} (now left out of payables)`);
  // Bills dated today are kept in the dashboard (accrual); Zoho's aging starts
  // at 1-15 days, so they are the known difference. Anything else is a bug.
  const todayBills = allLive.filter(b => b.date === todayKey && (+b.balance || 0) > 0 && !/rejected/i.test(b.status || '')).reduce((s, b) => s + (+b.balance || 0), 0);
  if (todayBills) console.log(`      bills dated today (kept, Zoho aging leaves them out) ${f2(todayBills)}`);
  if (Math.abs(dashTotal - aging - todayBills) > TOL) { bad++; console.log('      UNEXPLAINED difference ' + f2(dashTotal - aging - todayBills)); }

  // ---- Aging and cash: snapshot values ----
  console.log('\nAging and cash · Zoho snapshot');
  const sum = (arr, k) => (arr || []).reduce((s, r) => s + money(r[k]), 0);
  console.log(`  Receivables (AR aging total): ${f2(sum(z.arAging, 'amount'))}`);
  const bank = (z.bankAccounts || []).reduce((s, a) => s + money(a.balance), 0);
  console.log(`  Bank and cash balances: ${f2(bank)} across ${(z.bankAccounts || []).length} accounts`);
  console.log(`  Snapshot taken: ${z.lastSync ? new Date(z.lastSync).toISOString() : 'unknown'}`);

  console.log(`\n${bad ? bad + ' difference(s) or missing bill(s) found.' : 'No differences found in the checked figures.'}`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
