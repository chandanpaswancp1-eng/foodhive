#!/usr/bin/env node
/*
 * Loads the aggregator payout notices and monthly tax invoices read from the
 * company mailbox (growth@foodhive.ae) into the dashboard:
 *
 *   node scripts/import-mailbox.js data/agg_mailbox.json            dry run (summary and checks only)
 *   node scripts/import-mailbox.js data/agg_mailbox.json --local    writes data/entries/ (node server.js)
 *   node scripts/import-mailbox.js data/agg_mailbox.json --prod     writes the production database
 *
 * The file is { asOf, mailbox, payouts: [{ channel, periodFrom, periodTo,
 * paidOn, paid, transfers, note }], charges: [{ channel, month, charge, net,
 * vat, total }] }. It goes through api/entries.js handle() like a Finance
 * workbook (FHBooks.clean / validate), so only figures, dates and charge
 * names are stored. Before saving, each platform's payouts are checked
 * against the bank settlements already saved and any difference is printed
 * (the bank settlements win for the periods they cover).
 *
 * Partner-portal payouts (data/agg_portal.json: { asOf, portals, months: { 'YYYY-MM':
 * { payouts: [{ channel, periodFrom, periodTo, paidOn, paid, ref, note }], itemised, open:
 * [{ channel, periodFrom, periodTo, amount, dueOn, note }] } } }, or the flat list
 * { asOf, portals, payouts, open }) go through the same steps with scripts/import-portal.js (or --portal).
 */
const fs = require('fs');
const path = require('path');
const FHBooks = require('../public/fin-workbooks.js');
const { handle } = require('../api/entries.js');

async function main() {
  const a = process.argv.slice(2);
  const file = a.find(x => !x.startsWith('--'));
  if (!file) { console.error('Give the mailbox JSON file'); process.exit(1); }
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
  let raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  // A portal file keyed by month ({ asOf, portals, months: { 'YYYY-MM': { payouts, itemised, open } } }) is joined back to the flat list.
  if (raw.months) raw = FHBooks.joinPortal(raw.months, raw);
  const KIND = a.includes('--portal') || raw.portals !== undefined ? 'portal' : 'mail';
  const SRC = KIND === 'portal' ? 'portal' : 'emails';
  const err = FHBooks.validate({ fin: KIND, data: raw });
  if (err) { console.log('✗ ' + err); process.exit(1); }
  const data = FHBooks.clean(KIND, raw);
  console.log(`✓ ${FHBooks.LABELS[KIND]}: ${FHBooks.summaryOf(KIND, data)}`);
  // Cross-check with the saved bank settlements (same credits, run by run).
  const stDoc = io ? await io.readDoc(FHBooks.DOC_KEYS.settlements) : JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'entries', FHBooks.DOC_KEYS.settlements), 'utf8'));
  const st = stDoc && stDoc.data;
  let bad = 0;
  if (st) {
    // Cumulative per platform: the bank groups several transfers into one
    // credit, and notices are dated when sent, a day or two before it lands.
    const bankRows = FHBooks.payoutRows(st);
    [...new Set(bankRows.map(b => b.channel))].forEach(ch => {
      const to = bankRows.filter(b => b.channel === ch).reduce((x, b) => (b.periodTo > x ? b.periodTo : x), '');
      const mails = data.payouts.filter(p => p.channel === ch && p.periodTo <= to);
      if (!mails.length) return;
      const from = mails.reduce((x, p) => (!x || (p.periodFrom || p.periodTo) < x ? p.periodFrom || p.periodTo : x), '');
      const bank = bankRows.filter(b => b.channel === ch && b.periodTo >= from).reduce((x, b) => x + b.received, 0);
      const got = mails.reduce((x, p) => x + p.paid, 0);
      const gap = got - bank;
      if (Math.abs(gap) >= 0.01) bad++;
      console.log(`    ${ch} ${from} → ${to}: bank ${bank.toFixed(2)}, ${SRC} ${got.toFixed(2)}${Math.abs(gap) < 0.01 ? ' ✓' : ` (difference ${gap.toFixed(2)})`}`);
    });
    const after = KIND === 'portal' ? FHBooks.portalPayoutRows(data, st) : FHBooks.mailPayoutRows(data, st);
    console.log(`    ${after.length} payout run(s) after the last bank settlement: ` + after.map(r => `${r.channel} ${r.periodFrom}→${r.periodTo} ${r.received.toFixed(2)} paid ${r.receivedOn}`).join('; '));
  }
  (data.open || []).forEach(o => console.log(`    ${o.channel} ${o.periodFrom}→${o.periodTo}: ${o.amount.toFixed(2)} earned, not yet paid${o.dueOn ? ' (due ' + o.dueOn + ')' : ''}`));
  if (KIND === 'mail') Object.values(FHBooks.mailCharges(data)).forEach(c => console.log(`    ${c.channel} ${c.month}: invoiced ${c.net.toFixed(2)} ex-VAT (VAT ${c.vat.toFixed(2)})`));
  if (bad) console.log(`    ${bad} platform(s) differ from the bank settlements over the same periods; the bank settlements win for those periods`);
  if (!io) { console.log('\nDry run. Add --local or --prod to save.'); return; }
  const out = await handle({ method: 'POST', body: { fin: KIND, data, fileName: path.basename(file) } }, io);
  if (out.status !== 200) throw new Error(out.json.error);
  console.log(`    saved (${PROD ? 'production' : 'local'})`);
}
main().catch(e => { console.error(e.message); process.exit(1); });
