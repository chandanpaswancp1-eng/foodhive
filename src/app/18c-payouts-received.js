// Payouts Received (#payouts, user 22 Dec 2026): the money the aggregators paid
// (bank settlements, bank credit advices, partner portals, payment emails),
// taken as income in the month it was paid and as money in the bank, set
// against Zoho Books. Compares only: nothing is written to Zoho.
// Rows: FHBooks.mergePayouts without Zoho rows (each credit once, company-wide);
// matching: FHBooks.matchZohoPayouts.
const PRV = { key: '', m: null };
const PRV_SRC = { bank: 'Bank', email: 'Email', portal: 'Portal' };
function prMatch() {
  const saved = k => (FB.docs[k] && FB.docs[k].savedAt) || 0;
  const p = FE.zoho.payouts;
  const key = [saved('settlements'), saved('mail'), saved('portal'), p ? p.checkedAt || 1 : 0].join('|');
  if (PRV.key !== key) {
    const pays = FHBooks.mergePayouts([], fbDoc('settlements'), fbDoc('mail'), fbDoc('portal'));
    PRV.m = FHBooks.matchZohoPayouts(pays, (p && p.transfers) || []);
    PRV.key = key;
  }
  return PRV.m;
}
function renderPayoutsReceived() {
  feLoadZoho([]);
  const acctReady = feEnsure(['acct']);
  const m = prMatch();
  const [from, to] = feRange();
  const inDates = d => d >= from && d <= to;
  const chOk = c => eq(c, S.f.channel);
  const rows = m.rows.filter(r => chOk(r.channel));
  const sel = rows.filter(r => inDates(String(r.receivedOn)));
  const sumOf = (list, f) => list.reduce((a, r) => a + (+f(r) || 0), 0);
  const received = sumOf(sel, r => r.received);
  const booked = sel.filter(r => r.status === 'zoho'), missing = sel.filter(r => r.status === 'missing');
  const unbookedAll = rows.filter(r => r.status === 'missing');
  const z = S.zoho, has = !!(z && z.lastSync);
  const bank = has ? (z.bankAccounts || []).filter(a => a.type === 'bank').reduce((s, a) => s + (+a.balance || 0), 0) : null;
  const notYet = sumOf(unbookedAll, r => r.received);
  // Zoho income is by calendar month, so the comparison uses whole months.
  const months = FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const trend = new Map(((has && z.trend) || []).map(t => [t.key, +t.income || 0]));
  const zInc = has ? months.reduce((a, k) => a + (trend.get(k) || 0), 0) : null;
  const recMonths = sumOf(rows.filter(r => months.includes(String(r.receivedOn).slice(0, 7))), r => r.received);
  const channelPicked = S.f.channel && S.f.channel !== 'All' && !(Array.isArray(S.f.channel) && !S.f.channel.length);
  const loading = fbDoc('settlements') === null && FB.req.settlements;
  kpis('kpi-payouts', [
    ['Payouts Received', money(received), false, null, false, `${cnt(sel.length)} payouts paid ${from} to ${to}.`],
    ['Zoho Income', zInc == null ? '–' : money(zInc), false, null, false, `Zoho Books income for ${months.join(', ')} (all income Zoho booked, not only aggregators).`],
    ['Received vs Zoho Income', zInc == null || channelPicked ? '–' : money(recMonths / 1.05 - zInc), false, null, false, `Payouts paid in ${months.join(', ')} ex-VAT (${money(recMonths)} ÷ 1.05 = ${money(recMonths / 1.05)}; Zoho income is booked ex-VAT) less Zoho income for the same months. Positive: more money came in than Zoho shows as income.${channelPicked ? ' Not shown for one platform: Zoho income is not split by platform.' : ''}`],
    ['Booked in Zoho', money(sumOf(booked, r => r.received)), false, null, false, `${cnt(booked.length)} payouts with a Zoho transfer of the same platform within AED 1 and 5 days.`],
    ['Not in Zoho', `${money(sumOf(missing, r => r.received))}${missing.length ? ` <small class="kv-note">${cnt(missing.length)}</small>` : ''}`, false, null, false, `${cnt(missing.length)} payouts in the dates that Zoho has not booked.`],
    ['Zoho Bank Balance', bank == null ? '–' : money(bank), false, null, false, 'Sum of the bank account balances in Zoho Books today.'],
    ['Not Yet in Zoho', money(notYet), false, null, false, `${cnt(unbookedAll.length)} payouts received on any date that Zoho has not booked.`],
    ['Adjusted Bank Balance', bank == null ? '–' : money(bank + notYet), false, null, false, "Zoho's bank balance today plus the payouts Zoho has not booked, taking each payout as money in the bank. Not a bank statement."]
  ]);
  const zAt = FE.zoho.payouts && FE.zoho.payouts.checkedAt;
  $('#pr-note').innerHTML = (loading ? 'Loading payouts… ' : '') + `The bank figure is Zoho's balance plus money Zoho has not booked, not a bank statement.${zAt ? ` Zoho transfers read ${new Date(zAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : ''}`;

  // By month and platform (month paid), with Zoho income per month.
  const byM = new Map();
  sel.forEach(r => {
    const k = String(r.receivedOn).slice(0, 7);
    const x = byM.get(k) || byM.set(k, { month: k, ch: {}, received: 0, inZoho: 0, missing: 0 }).get(k);
    const c = x.ch[r.channel] || (x.ch[r.channel] = { received: 0, inZoho: 0, missing: 0 });
    const v = +r.received || 0;
    [x, c].forEach(o => { o.received += v; o[r.status === 'zoho' ? 'inZoho' : 'missing'] += v; });
  });
  const mRows = [];
  [...byM.values()].sort((a, b) => a.month.localeCompare(b.month)).forEach(x => {
    const inc = has && !channelPicked && trend.has(x.month) ? trend.get(x.month) : null;
    // As the tile: the whole month's payouts ex-VAT against Zoho's whole-month income
    // (the Received column is VAT-inclusive and only the dates picked).
    const diff = inc == null ? null : sumOf(rows.filter(r => String(r.receivedOn).slice(0, 7) === x.month), r => r.received) / 1.05 - inc;
    mRows.push({ total: true, month: x.month, channel: 'All platforms', received: x.received, inZoho: x.inZoho, missing: x.missing, inc, diff });
    Object.entries(x.ch).sort((a, b) => b[1].received - a[1].received).forEach(([ch, c]) => mRows.push({ month: x.month, channel: ch, received: c.received, inZoho: c.inZoho, missing: c.missing, inc: null }));
  });
  const mLabel = k => new Date(k + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  $('#pr-months').innerHTML = mRows.length ? `<table class="fe-table" id="pr-months-t"><thead><tr><th scope="col">Month paid</th><th scope="col">Platform</th><th scope="col" class="num">Received</th><th scope="col" class="num">In Zoho</th><th scope="col" class="num">Not in Zoho</th><th scope="col" class="num">Zoho income</th><th scope="col" class="num" title="The whole month's payouts ÷ 1.05, less Zoho income for the month">Month received ex-VAT − Zoho income</th></tr></thead><tbody>${mRows.map(r => `<tr${r.total ? ' class="fe-total"' : ''}><td>${r.total ? `<b>${mLabel(r.month)}</b>` : ''}</td><td>${esc(r.channel)}</td><td class="num">${money(r.received)}</td><td class="num">${money(r.inZoho)}</td><td class="num">${money(r.missing)}</td><td class="num">${r.inc == null ? '' : money(r.inc)}</td><td class="num">${r.diff == null ? '' : money(r.diff)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No payouts paid in these dates.</p>';

  const day = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');
  const list = sel.slice().sort((a, b) => String(b.receivedOn).localeCompare(String(a.receivedOn)));
  $('#pr-rows').innerHTML = list.length ? `<table class="fe-table" id="pr-rows-t"><thead><tr><th scope="col">Paid on</th><th scope="col">Platform</th><th scope="col">Sales period</th><th scope="col" class="num">Amount</th><th scope="col">Source</th><th scope="col">Zoho</th></tr></thead><tbody>${list.map(r => `<tr><td>${day(r.receivedOn)}</td><td>${esc(r.channel)}</td><td>${day(r.periodFrom)} – ${day(r.periodTo)}</td><td class="num">${money(r.received)}</td><td><span class="fe-badge blue">${esc(PRV_SRC[r.source] || r.source || '')}</span></td><td>${r.status === 'zoho' ? `<span class="fe-badge ok">In Zoho</span> <span class="muted small">${day(r.zoho.date)}${r.zoho.to ? ' · ' + esc(r.zoho.to) : ''}${r.zoho.parts ? ' · ' + r.zoho.parts + ' transfers' : ''}</span>` : '<span class="fe-badge bad">Not in Zoho</span>'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No payouts paid in these dates.</p>';

  const zOnly = m.zohoOnly.filter(t => chOk(t.channel) && inDates(String(t.date))).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  $('#pr-zoho').innerHTML = zOnly.length ? `<table class="fe-table" id="pr-zoho-t"><thead><tr><th scope="col">Date</th><th scope="col">Platform</th><th scope="col" class="num">Amount</th><th scope="col">From account</th><th scope="col">To account</th></tr></thead><tbody>${zOnly.map(t => `<tr><td>${day(t.date)}</td><td>${esc(t.channel)}</td><td class="num">${money(t.amount)}</td><td>${esc(t.account || '')}</td><td>${esc(t.to || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Every Zoho transfer in these dates matches a payout.</p>';
  ['pr-months-t', 'pr-rows-t', 'pr-zoho-t'].forEach(id => pageRows(document.getElementById(id), { key: id }));

  // Tie-out with Cash & Receivables: the same payouts and orders it matches
  // (feRecvInputs), split by the sales each payout paid (FHEntries.receivables paid).
  const { pays: rp, orders: ro } = feRecvInputs('All', null);
  const rv = FHEntries.receivables(ro, rp, dkey, feCostFor, from, to, feToday(), FHCommission.payoutDue);
  const tie = rv.channels.filter(c => chOk(c.channel)).map(c => {
    const s = FHEntries.receivableSummary(c);
    return { channel: c.channel, here: s.paidIn - s.paidOther, other: s.paidOther, earlier: s.paidEarlier, later: s.paidLater, extra: s.paidExtra, outside: s.paidOutside, received: s.received };
  }).filter(r => ['here', 'other', 'earlier', 'later', 'extra', 'outside', 'received'].some(k => Math.abs(r[k]) > 0.005)).sort((a, b) => b.here - a.here);
  const tot = ['here', 'other', 'earlier', 'later', 'extra', 'outside', 'received'].reduce((o, k) => (o[k] = sumOf(tie, r => r[k]), o), { channel: 'Total' });
  const tm = v => (Math.abs(v) > 0.005 ? money(v) : '–');
  const tieRow = (r, b) => `<tr${b ? ' class="fe-total"' : ''}><td>${b ? '<b>Total</b>' : esc(r.channel)}</td><td class="num">${tm(r.here)}</td><td class="num">${tm(r.other)}</td><td class="num">${tm(-r.earlier)}</td><td class="num">${tm(-r.later)}</td><td class="num">${tm(-r.extra)}</td><td class="num">${tm(r.outside)}</td><td class="num"><b>${tm(r.received)}</b></td></tr>`;
  const tieOff = Math.abs(tot.here - received) > 0.01;
  $('#pr-tie').innerHTML = (tie.length ? `<table class="fe-table" id="pr-tie-t"><thead><tr><th scope="col">Platform</th><th scope="col" class="num" title="Payouts paid in the dates on this page">Paid in these dates</th><th scope="col" class="num" title="Zoho transfers or typed payouts, which this page leaves out">+ Zoho or typed</th><th scope="col" class="num" title="Paid in the dates for sales before them">− for earlier sales</th><th scope="col" class="num" title="Paid in the dates for sales after them">− for later sales</th><th scope="col" class="num" title="Paid beyond every expected payout">− above expected</th><th scope="col" class="num" title="Paid before or after the dates for sales in them">+ paid outside the dates for these sales</th><th scope="col" class="num" title="Cash &amp; Receivables, Aggregator Receivables table">= Amount Received</th></tr></thead><tbody>${tie.map(r => tieRow(r)).join('')}${tieRow(tot, true)}</tbody></table>` : '<p class="muted small">No payouts and no aggregator sales in these dates.</p>')
    + `<p class="muted small">${acctReady ? '' : 'Loading typed payouts… '}Amount Received on Cash &amp; Receivables counts payouts by the sales they paid, this page by the day they were paid. Same payouts, Branch All.${tieOff ? ` <span class="fe-warn">Paid in these dates (${money(tot.here)}) differs from the Payouts Received tile (${money(received)}).</span>` : ''}</p>`;

  const csv = {
    tie: () => feCsvDownload(`payouts-tie-out-${from}-${to}.csv`, ['Platform', 'Paid in these dates', 'Zoho or typed', 'For earlier sales', 'For later sales', 'Above expected', 'Paid outside the dates for these sales', 'Amount Received'], tie.concat([tot]).map(r => [r.channel, r.here.toFixed(2), r.other.toFixed(2), (-r.earlier).toFixed(2), (-r.later).toFixed(2), (-r.extra).toFixed(2), r.outside.toFixed(2), r.received.toFixed(2)])),
    month: () => feCsvDownload(`payouts-by-month-${from}-${to}.csv`, ['Month paid', 'Platform', 'Received', 'In Zoho', 'Not in Zoho', 'Zoho income', 'Month received ex-VAT - Zoho income'], mRows.map(r => [r.month, r.channel, r.received.toFixed(2), r.inZoho.toFixed(2), r.missing.toFixed(2), r.inc == null ? '' : r.inc.toFixed(2), r.diff == null ? '' : r.diff.toFixed(2)])),
    rows: () => feCsvDownload(`payouts-${from}-${to}.csv`, ['Paid on', 'Platform', 'Period from', 'Period to', 'Amount', 'Source', 'Zoho', 'Zoho date', 'Zoho account'], list.map(r => [r.receivedOn, r.channel, r.periodFrom || '', r.periodTo || '', (+r.received).toFixed(2), PRV_SRC[r.source] || r.source || '', r.status === 'zoho' ? 'In Zoho' : 'Not in Zoho', r.zoho ? r.zoho.date : '', r.zoho ? r.zoho.to : ''])),
    zoho: () => feCsvDownload(`zoho-transfers-no-payout-${from}-${to}.csv`, ['Date', 'Platform', 'Amount', 'From account', 'To account'], zOnly.map(t => [t.date, t.channel, (+t.amount).toFixed(2), t.account || '', t.to || '']))
  };
  document.querySelectorAll('#page-payouts [data-csv]').forEach(b => { b.onclick = () => csv[b.dataset.csv](); });
}
