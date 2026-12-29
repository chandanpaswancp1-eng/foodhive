#!/usr/bin/env node
/*
 * Runs the mailbox report sync from the command line (same steps as /api/sync-mail):
 *
 *   node scripts/sync-mail.js                          dry run: reads the newest report from Gmail, checks it, writes nothing
 *   node scripts/sync-mail.js --file report.csv        dry run on a downloaded copy of the report
 *   node scripts/sync-mail.js --local --file report.csv  writes data/entries/ (node server.js)
 *   node scripts/sync-mail.js --direct                 dry run of Talabat's own mails (add --local / --prod to save)
 *   node scripts/sync-mail.js --prod                   writes the production database (Gmail env from .env)
 *
 * --local and --prod save; without them nothing is written. --force saves even when the
 * report is the one already loaded.
 */
const fs = require('fs');
const path = require('path');

function loadEnv() {
  for (const f of ['.env', '.env.local']) {
    const p = path.join(__dirname, '..', f);
    if (!fs.existsSync(p)) continue;
    for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

async function main() {
  const a = process.argv.slice(2);
  const PROD = a.includes('--prod'), LOCAL = a.includes('--local'), FORCE = a.includes('--force');
  const fileIx = a.indexOf('--file');
  const file = fileIx >= 0 ? a[fileIx + 1] : null;
  loadEnv(); // Gmail settings for a live read; local saves still go to data/entries/ only
  const FHMail = require('../public/mail-report.js');
  const gmail = require('../api/_lib/gmail');
  const { runMailSync } = require('../api/_lib/mail-sync');

  let io;
  if (PROD) {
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

  const source = file
    ? async () => ({ messageId: 'file:' + path.basename(file), csv: fs.readFileSync(file, 'utf8') })
    : gmail.latestReport;

  if (a.includes('--direct')) {
    // Talabat's own mails (payment notices matched to Emirates NBD credit advices).
    if (!LOCAL && !PROD) {
      const mail = await gmail.talabatMail();
      const { payouts, waiting } = FHMail.directRuns(mail.notices, mail.credits);
      console.log(`${mail.notices.length} notice mails, ${mail.credits.length} credit advices, ${mail.refused} refused (sender check)`);
      payouts.forEach(p => console.log(`    paid ${p.paidOn}, sales till ${p.periodTo}: AED ${p.paid.toFixed(2)}, ${p.transfers} transfers`));
      waiting.forEach(w => console.log(`    waiting for the bank: ${w.brand}, AED ${w.amount.toFixed(2)} (${w.day})`));
      console.log('Dry run: nothing saved. Add --local or --prod to save (only runs after the report\'s last Talabat run are kept).');
      return;
    }
    const d = await require('../api/_lib/mail-sync').runDirectMail({ io, notices: gmail.talabatMail });
    if (!d.ok) { console.log('✗ ' + d.error); process.exit(1); }
    console.log(`✓ ${d.runs} run(s) since the report, ${d.transfers} transfers, AED ${d.amount.toFixed(2)}, ${d.waiting} waiting, ${d.changed ? 'saved' : 'no change'}`);
    return;
  }

  if (!LOCAL && !PROD) {
    // Dry run: parse and check only, nothing saved.
    const report = await source();
    if (!report) { console.log('No report email found.'); process.exit(1); }
    const parsed = FHMail.parse(report.csv);
    if (!parsed.ok) { console.log('✗ ' + parsed.error); process.exit(1); }
    console.log(`✓ ${report.messageId}: ${parsed.rows} rows, ${parsed.dropped} repeated advice(s) dropped`);
    Object.entries(parsed.totals).forEach(([ch, t]) => console.log(`    ${ch}: ${t.rows} rows, AED ${t.amount.toFixed(2)}`));
    console.log(`    ${parsed.payouts.length} payout runs; latest paid ${parsed.payouts.reduce((x, p) => (p.paidOn > x ? p.paidOn : x), '')}`);
    console.log('Dry run: nothing saved. Add --local or --prod to save.');
    return;
  }

  const out = await runMailSync({ io, source, force: FORCE || !!file });
  if (!out.ok) { console.log('✗ ' + out.error); process.exit(1); }
  if (out.unchanged) { console.log(`✓ Report ${out.messageId} is already loaded: nothing to do.`); return; }
  console.log(`✓ ${out.rows} rows, ${out.payoutRuns} payout runs, ${out.changed ? 'saved' : 'no change to the saved payouts'}`);
  out.warnings.forEach(w => console.log('    difference vs bank settlements: ' + w));
}

main().catch(e => { console.error(e.message); process.exit(1); });
