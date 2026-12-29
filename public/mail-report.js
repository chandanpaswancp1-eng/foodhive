/* FoodHive mailbox report (FHMail), shared by the server sync (api/_lib/mail-sync.js),
   scripts/sync-mail.js and the tests. Reads foodhive_bank_aggregator_transactions.csv,
   the report growth@foodhive.ae sends to itself: one row per bank credit (Talabat,
   noon), weekly statement (Deliveroo) or monthly tax invoice (Keeta).

   parse(text) -> { ok, error, rows, dropped, payouts, totals }
     Any row it cannot read (unknown aggregator, not AED, amount not above zero,
     no period) fails the whole file: nothing is saved. A bank reference that
     appears twice (noon sends each advice twice) is counted in `dropped`.
   payouts are shaped like the rows cleanMail() keeps in agg_mailbox.json.
   Bank references are never returned, so they cannot reach storage. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHMail = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const HEADER = ['tx_date', 'month', 'bank', 'advice_type', 'ref', 'aggregator', 'brand', 'description', 'amount', 'currency', 'status'];
  // Report aggregator name -> dashboard channel (MAIL_CHANNELS in fin-workbooks.js).
  const CHANNEL = { Talabat: 'Talabat', Deliveroo: 'Deliveroo', 'Noon Food': 'Noon', Keeta: 'Keeta 2.0' };
  const NOTE = { Talabat: 'Bank credit advices', Noon: 'Payment advices', Deliveroo: 'Weekly statement', 'Keeta 2.0': 'Monthly invoice' };
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  // "11th Dec-2026", "30th Nov 202 6", "Mon, 30 Nov 00:00" (the report's own spacing varies)
  const DM = /(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/gi;
  const ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const nextDay = d => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  const r2 = n => Math.round(n * 100) / 100;

  // RFC 4180: quoted fields, "" inside quotes, CRLF or LF, newlines inside quotes.
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
        } else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(v => v.trim() !== ''));
  }

  // The period a description covers: { from, to }, from null when only an end is named.
  // Null when the description names no date. Years missing from the text take the
  // tx_date year, moved back one year when that would put the date after the tx_date.
  function periodOf(desc, txDay) {
    const text = String(desc || '');
    const isos = [...text.matchAll(ISO)].map(m => iso(m[1], Number(m[2]), Number(m[3])));
    if (isos.length >= 2) return { from: isos[0], to: isos[1] };
    const hits = [...text.matchAll(DM)];
    if (!hits.length) return null;
    const years = hits.map(h => {
      const y = /^[-,\s]*((?:\d\s*){4})(?!\d)/.exec(text.slice(h.index + h[0].length));
      return y ? Number(y[1].replace(/\s/g, '')) : null;
    });
    const fallback = years.find(y => y != null) || Number(String(txDay).slice(0, 4));
    const dates = hits.map((h, i) => {
      const month = MON[h[2].slice(0, 3).toLowerCase()];
      let date = iso(years[i] || fallback, month, Number(h[1])), explicit = years[i] != null;
      if (!explicit && date > txDay) date = iso(Number(date.slice(0, 4)) - 1, month, Number(h[1]));
      return date;
    });
    // "01 to 04th Dec-2026": the start day has no month of its own, the end does.
    const pre = hits.length === 1 ? /(\d{1,2})\s+to\s+$/i.exec(text.slice(0, hits[0].index)) : null;
    if (dates.length === 1) {
      if (!pre) return { from: null, to: dates[0] };
      return { from: iso(dates[0].slice(0, 4), Number(dates[0].slice(5, 7)), Number(pre[1])), to: dates[0] };
    }
    let from = dates[0];
    if (from > dates[dates.length - 1]) from = iso(Number(from.slice(0, 4)) - 1, Number(from.slice(5, 7)), Number(from.slice(8, 10)));
    return { from, to: dates[dates.length - 1] };
  }

  // Payout runs: one per channel, paid day and period. periodFrom is the day after the
  // channel's previous run when the description gives none.
  function payoutsOf(rows) {
    const groups = new Map();
    rows.forEach(r => {
      const key = [r.channel, r.day, r.from || '', r.to].join('|');
      const g = groups.get(key) || { channel: r.channel, paidOn: r.day, periodFrom: r.from, periodTo: r.to, paid: 0, transfers: 0, bank: !!r.bank };
      g.paid += r.amount; g.transfers++;
      groups.set(key, g);
    });
    const out = [...groups.values()].sort((a, b) => a.channel.localeCompare(b.channel) || a.periodTo.localeCompare(b.periodTo) || a.paidOn.localeCompare(b.paidOn));
    const last = {};
    out.forEach(p => {
      if (!p.periodFrom) p.periodFrom = last[p.channel] ? nextDay(last[p.channel]) : p.periodTo;
      last[p.channel] = p.periodTo;
      p.paid = r2(p.paid);
      p.note = NOTE[p.channel] || '';
    });
    return out;
  }

  function fail(error) { return { ok: false, error, rows: [], dropped: 0, payouts: [], totals: {} }; }

  function parse(text) {
    const grid = parseCsv(String(text || '').replace(/^﻿/, ''));
    if (!grid.length) return fail('The report is empty');
    const head = grid[0].map(h => h.trim());
    if (head.length !== HEADER.length || HEADER.some(h => !head.includes(h))) return fail('The report columns changed: ' + head.join(', '));
    const at = name => head.indexOf(name);
    const rows = [], problems = [], seen = new Set();
    let dropped = 0;
    grid.slice(1).forEach((r, i) => {
      const v = name => String(r[at(name)] == null ? '' : r[at(name)]).trim();
      const line = i + 2;
      const channel = CHANNEL[v('aggregator')];
      if (!channel) { problems.push(`line ${line}: unknown aggregator "${v('aggregator')}"`); return; }
      const day = v('tx_date');
      if (!DAY.test(day)) { problems.push(`line ${line}: bad date`); return; }
      if (v('currency') !== 'AED') { problems.push(`line ${line}: currency ${v('currency')}`); return; }
      const amount = Number(v('amount'));
      if (!isFinite(amount) || amount <= 0) { problems.push(`line ${line}: amount must be above zero`); return; }
      const ref = v('ref');
      if (ref && seen.has(ref)) { dropped++; return; }
      if (ref) seen.add(ref);
      const period = periodOf(v('description'), day);
      if (!period || !DAY.test(period.to) || (period.from && !DAY.test(period.from))) { problems.push(`line ${line}: no period in the description`); return; }
      // A bank credit (Talabat's Bank Credit Advice, noon's payment advice) is money in the bank;
      // statements and invoices (Deliveroo, Keeta) are what the platform says it owes.
      const advice = v('advice_type');
      rows.push({ channel, day, from: period.from, to: period.to, amount: r2(amount), bank: !/statement|invoice/i.test(advice) });
    });
    if (problems.length) return fail(problems.slice(0, 5).join('; ') + (problems.length > 5 ? ` (+${problems.length - 5} more)` : ''));
    if (!rows.length) return fail('The report has no rows');
    const totals = {};
    rows.forEach(r => {
      const t = totals[r.channel] || (totals[r.channel] = { rows: 0, amount: 0 });
      t.rows++; t.amount = r2(t.amount + r.amount);
    });
    return { ok: true, error: null, rows: rows.length, dropped, payouts: payoutsOf(rows), totals };
  }

  // Replace the stored payouts a fresh report covers (per channel, by period end), keep the rest.
  function mergePayouts(oldList, fresh) {
    const span = {};
    fresh.forEach(p => {
      const s = span[p.channel] || (span[p.channel] = { from: p.periodFrom, to: p.periodTo });
      if (p.periodFrom < s.from) s.from = p.periodFrom;
      if (p.periodTo > s.to) s.to = p.periodTo;
    });
    const kept = (oldList || []).filter(p => !(span[p.channel] && p.periodTo >= span[p.channel].from && p.periodTo <= span[p.channel].to));
    return kept.concat(fresh).sort((a, b) => a.channel.localeCompare(b.channel) || a.periodTo.localeCompare(b.periodTo) || a.paidOn.localeCompare(b.paidOn));
  }

  /* ---- Talabat read straight from the mailbox (Sync Now), between two reports ----
     A Talabat "Your payment is on the way" notice counts once Emirates NBD has
     sent a credit advice of the same amount: the report's own rule. */
  const DIRECT_NOTE = 'Bank credit advices (read on sync)';
  const flat = t => String(t || '').replace(/\s+/g, ' ').trim();
  const money = t => Number(String(t).replace(/,/g, ''));

  // { brand, amount, desc } from a payment notice, null for any other mail (a "rolled over" notice is not money).
  function parseNotice(subject, text) {
    const s = /^\s*Your payment is on the way\s*\|\s*(.+?)\s*$/i.exec(String(subject || ''));
    if (!s) return null;
    const body = flat(text);
    const a = /Total amount:\s*AED\s*([\d,]+(?:\.\d+)?)/i.exec(body);
    const d = /Description:\s*(.+?)\s*Beneficiary name:/i.exec(body);
    if (!a || !d) return null;
    const amount = r2(money(a[1]));
    return isFinite(amount) && amount > 0 ? { brand: s[1], amount, desc: d[1] } : null;
  }

  // { ref, day, amount } from an Emirates NBD credit advice, null when it is not one in AED.
  function parseCredit(text) {
    const body = flat(text);
    const ref = /Transaction Reference\s*:?\s*(\w+)/i.exec(body);
    const date = /Transaction Date\s*:?\s*(\d{2})-(\d{2})-(\d{4})/i.exec(body);
    const amt = /Payment Amount\s*:?\s*([\d,]+(?:\.\d+)?)/i.exec(body);
    const cur = /Payment Currency\s*:?\s*([A-Z]{3})/.exec(body);
    if (!ref || !date || !amt || !cur || cur[1] !== 'AED') return null;
    const amount = r2(money(amt[1]));
    return isFinite(amount) && amount > 0 ? { ref: ref[1], day: iso(date[3], Number(date[2]), Number(date[1])), amount } : null;
  }

  // notices: [{ subject, text, day }] (day = the Dubai day the mail arrived); credits: [{ text }].
  // -> { payouts, waiting }: runs shaped like the report's, and the notices with no bank credit yet.
  // Each mail arrives two or three times, so a repeated notice (same brand, amount,
  // description and day) and a repeated bank reference count once.
  function directRuns(notices, credits) {
    const seenRef = new Set(), bank = [];
    (credits || []).forEach(c => {
      const p = parseCredit(c.text);
      if (!p || seenRef.has(p.ref)) return;
      seenRef.add(p.ref); bank.push({ day: p.day, amount: p.amount, used: false });
    });
    bank.sort((a, b) => a.day.localeCompare(b.day));
    const seen = new Set(), rows = [], waiting = [];
    (notices || []).slice().sort((a, b) => String(a.day).localeCompare(String(b.day))).forEach(m => {
      const p = parseNotice(m.subject, m.text);
      if (!p || !DAY.test(m.day || '')) return;
      const key = [p.brand, p.amount, p.desc, m.day].join('|');
      if (seen.has(key)) return;
      seen.add(key);
      const period = periodOf(p.desc, m.day);
      // The credit lands the day of the notice or within 3 days (a day early allowed: the two mails are not ordered).
      const from = new Date(Date.parse(m.day + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
      const to = new Date(Date.parse(m.day + 'T00:00:00Z') + 3 * 864e5).toISOString().slice(0, 10);
      const hit = period && DAY.test(period.to) ? bank.find(c => !c.used && c.amount === p.amount && c.day >= from && c.day <= to) : null;
      if (!hit) { waiting.push({ brand: p.brand, amount: p.amount, day: m.day }); return; }
      hit.used = true;
      rows.push({ channel: 'Talabat', day: hit.day, from: period.from, to: period.to, amount: p.amount, bank: true });
    });
    const payouts = payoutsOf(rows);
    payouts.forEach(p => { p.note = DIRECT_NOTE; });
    return { payouts, waiting };
  }

  // Add the runs read direct to the stored payouts. They only continue the series:
  // a run the report already covers (period end up to its last Talabat run) is left
  // to the report, and a run read again replaces its earlier copy.
  function mergeDirect(stored, runs) {
    const report = (stored || []).filter(p => p.note !== DIRECT_NOTE);
    const lastTo = report.filter(p => p.channel === 'Talabat').reduce((x, p) => (p.periodTo > x ? p.periodTo : x), '');
    const fresh = (runs || []).filter(p => p.periodTo > lastTo);
    const again = new Set(fresh.map(p => p.periodTo));
    const kept = (stored || []).filter(p => p.note === DIRECT_NOTE && p.periodTo > lastTo && !again.has(p.periodTo));
    const direct = kept.concat(fresh).sort((a, b) => a.periodTo.localeCompare(b.periodTo) || a.paidOn.localeCompare(b.paidOn));
    // Talabat's notices say only "till": each period starts the day after the one before it.
    let before = lastTo, cur = '';
    direct.forEach(p => {
      if (p.periodTo !== cur) { if (cur) before = cur; cur = p.periodTo; }
      if (before) p.periodFrom = nextDay(before);
    });
    return report.concat(direct).sort((a, b) => a.channel.localeCompare(b.channel) || a.periodTo.localeCompare(b.periodTo) || a.paidOn.localeCompare(b.paidOn));
  }

  return { HEADER, CHANNEL, parseCsv, periodOf, parse, payoutsOf, mergePayouts, nextDay, DIRECT_NOTE, parseNotice, parseCredit, directRuns, mergeDirect };
});
