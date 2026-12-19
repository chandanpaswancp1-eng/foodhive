#!/usr/bin/env node
/* HR & Payroll deck (PowerPoint) from the staff salary sheet.
     node scripts/hr-deck.js "<salary sheet.xlsx>" [--out file.pptx] [--month YYYY-MM] [--base URL] [--no-sales]
   Rules come from public/hr.js (FHHR), the same as the dashboard's HR page.
   Net Sales per month (payroll %) come from the dashboard's /api/orders
   (--base, default production); --no-sales skips them. The deck holds names
   and salaries: it is written locally and never uploaded. Bank, passport,
   Emirates ID, MOL and mobile numbers are not in it (only on file / missing). */
const os = require('os');
const path = require('path');
const XLSX = require('xlsx-js-style');
const PptxGenJS = require('pptxgenjs');
const HR = require('../public/hr.js');
const Deck = require('../public/hr-deck.js');

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const file = args.find((a, i) => !a.startsWith('--') && !['--out', '--month', '--base'].includes(args[i - 1]));
if (!file) { console.error('Usage: node scripts/hr-deck.js "<salary sheet.xlsx>" [--out file.pptx] [--month YYYY-MM] [--base URL] [--no-sales]'); process.exit(1); }
const BASE = opt('--base') || 'https://foodhive-ops-dashboard.vercel.app';

async function netSalesByMonth(months) {
  const out = {};
  let first = null;
  for (const m of months) {
    const [y, mo] = m.split('-').map(Number);
    const to = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    const r = await fetch(`${BASE}/api/orders?from=${m}-01&to=${to}`, { headers: process.env.AUDIT_PIN ? { 'X-HR-Pin': process.env.AUDIT_PIN } : {} }); // needs a sign-in: env AUDIT_PIN
    if (!r.ok) throw new Error(`/api/orders ${m}: HTTP ${r.status}`);
    const j = await r.json();
    const orders = (j.orders || []).filter(o => !o.cancelled);
    out[m] = orders.reduce((s, o) => s + (o.netSales || 0), 0);
    const f = orders.map(o => o.receivedAt).sort()[0];
    if (f && (!first || f < first)) first = f;
  }
  return { net: out, first: first ? new Date(new Date(first).getTime() + 4 * 3600e3).toISOString().slice(0, 10) : null };
}

(async () => {
  const wb = XLSX.readFile(file);
  const sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
  const parsed = HR.parseWorkbook(sheets, { fileName: path.basename(file) });
  if (parsed.error) { console.error(parsed.error); process.exit(1); }
  const r = HR.cleanRoster(parsed);
  const month = opt('--month') || r.months[r.months.length - 1];
  let sales = { net: {}, first: null };
  if (!args.includes('--no-sales')) {
    try { sales = await netSalesByMonth(r.months); } catch (e) { console.warn('Net Sales not loaded:', e.message); }
  }
  const ctx = Deck.context(r, { month, netByMonth: sales.net, firstSalesDay: sales.first });
  const px = new PptxGenJS();
  const slides = Deck.pptx(px, ctx);
  const out = opt('--out') || path.join(os.homedir(), 'Downloads', Deck.fileName(ctx));
  await px.writeFile({ fileName: out });
  console.log(`Wrote ${out}\n  ${slides} slides, ${r.staff.length} staff, ${r.months.length} months, ${ctx.checks.length} checks; Net Sales ${Object.keys(sales.net).length ? 'loaded' : 'not loaded'}.`);
})().catch(e => { console.error(e); process.exit(1); });
