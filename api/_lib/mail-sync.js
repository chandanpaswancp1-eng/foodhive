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
const { publicError } = require('./errors');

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

// Saves agg_mailbox.json and moves the stamp open pages refetch on (settings
// refsAt), as entries.js does for other workbooks. Call inside the entries lock.
async function saveMail(io, data, now) {
  await io.writeDoc(FHBooks.DOC_KEYS.mail, { data, fileName: REPORT_FILE, savedAt: now });
  const ix = Object.assign({}, (await io.readDoc(FHEntries.REF_INDEX_KEY)) || {}, { fin_mail: now });
  ix.finInfo = Object.assign({}, ix.finInfo || {}, { mail: { asOf: data.asOf, summary: FHBooks.summaryOf('mail', data), savedAt: now } });
  await io.writeDoc(FHEntries.REF_INDEX_KEY, ix);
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
    return fail(publicError(e));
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
    if (changed) await saveMail(io, data, now);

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
    await io.writeDoc(STATE_KEY, { ...summary, lastMessageId: summary.messageId, lastRunAt: now, lastOkAt: now, error: null, errorAt: null, direct: state.direct });
    return { ok: true, unchanged: false, ...summary };
  });
}

// Talabat between two reports (CLAUDE.md "Mailbox report sync"): payment notices
// matched to Emirates NBD credit advices, read straight from the mailbox.
// notices(): { notices, credits, refused } (gmail.talabatMail). Never throws; a
// failed read saves nothing and is recorded in mail_sync.json `direct`.
async function runDirectMail({ io, notices, now = Date.now() }) {
  const record = async direct => {
    const state = (await io.readDoc(STATE_KEY)) || {};
    await io.writeDoc(STATE_KEY, { ...state, direct: { at: now, ...direct } });
    return direct;
  };
  try {
    const mail = await notices();
    const { payouts, waiting } = FHMail.directRuns(mail.notices, mail.credits);
    const out = await io.withLock('entries', async () => {
      const old = (await io.readDoc(FHBooks.DOC_KEYS.mail)) || {};
      const oldData = FHBooks.clean('mail', old.data || { payouts: [], charges: [] });
      const merged = FHMail.mergeDirect(oldData.payouts, payouts);
      const mine = merged.filter(p => p.note === FHMail.DIRECT_NOTE);
      const asOf = mine.reduce((x, p) => (p.paidOn > x ? p.paidOn : x), oldData.asOf || '');
      const data = FHBooks.clean('mail', { asOf, mailbox: oldData.mailbox || SENDER, payouts: merged, charges: oldData.charges });
      const err = FHBooks.validate({ fin: 'mail', data });
      if (err) return { ok: false, error: err };
      const changed = JSON.stringify(data) !== JSON.stringify(oldData);
      if (changed) await saveMail(io, data, now);
      return {
        ok: true, changed, runs: mine.length,
        transfers: mine.reduce((x, p) => x + (p.transfers || 0), 0),
        amount: Math.round(mine.reduce((x, p) => x + p.paid, 0) * 100) / 100,
        waiting: waiting.length, refused: mail.refused || 0
      };
    });
    return await record(out);
  } catch (e) {
    const direct = { ok: false, error: publicError(e) };
    return record(direct).catch(() => direct);
  }
}

// Sync Now's part: read the newest report, then (when `notices` is given)
// Talabat's own mails, under one deadline so the refresh never hangs on Gmail.
// Never throws; a missing Gmail setup is a quiet skip.
// shortcut: a run that hits the deadline keeps going in the background and is
// picked up by the next Sync Now (idempotent by message id), no retry here.
async function mailSyncForRefresh({ io, source, configured, notices, timeoutMs = 25000, now = Date.now() }) {
  if (!configured()) return { skipped: 'Gmail not configured' };
  let timer;
  const deadline = new Promise(resolve => { timer = setTimeout(() => resolve({ ok: false, error: 'Bank report read timed out' }), timeoutMs); });
  const both = async () => {
    const report = await runMailSync({ io, source, now }).catch(e => ({ ok: false, error: publicError(e) }));
    return notices ? { ...report, direct: await runDirectMail({ io, notices, now }) } : report;
  };
  try {
    return await Promise.race([both(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function mailSyncFacts(st, gmailOn) {
  if (st && st.__error) return { configured: true, error: st.__error };
  if (!gmailOn) return { configured: false };
  if (!st) return { configured: true, note: 'Not run yet' };
  if (st.error) return { configured: true, error: st.error, lastSync: st.errorAt || null };
  const grand = Object.values(st.totals || {}).reduce((a, t) => a + t.amount, 0);
  const day = st.receivedAt ? new Date(st.receivedAt + 4 * 3600000).toISOString().slice(0, 10) : '–';
  const warn = (st.warnings || []).length ? ` · ${st.warnings.length} difference(s) vs bank settlements` : '';
  const d = st.direct;
  const direct = !d ? '' : d.error ? ` · Talabat mails: ${d.error}` : ` · Talabat since the report: ${d.runs || 0} run(s), AED ${(d.amount || 0).toFixed(2)}${d.waiting ? `, ${d.waiting} notice(s) waiting for the bank` : ''}`;
  return { configured: true, lastSync: st.lastRunAt, records: st.rows || null, note: `Report of ${day} · ${st.rows || 0} rows · AED ${grand.toFixed(2)}${warn}${direct}`.slice(0, 200) };
}

module.exports = { runMailSync, runDirectMail, mailSyncForRefresh, mailSyncFacts, settlementWarnings, STATE_KEY };
