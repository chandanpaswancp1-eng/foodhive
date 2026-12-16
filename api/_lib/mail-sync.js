/* Mailbox report sync (CLAUDE.md "Mailbox report sync"). Reads the newest
 * foodhive_bank_aggregator_transactions.csv from growth@foodhive.ae, checks it
 * (public/mail-report.js), and merges its payout runs into agg_mailbox.json.
 * Shared by api/sync-mail.js and scripts/sync-mail.js.
 *
 * io: { readDoc(key), writeDoc(key, doc), withLock(name, fn) } (the Neon store
 * on Vercel; data/entries/ files in scripts). source(): the newest report
 * { messageId, csv } or null. A run that cannot save changes nothing and
 * records why in mail_sync.json. */
const FHMail = require('../../public/mail-report.js');
const FHBooks = require('../../public/fin-workbooks.js');
const FHEntries = require('../../public/finance-entries.js');
const gmail = require('./gmail');

const STATE_KEY = 'mail_sync.json';
const { SENDER, REPORT_FILE } = gmail;

// Bank credits in the settlements workbook vs the report's runs, per channel,
// over the report's periods. Warnings only: the bank settlements win for the
// periods they cover (CLAUDE.md), and a difference must not stop every sync.
function settlementWarnings(payouts, st) {
  if (!st) return [];
  const bank = FHBooks.payoutRows(st);
  const out = [];
  [...new Set(bank.map(b => b.channel))].forEach(ch => {
    const to = bank.filter(b => b.channel === ch).reduce((x, b) => (b.periodTo > x ? b.periodTo : x), '');
    const mine = payouts.filter(p => p.channel === ch && p.periodTo <= to);
    if (!mine.length) return;
    const from = mine.reduce((x, p) => (!x || p.periodFrom < x ? p.periodFrom : x), '');
    const bankSum = bank.filter(b => b.channel === ch && b.periodTo >= from).reduce((x, b) => x + b.received, 0);
    const reportSum = mine.reduce((x, p) => x + p.paid, 0);
    if (Math.abs(reportSum - bankSum) >= 0.01) out.push(`${ch} ${from} to ${to}: bank ${bankSum.toFixed(2)}, report ${reportSum.toFixed(2)}`);
  });
  return out;
}

async function runMailSync({ io, source, force = false, now = Date.now() }) {
  const state = (await io.readDoc(STATE_KEY)) || {};
  const fail = async error => {
    await io.writeDoc(STATE_KEY, { ...state, lastRunAt: now, error, errorAt: now });
    return { ok: false, error };
  };

  let report;
  try {
    report = await source();
  } catch (e) {
    return fail(e.message);
  }
  if (!report) return fail('No report email found in ' + SENDER);

  if (!force && state.lastOkAt && report.messageId === state.lastMessageId) {
    await io.writeDoc(STATE_KEY, { ...state, lastRunAt: now, error: null });
    return { ok: true, unchanged: true, messageId: report.messageId };
  }

  const parsed = FHMail.parse(report.csv);
  if (!parsed.ok) return fail(parsed.error);

  return io.withLock('entries', async () => {
    const old = (await io.readDoc(FHBooks.DOC_KEYS.mail)) || {};
    const oldData = FHBooks.clean('mail', old.data || { payouts: [], charges: [] });
    const asOf = parsed.payouts.reduce((x, p) => (p.paidOn > x ? p.paidOn : x), '');
    const data = FHBooks.clean('mail', {
      asOf,
      mailbox: SENDER,
      payouts: FHMail.mergePayouts(oldData.payouts, parsed.payouts),
      charges: oldData.charges
    });
    const err = FHBooks.validate({ fin: 'mail', data });
    if (err) return fail(err);

    const changed = JSON.stringify(data) !== JSON.stringify(oldData);
    if (changed) {
      await io.writeDoc(FHBooks.DOC_KEYS.mail, { data, fileName: REPORT_FILE, savedAt: now });
      // Open pages refetch when this stamp moves (settings refsAt), as entries.js does for other workbooks.
      const ix = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { fin_mail: now });
      ix.finInfo = Object.assign({}, ix.finInfo || {}, { mail: { asOf, summary: FHBooks.summaryOf('mail', data), savedAt: now } });
      await io.writeDoc(FHEntries.REF_INDEX_KEY, ix);
    }

    const st = await io.readDoc(FHBooks.DOC_KEYS.settlements);
    const warnings = settlementWarnings(parsed.payouts, st && st.data);
    const summary = {
      messageId: report.messageId || null,
      receivedAt: report.receivedAt || null,
      rows: parsed.rows,
      dropped: parsed.dropped,
      totals: parsed.totals,
      payoutRuns: parsed.payouts.length,
      changed,
      warnings
    };
    await io.writeDoc(STATE_KEY, { ...summary, lastMessageId: summary.messageId, lastRunAt: now, lastOkAt: now, error: null, errorAt: null });
    return { ok: true, unchanged: false, ...summary };
  });
}

module.exports = { runMailSync, settlementWarnings, STATE_KEY };
