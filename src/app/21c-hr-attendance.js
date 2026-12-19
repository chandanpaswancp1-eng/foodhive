// ---- Attendance & Salary (#hrattend): absences per day and the month's pay ----
// Rules in public/hr.js (ABSENCE, monthSalary, sickBands, leaveEarned); data
// is hr_absence.json through /api/hr?absence= with the HR PIN. Marks are saved
// in the background, batched per person.
// Attendance is open without the HR PIN (the user asked, 5 Dec 2026): it reads
// /api/attendance, which sends names, teams and joining dates only. Pay
// (tiles, CSV, the salary in a person's month) shows only once HR is unlocked
// in this browser (haPay), taken from HR.roster.
const HA = { doc: null, staff: null, log: [], loading: false, error: '', month: null, code: 'A', q: '', state: {}, pending: {}, timers: {}, painting: false };
const haPay = () => HR.state === 'open' && !!HR.roster;
const haPerson = id => (haPay() && HR.roster.staff.find(x => x.id === id)) || (HA.staff || []).find(x => x.id === id) || null;
async function haApi(method, body) {
  // keepalive lets a save queued just before the page closes still go out.
  const r = await dataFetch('/api/attendance', { method, cache: 'no-store', keepalive: !!body, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})) };
}
const HA_CODES = ['A', 'H', 'U', 'L', 'S', 'O'];
const haN = n => (Number.isInteger(n) ? cnt(n) : n.toFixed(1)); // day counts keep their half days
async function haLoad(force) {
  if (HA.loading || (HA.doc && !force)) return;
  HA.loading = true;
  try {
    const { status, j } = await haApi('GET');
    if (status === 200) { HA.byMonth = j.months || {}; HA.doc = FHHR.mergeAbsence(HA.byMonth); HA.staff = j.staff || []; HA.log = j.log || []; HA.error = ''; } else HA.error = j.error || 'HTTP ' + status;
  } catch (e) { HA.error = e.message; }
  HA.loading = false;
  if (['hr', 'hrattend'].includes(S.page)) render();
}
const haDays = id => (HA.doc && HA.doc.days[id]) || {};
// A save's answer: that person's days of that month, as the server holds them.
function haApply(id, j) {
  const m = j.month, mine = Object.assign({}, haDays(id));
  Object.keys(mine).forEach(d => { if (d.slice(0, 7) === m) delete mine[d]; });
  Object.assign(mine, j.days || {});
  const pend = HA.pending[id] || {};
  Object.entries(pend).forEach(([d, c]) => { if (c) mine[d] = c; else delete mine[d]; }); // marks made while saving stay
  HA.doc.days[id] = mine;
  const n = Object.assign({}, HA.doc.notes[id]); if (j.note) n[m] = j.note; else delete n[m]; HA.doc.notes[id] = n;
  HA.doc.updatedAt = j.updatedAt;
}
// Changes for one person, one POST per month (each month is its own record).
async function haSave(id, set, note) {
  const byM = {};
  Object.keys(set).forEach(d => { (byM[d.slice(0, 7)] = byM[d.slice(0, 7)] || {})[d] = set[d]; });
  if (note && !byM[note.month]) byM[note.month] = {};
  for (const m of Object.keys(byM).sort()) {
    const { status, j } = await haApi('POST', { absence: Object.assign({ month: m, staffId: id, set: byM[m] }, note && note.month === m ? { note } : {}) });
    if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
    haApply(id, j);
    if (j.entry) HA.log = [j.entry].concat(HA.log).slice(0, 50);
  }
}
const haMonthNow = () => dkey(Date.now()).slice(0, 7);
function haMonths() {
  const ms = new Set((haPay() && HR.roster.months) || []);
  const now = haMonthNow();
  ms.add(now);
  const d = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5, 7), 1)); ms.add(d.toISOString().slice(0, 7));
  Object.values((HA.doc && HA.doc.days) || {}).forEach(x => Object.keys(x).forEach(k => ms.add(k.slice(0, 7))));
  return [...ms].sort();
}
// Save a person's pending marks shortly after the last change.
function haQueue(id, date, code) {
  const p = HA.pending[id] = HA.pending[id] || {};
  p[date] = code;
  const mine = Object.assign({}, haDays(id));
  if (code) mine[date] = code; else delete mine[date];
  HA.doc.days[id] = mine;
  HA.state[id] = 'saving';
  clearTimeout(HA.timers[id]);
  HA.timers[id] = setTimeout(() => haFlush(id), 700);
}
// Marks still waiting for the 700 ms delay are sent when the page is hidden or closed.
window.addEventListener('pagehide', () => { Object.keys(HA.pending || {}).forEach(id => { clearTimeout((HA.timers || {})[id]); haFlush(id); }); });
async function haFlush(id) {
  const set = HA.pending[id];
  if (!set || !Object.keys(set).length) return;
  delete HA.pending[id];
  try {
    await haSave(id, set);
    HA.state[id] = 'saved';
  } catch (e) {
    HA.pending[id] = Object.assign({}, set, HA.pending[id]);
    HA.state[id] = 'error:' + e.message;
  }
  if (S.page === 'hrattend' && !HA.painting) render();
}
const haCell = c => (c ? `<span class="ha-c ha-${c}">${c}</span>` : '');
function renderHrAttend() {
  const lock = $('#ha-lock'), body = $('#ha-body');
  if (!lock || !body) return;
  body.hidden = false;
  if (hrAllowed() && HR.state === 'locked' && !HR.loading && !HR.error) hrLoad(); // a remembered PIN brings the pay figures
  if (HA.unlock && !haPay()) hrLockInto(lock); else { lock.hidden = true; HA.unlock = false; }
  if (!HA.doc) { $('#ha-bar').innerHTML = ''; $('#kpi-hrattend').innerHTML = ''; $('#ha-log').innerHTML = ''; $('#ha-grid').innerHTML = `<div class="panel hx-empty"><p>${HA.error ? `<span class="fe-bad">${esc(HA.error)}</span>` : 'Loading attendance…'}</p></div>`; haLoad(); return; }
  if (!HA.staff.length) { $('#ha-bar').innerHTML = ''; $('#kpi-hrattend').innerHTML = ''; $('#ha-log').innerHTML = ''; $('#ha-grid').innerHTML = `<div class="panel hx-empty"><p>No staff roster yet. HR uploads the salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a> first.</p></div>`; return; }
  const pay = haPay();
  const r = { staff: HA.staff.map(p => haPerson(p.id)).filter(hrInTeam) };
  const months = haMonths();
  if (!HA.month || !months.includes(HA.month)) HA.month = months.includes(haMonthNow()) ? haMonthNow() : months[months.length - 1];
  const m = HA.month, end = FHHR.monthEnd(m), today = dkey(Date.now());
  const ql = HA.q.trim().toLowerCase();
  const staff = r.staff.filter(p => p.joiningDate && p.joiningDate <= end && (!ql || FHHR.fullName(p).toLowerCase().includes(ql) || p.id.toLowerCase().includes(ql)))
    .sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const res = staff.map(p => ({ p, r: FHHR.monthSalary(p, m, haDays(p.id)) }));
  const sumBy = f => res.reduce((a, x) => a + f(x), 0);
  const differ = res.filter(x => x.r.marked && x.r.paidOnSheet != null && Math.abs(x.r.diff) > 1);
  const over = res.filter(x => x.r.leave.over > 0);
  const list = (title, rows, cols) => hrPeopleModal(title, `${rows.length} staff · ${FHHR.monthLabel(m)}`, rows.map(x => x.p), cols, false, p => haDrill(p.id));
  const rOf = p => res.find(x => x.p === p).r;
  const payTiles = ['Calculated Payroll', 'Deductions', 'Sheet vs Calculated'];
  kpis('kpi-hrattend', [
    ['Calculated Payroll', money(sumBy(x => x.r.salary)), false, () => list('Calculated salary', res, [{ label: 'Package', num: true, val: p => feAmt(p.total) }, { label: 'Unpaid days', num: true, val: p => rOf(p).unpaid || '' }, { label: 'Deduction', num: true, val: p => (rOf(p).deduction ? feAmt(rOf(p).deduction) : '') }, { label: 'Salary', num: true, val: p => `<b>${feAmt(rOf(p).salary)}</b>` }]), false, `Every salary for ${FHHR.monthLabel(m)} after deductions for unpaid days (package ÷ ${FHHR.monthDays(m).length} days × unpaid days).`, 'drill'],
    ['Deductions', money(sumBy(x => x.r.deduction)), false, () => list('Deductions', res.filter(x => x.r.deduction > 0), [{ label: 'Unpaid days', num: true, val: p => rOf(p).unpaid }, { label: 'Daily rate', num: true, val: p => feAmt(rOf(p).daily) }, { label: 'Deduction', num: true, val: p => `<b>${feAmt(rOf(p).deduction)}</b>` }]), false, 'Click for who was deducted and why.', 'drill'],
    ['Absent Days', haN(sumBy(x => x.r.days.A + 0.5 * x.r.days.H)), false, () => list('Absent without leave', res.filter(x => x.r.days.A || x.r.days.H), [{ label: 'Absent', num: true, val: p => rOf(p).days.A }, { label: 'Half days', num: true, val: p => rOf(p).days.H }]), false, 'Days absent without leave (half days count 0.5).', 'drill'],
    ['Unpaid Days', haN(sumBy(x => x.r.unpaid)), false, () => list('Unpaid days', res.filter(x => x.r.unpaid), [{ label: 'Absent', num: true, val: p => rOf(p).days.A + 0.5 * rOf(p).days.H }, { label: 'Unpaid leave', num: true, val: p => rOf(p).days.U }, { label: 'Sick unpaid / half', num: true, val: p => `${rOf(p).days.sickUnpaid} / ${rOf(p).days.sickHalf}` }, { label: 'Unpaid days', num: true, val: p => `<b>${rOf(p).unpaid}</b>` }]), false, 'Absent + unpaid leave + half days × 0.5 + unpaid sick + half-pay sick × 0.5.', 'drill'],
    ['Leave & Sick Days', cnt(sumBy(x => x.r.days.L + x.r.days.S)), false, () => list('Annual and sick leave', res.filter(x => x.r.days.L || x.r.days.S), [{ label: 'Annual leave', num: true, val: p => rOf(p).days.L }, { label: 'Leave balance', num: true, val: p => rOf(p).leave.balance }, { label: 'Sick full / half / unpaid', num: true, val: p => `${rOf(p).days.sickFull} / ${rOf(p).days.sickHalf} / ${rOf(p).days.sickUnpaid}` }]), false, 'Annual leave is paid; sick leave by the yearly bands (15 full, 30 half, then unpaid; unpaid in probation).', 'drill'],
    ['Sheet vs Calculated', differ.length ? `${differ.length} differ` : 'Match', false, () => list('Salary sheet vs attendance', differ, [{ label: 'Calculated', num: true, val: p => feAmt(rOf(p).salary) }, { label: 'Paid on sheet', num: true, val: p => feAmt(rOf(p).paidOnSheet) }, { label: 'Difference', num: true, val: p => `<b class="fe-bad">${rOf(p).diff > 0 ? '+' : ''}${feAmt(rOf(p).diff)}</b>` }]), false, 'People with absences this month whose salary-sheet pay differs from the calculated salary.', 'drill'],
    ['Leave Over Balance', cnt(over.length), false, () => list('Annual leave over balance', over, [{ label: 'Earned', num: true, val: p => rOf(p).leave.earned }, { label: 'Taken', num: true, val: p => rOf(p).leave.taken }, { label: 'Over by', num: true, val: p => `<b class="fe-warn">${rOf(p).leave.over}</b>` }]), false, 'Annual leave taken beyond what is earned (none before 6 months; 2 days a month to a year; 30 a year after).', 'drill']
  ].filter(t => pay || !payTiles.includes(t[0])));

  const saving = Object.values(HA.state).filter(s => s === 'saving').length, errs = Object.entries(HA.state).filter(([, s]) => s.startsWith('error:'));
  $('#ha-bar').innerHTML = `<label class="hx-f">Month <select id="haMonth">${months.map(x => `<option value="${x}"${x === m ? ' selected' : ''}>${FHHR.monthLabel(x)}</option>`).join('')}</select></label>
    <span class="ha-pal" role="radiogroup" aria-label="Mark as">Mark as ${HA_CODES.map(c => `<button type="button" role="radio" aria-checked="${HA.code === c}" class="ha-pb ha-${c}${HA.code === c ? ' ha-on' : ''}" data-code="${c}" title="${esc(FHHR.ABSENCE[c].long)}">${c} <small>${esc(FHHR.ABSENCE[c].label)}</small></button>`).join('')}<button type="button" role="radio" aria-checked="${HA.code === ''}" class="ha-pb${HA.code === '' ? ' ha-on' : ''}" data-code="" title="Clear the day">✕ <small>Clear</small></button></span>
    <input id="haQ" class="hx-q" type="search" placeholder="Search name or ID" value="${esc(HA.q)}" aria-label="Search staff">
    <span class="small ${errs.length ? 'fe-bad' : 'muted'}" id="haSave">${errs.length ? `Not saved for ${errs.length} ${errs.length === 1 ? 'person' : 'people'}: ${esc(errs[0][1].slice(6))} <button type="button" class="fe-btn ghost hx-mini" id="haRetry">Retry</button>` : saving ? 'Saving…' : HA.doc.updatedAt ? 'Saved ✓' : ''}</span>
    <span class="hx-sp"></span>
    ${pay ? `<button type="button" class="fe-btn ghost" id="haCsv" title="Each person's days, deduction and salary for ${FHHR.monthLabel(m)}">⤓ CSV</button>` : `<span class="small muted ha-paynote">Pay figures need the HR PIN · <button type="button" class="fe-link" id="haUnlock">Unlock</button></span>`}
    <button type="button" class="btn-yellow" id="haAdd">+ Add absence</button>`;
  const ul = $('#haUnlock'); if (ul) ul.onclick = () => { HA.unlock = true; render(); };
  $('#haMonth').onchange = e => { HA.month = e.target.value; render(); };
  $$('#ha-bar [data-code]').forEach(b => { b.onclick = () => { HA.code = b.dataset.code; render(); }; });
  const q = $('#haQ'); q.oninput = () => { HA.q = q.value; clearTimeout(HA.qt); HA.qt = setTimeout(() => { render(); const nq = $('#haQ'); if (nq) { nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); } }, 250); };
  const rt = $('#haRetry'); if (rt) rt.onclick = () => Object.keys(HA.pending).forEach(haFlush);
  $('#haAdd').onclick = () => haQuickAdd({});

  // The grid.
  const days = FHHR.monthDays(m);
  const wd = d => new Date(d + 'T00:00:00Z').getUTCDay();
  $('#ha-grid').innerHTML = staff.length ? `<div class="tbl-wrap ha-wrap"><table class="ha-grid" id="haGrid"><thead><tr><th scope="col" class="ha-name">Employee</th>${days.map(d => `<th scope="col" class="${wd(d) === 5 ? 'ha-fri' : ''}${d === today ? ' ha-today' : ''}" title="${hrDate(d)}"><span>${'SMTWTFS'[wd(d)]}</span>${+d.slice(8)}</th>`).join('')}<th scope="col" class="num">A</th><th scope="col" class="num">H</th><th scope="col" class="num">U</th><th scope="col" class="num">L</th><th scope="col" class="num">S</th></tr></thead><tbody>${
    hrByLocation(res, x => x.p.location).map(g => `<tr class="ha-grp"><th scope="col" class="ha-name" colspan="${days.length + 6}"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} ${g.items.length === 1 ? 'person' : 'people'}</span></th></tr>` + g.items.map(({ p, r: x }) => { const dd = haDays(p.id); const st = HA.state[p.id] || ''; return `<tr data-staff="${esc(p.id)}"><th scope="col" class="ha-name" data-person="${esc(p.id)}" title="Open ${pay ? 'the salary breakdown' : 'the month'}">${hxAvatar(p, pay ? hxBest(p.id, 'photo') : null, 'hx-av-xs')}<span>${esc(FHHR.fullName(p))}</span>${st.startsWith('error') ? ' <span class="fe-bad" title="Not saved">!</span>' : st === 'saving' ? ' <span class="muted">…</span>' : ''}</th>${days.map(d => d < p.joiningDate ? '<td class="ha-pre" title="Before joining"></td>' : `<td data-d="${d}" class="${wd(d) === 5 ? 'ha-fri' : ''}${d === today ? ' ha-today' : ''}">${haCell(dd[d])}</td>`).join('')}<td class="num">${x.days.A || ''}</td><td class="num">${x.days.H || ''}</td><td class="num">${x.days.U || ''}</td><td class="num">${x.days.L || ''}</td><td class="num">${x.days.S || ''}</td></tr>`; }).join('')).join('')
  }</tbody></table></div><p class="muted small">Pick a code above, then click a day or drag across days to mark them; ✕ clears. Fridays are shaded. Saved automatically.</p>` : '<div class="panel hx-empty"><p>Nobody on the roster for this month and branch.</p></div>';
  haWireGrid();
  if (pay) hxWireThumbs($('#ha-grid'));
  if (pay) $('#haCsv').onclick = () => haCsv(m, res);
  haRenderLog();
}
// Recent changes (anyone can mark days, so every change is listed and can be undone).
function haRenderLog() {
  const box = $('#ha-log'); if (!box) return;
  const undone = new Set(HA.log.map(e => e.undoOf).filter(Boolean));
  const name = id => { const p = haPerson(id); return p ? FHHR.fullName(p) : id; };
  const code = c => (c ? haCell(c) : '<span class="muted">–</span>');
  const what = e => {
    if (!e.changes.length) return 'Note changed';
    const tos = [...new Set(e.changes.map(c => c.to))];
    if (e.changes.length > 3) return `${e.changes.length} days, ${hrDate(e.changes[0].date)} – ${hrDate(e.changes[e.changes.length - 1].date)} → ${tos.map(code).join(' ')}`;
    return e.changes.map(c => `${hrDate(c.date)} ${code(c.from)} → ${code(c.to)}`).join(' · ');
  };
  const when = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  box.innerHTML = `<div class="panel ha-logp"><div class="hr-h">Recent changes</div>${HA.log.length ? `<div class="tbl-wrap"><table class="fe-table ha-logt" id="haLogT"><thead><tr><th scope="col">When</th><th scope="col">Employee</th><th scope="col">Change</th><th scope="col">Device</th><th scope="col"></th></tr></thead><tbody>${
    HA.log.slice(0, 50).map(e => `<tr><td class="nowrap">${when(e.at)}</td><td>${esc(name(e.staffId))}</td><td>${e.undoOf ? '<span class="muted small">Undo:</span> ' : ''}${what(e)}${e.note ? ' <span class="muted small">+ note</span>' : ''}</td><td class="small muted">${esc(e.device || '')}</td><td>${e.changes.length && !e.undoOf && !undone.has(e.id) ? `<button type="button" class="fe-btn ghost hx-mini" data-undo="${esc(e.id)}">Undo</button>` : undone.has(e.id) ? '<span class="muted small">undone</span>' : ''}</td></tr>`).join('')
  }</tbody></table></div>` : '<p class="muted small">No changes yet.</p>'}<p class="muted small">Anyone with the link can mark days, so every change is kept here with its time and device (browser and a short code; no address is stored).</p><p class="small" id="haLogMsg"></p></div>`;
  const t = $('#haLogT');
  if (t) t.addEventListener('click', async ev => {
    const b = ev.target.closest('[data-undo]'); if (!b) return;
    b.disabled = true;
    const msg = $('#haLogMsg');
    const { status, j } = await haApi('POST', { undo: b.dataset.undo });
    if (status !== 200) { msg.className = 'small fe-bad'; msg.textContent = j.error || 'HTTP ' + status; b.disabled = false; return; }
    haApply(j.staffId, j);
    if (j.entry) HA.log = [j.entry].concat(HA.log).slice(0, 50);
    render();
  });
}
// Click or drag to paint days; works with mouse, pen and touch.
function haWireGrid() {
  const g = $('#haGrid');
  if (!g) return;
  const paint = td => {
    if (!td || !td.dataset.d) return;
    const tr = td.closest('tr[data-staff]'); if (!tr) return;
    const id = tr.dataset.staff, d = td.dataset.d, code = HA.code || null;
    if ((haDays(id)[d] || null) === code) return;
    td.innerHTML = haCell(code);
    haQueue(id, d, code);
  };
  let row = null;
  g.addEventListener('pointerdown', e => {
    const name = e.target.closest('[data-person]');
    if (name) { haDrill(name.dataset.person); return; }
    const td = e.target.closest('td[data-d]'); if (!td) return;
    e.preventDefault();
    HA.painting = true; row = td.closest('tr');
    paint(td);
  });
  g.addEventListener('pointermove', e => {
    if (!HA.painting) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const td = el && el.closest && el.closest('td[data-d]');
    if (td && td.closest('tr') === row) paint(td); // one person per drag
  });
  HA.stop = () => { if (!HA.painting) return; HA.painting = false; row = null; setTimeout(render, 0); };
  if (!HA.docWired) { HA.docWired = true; ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => HA.stop && HA.stop())); }
  // Keyboard entry goes through "+ Add absence" (31 day columns are not practical to tab through).
}
// A date range for one person.
function haQuickAdd({ staffId = '' }) {
  const staff = (HA.staff || []).filter(hrInTeam).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const t = dkey(Date.now());
  feModal('Add absence', 'Marks every day in the range for one person (days before joining are skipped).', `<form class="hx-form ha-quick" id="haQuick">
    <label>Employee <select name="who" required><option value="">Pick a person…</option>${staff.map(p => `<option value="${esc(p.id)}"${p.id === staffId ? ' selected' : ''}>${esc(FHHR.fullName(p))} (${esc(p.id)})</option>`).join('')}</select></label>
    <label>Type <select name="code">${HA_CODES.map(c => `<option value="${c}">${c} · ${esc(FHHR.ABSENCE[c].long)}</option>`).join('')}<option value="">✕ Clear these days</option></select></label>
    <div class="hx-row"><label>From <input type="date" name="from" value="${t}" required></label><label>To <input type="date" name="to" value="${t}" required></label></div>
    <label>Note for the month (optional) <input type="text" name="note" maxlength="300" placeholder="e.g. sick note received"></label>
    <div class="hx-row"><button type="submit" class="btn-yellow">Save</button><span class="small" id="haQMsg"></span></div></form>`);
  $('#haQuick').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), msg = $('#haQMsg');
    const p = haPerson(f.get('who'));
    const from = f.get('from'), to = f.get('to');
    if (!p) { msg.className = 'small fe-bad'; msg.textContent = 'Pick the employee.'; return; }
    if (!from || !to || from > to) { msg.className = 'small fe-bad'; msg.textContent = 'The range is not valid.'; return; }
    const set = {};
    for (let d = from; d <= to; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)) { if (d >= p.joiningDate) set[d] = f.get('code') || null; if (Object.keys(set).length > 62) break; }
    if (Object.keys(set).length > 62) { msg.className = 'small fe-bad'; msg.textContent = 'At most 62 days at a time.'; return; }
    if (!Object.keys(set).length) { msg.className = 'small fe-bad'; msg.textContent = 'All these days are before joining.'; return; }
    const note = String(f.get('note') || '').trim();
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    try { await haSave(p.id, set, note ? { month: from.slice(0, 7), text: note } : null); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    HA.month = from.slice(0, 7);
    $('#kpiModal').hidden = true; render();
  };
}
// One person's month: the days, the formula, leave and sick balances, a note.
function haDrill(id) {
  const p = haPerson(id);
  if (!p) return;
  const pay = haPay();
  const m = HA.month, dd = haDays(id), x = FHHR.monthSalary(p, m, dd);
  const bands = FHHR.sickBands(p, dd);
  const marked = FHHR.monthDays(m).filter(d => dd[d]);
  const sy = FHHR.serviceYearStart(p, FHHR.monthEnd(m) < dkey(Date.now()) ? FHHR.monthEnd(m) : dkey(Date.now()));
  const sickYear = Object.keys(dd).filter(d => dd[d] === 'S' && d >= sy).length;
  const note = ((HA.doc.notes || {})[id] || {})[m] || '';
  const e = pay ? FHHR.expectedPay(p, m) : {};
  feModal(`${FHHR.fullName(p)} · ${FHHR.monthLabel(m)}`, `${p.id} · ${pay ? p.role || '' : hrLocName(p)}`, `<div class="hr-prof">
    ${pay ? `<div class="hr-facts">
      <div class="hr-fact"><span>Package</span><b>AED ${feAmt(p.total)}</b></div>
      <div class="hr-fact"><span>${e.kind === 'joiner' ? 'Joining month (pro-rata)' : 'Base for the month'}</span><b>AED ${feAmt(x.base)}</b></div>
      <div class="hr-fact"><span>Daily rate (÷ 30)</span><b>AED ${feAmt(x.daily)}</b></div>
      <div class="hr-fact"><span>Salary</span><b>AED ${feAmt(x.salary)}</b></div>
    </div>
    <div class="hx-ocr">${feAmt(p.total)} ÷ ${x.dim} × ${x.unpaid} unpaid day${x.unpaid === 1 ? '' : 's'} = <b>${feAmt(x.deduction)}</b> deducted · ${feAmt(x.base)} − ${feAmt(x.deduction)} = <b>${feAmt(x.salary)}</b>${x.paidOnSheet != null ? ` · the salary sheet shows ${feAmt(x.paidOnSheet)}${Math.abs(x.diff) > 1 ? ` <b class="fe-bad">(${x.diff > 0 ? '+' : ''}${feAmt(x.diff)})</b>` : ' ✓'}` : ''}</div>` : `<div class="hx-ocr">${x.unpaid} unpaid day${x.unpaid === 1 ? '' : 's'} this month. Pay figures need the HR PIN.</div>`}
    <div class="hr-prof-2">
      <div><div class="hr-h">Days marked</div>${marked.length ? `<table class="fe-table"><tbody>${marked.map(d => `<tr><td>${hrDate(d)}</td><td>${haCell(dd[d])} ${esc(FHHR.ABSENCE[dd[d]].long)}${dd[d] === 'S' ? ` <span class="muted small">(${bands[d] === 'full' ? 'full pay' : bands[d] === 'half' ? 'half pay' : 'unpaid'})</span>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">No absences this month.</p>'}</div>
      <div><div class="hr-h">Annual leave</div><table class="fe-table"><tbody><tr><td>Earned by ${hrDate(FHHR.monthEnd(m))}</td><td class="num">${x.leave.earned}</td></tr><tr><td>Taken</td><td class="num">${x.leave.taken}</td></tr><tr class="fe-total"><td>Balance</td><td class="num${x.leave.balance < 0 ? ' fe-bad' : ''}">${x.leave.balance}</td></tr></tbody></table><p class="muted small">None before 6 months; 2 days a month to a year; 30 a year after.</p></div>
      <div><div class="hr-h">Sick leave this service year</div><table class="fe-table"><tbody><tr><td>Since ${hrDate(sy)}</td><td class="num">${sickYear} days</td></tr><tr><td>Full pay left</td><td class="num">${Math.max(0, 15 - sickYear)}</td></tr><tr><td>Half pay left</td><td class="num">${Math.max(0, 30 - Math.max(0, sickYear - 15))}</td></tr></tbody></table><p class="muted small">${FHHR.probationEnd(p) > dkey(Date.now()) ? `In probation until ${hrDate(FHHR.probationEnd(p))}: sick days are unpaid.` : '15 days full pay, 30 half pay, then unpaid.'}</p></div>
    </div>
    <form class="hx-row" id="haNote"><label class="ha-note">Note for ${FHHR.monthLabel(m)} <input type="text" name="text" maxlength="300" value="${esc(note)}" placeholder="e.g. sick note received, warning given"></label><button type="submit" class="fe-btn ghost">Save note</button><button type="button" class="fe-btn ghost" id="haAddFor">+ Add absence</button>${pay ? '<button type="button" class="fe-btn ghost" id="haProfile">Profile</button>' : ''}<span class="small" id="haNoteMsg"></span></form>
  </div>`);
  $('#kpiModal').classList.add('fe-wide');
  $('#haAddFor').onclick = () => haQuickAdd({ staffId: id });
  if (pay) $('#haProfile').onclick = () => hrPerson(id);
  $('#haNote').onsubmit = async e => {
    e.preventDefault();
    const text = new FormData(e.target).get('text') || '', msg = $('#haNoteMsg');
    try { await haSave(id, {}, { month: m, text }); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    msg.className = 'small fe-ok'; msg.textContent = 'Saved';
  };
}
function haCsv(m, res) {
  const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['Employee ID', 'Name', 'Location', 'Package', 'Days in month', 'Days on roll', 'Worked', 'Absent', 'Half days', 'Unpaid leave', 'Annual leave', 'Sick full pay', 'Sick half pay', 'Sick unpaid', 'Unpaid days', 'Daily rate', 'Deduction', 'Salary', 'Paid on sheet', 'Difference', 'Note'];
  const rows = res.map(({ p, r: x }) => [p.id, FHHR.fullName(p), p.location || '', p.total, x.dim, x.onRoll, x.worked, x.days.A, x.days.H, x.days.U, x.days.L, x.days.sickFull, x.days.sickHalf, x.days.sickUnpaid, x.unpaid, x.daily, x.deduction, x.salary, x.paidOnSheet == null ? '' : x.paidOnSheet, x.diff == null ? '' : x.diff, (((HA.doc.notes || {})[p.id] || {})[m] || '')]);
  const csv = [head].concat(rows).map(r => r.map(q).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `FoodHive-Salary-${m}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// Months with marks, up to this month: the ones the #hr checks look at.
const haMarkedMonths = () => { const now = haMonthNow(); const ms = new Set(); Object.values((HA.doc && HA.doc.days) || {}).forEach(x => Object.keys(x).forEach(k => { if (k.slice(0, 7) <= now) ms.add(k.slice(0, 7)); })); return [...ms].sort(); };

// Payroll page (#hr): each salary for a month after the absence amount
// (rules in FHHR.monthSalary; absences from the Attendance & Salary page).
function renderHrSalary(rs) {
  const t = $('#hr-sal'), sel = $('#hrSalMonth');
  if (!t || !sel) return;
  if (!HA.doc) { t.innerHTML = `<tbody><tr><td class="fe-empty">${HA.error ? esc(HA.error) : 'Loading attendance…'}</td></tr></tbody>`; haLoad(); return; }
  const months = haMonths();
  if (!HA.payMonth || !months.includes(HA.payMonth)) HA.payMonth = months.includes(haMonthNow()) ? haMonthNow() : months[months.length - 1];
  const m = HA.payMonth, end = FHHR.monthEnd(m);
  sel.innerHTML = months.map(x => `<option value="${x}"${x === m ? ' selected' : ''}>${FHHR.monthLabel(x)}</option>`).join('');
  sel.onchange = () => { HA.payMonth = sel.value; render(); };
  $('#hr-sal-title').textContent = `Salary after Absences · ${FHHR.monthLabel(m)}`;
  const res = rs.staff.filter(p => p.joiningDate && p.joiningDate <= end).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)))
    .map(p => ({ p, r: FHHR.monthSalary(p, m, haDays(p.id)) }));
  const sum = f => res.reduce((a, x) => a + (f(x) || 0), 0);
  const d = (v, k) => (v ? (Number.isInteger(v) ? v : v.toFixed(1)) : '');
  t.innerHTML = res.length ? `<thead><tr><th scope="col">Employee</th><th scope="col" class="num">Package</th><th scope="col" class="num">Days</th><th scope="col" class="num">Absent</th><th scope="col" class="num">Half day</th><th scope="col" class="num">Unpaid leave</th><th scope="col" class="num">Annual leave</th><th scope="col" class="num">Sick F/H/U</th><th scope="col" class="num">Unpaid days</th><th scope="col" class="num">Daily rate</th><th scope="col" class="num">Absent amount</th><th scope="col" class="num">Salary payable</th><th scope="col" class="num">Paid on sheet</th><th scope="col" class="num">Difference</th></tr></thead><tbody>${
    res.map(({ p, r: x }) => `<tr class="fe-click" data-key="${esc(p.id)}"><td><b>${esc(FHHR.fullName(p))}</b> <span class="muted small">${esc(p.id)}</span></td><td class="num">${feAmt(p.total)}</td><td class="num">${x.onRoll < x.dim ? `${x.onRoll}/${x.dim}` : x.dim}</td><td class="num">${d(x.days.A)}</td><td class="num">${d(x.days.H)}</td><td class="num">${d(x.days.U)}</td><td class="num">${d(x.days.L)}</td><td class="num">${x.days.S ? `${x.days.sickFull}/${x.days.sickHalf}/${x.days.sickUnpaid}` : ''}</td><td class="num">${d(x.unpaid)}</td><td class="num">${feAmt(x.daily)}</td><td class="num">${x.deduction ? `<b class="fe-bad">−${feAmt(x.deduction)}</b>` : ''}</td><td class="num"><b>${feAmt(x.salary)}</b></td><td class="num">${x.paidOnSheet == null ? '<span class="muted">–</span>' : feAmt(x.paidOnSheet)}</td><td class="num">${x.diff == null || Math.abs(x.diff) <= 1 ? '' : `<span class="fe-bad">${x.diff > 0 ? '+' : ''}${feAmt(x.diff)}</span>`}</td></tr>`).join('')
  }<tr class="fe-total"><td>Total (${res.length})</td><td class="num">${feAmt(sum(x => x.p.total))}</td><td></td><td class="num">${d(sum(x => x.r.days.A))}</td><td class="num">${d(sum(x => x.r.days.H))}</td><td class="num">${d(sum(x => x.r.days.U))}</td><td class="num">${d(sum(x => x.r.days.L))}</td><td></td><td class="num">${d(sum(x => x.r.unpaid))}</td><td></td><td class="num">${sum(x => x.r.deduction) ? `−${feAmt(sum(x => x.r.deduction))}` : '0.00'}</td><td class="num">${feAmt(sum(x => x.r.salary))}</td><td class="num">${feAmt(sum(x => x.r.paidOnSheet))}</td><td></td></tr></tbody>`
    : '<tbody><tr><td class="fe-empty">Nobody on the roster for this month.</td></tr></tbody>';
  if (!t._wired) { t._wired = true; t.addEventListener('click', e => { const tr = e.target.closest('tr[data-key]'); if (tr) { HA.month = HA.payMonth; haDrill(tr.dataset.key); } }); }
  $('#hrSalCsv').onclick = () => haCsv(m, res);
}
