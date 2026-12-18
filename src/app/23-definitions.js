// ---------- Definitions (#defs): every figure's formula, in one place ----------
// From public/metrics.js (FHMetrics) and public/pnl.js (FHPnl). Holds no
// figures, so it needs no PIN.
const DEFS = { q: '' };
// P&L Report (#pnlreport, nav Reports; the user asked, 8 Dec 2026, for the
// operator's JLT P&L layout on the dashboard). Group level, management
// accounts by month (FHPnlReport), plus the month after them as a flash
// estimate when picked. Gross Sales / Offers & Discounts split the accounts'
// net revenue by the orders' gross ÷ net ratio of that month.
const PR = { from: null, to: null, branch: 'All', edit: false, budget: false, doc: null, docReq: null, docErr: '', msg: '', armReset: false, showLog: false, saving: 0 };
try { PR.budget = localStorage.getItem('fh_pnl_budget_v1') === '1'; } catch (_) {}
function prOrderMonths() {
  const key = 'prm|' + S.orders.length;
  if (FIN.cache[key]) return FIN.cache[key];
  const m = {};
  S.orders.forEach(o => {
    if (o.cancelled) return;
    const k = dkey(o.receivedAt).slice(0, 7);
    [k, `${k}@${o.location}`].forEach(id => { const x = m[id] || (m[id] = { gross: 0, disc: 0, net: 0, n: 0 }); x.gross += (o.receiptTotal || 0) / 1.05; x.disc += (o.discount || 0) / 1.05; x.net += o.netSales || 0; x.n++; });
  });
  return (FIN.cache[key] = m);
}
function prFlash(stm) {
  const last = stm.lastMonth || Object.keys(stm.months).sort().pop();
  if (!last || !S.orders.length) return null;
  const y = +last.slice(0, 4), mo = +last.slice(5, 7);
  const m = mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`;
  const today = feToday();
  if (today < m + '-01') return null;
  const end = `${m}-${pad(FHEntries.daysInMonth(m))}`;
  const through = today < end ? today : end;
  // Built only once that month's finance entries and Zoho bills are in.
  if (!feEnsureMonths([m])) return null;
  const f = FHBooks.flashMonth(stm, m, fbFlashInput(m, through));
  return f ? { month: m, data: f, through } : null;
}
// Saved edits (pnl_report.json): loaded once, reloaded when refsAt.pnl_report moves.
function prLoadDoc(force) {
  if ((PR.doc && !force) || PR.docReq) return;
  PR.docReq = pinFetch('/api/entries?pnl=1').then(r => r.json()).then(d => { PR.doc = d; PR.docErr = ''; }, e => { PR.docErr = e.message; })
    .then(() => { PR.docReq = null; if (S.page === 'pnlreport') render(); });
}
function prPost(op) {
  PR.saving++;
  PR.msg = '';
  return pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pnl: Object.assign({ branch: PR.branch }, op) }) })
    .then(r => r.json().then(j => { if (!r.ok || !j.ok) throw new Error(j.error || 'Not saved'); PR.doc = j.doc; }))
    .catch(e => { PR.msg = 'Not saved: ' + e.message; })
    .then(() => { PR.saving--; if (S.page === 'pnlreport') render(); });
}
// Each branch's share of every line, from the dashboard's own build-up of
// that month (pnlStatement per kitchen; Head office = group − kitchens).
// null until the month's finance entries are loaded.
// Payroll for one month by where staff work, from the HR salary sheet
// (roster Location; no kitchen = Head office). null when the sheet lacks the month.
function prHrPay(m) {
  const R = HR.roster;
  if (!R || !(R.months || []).includes(m)) return null;
  const out = { 'Motor City': 0, Jaddaf: 0, 'Head office': 0 };
  (R.staff || []).forEach(p => { const v = +((p.paid || {})[m]) || 0; if (v) out[p.location === 'Motor City' || p.location === 'Jaddaf' ? p.location : 'Head office'] += v; });
  return out['Motor City'] + out.Jaddaf + out['Head office'] > 0 ? out : null;
}
function prShares(m, through) {
  const key = `prs|${m}|${through || ''}|${FE.ver}|${S.orders.length}|${HR.roster ? 'hr' : ''}`;
  if (FIN.cache[key]) return FIN.cache[key];
  if (!feEnsureMonths([m])) return null;
  const a = m + '-01', e = `${m}-${pad(FHEntries.daysInMonth(m))}`, b = through && through < e ? through : e;
  const st = { All: pnlStatement('All', a, b, null) };
  ['Motor City', 'Jaddaf'].forEach(k => { st[k] = pnlStatement(k, a, b, null); });
  const lines = ['net', 'food', 'packaging', 'platform', 'labour', 'occupancy', 'marketing', 'ga'];
  const amounts = {};
  lines.forEach(l => {
    const v = k => (st[k].lines[l] || 0) + (l === 'platform' ? st[k].lines.card || 0 : 0);
    amounts[l] = { 'Motor City': v('Motor City'), Jaddaf: v('Jaddaf'), 'Head office': v('All') - v('Motor City') - v('Jaddaf') };
  });
  const hr = prHrPay(m);
  if (hr) amounts.labour = hr;
  return (FIN.cache[key] = { shares: FHPnlReport.sharesFrom(amounts), amounts, payBy: hr ? 'hr' : 'sales' });
}
function prWhen(t) { const d = dubaiDate(t); return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
// The month's HR estimate of gratuity and annual leave earned, from the saved
// roster (FHHR.provisionSplit summed over everyone). null without the roster.
function prProvision(m) {
  const R = HR.roster;
  if (!R || !R.staff) return null;
  let gratuity = 0, leave = 0;
  R.staff.forEach(p => { const v = FHHR.provisionSplit(p, m); gratuity += v.gratuity; leave += v.leave; });
  return { gratuity: Math.round(gratuity * 100) / 100, leave: Math.round(leave * 100) / 100 };
}
function renderPnlReport() {
  const bar = $('#prBar'), el = $('#prSheet');
  if (!bar || !el) return;
  prLoadDoc();
  const stm = fbDoc('statements');
  if (stm === null && FB.docs.statements === undefined) { bar.innerHTML = ''; el.innerHTML = '<div class="muted small">Loading the management accounts…</div>'; return; }
  if (!stm || !stm.months) { bar.innerHTML = ''; el.innerHTML = '<div class="panel"><div class="pb">No management accounts are saved yet. Upload the financial statements workbook on <a href="#sources">Data Sources → Finance workbooks</a>; this report is built from them.</div></div>'; return; }
  const official = Object.keys(stm.months).sort().filter(m => { const x = stm.months[m]; return x && ((x.revenue && x.revenue.total) || (x.opex && x.opex.total) || (x.cogs && x.cogs.total)); });
  const flash = prFlash(stm);
  const opts = official.concat(flash ? [flash.month] : []);
  if (!opts.length) { el.innerHTML = '<div class="muted">The management accounts hold no months with figures.</div>'; return; }
  if (!opts.includes(PR.to)) PR.to = official.length ? official[official.length - 1] : opts[opts.length - 1];
  if (!opts.includes(PR.from)) PR.from = opts[Math.max(0, opts.indexOf(PR.to) - 3)];
  if (PR.from > PR.to) [PR.from, PR.to] = [PR.to, PR.from];
  const picked = opts.filter(m => m >= PR.from && m <= PR.to);
  const lbl = FHPnlReport.monLabel;
  const isFlash = m => !!(flash && m === flash.month);
  const branch = PR.branch;
  if (!HR.roster && !HR.loading && hrAllowed() && !PR.hrTried) (PR.hrTried = true, hrLoad()).then(() => { if (S.page === 'pnlreport') render(); });
  const before = opts[opts.indexOf(picked[0]) - 1];
  const need = picked.concat(picked.length === 1 && before ? [before] : []);
  // Branch view: each month of the accounts split by the dashboard's own per-branch figures.
  let waiting = false;
  const dataOf = m => {
    const g = isFlash(m) ? flash.data : FHPnlReport.withProvision(stm.months[m], prProvision(m));
    if (branch === 'All') return g;
    const sh = prShares(m, isFlash(m) ? flash.through : null);
    if (!sh) { waiting = true; return null; }
    return FHPnlReport.splitMonth(g, sh.shares, branch);
  };
  const dataBy = {};
  need.forEach(m => { dataBy[m] = dataOf(m); });
  const branchSel = `<label>Branch <select id="prBranch">${['All'].concat(FHPnlReport.BRANCHES).map(b => `<option value="${esc(b)}"${b === branch ? ' selected' : ''}>${b === 'All' ? 'All (group)' : esc(b)}</option>`).join('')}</select></label>`;
  const sel = id => `<select id="${id}">${opts.map(m => `<option value="${m}"${(id === 'prFrom' ? PR.from : PR.to) === m ? ' selected' : ''}>${lbl(m)}${isFlash(m) ? ' (flash est.)' : ''}</option>`).join('')}</select>`;
  const doc = PR.doc || FHPnlReport.emptyDoc();
  const logN = (doc.log || []).filter(x => !x.undone && !x.undoOf).length;
  bar.innerHTML = `<div class="pr-ctl"><label>From ${sel('prFrom')}</label><label>To ${sel('prTo')}</label>${branchSel}
    <label class="pr-tog"><input type="checkbox" id="prBud"${PR.budget ? ' checked' : ''}> Show budget</label>
    <span class="pr-act"><button type="button" class="${PR.edit ? 'btn-yellow' : 'btn-dark'}" id="prEdit"${PR.doc ? '' : ' disabled title="Loading saved edits…"'}>${PR.edit ? '✓ Done editing' : '✎ Edit'}</button><button type="button" class="btn-dark" id="prLog">Changes (${logN})</button><button type="button" class="btn-dark" id="prXlsx">⤓ Excel</button><button type="button" class="btn-dark" id="prPdf">⤓ PDF / Print</button></span></div>
    ${PR.edit ? `<div class="pr-edhint small">Click an amount${PR.budget ? ' or budget' : ''} to type it (empty = back to the accounts), a line name to rename it, a Remarks cell to write a note for ${lbl(picked[picked.length - 1])}. Typed figures are saved for everyone and shown with a blue edge. ${picked.some(m => doc.values && doc.values[FHPnlReport.bookKey(m, branch)]) ? `<select id="prResetM">${picked.filter(m => doc.values[FHPnlReport.bookKey(m, branch)]).map(m => `<option value="${m}">${lbl(m)}</option>`).join('')}</select> <button type="button" class="pr-tool" id="prReset">${PR.armReset ? 'Click again to clear its typed amounts' : 'Reset month'}</button>` : ''}</div>` : ''}
    ${PR.msg ? `<div class="pr-warn">${esc(PR.msg)}</div>` : ''}${PR.docErr ? `<div class="pr-warn">Saved edits not loaded: ${esc(PR.docErr)}</div>` : ''}`;
  $('#prFrom').onchange = e => { PR.from = e.target.value; renderPnlReport(); };
  $('#prTo').onchange = e => { PR.to = e.target.value; renderPnlReport(); };
  $('#prBranch').onchange = e => { PR.branch = e.target.value; PR.armReset = false; renderPnlReport(); };
  $('#prBud').onchange = e => { PR.budget = e.target.checked; try { localStorage.setItem('fh_pnl_budget_v1', PR.budget ? '1' : '0'); } catch (_) {} renderPnlReport(); };
  $('#prEdit').onclick = () => { PR.edit = !PR.edit; PR.armReset = false; renderPnlReport(); };
  $('#prLog').onclick = () => { PR.showLog = !PR.showLog; renderPnlReport(); };
  if ($('#prReset')) $('#prReset').onclick = () => { if (!PR.armReset) { PR.armReset = true; renderPnlReport(); return; } PR.armReset = false; prPost({ op: 'resetMonth', month: $('#prResetM').value }); };
  $('#prXlsx').onclick = () => {};
  $('#prPdf').onclick = () => {};
  if (waiting) { el.innerHTML = '<div class="muted small">Loading each branch\'s figures (finance entries and Zoho bills) for the split…</div>'; return; }
  const cols = picked.map(m => ({ month: m, data: dataBy[m], est: isFlash(m), note: isFlash(m) ? (flash.data.partial ? `est. to ${+flash.through.slice(8)} ${lbl(m).slice(0, 3)}` : 'flash est.') : '' }));
  const om = prOrderMonths();
  const okey = m => (branch === 'All' ? m : `${m}@${branch === 'Head office' ? 'All' : branch}`);
  // The dashboard's orders per month (ex-VAT). A flash month scales its to-date
  // orders to the flash revenue, so its difference line is nil.
  const ordersBy = {};
  need.forEach(m => {
    const x = om[okey(m)] || om[m];
    if (!x) return;
    const k = isFlash(m) && x.net > 0 && flash.data.revenue ? flash.data.revenue.total / x.net : 1;
    ordersBy[m] = { gross: Math.round(x.gross * k * 100) / 100, disc: Math.round(x.disc * k * 100) / 100, net: Math.round(x.net * k * 100) / 100 };
  });
  const prev = picked.length === 1 && before ? { month: before, data: dataBy[before] } : null;
  const rep = FHPnlReport.build(cols, ordersBy, prev, doc, { branch });
  const showRem = PR.edit || rep.hasRemarks;
  const hopts = { budget: PR.budget, remarks: showRem, prior: true };
  // Notes: source, branch basis, the sales split, revenue gaps, the flash basis, typed changes.
  const notes = [`Source: FoodHive management accounts (financial statements workbook${FB.docs.statements && FB.docs.statements.savedAt ? `, saved ${new Date(FB.docs.statements.savedAt).toISOString().slice(0, 10)}` : ''}). The accounts' figures tie to their net revenue, EBITDA and net result.`];
  if (branch !== 'All') {
    const salesPay = need.filter(m => { const sh = FIN.cache[`prs|${m}|${isFlash(m) ? flash.through : ''}|${FE.ver}|${S.orders.length}|${HR.roster ? 'hr' : ''}`]; return sh && sh.payBy !== 'hr'; });
    notes.push(`${branch}: the management accounts are group-level, so each line is allocated by the dashboard's own figures for the month: sales from orders, food and packaging from bills and counts per branch, platform costs per kitchen, rent from the leases, other costs as booked${branch === 'Head office' ? ' (Head office = group costs no kitchen carries: total − Motor City − Jaddaf)' : ''}. Payroll follows where staff work (HR salary sheet; staff with no kitchen count as Head office)${salesPay.length ? `, except ${salesPay.map(lbl).join(', ')}, which ${HR.roster ? 'the sheet does not cover' : 'need the HR sheet (not loaded)'} and use the Net Sales split` : ''}. Depreciation follows the Net Sales split. Lines with no dashboard figure follow the Net Sales split. Motor City + Jaddaf + Head office = the group.`);
  }
  notes.push("Gross Sales and Offers & Discounts are the dashboard's orders (ex-VAT, cancelled orders left out" + (branch !== 'All' && branch !== 'Head office' ? `, ${branch} only` : '') + "). The difference to the accounts' net revenue is its own line, so the lines add up to the accounts' Net Sales.");
  // Sales reconciliation: the dashboard's orders by kitchen against the accounts.
  if (branch === 'All') picked.forEach(m => {
    if (isFlash(m)) return;
    const x = om[m], acc = stm.months[m].revenue.total, mc = om[m + '@Motor City'], jd = om[m + '@Jaddaf'];
    if (!x) return;
    const f = v => FHPnlReport.fmt(v);
    notes.push(`${lbl(m)} sales check: the accounts book net sales ${f(acc)} (${stm.months[m].orders || 0} orders); the dashboard's orders give ${f(x.net)} (${x.n} orders: Motor City ${f(mc ? mc.net : 0)}, Jaddaf ${f(jd ? jd.net : 0)}). The accounts' figure is the Net Sales; the difference is on its own line.`);
  });
  if (flash && picked.includes(flash.month)) { const b = flash.data.basis || {}; notes.push(`${lbl(flash.month)} (est.) is a flash estimate to ${flash.through}, until the management accounts cover it: revenue from orders; food ${b.food || ''}; packaging ${b.packaging || ''}; platform ${b.aggregator || ''}; salaries ${b.payroll || ''}; other costs ${(b.rent || '').replace(/,.*/, '')}; depreciation ${b.depreciation || ''}.`); }
  const withPv = picked.filter(m => dataBy[m] && prProvision(m));
  const noPv = picked.filter(m => dataBy[m] && !prProvision(m));
  if (withPv.length) notes.push(`Gratuity and annual leave earned are an HR estimate from the saved roster, not in the management accounts (${withPv.map(lbl).join(', ')}): Net Income and EBITDA include them and differ from the accounts by the amounts on the provision and leave lines.`);
  if (noPv.length) notes.push(`HR roster not loaded for ${noPv.map(lbl).join(', ')}: gratuity and annual leave earned are not included. Unlock HR to add them.`);
  rep.adjustments.forEach(a => notes.push('Typed: ' + a.text));
  if (PR.budget) notes.push('Budget: typed on this page' + (branch !== 'All' ? ` for ${branch}` : '') + '. Var A vs B = actual − budget; Var % = that ÷ the budget. Lines with no budget show none; subtotals add the budgeted lines; Gross Margin and the results below it need a sales budget.' + (rep.budgetPartial && picked.length > 1 ? ' The Total budget and variance show only for lines budgeted in every month shown.' : ''));
  notes.push('Electricity holds all utilities (one account in the books). Other MISC Cost includes government fees. Maintenance - Contracts holds all repairs and maintenance. Employee Benefits is visa and labour-card costs.');
  notes.push('Costs are positive; Offers & Discounts is negative. Lines FoodHive does not use are kept at "-" so the layout matches the P&L format.');
  rep.reportRemarks.forEach(r => notes.push(`Remark (${lbl(r.month)}): ${r.text}`));
  const sub = `Profit & Loss, AED · FoodHive ${branch === 'All' ? '(Motor City and Jaddaf)' : '· ' + branch + ' (allocated)'} · management accounts${cols.some(c => c.est) ? ' and flash estimate' : ''}`;
  const title = rep.title + (branch === 'All' ? '' : ' · ' + branch);
  const lastTyped = (k, m) => { const e = (doc.log || []).filter(x => x.op === 'value' && x.key === k && x.month === FHPnlReport.bookKey(m, branch) && !x.undone).pop(); return e ? ` · typed ${prWhen(e.at)} (${e.device || 'unknown device'})` : ''; };
  const cellTitle = (r, k) => `Accounts: ${FHPnlReport.fmt(r.accounts[k]) || '-'}${lastTyped(r.key, rep.cols[k].month)}`;
  const prz = Math.min(0.62, 0.62 * 13 / FHPnlReport.headers(rep, hopts).length).toFixed(3);
  const hiddenRows = rep.rows.filter(r => r.skip);
  const lastM = picked[picked.length - 1];
  const repRem = (doc.remarks[FHPnlReport.bookKey(lastM, branch)] || {})._report || '';
  const log = (doc.log || []).slice().reverse();
  const logHtml = !PR.showLog ? '' : `<div class="pr-log"><div class="pr-log-h">Changes (newest first; saved for everyone)</div>${log.length ? `<table class="pr-logt"><thead><tr><th scope="col">When</th><th scope="col">Device</th><th scope="col">Change</th><th scope="col">Month</th><th scope="col">Before</th><th scope="col">After</th><th scope="col"></th></tr></thead><tbody>${log.map(x => {
    const v = y => (y == null ? '–' : typeof y === 'number' ? FHPnlReport.fmt(y) : typeof y === 'object' ? (x.op === 'resetMonth' ? Object.keys(y).length + ' typed' : '') : typeof y === 'boolean' ? (y ? 'hidden' : 'shown') : esc(String(y)).slice(0, 60));
    const what = { value: 'Amount', budget: 'Budget', remark: 'Remark', rename: 'Rename', add: 'Add line', remove: 'Remove line', hide: 'Hide/show', move: 'Move', resetMonth: 'Reset month' }[x.op] || x.op;
    const canUndo = !x.undone && !x.undoOf && ['value', 'budget', 'remark', 'rename', 'hide', 'move', 'resetMonth'].includes(x.op);
    return `<tr class="${x.undone ? 'pr-undone' : ''}"><td>${esc(prWhen(x.at))}</td><td>${esc(x.device || '')}</td><td>${esc(what)}${x.undoOf ? ' (undo)' : ''}: ${esc(x.label || x.key || '')}</td><td>${esc(x.month ? x.month.replace('@', ' · ') : '')}</td><td>${v(x.before)}</td><td>${v(x.after)}</td><td>${canUndo ? `<button type="button" class="pr-tool" data-undo="${esc(x.id)}">Undo</button>` : x.undone ? '<span class="muted">undone</span>' : ''}</td></tr>`;
  }).join('')}</tbody></table>` : '<div class="muted small">No changes yet.</div>'}</div>`;
  el.innerHTML = `${logHtml}<div class="pr-doc" style="--prz:${prz}"><h2 class="pr-title">${esc(title)}</h2><div class="pr-sub">${esc(sub)}</div>
    ${rep.problems.length ? `<div class="pr-warn">Check: ${esc(rep.problems.join('; '))}</div>` : ''}
    ${rep.adjustments.length ? `<div class="pr-adj">${rep.adjustments.map(a => `<div>✎ ${esc(a.text)}</div>`).join('')}</div>` : ''}
    <div class="pr-wrap">${FHPnlReport.html(rep, Object.assign({ edit: PR.edit, cellTitle }, hopts))}</div>
    ${PR.edit && hiddenRows.length ? `<div class="pr-hidden small">Hidden lines (${hiddenRows.length}) are listed in the table with Show.</div>` : ''}
    ${PR.edit ? `<div class="pr-reprem"><label class="small">Report remark for ${esc(lbl(lastM))}${branch !== 'All' ? ' · ' + esc(branch) : ''} <input type="text" id="prRepRem" maxlength="300" value="${esc(repRem)}" placeholder="e.g. Draft for the board, rent accrual to confirm"></label></div>` : ''}
    <div class="pr-notes">${notes.map(n => `<div>${esc(n)}</div>`).join('')}</div></div>`;
  // Exports carry the edits, budget and remarks as shown.
  $('#prXlsx').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, FHPnlReport.sheet(Object.assign({}, rep, { title }), notes, Object.assign({ subtitle: sub }, hopts, { remarks: rep.hasRemarks })), `P&L ${picked[0]}${picked.length > 1 ? ' to ' + picked[picked.length - 1] : ''}`.slice(0, 31));
    XLSX.writeFile(wb, `FoodHive-PnL-${picked[0]}${picked.length > 1 ? '-to-' + picked[picked.length - 1] : ''}${branch === 'All' ? '' : '-' + branch.replace(/\s+/g, '')}.xlsx`);
  };
  $('#prPdf').onclick = () => {
    const was = PR.edit;
    if (was) { PR.edit = false; renderPnlReport(); }
    document.body.classList.add('pr-print');
    window.addEventListener('afterprint', () => { document.body.classList.remove('pr-print'); if (was) { PR.edit = true; renderPnlReport(); } }, { once: true });
    setTimeout(() => window.print(), 50);
  };
  el.querySelectorAll('[data-undo]').forEach(b => { b.onclick = () => prPost({ op: 'undo', id: b.dataset.undo }); });
  if (!PR.edit) return;
  const rr = $('#prRepRem');
  if (rr) rr.onchange = () => prPost({ op: 'remark', month: lastM, key: '_report', text: rr.value.trim() || null });
  const table = el.querySelector('.pr-table');
  table.addEventListener('click', ev => {
    const tool = ev.target.closest('[data-act]');
    if (tool) {
      const k = tool.dataset.k, act = tool.dataset.act;
      if (act === 'up' || act === 'down') prPost({ op: 'move', key: k, dir: act === 'up' ? -1 : 1 });
      else if (act === 'hide' || act === 'show') prPost({ op: 'hide', key: k, hidden: act === 'hide' });
      else if (act === 'remove') prPost({ op: 'remove', key: k });
      else if (act === 'add') prInline(tool.parentNode, '', 'Name of the new line', v => v && prPost({ op: 'add', group: tool.dataset.g, label: v }));
      return;
    }
    const c = ev.target.closest('[data-f]');
    if (!c || c.querySelector('input')) return;
    const f = c.dataset.f, k = c.dataset.k, m = c.dataset.m;
    const row = rep.rows.find(r => r.key === k);
    if (f === 'label') {
      prInline(c, row ? row.label : '', row && row.renamed ? `Empty = back to "${row.baseLabel}"` : 'Line name', v => prPost({ op: 'rename', key: k, label: v || null }));
    } else if (f === 'value' || f === 'budget') {
      const ki = rep.cols.findIndex(x => x.month === m);
      const cur = f === 'value' ? (row.edited[ki] ? row.values[ki] : '') : row.budget[ki];
      prInline(c, cur == null ? '' : String(Math.round(cur * 100) / 100), f === 'value' ? `Accounts: ${FHPnlReport.fmt(row.accounts[ki]) || '-'}. Empty = back to the accounts` : 'Budget; empty = none', v => {
        if (v === '') return prPost({ op: f, month: m, key: k, value: null });
        const n = Number(v.replace(/[,\s]/g, '').replace(/^\((.*)\)$/, '-$1'));
        if (!isFinite(n)) { PR.msg = `"${v}" is not a number`; renderPnlReport(); return; }
        prPost({ op: f, month: m, key: k, value: n });
      });
    } else if (f === 'remark') {
      const cur = (doc.remarks[FHPnlReport.bookKey(m, branch)] || {})[k] || '';
      prInline(c, cur, `Remark for ${lbl(m)}`, v => prPost({ op: 'remark', month: m, key: k, text: v || null }), true);
    }
  });
}
// Inline box in a cell: Enter or leaving it saves, Esc cancels.
function prInline(cell, value, hint, done, wide) {
  const old = cell.innerHTML;
  cell.innerHTML = `<input type="text" class="pr-in${wide ? ' pr-in-w' : ''}" title="${esc(hint)}" placeholder="${esc(hint)}">`;
  const inp = cell.querySelector('input');
  inp.value = value;
  inp.focus(); inp.select();
  let over = false;
  const finish = save => {
    if (over) return;
    over = true;
    const v = inp.value.trim();
    if (!save || v === String(value)) { cell.innerHTML = old; return; }
    cell.innerHTML = '<span class="muted">saving…</span>';
    done(v);
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}
function renderDefs() {
  const el = $('#defsBody');
  if (!el) return;
  const q = DEFS.q.trim().toLowerCase();
  const hit = m => !q || [m.label, m.formula, m.source, m.area].join(' ').toLowerCase().includes(q);
  const pageName = p => { const a = $(`#nav a[data-page="${p}"] span`); return a ? a.textContent : p; };
  const better = b => (b > 0 ? '<span class="df-up" title="Higher is better">▲ higher</span>' : b < 0 ? '<span class="df-dn" title="Lower is better">▼ lower</span>' : '');
  const groups = FHMetrics.byArea().map(g => ({ area: g.area, items: g.items.filter(hit) })).filter(g => g.items.length);
  const plRows = FHPnl.LINES.map(l => `<tr class="${l.kind === 'sub' ? 'pl-sub' : l.kind === 'total' ? 'pl-total' : ''}"><td>${l.kind === 'cost' ? '(−) ' : l.kind === 'sub' || l.kind === 'total' ? '= ' : ''}${esc(l.label)}</td><td class="small">${esc(l.note || (l.k === 'gp' ? 'Net Sales − food & beverage − packaging' : l.k === 'contribution' ? 'Gross Profit − platform commission & fees − card fees' : l.k === 'ebitda' ? 'Contribution − labour − occupancy − marketing − G&A' : l.k === 'netResult' ? 'EBITDA − depreciation' : ''))}</td></tr>`).join('');
  const lineOf = Object.entries(FHPnl.CATEGORY_LINE).map(([c, k]) => `${esc(c)} → ${esc((FHPnl.LINES.find(l => l.k === k) || {}).label || k)}`).join(' · ');
  el.innerHTML = `<div class="panel df-panel"><div class="ph">Definitions <span class="muted small">(every figure on the dashboard: what it measures, its formula and where the numbers come from)</span></div>
    <div class="pb">
      <input type="search" id="defsQ" class="df-q" placeholder="Search a figure, formula or source…" value="${esc(DEFS.q)}">
      ${q ? '' : `<h4 class="mg-t">Profit &amp; loss statement (every finance page, deck and export)</h4>
      <div class="a-plwaterfall"><table><thead><tr><th scope="col">Line</th><th scope="col">How it is worked out</th></tr></thead><tbody>${plRows}</tbody></table></div>
      <p class="small muted">Expense categories: ${lineOf}. For whole months the management accounts cover (both kitchens, no brand or channel filter) their figures are official; otherwise the dashboard builds the statement from orders, bank settlements, Zoho bills and expenses and payroll.</p>
      <h4 class="mg-t">Words used the same way everywhere</h4>
      <dl class="df-gl">${FHMetrics.GLOSSARY.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('')}</dl>`}
      ${groups.map(g => `<h4 class="mg-t">${esc(g.area)} <span class="muted small">(${g.items.length})</span></h4>
        <div class="tbl-wrap"><table class="fe-table df-tbl"><thead><tr><th scope="col">Figure</th><th scope="col">Formula</th><th scope="col">Unit</th><th scope="col">Better</th><th scope="col">Source</th><th scope="col">Page</th></tr></thead><tbody>${
          g.items.map(m => `<tr><td><b>${esc(m.label)}</b></td><td>${esc(m.formula)}</td><td class="muted">${esc(m.unit)}</td><td>${better(m.better)}</td><td class="small muted">${esc(m.source)}</td><td class="small">${m.pages.map(p => `<a href="#${HASH_OF[p] || p}" class="df-pg">${esc(pageName(p))}</a>`).join(', ')}</td></tr>`).join('')
        }</tbody></table></div>`).join('') || '<p class="muted">No figure matches.</p>'}
    </div></div>`;
  const inp = $('#defsQ', el);
  if (inp) inp.oninput = () => { DEFS.q = inp.value; const pos = inp.selectionStart; renderDefs(); const n = $('#defsQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
}
// Click a header of a Cost of Item table to sort it (numbers by value, text A–Z).
document.addEventListener('click', e => {
  const th = e.target.closest && e.target.closest('tr.ic-sort th');
  if (!th) return;
  const table = th.closest('table'), tb = table && table.tBodies[0];
  if (!tb) return;
  const i = [...th.parentNode.children].indexOf(th);
  const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
  [...th.parentNode.children].forEach(c => delete c.dataset.dir);
  th.dataset.dir = dir;
  const key = tr => { const td = tr.children[i]; const v = td.dataset.v; return v === undefined ? td.textContent.trim().toLowerCase() : (v === '' ? null : +v); };
  const rows = [...tb.rows].sort((a, b) => {
    const x = key(a), y = key(b);
    if (x === y) return 0;
    if (x === null) return 1; if (y === null) return -1; // blanks always last
    const c = typeof x === 'number' ? x - y : (x < y ? -1 : 1);
    return dir === 'asc' ? c : -c;
  });
  rows.forEach(r => tb.appendChild(r));
});
// Cost of Item: each dish sold costed from its recipe (food cost % against its
// sales), and the cost of each recipe ingredient, at the last price paid per unit.
let icRetry = null, icTries = 0;
const icDay = ms => (ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : 'not saved');
function renderItemCost() {
  feEnsure(['proc']);
  feLoadRef('recipes');
  feLoadSettings(); // the saved food-cost target (default 25% until it loads)
  const { soldBase, revenueOf, modifiers } = itemSalesBase();
  const lines = soldBase.filter(x => dateOk(x.at)).map(x => ({ item: x.item, brand: x.brand, location: x.location, qty: x.qty, revenue: revenueOf(x) }));
  const modifierUnits = modifiers.filter(x => dateOk(x.at)).reduce((t, x) => t + (+x.qty || 0), 0);
  const hl = $('#ic-headline'), asof = $('#ic-asof'), dtbl = $('#ic-dishes'), tbl = $('#ic-table');
  const val = feInvValuation();
  const plan = FHErp.icRetryPlan(icTries, !!val);
  if (!val) {
    // Purchase months load in the background and do not redraw this page, so
    // retry a few times, then say what is wrong instead of re-rendering forever.
    if (plan.error) {
      if (hl) hl.textContent = 'The purchase data did not load, so no cost can be shown. Check Data Sources (Zoho Books) and reload this page.';
      kpis('kpi-itemcost', []); if (asof) asof.textContent = ''; if (dtbl) dtbl.innerHTML = ''; if (tbl) tbl.innerHTML = '';
      return;
    }
    if (hl) hl.textContent = 'Loading purchase prices…'; kpis('kpi-itemcost', []);
    if (asof) asof.textContent = '';
    if (dtbl) dtbl.innerHTML = ''; if (tbl) tbl.innerHTML = '';
    if (!FE.zoho.state && icTries === 0) feRefresh(); // the Zoho state arrives with the background refresh
    icTries++;
    if (plan.retry && !icRetry) icRetry = setTimeout(() => { icRetry = null; if (S.page === 'itemcost') render(); }, 1500);
    return;
  }
  icTries = 0;
  const recipes = (FE.ref.recipes && FE.ref.recipes.rows) || [];
  const priceOf = FHErp.priceOfFromValuation(val.rows);
  const target = FE.settings && FE.settings.foodCostTarget;
  const tgt = target == null ? null : target;
  const d = FHErp.dishCosts(lines, recipes, priceOf, tgt);
  const ing = FHErp.ingredientCosts(lines, recipes, priceOf);
  const dishes = d.rows, costed = dishes.filter(r => r.status === 'ok');
  const over = costed.filter(r => r.overTarget).length;
  const noRecipe = dishes.filter(r => r.status === 'no recipe').length;
  const missingIng = new Set(ing.rows.filter(r => r.status !== 'priced').map(r => r.ing));
  // Latest purchase in the dashboard: the prices are only as new as this.
  const purchases = Object.values(feProcDocs()).flatMap(x => x.purchases || []).filter(x => x.location !== 'Group' && x.date);
  const pricesAsOf = purchases.reduce((m, x) => (x.date > m ? x.date : m), '');
  if (asof) asof.textContent = `Recipe sheet saved ${icDay(recipes.length ? FE.ref.recipes.savedAt : 0)} · purchase prices to ${pricesAsOf || '–'}.`;
  const fmt = { pc, cnt, money };
  if (hl) hl.innerHTML = FHErp.costItemHeadline({
    hasRecipes: recipes.length > 0, dishCount: dishes.length, costedCount: costed.length,
    foodPct: d.foodPct, coverage: d.coverage, over, target: tgt, compUnits: d.compUnits,
    modifierUnits, unmatchedUnits: Math.round(ing.unmatchedUnits)
  }, fmt);
  kpis('kpi-itemcost', [
    ['Menu Food Cost %', pc(d.foodPct), false, null, false, FHMetrics.tip('Menu Food Cost %')],
    ['Recipe Coverage %', pc(d.coverage), false, null, false, FHMetrics.tip('Recipe Coverage %')],
    ['Dishes Above Target', tgt == null ? '–' : cnt(over), false, null, false, FHMetrics.tip('Dishes Above Target')],
    ['Dishes Without a Recipe', cnt(noRecipe), false, null, false, FHMetrics.tip('Dishes Without a Recipe')],
    ['Priced Ingredient Cost', ing.rows.length ? money(ing.total) : '–', false, null, false, FHMetrics.tip('Priced Ingredient Cost')],
    ['Ingredients Missing a Price', cnt(missingIng.size), false, null, false, FHMetrics.tip('Ingredients Missing a Price')]
  ]);
  if (dtbl) {
    if (!dishes.length) dtbl.innerHTML = '<p class="muted pad">No menu items sold in these dates.</p>';
    else {
      const list = xs => esc(xs.join(', '));
      dtbl.innerHTML = `<table class="fe-table"><thead><tr class="ic-sort"><th scope="col">Dish</th><th scope="col">Brand</th><th scope="col">Kitchen</th><th scope="col" class="num">Units</th><th scope="col" class="num">Sales (ex-VAT)</th><th scope="col" class="num">Cost / unit</th><th scope="col" class="num">Sale / unit</th><th scope="col" class="num">Food cost %</th><th scope="col" class="num">Margin / unit</th><th scope="col">Action</th></tr></thead><tbody>${dishes.map(r => `<tr>
    <td>${esc(r.item)}</td><td>${esc(r.brand)}</td><td>${esc(r.kitchen)}</td>
    <td class="num" data-v="${r.units}">${cnt(r.units)}</td><td class="num" data-v="${r.sales}">${money(r.sales)}</td>
    <td class="num" data-v="${r.costPerUnit == null ? '' : r.costPerUnit}">${r.costPerUnit == null ? '–' : money(r.costPerUnit)}</td>
    <td class="num" data-v="${r.salePerUnit == null ? '' : r.salePerUnit}">${r.salePerUnit == null ? '–' : money(r.salePerUnit)}</td>
    <td class="num${r.overTarget ? ' kv-neg' : ''}" data-v="${r.foodPct == null ? '' : r.foodPct}">${pc(r.foodPct)}</td>
    <td class="num" data-v="${r.marginPerUnit == null ? '' : r.marginPerUnit}">${r.marginPerUnit == null ? '–' : money(r.marginPerUnit)}</td>
    <td>${FHErp.dishAction(r, tgt, list)}</td></tr>`).join('')}</tbody></table>`;
    }
  }
  if (tbl) {
    if (!ing.rows.length) tbl.innerHTML = '<p class="muted pad">No recipe ingredients sold in these dates.</p>';
    else {
      const qty = r => `${+r.qtyUsed.toFixed(3)} ${r.unit}`;
      tbl.innerHTML = `<table class="fe-table"><thead><tr class="ic-sort"><th scope="col">Ingredient</th><th scope="col">Kitchen</th><th scope="col">Unit</th><th scope="col" class="num">Last price / unit</th><th scope="col" class="num">Quantity used</th><th scope="col" class="num">Cost in dates</th><th scope="col" class="num">Share</th><th scope="col" class="num">Dishes using it</th><th scope="col">Status</th></tr></thead><tbody>${ing.rows.map(r => `<tr>
    <td>${esc(r.ingredient)}</td><td>${esc(r.kitchen)}</td><td>${r.unit}</td>
    <td class="num" data-v="${r.price == null ? '' : r.price}">${r.price == null ? '–' : money(r.price)}</td>
    <td class="num" data-v="${r.qtyUsed}">${qty(r)}</td>
    <td class="num" data-v="${r.cost == null ? '' : r.cost}">${r.cost == null ? '–' : money(r.cost)}</td>
    <td class="num" data-v="${r.share == null ? '' : r.share}">${pc(r.share)}</td>
    <td class="num" data-v="${r.dishes}">${cnt(r.dishes)}</td>
    <td${r.status === 'priced' ? '' : ' title="No purchase price for this name. It may be a prep item made in-house, or named differently on the card."'}>${r.status === 'priced' ? 'Priced' : 'No purchase price'}</td></tr>`).join('')}</tbody></table>`;
    }
  }
}
// Competitor menus: our dishes (sales under the filters) against the menus
// captured from delivery apps (public/competitors.js holds the rules).
let cpLoading = false;
function loadCompetitors() {
  if (S.competitors || cpLoading) return;
  cpLoading = true;
  fetch('/api/competitors', { cache: 'no-store' }).then(r => r.json())
    .then(j => { S.competitors = j && j.competitors ? j : FHCompetitors.empty(); })
    .catch(() => { S.competitors = FHCompetitors.empty(); })
    .finally(() => { cpLoading = false; if (S.page === 'competitors') render(); });
}
// Our dishes: units and the ex-VAT price per unit, shown VAT-inclusive for the comparison.
function competitorOurItems() {
  const { soldBase, revenueOf } = itemSalesBase();
  const m = new Map();
  soldBase.forEach(x => {
    const k = String(x.item || '').trim();
    if (!k) return;
    const r = m.get(k) || { item: k, units: 0, revenue: 0 };
    r.units += +x.qty || 0;
    r.revenue += revenueOf(x) || 0;
    m.set(k, r);
  });
  return [...m.values()].filter(r => r.units > 0)
    .map(r => ({ item: r.item, units: r.units, unitPrice: r.revenue / r.units * FHCompetitors.VAT }));
}
async function cpPost(body) {
  const res = await pinFetch('/api/competitors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j.doc;
}
function renderCompetitors() {
  loadCompetitors();
  const main = $('#cp-main'), hl = $('#cp-headline');
  if (!main) return;
  const doc = S.competitors;
  if (!doc) { if (hl) hl.textContent = 'Loading competitor menus…'; main.innerHTML = ''; kpis('kpi-competitors', []); return; }
  const names = Object.keys(doc.competitors || {});
  if (!names.length) {
    if (hl) hl.innerHTML = 'No competitor menu captured yet. Use <b>Update menu</b> to capture one from a delivery-app page you can see.';
    kpis('kpi-competitors', []);
    main.innerHTML = '<div class="row" style="gap:6px"><button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>';
    $('#cpUpdate').onclick = openCompetitorModal;
    return;
  }
  if (!names.includes(S.cp)) S.cp = names[0];
  const cp = S.cp;
  const comp = doc.competitors[cp];
  const ours = competitorOurItems();
  const ourNames = ours.map(o => o.item);
  const matched = FHCompetitors.matchItems(doc, cp, ourNames);
  const prices = FHCompetitors.comparePrices(doc, cp, ours);
  const gap = prices.length ? prices.reduce((t, r) => t + r.gapPct, 0) / prices.length : null;
  const toConfirm = matched.filter(m => m.status === 'suggested').length;
  const g = FHCompetitors.gaps(doc, cp, ours);
  const pos = FHCompetitors.positioning(doc, ours);
  const cov = FHCompetitors.coverage(doc, ours);
  const capDate = comp.capturedAt ? new Date(comp.capturedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '–';
  if (hl) hl.innerHTML = `<b>${esc(cp)}</b>${comp.platform ? ' on ' + esc(comp.platform) : ''}: ${comp.items.length} items, menu captured ${capDate}. ` +
    (prices.length
      ? `Across ${prices.length} confirmed matching dishes we are ${gap >= 0 ? pc(gap, 1) + ' dearer' : pc(-gap, 1) + ' cheaper'} (ex-VAT).`
      : 'No dish is confirmed as the same as one of ours yet, so no price gap is shown.') +
    (toConfirm ? ` ${toConfirm} suggested match${toConfirm > 1 ? 'es' : ''} to confirm.` : '');
  kpis('kpi-competitors', [
    ['Average Price Gap vs Competitor', gap == null ? '–' : (gap >= 0 ? '+' : '') + pc(gap, 1), false, null, false, FHMetrics.tip('Average Price Gap vs Competitor')],
    ['Dishes Priced Against Competitor', cnt(prices.length), false, null, false, FHMetrics.tip('Dishes Priced Against Competitor')],
    ['Matches to Confirm', cnt(toConfirm), false, null, false, FHMetrics.tip('Matches to Confirm')],
    ['Their Dishes We Lack', cnt(g.theirOnly.length), false, null, false, FHMetrics.tip('Their Dishes We Lack')],
    ['Our Top Sellers They Lack', cnt(g.weDoNot.length), false, null, false, FHMetrics.tip('Our Top Sellers They Lack')]
  ]);
  const chips = names.map(n => `<button class="btn-dark${n === cp ? ' on' : ''}" data-cp-act="pick" data-cp="${esc(n)}" style="padding:4px 10px;font-size:11px;margin:0 4px 4px 0">${esc(n)}</button>`).join('');
  const statusText = { confirmed: 'Same dish', suggested: 'Suggested', rejected: 'Not the same', none: 'No match' };
  const act = m => {
    const a = (act2, label) => `<button class="btn-dark" data-cp-act="${act2}" data-item="${esc(m.item)}" data-ours="${esc(m.ours || '')}" style="padding:2px 6px;font-size:10px">${label}</button>`;
    if (m.status === 'suggested') return a('same', 'Same dish') + ' ' + a('diff', 'Not the same');
    if (m.status === 'confirmed') return a('unlink', 'Unlink');
    return '';
  };
  const priceOf = new Map(prices.map(p => [p.item, p]));
  main.innerHTML = `
    <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${chips}
      <button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>
    <div class="panel"><div class="ph">${esc(cp)} menu · matched to ours</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Their dish</th><th scope="col">Their category</th><th scope="col" class="num">Their price (incl. VAT)</th><th scope="col">Our dish</th><th scope="col" class="num">Our price (incl. VAT)</th><th scope="col" class="num">Gap</th><th scope="col">Match</th><th scope="col"></th></tr></thead><tbody>
      ${matched.map(m => { const p = priceOf.get(m.item); const ourRow = ours.find(o => o.item === m.ours); return `<tr>
        <td>${esc(m.item)}</td><td>${esc(comp.items.find(i => i.item === m.item).category || '')}</td>
        <td class="num">${money(m.price)}</td>
        <td>${m.ours ? esc(m.ours) : '–'}</td>
        <td class="num">${ourRow ? money(ourRow.unitPrice) : '–'}</td>
        <td class="num${p && p.gapPct > 0 ? ' kv-neg' : ''}" data-v="${p ? p.gapPct : ''}">${p ? (p.gapPct >= 0 ? '+' : '') + pc(p.gapPct, 1) : '–'}</td>
        <td>${statusText[m.status]}</td><td>${act(m)}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No dishes in this menu.</td></tr>'}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Price positioning by category · average ex-VAT</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Category</th><th scope="col" class="num">Ours</th>${names.map(n => `<th scope="col" class="num">${esc(n)}</th>`).join('')}<th scope="col">Our position</th></tr></thead><tbody>
      ${pos.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${money(r.ourAvg)}</td>${names.map(n => { const x = r.rivals.find(v => v.who === n); return `<td class="num">${x ? money(x.avg) : '–'}</td>`; }).join('')}<td>${r.position === 'cheapest' ? 'Cheapest' : r.position === 'dearest' ? 'Dearest' : 'Middle'}</td></tr>`).join('') || `<tr><td colspan="${names.length + 3}" class="muted">Needs our sales and a competitor menu in the same categories.</td></tr>`}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Menu coverage · dishes per category</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Category</th><th scope="col" class="num">Ours</th>${names.map(n => `<th scope="col" class="num">${esc(n)}</th>`).join('')}</tr></thead><tbody>
      ${cov.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${cnt(r.us)}</td>${names.map(n => `<td class="num">${cnt(r.rivals[n] || 0)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Gaps · ${esc(cp)}</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Dishes ${esc(cp)} sells that we do not</th><th scope="col">Category</th><th scope="col" class="num">Their price</th></tr></thead><tbody>
      ${g.theirOnly.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(FHCompetitors.categoryOf(x.item))}</td><td class="num">${money(x.price)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None: every dish they list has a match with ours.</td></tr>'}
      </tbody></table></div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Our top sellers ${esc(cp)} does not list</th><th scope="col">Category</th><th scope="col" class="num">Units sold</th></tr></thead><tbody>
      ${g.weDoNot.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(x.category)}</td><td class="num">${cnt(x.units)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None in these dates.</td></tr>'}
      </tbody></table></div></div>`;
  $('#cpUpdate').onclick = openCompetitorModal;
}
// Clicks on the competitor page: pick a competitor, confirm or reject a match.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-cp-act]');
  if (!b || S.page !== 'competitors') return;
  const act = b.dataset.cpAct;
  if (act === 'pick') { S.cp = b.dataset.cp; render(); return; }
  const cp = S.cp;
  // 'same' keeps the suggested dish; 'diff' and 'unlink' record that it is not ours.
  cpPost({ confirm: { competitor: cp, item: b.dataset.item, ours: act === 'same' ? b.dataset.ours : null } })
    .then(doc => { S.competitors = doc; render(); })
    .catch(err => alert('Could not save the match: ' + err.message));
});
function parseCompetitorPaste(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (t[0] === '{' || t[0] === '[') { const j = JSON.parse(t); return Array.isArray(j) ? { items: j } : j; }
  const items = t.split(/\r?\n/).map(l => l.split(',').map(c => c.trim())).filter(c => c.length >= 2)
    .map(c => ({ item: c[0], price: parseFloat(String(c[1]).replace(/[^\d.]/g, '')), category: c[2] || undefined }))
    .filter(r => r.item && isFinite(r.price));
  return { items };
}
function openCompetitorModal() {
  openKpiModal('Update competitor menu', 'Run the capture bookmarklet on a delivery-app menu page you can see, then paste the result here. Or paste lines like "Chicken Burger, 42, Burgers". Saving replaces that competitor\'s items; confirmed matches are kept.');
  const body = $('#kpiModalBody');
  body.innerHTML = `<div class="agg-form">
    <div>1. Drag <a class="agg-bm" id="cpBookmarklet" href="#" title="Drag me to your bookmarks bar">🍽 FoodHive competitor</a> to your bookmarks bar, open the competitor's menu page on the delivery app, click it, then paste the result below.</div>
    <div><label>Competitor <input id="cpName" placeholder="e.g. Shawarma Corner" style="width:200px"></label>
      <label style="margin-left:8px">Platform <input id="cpPlatform" placeholder="e.g. Talabat" style="width:120px"></label></div>
    <textarea id="cpPaste" style="width:100%;min-height:140px" placeholder='{"items":[{"item":"Chicken Burger","price":42,"category":"Burgers"}]}  or  Chicken Burger, 42, Burgers'></textarea>
    <div id="cpMsg" class="muted"></div>
    <div class="row" style="gap:6px"><button class="btn-yellow" id="cpSave" style="padding:4px 14px;font-size:12px">Save competitor menu</button></div>
  </div>`;
  fetch('competitor-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#cpBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').trim()); }).catch(() => {});
  $('#cpBookmarklet').onclick = e => e.preventDefault();
  $('#cpSave').onclick = async () => {
    const msg = $('#cpMsg');
    try {
      const p = parseCompetitorPaste($('#cpPaste').value);
      const name = ($('#cpName').value || (p && p.competitor) || '').trim();
      if (!name) throw new Error('Type the competitor name.');
      if (!p || !p.items || !p.items.length) throw new Error('Nothing to read. Paste the capture or lines like "Item, price, category".');
      const payload = { competitor: name, platform: ($('#cpPlatform').value || p.platform || '').trim(), capturedAt: Date.now(), items: p.items };
      const err = FHCompetitors.validate(payload);
      if (err) throw new Error(err);
      S.competitors = await cpPost(payload);
      S.cp = name;
      $('#kpiModal').hidden = true;
      render();
    } catch (e) { msg.textContent = e.message; msg.style.color = '#b00020'; }
  };
}

