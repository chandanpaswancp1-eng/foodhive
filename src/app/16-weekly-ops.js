// ---------------- Weekly Ops Metrics (#weekly) ----------------
// FoodHive's version of the ops "Weekly Metrics Review" deck: a scorecard per
// kitchen, for the company and for the top brands, each with 7 measures ×
// target × Monday–Sunday weeks of the month × month to date, scored out of 14
// (rules and targets in public/ops-review.js). Remarks are written from the
// numbers; a manager can overwrite them, and what is typed is saved for the
// whole team (/api/ops-review). Only the Branch filter applies. It has its
// own slide viewer so the Executive Summary's stays untouched; it borrows the
// .ex-* slide classes and the exChart / exBox chart helpers.
const WK = { month: null, idx: 0, wired: false, cardSel: null };
const WK_MIN = 5;      // fewer timed or delivered orders than this: no value
const WK_MIN_ORD = 10; // fewer orders than this: no rate
const WK_BRANDS = 6;
const WK_DELIV_COVER = 0.6;
const wkBrandKey = b => String(b || '').trim().toLowerCase();
const WK_ACTIONS = {
  prepTalabat: 'Pre-batch Talabat best sellers before each peak and keep one station on Talabat orders.',
  delayed: 'Staff the peak hours and check station readiness at every shift change.',
  cancelRate: 'Go through the top cancellation reasons daily and fix the repeat causes.',
  per100_86: 'Raise par levels on the most-86ed items and check central-kitchen orders.',
  postCancel: 'Confirm stock and capacity before accepting; never cancel after acceptance.',
  delivery: 'Have orders packed at the pick-up point and chase late riders with the aggregator.',
  prepKeeta: 'Give Keeta orders the same priority and batching as Talabat.'
};
S.opsReview = null;
let wkLoading = null;
function loadOpsReview(force) {
  if (S.opsReview && !force) return Promise.resolve(S.opsReview);
  if (wkLoading && !force) return wkLoading;
  wkLoading = pinFetch('/api/ops-review', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : FHOpsReview.empty()))
    .catch(() => FHOpsReview.empty())
    .then(d => { S.opsReview = d; wkLoading = null; return d; });
  return wkLoading;
}

const wkFmt = (m, v) => (v == null ? '–' : m.unit === 'pct' ? pc(v, 2) : v.toFixed(2));
const wkTgt = (m, v) => (m.unit === 'pct' ? pc(v, 1) : m.unit === 'min' ? `${+v.toFixed(2)} min` : String(+v.toFixed(2)));
const wkScoreTxt = s => (s == null ? '–' : String(+s.toFixed(2)));
const wkCls = p => (p === 2 ? 'wk-ok' : p === 1 ? 'wk-near' : p === 0 ? 'wk-bad' : '');

// Monday–Sunday weeks of month k, clipped to the month and to today. A week
// ending today is partial: today is still trading.
function wkWeeks(k, today) {
  const end = monthEndKey(k), last = end < today ? end : today;
  const weeks = [];
  for (let d = k + '-01'; d <= last; d = addDays(d, 1)) {
    if (!weeks.length || weekdayOf(d) === 1) {
      const sun = addDays(d, (7 - weekdayOf(d)) % 7);
      weeks.push({ from: d, to: d, full: sun < end ? sun : end });
    }
    weeks[weeks.length - 1].to = d;
  }
  return weeks.map((w, i) => ({ ...w, i, key: 'w' + (i + 1), label: `Week ${i + 1}`, partial: w.to < w.full || w.to === today, sub: `${+w.from.slice(8)}–${+w.full.slice(8)} ${shortMonth(k)}` }));
}

// The 7 measures for a set of orders and 86 events.
function wkValues(all, ev) {
  const O = all.filter(o => !o.cancelled);
  const base = all.filter(o => !isDupCancel(o));
  const C = base.filter(o => o.cancelled);
  const timed = [];
  O.forEach(o => { const p = prepOf(o); if (p != null) timed.push({ o, p }); });
  const prepOn = ch => { const v = timed.filter(x => x.o.channel === ch).map(x => x.p); return v.length >= WK_MIN ? avg(v) : null; };
  const deliv = O.map(o => mins(o.acceptedAt || o.receivedAt, o.deliveredAt)).filter(v => v != null);
  const rated = base.length >= WK_MIN_ORD;
  return {
    prepTalabat: prepOn('Talabat'),
    delayed: timed.length >= WK_MIN ? timed.filter(x => x.p - (x.o.estPrep != null ? x.o.estPrep : EST_DEFAULT) > DELAY_LIMIT).length / timed.length : null,
    cancelRate: rated ? C.length / base.length : null,
    per100_86: O.length >= WK_MIN_ORD ? ev.length / O.length * 100 : null,
    postCancel: rated ? C.filter(o => o.postCancelled).length / base.length : null,
    delivery: deliv.length >= WK_MIN ? avg(deliv) : null,
    deliveryCover: O.length ? deliv.length / O.length : null,
    prepKeeta: prepOn('Keeta 2.0'),
    orders: O.length, net: sum(O, o => o.netSales), jaddaf: O.some(o => o.location === 'Jaddaf')
  };
}

// Auto remark for one column: the measures off target, worst first.
function wkAutoRemark(v, sc, T) {
  const off = FHOpsReview.MEASURES.filter(m => sc.per[m.key] != null && sc.per[m.key] < 2)
    .map(m => ({ m, r: v[m.key] / (T[m.key] || 1) })).sort((a, b) => b.r - a.r);
  if (!sc.measured) return 'Not enough orders to score.';
  if (!off.length) return 'All measures on target — maintain.';
  return off.slice(0, 2).map(({ m }) => `${m.label} ${sc.per[m.key] === 1 ? 'slightly over' : 'high'} (${wkFmt(m, v[m.key])} vs ${wkTgt(m, T[m.key])})`).join('; ') + '.';
}

function wkContext() {
  const today = dkey(Date.now());
  const months = uniq(S.orders.map(oDay).map(d => d.slice(0, 7))).sort();
  if (!months.length) return null;
  // The month to date, except in its first 3 days (too little to review),
  // when the month just ended opens instead.
  if (!WK.month || !months.includes(WK.month)) {
    const cur = today.slice(0, 7), prev = prevMonthKey(cur);
    WK.month = months.includes(cur) && (+today.slice(8) > 3 || !months.includes(prev)) ? cur : months.includes(prev) ? prev : months[months.length - 1];
  }
  const M = WK.month, loc = S.f.location;
  const weeks = wkWeeks(M, today);
  const from = M + '-01', to = weeks.length ? weeks[weeks.length - 1].to : from;
  const doc = S.opsReview || FHOpsReview.empty();
  const T = FHOpsReview.targetsOf(doc);
  const saved = (doc.months && doc.months[M]) || { quote: '', cards: {} };
  const orders = S.orders.filter(o => { const d = oDay(o); return d >= from && d <= to && eq(o.location, loc); });
  const events = S.items.filter(x => { const d = dkey(x.at); return d >= from && d <= to && eq(x.location, loc); });
  const evDay = new Map(events.map(x => [x, dkey(x.at)]));
  const card = (kind, name, pickO, pickE) => {
    const O = orders.filter(pickO), E = events.filter(pickE);
    // A delivery time reported by under WK_DELIV_COVER of orders (Jaddaf) is
    // shown with † but not scored: a sample should not cost a kitchen points.
    const col = (a, e) => { const v = wkValues(a, e); const thin = v.deliveryCover != null && v.deliveryCover < WK_DELIV_COVER; return { v, thin, sc: FHOpsReview.score(thin ? { ...v, delivery: null } : v, T) }; };
    const wk = weeks.map(w => col(O.filter(o => { const d = oDay(o); return d >= w.from && d <= w.to; }), E.filter(x => { const d = evDay.get(x); return d >= w.from && d <= w.to; })));
    const mtd = col(O, E);
    const key = `${kind}:${name}`;
    const s = (saved.cards && saved.cards[key]) || { remarks: {}, notes: '' };
    const remark = (k, v, sc) => (s.remarks && s.remarks[k]) || wkAutoRemark(v, sc, T);
    return {
      kind, name, key, wk, mtd, notes: s.notes || '',
      remarks: weeks.map((w, i) => remark(w.key, wk[i].v, wk[i].sc)).concat(remark('month', mtd.v, mtd.sc)),
      autoRemarks: weeks.map((w, i) => wkAutoRemark(wk[i].v, wk[i].sc, T)).concat(wkAutoRemark(mtd.v, mtd.sc, T))
    };
  };
  const kitchens = KITCHENS.filter(k => orders.some(o => o.location === k));
  const company = card('company', 'All Kitchens', () => true, () => true);
  const kCards = kitchens.map(k => card('kitchen', k, o => o.location === k, x => x.location === k));
  const brands = groupBy(orders.filter(o => !o.cancelled), o => o.brand).map(g => ({ k: g.k, net: sum(g.rows, o => o.netSales) })).sort((a, b) => b.net - a.net).slice(0, WK_BRANDS);
  // The 86 log spells some brands differently ("The Healthy society").
  const bCards = brands.map(b => card('brand', b.k, o => o.brand === b.k, x => wkBrandKey(x.brand) === wkBrandKey(b.k)));
  return { M, loc, today, months, weeks, T, doc, saved, company, kCards, bCards, mName: monthLabel(M) + (to < monthEndKey(M) ? ` (to ${+to.slice(8)} ${shortMonth(M)})` : '') };
}

const WK_NOTE = 'Cancellation rate, 86 per 100 orders, Cancelled after acceptance and Received → Delivered stand in for the ops deck\'s Waste %, 86 complaints, Ops complaints and Negative ratings, which FoodHive has no data for. Score: 2 points on target, 1 within 10%, 0 beyond; scaled to 14 when a measure has too few orders.';

function wkNotes(c) {
  const out = [WK_NOTE];
  if (c.wk.concat(c.mtd).some(x => x.thin && x.v.delivery != null)) out.push(`† Received → Delivered from the ${pc(c.mtd.v.deliveryCover || 0, 0)} of orders that report a delivered time; not scored.`);
  if (c.mtd.v.jaddaf) out.push(EX_JADDAF_PREP);
  return out.join(' ');
}
function wkTable(W, c) {
  const head = `<tr><th scope="col" class="ex-tl">Parameters</th><th scope="col">Target</th>${W.weeks.map(w => `<th scope="col">${w.label}${w.partial ? '<i>to date</i>' : `<i>${esc(w.sub)}</i>`}</th>`).join('')}<th scope="col" class="wk-mtd">Average MTD</th></tr>`;
  const cell = (x, m, extra = '') => { const dag = m.key === 'delivery' && x.thin && x.v.delivery != null; return `<td class="${extra}${dag ? 'wk-dim' : wkCls(x.sc.per[m.key])}">${wkFmt(m, x.v[m.key])}${dag ? '†' : ''}</td>`; };
  const rows = FHOpsReview.MEASURES.map(m => `<tr><td class="ex-tl">${esc(m.label)}</td><td class="wk-t">${wkTgt(m, W.T[m.key])}</td>${c.wk.map(x => cell(x, m)).join('')}${cell(c.mtd, m, 'wk-mtd ')}</tr>`).join('');
  const pill = v => `<span class="wk-pill ${wkBadgeCls(v)}">${wkScoreTxt(v)}</span>`;
  const score = `<tr class="wk-score"><td class="ex-tl">Average score</td><td class="wk-t">${FHOpsReview.MAX}</td>${c.wk.map(x => `<td>${pill(x.sc.score14)}</td>`).join('')}<td class="wk-mtd">${pill(c.mtd.sc.score14)}</td></tr>`;
  const orders = `<tr class="wk-ord"><td class="ex-tl">Orders</td><td></td>${c.wk.map(x => `<td>${cnt(x.v.orders)}</td>`).join('')}<td class="wk-mtd">${cnt(c.mtd.v.orders)}</td></tr>`;
  return `<table class="ex-table wk-table"><thead>${head}</thead><tbody>${rows}${score}${orders}</tbody></table>`;
}
function wkAreas(W, c) {
  const off = FHOpsReview.MEASURES.filter(m => c.mtd.sc.per[m.key] != null && c.mtd.sc.per[m.key] < 2).map(m => ({ m, r: c.mtd.v[m.key] / (W.T[m.key] || 1) })).sort((a, b) => b.r - a.r);
  return off.length ? off.slice(0, 3).map(({ m }) => `${esc(m.label)} ${wkFmt(m, c.mtd.v[m.key])} vs ${wkTgt(m, W.T[m.key])}`) : ['All measures on target — maintain it.'];
}
function wkBadgeCls(s) { return s == null ? '' : s >= 12 ? 'wk-ok' : s >= 9 ? 'wk-near' : 'wk-bad'; }

// The branch scorecard layout of the ops deck.
function wkScorecard(W, c, title) {
  const id = exCid();
  const remarks = `<table class="wk-rem"><thead><tr>${W.weeks.map(w => `<th scope="col">${w.label}</th>`).join('')}<th scope="col">Overall Month</th></tr></thead><tbody><tr>${c.remarks.map(r => `<td>${esc(r)}</td>`).join('')}</tr></tbody></table>`;
  return {
    title,
    body: `<div class="wk-card">
      <div class="wk-left">${wkTable(W, c)}<div class="wk-rem-h">Manager Remarks</div>${remarks}</div>
      <div class="wk-right">
        <div class="wk-badge ${wkBadgeCls(c.mtd.sc.score14)}"><span>Average Overall Score (MTD)</span><b>${wkScoreTxt(c.mtd.sc.score14)}</b><small>out of ${FHOpsReview.MAX}</small></div>
        <div class="wk-box"><div class="ex-hf-h">Area of Improvement</div><ul>${wkAreas(W, c).map(a => `<li>${a}</li>`).join('')}</ul></div>
        ${c.notes ? `<div class="wk-box wk-notes"><div class="ex-hf-h">Notes</div><ul>${c.notes.split(/\n+/).filter(Boolean).map(n => `<li>${esc(n.replace(/^[•\-\s]+/, ''))}</li>`).join('')}</ul></div>` : ''}
        <div class="ex-cbox wk-spark"><div class="ex-ch">Score by Week</div><div class="ex-cv"><canvas id="${id}"></canvas></div></div>
      </div></div>
      <div class="ex-fine">${esc(wkNotes(c))}</div>`,
    draw: () => exChart(id, 'bar', W.weeks.map(w => w.label.replace('Week ', 'W')), [{ label: 'Score', data: c.wk.map(x => x.sc.score14), color: Y }], v => (v == null ? '' : wkScoreTxt(v)))
  };
}

function wkCompare(W) {
  const cols = W.kCards.concat(W.company);
  const id = exCid();
  return {
    title: 'Kitchen Comparison',
    body: `<div class="wk-cmp"><div>
      <table class="ex-table wk-table"><thead><tr><th scope="col" class="ex-tl">Parameters</th><th scope="col">Target</th>${cols.map(c => `<th${c.kind === 'company' ? ' class="wk-mtd"' : ''}>${esc(c.kind === 'company' ? 'Average MTD' : c.name)}</th>`).join('')}</tr></thead><tbody>
      ${FHOpsReview.MEASURES.map(m => `<tr><td class="ex-tl">${esc(m.label)}</td><td class="wk-t">${wkTgt(m, W.T[m.key])}</td>${cols.map(c => { const dag = m.key === 'delivery' && c.mtd.thin && c.mtd.v.delivery != null; return `<td class="${c.kind === 'company' ? 'wk-mtd ' : ''}${dag ? 'wk-dim' : wkCls(c.mtd.sc.per[m.key])}">${wkFmt(m, c.mtd.v[m.key])}${dag ? '†' : ''}</td>`; }).join('')}</tr>`).join('')}
      <tr class="wk-score"><td class="ex-tl">Average score</td><td class="wk-t">${FHOpsReview.MAX}</td>${cols.map(c => `<td${c.kind === 'company' ? ' class="wk-mtd"' : ''}>${wkScoreTxt(c.mtd.sc.score14)}</td>`).join('')}</tr>
      </tbody></table>
      <div class="wk-rem-h">Remarks</div><div class="wk-box">${esc(W.company.remarks[W.company.remarks.length - 1])}</div></div>
      ${exBox(id, 'Score by Week', 'per kitchen')}</div>
      <div class="ex-fine">${esc([cols.some(c => c.mtd.thin && c.mtd.v.delivery != null) ? '† Received → Delivered from the part of orders that report a delivered time; not scored.' : '', W.kCards.some(c => c.name === 'Jaddaf') ? EX_JADDAF_PREP : ''].filter(Boolean).join(' '))}</div>`,
    draw: () => exChart(id, 'bar', W.weeks.map(w => w.label), W.kCards.map((c, i) => ({ label: c.name, data: c.wk.map(x => x.sc.score14), color: i ? BLUE : Y })), v => (v == null ? '' : wkScoreTxt(v)))
  };
}

const wkBest = (cards, pick) => cards.filter(c => pick(c).sc.score14 != null).sort((a, b) => pick(b).sc.score14 - pick(a).sc.score14 || pick(b).v.orders - pick(a).v.orders)[0];
const wkWinner = (label, c, pick, sub) => `<div class="wk-win"><div class="wk-win-l">${esc(label)}</div>${c ? `<div class="wk-win-n">${esc(c.name)}</div><div class="wk-win-s">${wkScoreTxt(pick(c).sc.score14)}<small> / ${FHOpsReview.MAX}</small></div>` : '<div class="wk-win-n">–</div>'}${sub ? `<div class="wk-win-x">${esc(sub)}</div>` : ''}</div>`;

// Best kitchen and brand of each week (same tie-break as the month: score,
// then orders). A week where no card has enough orders shows –.
function wkWeekWinners(W) {
  const two = W.kCards.length > 1;
  const cell = c => (c ? `${esc(c.name)} <b class="${wkBadgeCls(c.sc)}">${wkScoreTxt(c.sc)}</b>` : '–');
  const rows = W.weeks.map((w, i) => {
    const pick = c => c.wk[i];
    const k = two ? wkBest(W.kCards, pick) : null, b = wkBest(W.bCards, pick);
    return `<tr><td class="ex-tl">${esc(w.label)} <span>${+w.from.slice(8)}–${+w.to.slice(8)}</span></td>${two ? `<td>${cell(k && { name: k.name, sc: k.wk[i].sc.score14 })}</td>` : ''}<td>${cell(b && { name: b.name, sc: b.wk[i].sc.score14 })}</td></tr>`;
  }).join('');
  return `<table class="ex-table wk-wkwin-t"><thead><tr><th scope="col" class="ex-tl">Week</th>${two ? '<th scope="col">Kitchen</th>' : ''}<th scope="col">Brand</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function wkWinners(W) {
  const all = W.bCards;
  const id = exCid();
  const rows = W.kCards.concat(all).map(c => ({ k: c.name + (c.kind === 'kitchen' ? ' (kitchen)' : ''), s: c.mtd.sc.score14 })).sort((a, b) => (b.s || 0) - (a.s || 0));
  const kw = W.kCards.length > 1 ? wkBest(W.kCards, c => c.mtd) : null;
  return {
    title: 'Score Comparison & Winners',
    body: `<div class="wk-winners">${exBox(id, 'Average Overall Score (MTD)', 'kitchens and top brands')}
      <div class="wk-win-col">${wkWinner('Monthly Kitchen Winner', kw, c => c.mtd, W.kCards.length > 1 ? '' : 'needs both kitchens in the Branch filter')}${wkWinner('Monthly Brand Winner', wkBest(all, c => c.mtd), c => c.mtd)}
        <div class="wk-box wk-wkwin"><div class="ex-hf-h">Winners by week</div>${wkWeekWinners(W)}</div></div></div>`,
    draw: () => exChart(id, 'bar', rows.map(r => r.k), [{ label: 'Score', data: rows.map(r => r.s), color: Y }], v => (v == null ? '' : wkScoreTxt(v)), { horizontal: true })
  };
}

function wkFocus(W) {
  const c = W.company;
  const off = FHOpsReview.MEASURES.filter(m => c.mtd.sc.per[m.key] != null && c.mtd.sc.per[m.key] < 2 && W.T[m.key] > 0).map(m => ({ m, v: c.mtd.v[m.key], t: W.T[m.key] })).sort((a, b) => b.v / b.t - a.v / a.t).slice(0, 4);
  const cards = off.length ? off.map((x, i) => `<div class="wk-focus"><div class="wk-focus-l">${'ABCD'[i]}</div><div><div class="wk-focus-h">${esc(x.m.label)}</div>
      <p>Month to date <b>${wkFmt(x.m, x.v)}</b> against a target of ${wkTgt(x.m, x.t)} (${pc(x.v / x.t - 1, 0)} over).</p><p class="ex-act"><b>Action:</b> ${esc(WK_ACTIONS[x.m.key])}</p></div></div>`).join('')
    : '<div class="wk-focus"><div class="wk-focus-l">✓</div><div><div class="wk-focus-h">All measures on target</div><p>Every measure is within target this month. Keep the routines that got it there.</p></div></div>';
  return { title: 'Major Focus of the Month', body: `<div class="wk-focus-grid">${cards}</div>` };
}

function wkRewards(W) {
  // The latest complete week of 4+ days: a month's last week can be a single
  // day (30 Nov 2026), too little to crown a winner on.
  const span = w => (Date.parse(w.to) - Date.parse(w.from)) / 864e5 + 1;
  const done = W.weeks.map((w, i) => (!w.partial ? i : -1)).filter(i => i >= 0);
  const longDone = done.filter(i => span(W.weeks[i]) >= 4);
  const wi = longDone.length ? longDone[longDone.length - 1] : done.length ? done[done.length - 1] : W.weeks.length - 1;
  const wkPick = c => c.wk[wi];
  const wLabel = W.weeks[wi] ? `${W.weeks[wi].label} (${W.weeks[wi].sub})` : '';
  const quote = W.saved.quote;
  return {
    title: 'Reward & Recognition',
    body: `<div class="wk-rewards">
      <div class="wk-win-row">${wkWinner('Weekly Kitchen Winner', W.kCards.length > 1 ? wkBest(W.kCards, wkPick) : null, wkPick, wLabel)}${wkWinner('Weekly Brand Winner', wkBest(W.bCards, wkPick), wkPick, wLabel)}
      ${wkWinner('Monthly Kitchen Winner', W.kCards.length > 1 ? wkBest(W.kCards, c => c.mtd) : null, c => c.mtd)}${wkWinner('Monthly Brand Winner', wkBest(W.bCards, c => c.mtd), c => c.mtd)}</div>
      ${quote ? `<div class="wk-quote"><div class="ex-hf-h">Quote of the Week</div><blockquote>“${esc(quote)}”</blockquote></div>` : ''}
    </div>`
  };
}

// Company and kitchen scorecards shown (the edit panel lists the same). With
// one kitchen both hold the same figures, so one shows: the kitchen card under
// a Branch pick (its remarks also show under All), else the company card.
function wkTopCards(W) {
  if (W.kCards.length !== 1) return [W.company].concat(W.kCards);
  return W.loc === 'All' ? [W.company] : W.kCards;
}

function wkBuild(W) {
  exChartN = 0; exChartPre = 'wkc';
  const pres = W.doc.presenter;
  const slides = [{
    cls: 'ex-cover-slide', noFoot: true,
    body: `<div class="ex-cover"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo">
      <div class="ex-cover-num" aria-hidden="true">${esc(shortMonth(W.M).toUpperCase())}</div>
      <div class="ex-cover-k">Operational Excellence Dashboard</div><div class="ex-cover-t">Weekly Metrics Review</div>
      <div class="ex-cover-m">${esc(W.mName)}</div>
      <div class="ex-cover-s">${esc(W.loc === 'All' ? 'Motor City · Jaddaf' : [].concat(W.loc).join(' · '))}${pres ? ` · Presented by ${esc(pres)}` : ''}</div>
      <div class="ex-cover-f">Prepared ${esc(new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dubai' }))} from GrubCENTER and UrbanPiper order data</div></div>`
  }];
  wkTopCards(W).forEach(c => slides.push(wkScorecard(W, c, c.kind === 'kitchen' ? `${c.name} Kitchen` : W.loc === 'All' ? 'Overall Company Score' : `${[].concat(W.loc).join(' · ')} Score`)));
  if (W.kCards.length > 1) slides.push(wkCompare(W));
  W.bCards.forEach(c => slides.push(wkScorecard(W, c, `${c.name} — Brand Scorecard`)));
  if (W.bCards.length) slides.push(wkWinners(W));
  slides.push(wkFocus(W), wkRewards(W));
  slides.push({ cls: 'ex-cover-slide', noFoot: true, body: '<div class="ex-cover wk-end"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo"><div class="ex-cover-t">Thank you</div></div>' });
  return slides;
}

// ---- viewer (own copy; the Executive Summary keeps its own) ----
function wkScale() {
  const deck = $('#wkDeck'); if (!deck) return;
  const present = deck.classList.contains('ex-present');
  $$('.ex-wrap', deck).forEach(w => {
    const W = w.clientWidth, H = w.clientHeight;
    const s = present ? Math.min(W / EX_W, H / EX_H) : W / EX_W;
    const sl = w.firstElementChild; if (!sl) return;
    sl.style.transform = `translate(${present ? (W - EX_W * s) / 2 : 0}px, ${present ? (H - EX_H * s) / 2 : 0}px) scale(${s})`;
  });
}
function wkGo(i, scroll = true, replay = true) {
  const deck = $('#wkDeck'), wraps = $$('#wkDeck .ex-wrap'), n = wraps.length; if (!n) return;
  WK.idx = Math.max(0, Math.min(n - 1, i));
  wraps.forEach((w, j) => w.classList.toggle('cur', j === WK.idx));
  const c = $('#wkCount'); if (c) c.textContent = `${WK.idx + 1} / ${n}`;
  if (replay) deckPresentGo(deck, WK.idx);
  else deck.style.setProperty('--prog', `${((WK.idx + 1) / n) * 100}%`);
  if (scroll && !deck.classList.contains('ex-present')) wraps[WK.idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  wkScale();
}

function renderWeekly() {
  const deck = $('#wkDeck'), bar = $('#wkBar');
  if (!deck || !bar) return;
  if (!S.opsReview) { loadOpsReview().then(() => { if (S.page === 'weekly') render(); }); deck.innerHTML = '<div class="muted small">Loading…</div>'; return; }
  const W = wkContext();
  if (!W) { deck.innerHTML = '<div class="empty" style="position:static">No orders loaded yet.</div>'; return; }
  const slides = wkBuild(W);
  const foot = `FoodHive · Weekly Ops Metrics · ${W.mName}`;
  bar.innerHTML = `
    <label class="ex-sel">Month <select id="wkMonth">${W.months.slice().reverse().map(m => `<option value="${m}"${m === W.M ? ' selected' : ''}>${esc(monthLabel(m))}${m === W.today.slice(0, 7) ? ' (to date)' : ''}</option>`).join('')}</select></label>
    <button class="btn-dark" id="wkEdit" title="Targets, presenter, quote, and remarks or notes on any scorecard; saved for everyone">✎ Edit remarks &amp; targets</button>
    <span class="ex-sp"></span>
    <button class="btn-dark" id="wkPrevBtn" title="Previous slide" aria-label="Previous slide">‹</button><span id="wkCount" class="ex-count"></span><button class="btn-dark" id="wkNextBtn" title="Next slide" aria-label="Next slide">›</button>
    <button class="btn-yellow" id="wkPresent" title="Full screen, one slide at a time (arrow keys or click to move, Esc to leave)">▶ Present</button>
    <button class="btn-dark" id="wkPdf" title="Print or save as PDF, one slide per page">⤓ Save as PDF</button>`;
  deck.innerHTML = slides.map((s, i) => `<div class="ex-wrap"><article class="ex-slide ${s.cls || ''}">
    ${s.title ? `<header class="ex-top"><div><span class="ex-kick">${pad(i + 1)} · ${esc(wkKick(s.title))}</span><h2>${esc(s.title)}</h2></div><span class="ex-when">${esc(W.mName)}</span></header>` : ''}
    <div class="ex-body">${s.body}</div>
    ${s.noFoot ? '' : `<footer class="ex-foot"><img src="assets/logo.png" alt=""><span>${esc(foot)}</span><i class="ex-prog"><i style="width:${((i + 1) / slides.length * 100).toFixed(1)}%"></i></i><b>${i + 1}</b></footer>`}
  </article></div>`).join('');
  slides.forEach(s => s.draw && s.draw());
  WK.last = W;
  $('#wkMonth').onchange = e => { WK.month = e.target.value; WK.idx = 0; render(); };
  $('#wkEdit').onclick = () => openWkEdit();
  $('#wkPrevBtn').onclick = () => wkGo(WK.idx - 1);
  $('#wkNextBtn').onclick = () => wkGo(WK.idx + 1);
  $('#wkPresent').onclick = () => {
    deck.classList.add('ex-present'); wkGo(WK.idx, false);
    // Full screen puts the deck in the top layer; without it present mode
    // cannot cover the page, so it is left.
    (deck.requestFullscreen ? deck.requestFullscreen() : Promise.reject()).catch(() => { deck.classList.remove('ex-present'); wkScale(); });
  };
  $('#wkPdf').onclick = () => { deckFinish(deck); document.body.classList.add('wk-print'); wkScale(); setTimeout(() => window.print(), 50); };
  if (!WK.wired) {
    WK.wired = true;
    new ResizeObserver(() => wkScale()).observe(deck);
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement !== deck) { deck.classList.remove('ex-present'); requestAnimationFrame(wkScale); } else wkScale(); });
    window.addEventListener('afterprint', () => { document.body.classList.remove('wk-print'); wkScale(); });
    deck.addEventListener('click', e => { if (deck.classList.contains('ex-present') && !e.target.closest('canvas')) wkGo(WK.idx + 1); });
    document.addEventListener('keydown', e => {
      if (S.page !== 'weekly' || !deck.classList.contains('ex-present') || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); wkGo(WK.idx + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); wkGo(WK.idx - 1); }
      if (e.key === 'Escape' && !document.fullscreenElement) { deck.classList.remove('ex-present'); wkScale(); }
    });
  }
  wkGo(Math.min(WK.idx, slides.length - 1), false, false);
  deckReveal(deck, `${W.M}|${[].concat(W.loc).join(',')}`);
}

// ---- edit panel: targets, presenter, quote, remarks and notes ----
function openWkEdit() {
  openKpiModal('Edit remarks & targets', 'Saved for everyone who opens the dashboard. Leave a box empty to use the automatic text or the default target.');
  renderWkEdit();
}
function renderWkEdit(msg) {
  const body = $('#kpiModalBody'), W = WK.last;
  if (!body || !W) return;
  const cards = wkTopCards(W).concat(W.bCards);
  if (!WK.cardSel || !cards.some(c => c.key === WK.cardSel)) WK.cardSel = cards[0].key;
  const c = cards.find(x => x.key === WK.cardSel);
  const savedCard = (W.saved.cards && W.saved.cards[c.key]) || { remarks: {}, notes: '' };
  const tIn = m => { const own = W.doc.targets && W.doc.targets[m.key]; const shown = v => (m.unit === 'pct' ? +(v * 100).toFixed(3) : v); return `<label class="wk-f"><span>${esc(m.label)}${m.unit === 'pct' ? ' (%)' : m.unit === 'min' ? ' (min)' : ''}</span><input type="number" step="any" min="0" data-wkt="${m.key}" value="${own != null ? shown(own) : ''}" placeholder="${shown(FHOpsReview.DEFAULT_TARGETS[m.key])}"></label>`; };
  const cols = W.weeks.map(w => [w.key, w.label]).concat([['month', 'Overall Month']]);
  body.innerHTML = `<div class="wk-edit">
    ${msg ? `<div class="wk-msg">${esc(msg)}</div>` : ''}
    <div class="wk-sec">Deck</div>
    <label class="wk-f"><span>Presented by</span><input id="wkPres" maxlength="${FHOpsReview.TEXT_MAX}" value="${esc(W.doc.presenter || '')}"></label>
    <label class="wk-f"><span>Quote of the week (${esc(monthLabel(W.M))})</span><input id="wkQuote" maxlength="${FHOpsReview.TEXT_MAX}" value="${esc(W.saved.quote || '')}"></label>
    <div class="wk-sec">Targets</div><div class="wk-tgrid">${FHOpsReview.MEASURES.map(tIn).join('')}</div>
    <div class="wk-sec">Remarks for <select id="wkCardSel">${cards.map(x => `<option value="${esc(x.key)}"${x.key === c.key ? ' selected' : ''}>${esc(x.kind === 'brand' ? x.name + ' (brand)' : x.name)}</option>`).join('')}</select></div>
    ${cols.map(([k, l], i) => `<label class="wk-f"><span>${esc(l)}</span><textarea rows="2" maxlength="${FHOpsReview.TEXT_MAX}" data-wkr="${k}" placeholder="${esc(c.autoRemarks[i])}">${esc((savedCard.remarks && savedCard.remarks[k]) || '')}</textarea></label>`).join('')}
    <label class="wk-f"><span>Notes (one per line, shown as bullets)</span><textarea rows="3" maxlength="${FHOpsReview.TEXT_MAX}" id="wkNotes">${esc(savedCard.notes || '')}</textarea></label>
    <div class="row end" style="gap:8px;margin-top:10px"><button class="btn-yellow" id="wkSave" style="width:auto;padding:6px 14px">Save</button></div>
  </div>`;
  $('#wkCardSel').onchange = e => { WK.cardSel = e.target.value; renderWkEdit(); };
  $('#wkSave').onclick = () => saveWkEdit(c, savedCard);
}
async function saveWkEdit(c, savedCard) {
  const W = WK.last, changes = [];
  const pres = $('#wkPres').value.trim(), quote = $('#wkQuote').value.trim();
  if (pres !== (W.doc.presenter || '')) changes.push({ presenter: pres });
  if (quote !== (W.saved.quote || '')) changes.push({ month: W.M, quote });
  const targets = {};
  FHOpsReview.MEASURES.forEach(m => {
    const raw = $(`[data-wkt="${m.key}"]`, $('#kpiModalBody')).value.trim();
    const v = raw === '' ? null : (m.unit === 'pct' ? +raw / 100 : +raw);
    const cur = W.doc.targets && W.doc.targets[m.key] != null ? W.doc.targets[m.key] : null;
    if (v !== cur && !(v != null && cur != null && Math.abs(v - cur) < 1e-9)) targets[m.key] = v;
  });
  if (Object.keys(targets).length) changes.push({ targets });
  const remarks = {};
  $$('[data-wkr]', $('#kpiModalBody')).forEach(el => { const k = el.dataset.wkr, v = el.value.trim(); if (v !== ((savedCard.remarks && savedCard.remarks[k]) || '')) remarks[k] = v; });
  const notes = $('#wkNotes').value.trim();
  if (Object.keys(remarks).length || notes !== (savedCard.notes || '')) changes.push({ month: W.M, card: c.key, remarks, notes });
  if (!changes.length) return renderWkEdit('Nothing changed.');
  $('#wkSave').disabled = true;
  try {
    for (const b of changes) {
      const r = await pinFetch('/api/ops-review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
      S.opsReview = j.doc;
    }
    render();
    renderWkEdit('Saved.');
  } catch (e) {
    renderWkEdit('Not saved: ' + e.message);
  }
}

