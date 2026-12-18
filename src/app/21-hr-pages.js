// ---- HR page clicks: role/team selection, tile breakdowns, employee profile ----
// A role or team picked on a chart narrows tiles, checks and tables to those
// staff (HR.sel); the charts keep showing everyone with the rest dimmed.
// ---- Dashboard corrections: role, station, paid per month (POST /api/hr { edit }) ----
async function hrEdit(edit) {
  const { status, j } = await hrFetch('POST', { edit }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); }
  if (status !== 200) throw new Error(j.error || 'Not saved (' + status + ')');
  const i = HR.roster.staff.findIndex(x => x.id === edit.staffId);
  if (i >= 0 && j.person) HR.roster.staff[i] = Object.assign({}, j.person, { location: HR.roster.staff[i].location, locationSet: HR.roster.staff[i].locationSet });
  feRefresh().catch(() => {}); // finance pages read payroll from /api/entries?settings=1
}
// Every role / station in use, most used first (the roles chart's order).
function hrChoices(k) {
  const c = {};
  HR.roster.staff.forEach(p => { const v = p[k] || ''; if (v) c[v] = (c[v] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(x => x[0]);
}
const HR_NEW = '__new__';
function hrPickHtml(p, k) {
  const cur = p[k] || '', list = hrChoices(k);
  const tip = p.edited && p.edited[k] ? `Edited on the dashboard (sheet: ${p.sheet[k] || '–'})` : 'From the salary sheet';
  return `<select class="hr-pick${p.edited && p.edited[k] ? ' hr-edited' : ''}" data-pick="${esc(p.id)}|${k}" title="${esc(tip)}" aria-label="${k === 'role' ? 'Role' : 'Station'} of ${esc(FHHR.fullName(p))}">${k === 'station' ? `<option value=""${cur ? '' : ' selected'}>–</option>` : ''}${list.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}<option value="${HR_NEW}">+ New ${k}…</option></select>`;
}
function hrWirePicks(box) {
  $$('select.hr-pick', box).forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    sel.onchange = async () => {
      const [id, k] = sel.dataset.pick.split('|');
      const p = HR.roster.staff.find(x => x.id === id);
      if (sel.value === HR_NEW) {
        // Inline text box instead of a browser prompt.
        const inp = document.createElement('input');
        inp.type = 'text'; inp.maxLength = k === 'role' ? 60 : 40; inp.className = 'hr-pick-new'; inp.placeholder = `New ${k}`;
        sel.replaceWith(inp); inp.focus();
        inp.onclick = e => e.stopPropagation();
        let done = false;
        const finish = async ok => { if (done) return; done = true; const v = inp.value.trim(); if (!ok || !v) { render(); return; } inp.disabled = true; try { await hrEdit({ staffId: id, [k]: v }); } catch (err) { inp.title = err.message; inp.classList.add('fe-bad'); done = false; inp.disabled = false; return; } render(); };
        inp.onkeydown = e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
        inp.onblur = () => finish(true);
        return;
      }
      sel.disabled = true;
      try { await hrEdit({ staffId: id, [k]: sel.value }); render(); } catch (err) { sel.disabled = false; sel.title = err.message; sel.classList.add('fe-bad'); if (p) sel.value = p[k] || ''; }
    };
  });
}
// A Pay by Month cell turns into a number box: Enter or leaving saves, Esc
// cancels; empty goes back to the sheet's amount.
function hrEditPay(td) {
  if (td.querySelector('input')) return;
  const [id, m] = td.dataset.pay.split('|');
  const p = HR.roster.staff.find(x => x.id === id); if (!p) return;
  const inp = document.createElement('input');
  inp.type = 'number'; inp.step = '0.01'; inp.min = '0'; inp.className = 'hr-pay-in';
  inp.value = p.paid[m] == null ? '' : p.paid[m];
  inp.setAttribute('aria-label', `Paid to ${FHHR.fullName(p)} in ${FHHR.monthLabel(m)}`);
  td.textContent = ''; td.appendChild(inp); inp.focus(); inp.select();
  let done = false;
  const finish = async save => {
    if (done) return; done = true;
    const raw = inp.value.trim();
    const v = raw === '' ? null : Number(raw);
    if (!save || (v != null && (!isFinite(v) || v < 0)) || v === (p.paid[m] == null ? null : p.paid[m])) { render(); return; }
    inp.disabled = true;
    try { await hrEdit({ staffId: id, paid: { [m]: raw === '' ? null : Math.round(v * 100) / 100 } }); } catch (err) { done = false; inp.disabled = false; inp.title = err.message; inp.classList.add('fe-bad'); return; }
    render();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); };
  inp.onblur = () => finish(true);
}
const hrSelOk = p => !HR.sel || (HR.sel.kind === 'role' ? (p.role || '(no role)') === HR.sel.value : hrLocName(p) === HR.sel.value);
function hrSelect(kind, value) {
  HR.sel = HR.sel && HR.sel.kind === kind && HR.sel.value === value ? null : { kind, value };
  setTimeout(render, 0); // never inside Chart.js's own click handler
}
// Make a drawn chart clickable by label; dims the labels not picked.
function hrChartClick(id, kind, rows, palette) {
  const ch = charts[id]; if (!ch) return;
  const picked = HR.sel && HR.sel.kind === kind ? HR.sel.value : null;
  const ds = ch.data.datasets[0];
  ds.backgroundColor = rows.map((r, i) => (picked && r.k !== picked ? '#e6e6e6' : palette ? palette[i % palette.length] : picked ? K : Y));
  ch.options.onClick = (e, els) => { const el = els && els[0]; if (el) hrSelect(kind, rows[el.index].k); };
  ch.options.onHover = (e, els) => { if (e.native && e.native.target) e.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; };
  ch.update('none');
}
// A people table in the modal; rows open the employee profile.
function hrPeopleModal(title, sub, people, cols, foot, open) {
  const html = `<div class="tbl-wrap hr-mw"><table class="fe-table"><thead><tr><th scope="col">Employee</th>${cols.map(c => `<th${c.num ? ' class="num"' : ''}>${c.label}</th>`).join('')}</tr></thead><tbody>${
    people.length ? people.map((p, i) => `<tr class="fe-click" data-i="${i}" title="Open ${esc(FHHR.fullName(p))}"><td><b>${esc(FHHR.fullName(p))}</b> <span class="muted small">${esc(p.id)}</span></td>${cols.map(c => `<td${c.num ? ' class="num"' : ''}>${c.val(p)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${cols.length + 1}" class="fe-empty">Nobody.</td></tr>`}${foot ? `<tr class="fe-total"><td>Total</td>${cols.map(c => `<td${c.num ? ' class="num"' : ''}>${c.total ? c.total(people) : ''}</td>`).join('')}</tr>` : ''}</tbody></table></div>
    <p class="muted small">Click a person for ${open ? 'their month' : 'their profile'}.</p>`;
  feModal(title, sub, html, open || (p => hrPerson(p.id)), people);
}
// Tile breakdowns.
function hrDrill(kind, ctx) {
  const { m, staff, active, today, totals, net } = ctx;
  const ml = FHHR.monthLabel(m);
  const doc = d => (p => hrDoc(p.docs[d]));
  const pkgCols = [{ label: 'Role', val: p => esc(p.role) }, { label: 'Location', val: p => esc(hrLocName(p)) }, { label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Package', num: true, val: p => feAmt(p.total), total: L => feAmt(sum(L, p => p.total)) }];
  const byName = L => L.slice().sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const paidCell = p => { const v = p.paid[m], e = FHHR.expectedPay(p, m); const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1); return `<span class="${ok ? '' : 'fe-bad'}">${v == null ? 'not recorded' : feAmt(v)}</span>`; };
  const expCell = p => { const e = FHHR.expectedPay(p, m); return e.kind === 'before' ? '–' : e.amounts.map(feAmt).join(' or ') + (e.kind === 'joiner' && e.amounts.some(a => a < p.total - 1) ? ' <span class="muted small">pro-rata</span>' : ''); };
  const D = {
    headcount: () => hrPeopleModal('Headcount', `${active.length} staff on board at the end of ${ml}`, byName(active), pkgCols, true),
    joiners: () => hrPeopleModal('New joiners', `Joined in ${ml}; joining-month pay is pro-rata`, active.filter(p => p.joiningDate >= m + '-01'), [{ label: 'Role', val: p => esc(p.role) }, { label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Package', num: true, val: p => feAmt(p.total) }, { label: 'Expected', num: true, val: expCell }, { label: 'Paid', num: true, val: paidCell }]),
    tenure: () => hrPeopleModal('Service', `As of ${hrDate(today)}, longest first`, active.slice().sort((a, b) => a.joiningDate.localeCompare(b.joiningDate)), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Service', num: true, val: p => (FHHR.serviceDays(p, today) / 30.4375).toFixed(1) + ' mo' }, { label: 'Probation ends', val: p => hrDate(FHHR.probationEnd(p)) }]),
    paid: () => hrPeopleModal(`Paid in ${ml}`, 'Each person against the package or the pro-rata joining month; red differs', byName(staff.filter(p => p.paid[m] != null || FHHR.activeIn(p, m))), [{ label: 'Package', num: true, val: p => feAmt(p.total), total: L => feAmt(sum(L, p => p.total)) }, { label: 'Expected', num: true, val: expCell }, { label: 'Paid', num: true, val: paidCell, total: L => feAmt(sum(L, p => +p.paid[m] || 0)) }], true),
    package: () => hrPeopleModal('Monthly package', `Staff on board at the end of ${ml}, highest first`, active.slice().sort((a, b) => b.total - a.total), [{ label: 'Basic', num: true, val: p => feAmt(p.basic), total: L => feAmt(sum(L, p => p.basic)) }, { label: 'Housing', num: true, val: p => feAmt(p.housing), total: L => feAmt(sum(L, p => p.housing)) }, { label: 'Travel', num: true, val: p => feAmt(p.travel), total: L => feAmt(sum(L, p => p.travel)) }, { label: 'Other', num: true, val: p => feAmt(p.other), total: L => feAmt(sum(L, p => p.other)) }, { label: 'Package', num: true, val: p => `<b>${feAmt(p.total)}</b>`, total: L => feAmt(sum(L, p => p.total)) }], true),
    pct: () => {
      const months = ctx.months;
      feModal('Payroll % of Net Sales', 'Pay recorded on the salary sheet against Net Sales of the same kitchens; click a month to show it', `<table class="fe-table"><thead><tr><th scope="col">Month</th><th scope="col" class="num">Staff</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Net Sales</th><th scope="col" class="num">Payroll %</th></tr></thead><tbody>${months.map((mm, i) => `<tr class="fe-click" data-i="${i}"><td>${FHHR.monthLabel(mm)}${mm === m ? ' <span class="muted small">(shown)</span>' : ''}</td><td class="num">${staff.filter(p => FHHR.activeIn(p, mm)).length}</td><td class="num">${feAmt(totals[mm])}</td><td class="num">${net[mm] ? feAmt(net[mm]) : '–'}</td><td class="num">${net[mm] ? `<b class="${totals[mm] / net[mm] > 0.3 ? 'fe-bad' : ''}">${pc(totals[mm] / net[mm], 1)}</b>` : '<span class="muted">part month</span>'}</td></tr>`).join('')}</tbody></table><p class="muted small">Order history starts 17 Aug 2026, so a month it covers only in part has no %. Delivery kitchens usually run staff cost at 20–30% of net sales.</p>`, mm => { HR.month = mm; $('#kpiModal').hidden = true; render(); }, months);
    },
    iban: () => hrPeopleModal('Missing IBAN (WPS)', 'Salary cannot be paid through WPS without a bank IBAN', staff.filter(p => !p.docs.iban.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'IBAN', val: doc('iban') }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }]),
    visa: () => hrPeopleModal('Visa pending', 'Visa status other than "Done"', staff.filter(p => p.visaStatus && !/^done$/i.test(p.visaStatus)), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => `<span class="fe-warn">${esc(p.visaStatus)}</span>` }, { label: 'Emirates ID', val: doc('eid') }, { label: 'MOL', val: doc('mol') }]),
    eid: () => hrPeopleModal('Missing Emirates ID', 'No Emirates ID number on the sheet', staff.filter(p => !p.docs.eid.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }, { label: 'Emirates ID', val: doc('eid') }]),
    mol: () => hrPeopleModal('Missing MOL', 'No MOL (work permit) number on the sheet', staff.filter(p => !p.docs.mol.onFile), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Visa', val: p => esc(p.visaStatus || '–') }, { label: 'MOL', val: doc('mol') }]),
    gratuity: () => hrPeopleModal('Gratuity accrued (estimate)', `Basic ÷ 30 × 21 days a year for the first 5 years, 30 days after, at most 2 years' pay; as of ${hrDate(today)}`, active.slice().sort((a, b) => FHHR.gratuity(b, today) - FHHR.gratuity(a, today)), [{ label: 'Basic', num: true, val: p => feAmt(p.basic) }, { label: 'Service', num: true, val: p => FHHR.serviceDays(p, today) + ' days' }, { label: 'Gratuity', num: true, val: p => `<b>${feAmt(FHHR.gratuity(p, today))}</b>`, total: L => feAmt(sum(L, p => FHHR.gratuity(p, today))) }], true),
    leave: () => hrPeopleModal('Leave accrued (estimate)', `30 days a year on basic + housing, none taken, as of ${hrDate(today)}`, active.slice().sort((a, b) => FHHR.leaveValue(b, today) - FHHR.leaveValue(a, today)), [{ label: 'Basic + housing', num: true, val: p => feAmt(p.basic + p.housing) }, { label: 'Days', num: true, val: p => FHHR.leaveDays(p, today).toFixed(1), total: L => sum(L, p => FHHR.leaveDays(p, today)).toFixed(1) }, { label: 'Value', num: true, val: p => `<b>${feAmt(FHHR.leaveValue(p, today))}</b>`, total: L => feAmt(sum(L, p => FHHR.leaveValue(p, today))) }], true),
    probation: () => hrPeopleModal('In probation', `6 months from joining; soonest first, as of ${hrDate(today)}`, active.filter(p => (FHHR.probationEnd(p) || '') > today).sort((a, b) => FHHR.probationEnd(a).localeCompare(FHHR.probationEnd(b))), [{ label: 'Joined', val: p => hrDate(p.joiningDate) }, { label: 'Probation ends', val: p => hrDate(FHHR.probationEnd(p)) }, { label: 'Days left', num: true, val: p => { const d = Math.round((Date.parse(FHHR.probationEnd(p)) - Date.parse(today)) / 864e5); return `<span class="${d <= 30 ? 'fe-warn' : ''}">${d}</span>`; } }])
  };
  return D[kind];
}
// One employee: profile, pay by month against what was expected, documents,
// estimates and every check about them.
function hrPerson(id) {
  const p = HR.roster && HR.roster.staff.find(x => x.id === id);
  if (!p) return;
  const today = dkey(Date.now());
  const months = HR.roster.months || [];
  const pe = FHHR.probationEnd(p);
  const split = k => (p.total ? pc(p[k] / p.total, 0) : '–');
  const std = p.total && !Object.keys(FHHR.SPLIT).some(k => Math.abs(p[k] - p.total * FHHR.SPLIT[k]) > 1);
  const ch = FHHR.checks(Object.assign({}, HR.roster, { staff: [p], unmatched: [], sheetTotals: null }), { asOf: today, docs: HX.docs, absence: HA.doc, absenceMonths: haMarkedMonths() });
  const sev = { error: 'Fix', warn: 'Follow up', info: 'Note' };
  const fact = (k, v) => `<div class="hr-fact"><span>${k}</span><b>${v}</b></div>`;
  const ds = HX.docs ? FHHR.docSummary({ staff: [p] }, HX.docs, today).people[0] : null;
  const html = `<div class="hr-prof">
    <div class="hx-prof-top">${hxAvatar(p, ds && ds.photo, 'hx-av-lg')}<div class="hx-prof-docs"><div class="hr-h">Documents ${ds ? `<span class="muted small">${ds.docs.length} file${ds.docs.length === 1 ? '' : 's'}</span>` : '<span class="muted small">loading…</span>'} <button type="button" class="fe-btn ghost hx-mini" id="hxProfAdd">+ Add</button> <a class="small" href="#hrdocs" id="hxProfAll">All staff documents</a></div>
      ${ds ? `<div class="hx-chips">${FHHR.DOC_TYPES.filter(t => t.key !== 'other' || ds.cells.other.doc).map(t => { const c = ds.cells[t.key]; return `<button type="button" class="hx-cell hx-st-${FHHR.DOC_STATUS[c.status].tone}" data-cell="${esc(p.id)}|${t.key}" title="${esc(FHHR.DOC_STATUS[c.status].label + (c.doc && c.doc.expiry ? ' · ' + c.doc.expiry : ''))}">${esc(t.label)}</button>`; }).join('')}</div>
      <div class="hx-strip">${ds.docs.map(hxThumb).join('') || '<span class="muted small">No scans uploaded yet.</span>'}</div>` : ''}</div></div>
    ${(() => { if (!HA.doc) return ''; const mm = haMonthNow(), a = FHHR.monthSalary(p, mm, haDays(p.id)); return `<div class="hx-ocr">Attendance ${FHHR.monthLabel(mm)}: ${a.marked ? `${a.days.A + 0.5 * a.days.H} absent, ${a.days.L} annual leave, ${a.days.S} sick · ${a.unpaid} unpaid day${a.unpaid === 1 ? '' : 's'}, deduction <b>${feAmt(a.deduction)}</b>` : 'no absences marked'} · annual leave balance ${a.leave.balance} days · <a href="#hrattend" class="small" data-close-modal>Attendance &amp; Salary</a></div>`; })()}
    ${p.edited ? `<div class="hx-ocr">Edited on the dashboard: ${[p.edited.role ? `role (sheet: ${esc(p.sheet.role || '–')})` : '', p.edited.station ? `station (sheet: ${esc(p.sheet.station || '–')})` : '', ...Object.keys(p.edited.paid).sort().map(mm => `${FHHR.monthLabel(mm)} paid (sheet: ${p.sheet.paid[mm] == null ? 'not recorded' : feAmt(p.sheet.paid[mm])})`)].filter(Boolean).join(' · ')} <button type="button" class="fe-link" id="hrProfReset">Reset to sheet</button></div>` : ''}
    ${p.scan ? `<div class="hx-ocr">From document scans: ${p.scan.map(x => `${esc(x.field)} ${esc(x.from)} → <b>${esc(x.to)}</b> <span class="muted small">(${hrDate(dkey(x.at))})</span>`).join(' · ')}</div>` : ''}
    <div class="hr-facts">
      ${fact('Role', esc(p.role || '–'))}${fact('Location', `<select id="hrProfLoc" aria-label="Location">${hrLocOptions(p.location)}</select> <span class="muted small" id="hrProfLocMsg">${p.locationSet ? 'picked here' : p.location ? 'from the team sheet' : ''}</span>`)}${fact('Team sheet', esc(p.team || 'Not on team sheet') + (p.station ? ` · ${esc(p.station)}` : ''))}
      ${fact('Joined', hrDate(p.joiningDate))}${fact('Service', `${(FHHR.serviceDays(p, today) / 30.4375).toFixed(1)} months`)}
      ${fact('Nationality', esc(p.nationality || '–'))}${fact('Visa', /^done$/i.test(p.visaStatus) ? '<span class="fe-ok">Done</span>' : `<span class="fe-warn">${esc(p.visaStatus || '–')}</span>`)}
      ${fact('Probation ends', pe ? hrDate(pe) + (pe <= today ? ' <span class="muted small">(passed)</span>' : '') : '–')}${fact('Package', `AED ${feAmt(p.total)} a month`)}
    </div>
    <div class="hr-prof-2">
      <div><div class="hr-h">Salary breakdown ${std ? '<span class="muted small">standard 40/30/20/10</span>' : '<span class="fe-warn small">non-standard split</span>'}</div>
        <table class="fe-table"><tbody>${['basic', 'housing', 'travel', 'other'].map(k => `<tr><td>${k[0].toUpperCase() + k.slice(1)}</td><td class="num">${feAmt(p[k])}</td><td class="num muted">${split(k)}</td></tr>`).join('')}<tr class="fe-total"><td>Total</td><td class="num">${feAmt(p.total)}</td><td></td></tr></tbody></table></div>
      <div><div class="hr-h">Documents <span class="muted small">numbers are not stored</span></div>
        <table class="fe-table"><tbody>${FHHR.DOCS.filter(d => d !== 'companyMol').map(d => `<tr><td>${esc(FHHR.DOC_LABEL[d] || d)}</td><td>${hrDoc(p.docs[d])}</td></tr>`).join('')}</tbody></table></div>
      <div><div class="hr-h">Estimates as of ${hrDate(today)}</div>
        <table class="fe-table"><tbody><tr><td>Gratuity accrued</td><td class="num">${feAmt(FHHR.gratuity(p, today))}</td></tr><tr><td>Leave accrued</td><td class="num">${FHHR.leaveDays(p, today).toFixed(1)} days · ${feAmt(FHHR.leaveValue(p, today))}</td></tr><tr><td>Paid to date</td><td class="num"><b>${feAmt(months.reduce((a, mm) => a + (+p.paid[mm] || 0), 0))}</b></td></tr></tbody></table></div>
    </div>
    <div class="hr-h">Pay by month</div>
    <table class="fe-table"><thead><tr><th scope="col">Month</th><th scope="col" class="num">Expected</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Difference</th><th scope="col"></th></tr></thead><tbody>${months.map(mm => {
      const v = p.paid[mm], e = FHHR.expectedPay(p, mm);
      const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1);
      const diff = v == null ? null : v - (e.kind === 'before' ? 0 : e.amounts.reduce((b, a) => (Math.abs(a - v) < Math.abs(b - v) ? a : b), e.amounts[0]));
      return `<tr><td>${FHHR.monthLabel(mm)}</td><td class="num">${e.kind === 'before' ? '<span class="muted">before joining</span>' : e.amounts.map(feAmt).join(' or ')}${e.kind === 'joiner' && e.amounts.some(a => a < p.total - 1) ? ' <span class="muted small">pro-rata</span>' : ''}</td><td class="num">${v == null ? (e.kind === 'before' ? '–' : '<span class="fe-bad">not recorded</span>') : feAmt(v)}</td><td class="num">${diff == null || Math.abs(diff) <= 1 ? '' : `<span class="fe-bad">${diff > 0 ? '+' : ''}${feAmt(diff)}</span>`}</td><td>${ok ? '<span class="fe-ok">✓</span>' : '<span class="fe-bad">check</span>'}</td></tr>`;
    }).join('')}</tbody></table>
    <div class="hr-h">Checks</div>
    ${ch.length ? `<table class="fe-table"><tbody>${ch.map(c => `<tr><td><span class="hr-sev hr-sev-${c.severity}">${sev[c.severity]}</span></td><td class="hr-wrap">${esc(c.issue)}</td><td class="hr-wrap muted">${esc(c.action)}</td></tr>`).join('')}</tbody></table>` : '<p class="fe-ok">Nothing to fix.</p>'}
  </div>`;
  feModal(FHHR.fullName(p), `${p.id} · ${p.role || ''}`, html);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  hxWireThumbs(body);
  $$('[data-doc]', body).forEach(b => { b.onclick = () => hxView(b.dataset.doc); });
  $$('[data-cell]', body).forEach(b => { b.onclick = () => { const [sid, type] = b.dataset.cell.split('|'); const d = hxBest(sid, type); if (d) hxView(d.id); else hxUpload({ staffId: sid, type }); }; });
  const add = $('#hxProfAdd'); if (add) add.onclick = () => hxUpload({ staffId: p.id });
  const rs = $('#hrProfReset');
  if (rs) rs.onclick = async () => { rs.disabled = true; rs.textContent = 'Resetting…'; try { await hrEdit({ staffId: p.id, reset: true }); $('#kpiModal').hidden = true; render(); hrPerson(p.id); } catch (err) { rs.textContent = err.message; } };
  const ls = $('#hrProfLoc');
  if (ls) ls.onchange = async () => { const msg = $('#hrProfLocMsg'); ls.disabled = true; msg.className = 'muted small'; msg.textContent = 'Saving…'; try { await hrSetLocation([p.id], ls.value); msg.textContent = 'Saved ✓'; render(); } catch (err) { msg.className = 'fe-bad small'; msg.textContent = err.message; } ls.disabled = false; };
  const all = $('#hxProfAll'); if (all) all.onclick = () => { $('#kpiModal').hidden = true; };
  $$('[data-close-modal]', body).forEach(a => { a.onclick = () => { $('#kpiModal').hidden = true; HA.month = haMonthNow(); }; });
  if (!HX.docs) hxLoad().then(() => { if (!$('#kpiModal').hidden && $('#kpiModalTitle').textContent === FHHR.fullName(p)) hrPerson(id); });
}
// Table rows (roster, pay, checks) open the profile: one listener per table.
function hrWireRows(id) {
  const t = $('#' + id);
  if (!t || t._hrWired) return;
  t._hrWired = true;
  t.addEventListener('click', e => {
    const rm = e.target.closest('.hr-rm');
    if (rm) { hrMoveUnmatched('removeUnmatched', [rm.dataset.name], rm); return; }
    if (e.target.closest('[data-assign]')) { hrAssignLocations(true); return; }
    const pc = e.target.closest('td[data-pay]');
    if (pc) { hrEditPay(pc); return; }
    if (e.target.closest('input')) return;
    if (e.target.closest('select')) return;
    const tr = e.target.closest('tr[data-key]'); if (tr) hrPerson(tr.dataset.key);
  });
}
// Take team-sheet names off the list, or put them back (api/hr.js).
async function hrMoveUnmatched(op, names, btn) {
  if (btn) { btn.disabled = true; btn.textContent = op === 'removeUnmatched' ? 'Removing…' : 'Restoring…'; }
  const { status, j } = await hrFetch('POST', { [op]: names }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status !== 200) { if (btn) { btn.disabled = false; btn.textContent = 'Failed: ' + (j.error || status); } if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); } return; }
  await hrLoad();
}
// ---- Staff Documents (#hrdocs): photos and scans, by person, type and expiry ----
// Rules in public/hr.js (DOC_TYPES, docSummary); files through /api/hr?docs=
// with the HR PIN (api/_lib/hr-docs.js). Pictures are fetched with the PIN into
// object URLs kept for this tab only, never written to storage in the browser.
const HX = { docs: null, loading: false, error: '', view: 'person', status: null, type: '', q: '', month: null, urls: new Map(), pending: new Map() };
const HX_TONE = { bad: '#d32f2f', warn: '#f59e0b', ok: '#2e7d32', miss: '#9e9e9e', na: '#cfd8dc' };
const hxToday = () => dkey(Date.now());
async function hxApi(method, qs, body) {
  const r = await fetch('/api/hr' + (qs || ''), { method, cache: 'no-store', headers: Object.assign(pinHeaders(), body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { HR.state = 'locked'; hrSetPin(''); }
  return { status: r.status, j };
}
async function hxLoad(force) {
  if (HX.loading || (HX.docs && !force) || HR.state !== 'open') return;
  HX.loading = true;
  try {
    const { status, j } = await hxApi('GET', '?docs=1');
    if (status === 200) { HX.docs = j.docs || []; HX.error = ''; } else HX.error = j.error || 'HTTP ' + status;
  } catch (e) { HX.error = e.message; }
  HX.loading = false;
  if (['hr', 'hrdocs', 'hrdeck', 'hrattend'].includes(S.page)) render();
}
const hxDoc = id => (HX.docs || []).find(d => d.id === id);
const hxIsPdf = d => d && d.mime === 'application/pdf';
// The file as an object URL (fetched once per tab).
function hxUrl(id, original) {
  const key = original ? id + ':orig' : id;
  if (HX.urls.has(key)) return Promise.resolve(HX.urls.get(key));
  if (HX.pending.has(key)) return HX.pending.get(key);
  const job = fetch('/api/hr?docs=file&id=' + encodeURIComponent(id) + (original ? '&original=1' : ''), { cache: 'no-store', headers: pinHeaders() })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
    .then(b => { const u = URL.createObjectURL(b); HX.urls.set(key, u); HX.pending.delete(key); return u; })
    .catch(e => { HX.pending.delete(key); throw e; });
  HX.pending.set(key, job);
  return job;
}
function hxForget(id) { [id, id + ':orig'].forEach(k => { const u = HX.urls.get(k); if (u) URL.revokeObjectURL(u); HX.urls.delete(k); }); }
// Lazy pictures: <img data-hx="docId"> load when they scroll into view.
let hxObs = null;
function hxWireThumbs(root) {
  const imgs = $$('img[data-hx]', root || document);
  if (!imgs.length) return;
  const load = img => { const id = img.dataset.hx; img.removeAttribute('data-hx'); hxUrl(id).then(u => { img.src = u; img.classList.add('hx-loaded'); }).catch(() => img.classList.add('hx-broken')); };
  if (!('IntersectionObserver' in window)) { imgs.forEach(load); return; }
  if (!hxObs) hxObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { hxObs.unobserve(e.target); load(e.target); } }), { rootMargin: '200px' });
  imgs.forEach(i => hxObs.observe(i));
}
const hxInitials = p => esc(((p.firstName || '?')[0] + ((p.lastName || '')[0] || '')).toUpperCase());
const hxAvatar = (p, photo, cls = '') => (photo ? `<img class="hx-av ${cls}" data-hx="${esc(photo.id)}" alt="">` : `<span class="hx-av hx-av-none ${cls}">${hxInitials(p)}</span>`);
const hxChip = (st, txt) => `<span class="hx-st hx-st-${FHHR.DOC_STATUS[st].tone}">${esc(txt || FHHR.DOC_STATUS[st].label)}</span>`;
const hxLeft = c => (c.left == null ? '' : c.left < 0 ? `${-c.left} days ago` : `${c.left} days left`);
// One document as a small tile (picture or PDF mark), opening the viewer.
const hxThumb = d => `<button type="button" class="hx-th" data-doc="${esc(d.id)}" title="${esc(FHHR.DOC_TYPE[d.type].label + (d.expiry ? ' · expires ' + d.expiry : ''))}">${hxIsPdf(d) ? '<span class="hx-pdf">PDF</span>' : `<img data-hx="${esc(d.id)}" alt="">`}<span class="hx-th-l">${esc(FHHR.DOC_TYPE[d.type].label)}</span></button>`;

// Does a cell pass the page's filters (status tile, type, expiry month)?
function hxCellOk(c) {
  if (HX.type && c.type !== HX.type) return false;
  if (HX.status && c.status !== HX.status) return false;
  if (HX.month && !(c.doc && c.doc.expiry && (HX.month === 'expired' ? c.status === 'expired' : c.doc.expiry.slice(0, 7) === HX.month && c.status !== 'expired'))) return false;
  return true;
}
const hxFiltered = () => !!(HX.type || HX.status || HX.month);

function renderHrDocs() {
  const lock = $('#hx-lock'), body = $('#hx-body');
  if (!lock || !body) return;
  if (HR.state !== 'open') { body.hidden = true; hrLockInto(lock); return; }
  lock.hidden = true; body.hidden = false;
  const r = hrScoped();
  if (!r || !r.staff) {
    $('#hx-bar').innerHTML = ''; $('#kpi-hrdocs').innerHTML = '';
    $('#hx-view').innerHTML = `<div class="panel hx-empty"><p>No staff roster yet. Upload the salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a> first; documents are filed against it.</p></div>`;
    return;
  }
  if (HX.docs == null) { $('#hx-view').innerHTML = `<div class="panel hx-empty"><p>${HX.error ? `<span class="fe-bad">${esc(HX.error)}</span>` : 'Loading documents…'}</p></div>`; hxLoad(); return; }
  const today = hxToday();
  const sm = FHHR.docSummary(r, HX.docs, today);
  const c = sm.counts, n = r.staff.length;
  const tile = (h, v, st, tip) => [h, v, false, () => { HX.status = HX.status === st ? null : st; HX.month = null; render(); }, HX.status === st, tip, 'filter'];
  kpis('kpi-hrdocs', [
    ['Staff Complete', `${c.complete} / ${n}`, false, () => hxPeopleList('Staff with every document in order', sm.people.filter(x => x.complete)), false, 'Everyone whose needed documents are all on file, dated and not expired.', 'drill'],
    tile('Expired', cnt(c.expired), 'expired', 'Documents past their expiry date. Click to show only these.'),
    tile('Expiring ≤ 30 Days', cnt(c.soon30), 'soon30', 'Renew now. Click to show only these.'),
    tile('Expiring ≤ 60 Days', cnt(c.soon60), 'soon60', 'Plan the renewal. Click to show only these.'),
    tile('Missing Scans', cnt(c.missing), 'missing', 'Documents each person should have (photo, passport and contract for everyone; visa, Emirates ID, labour card and insurance once the visa is done) with no scan uploaded.'),
    tile('No Expiry Date', cnt(c.nodate), 'nodate', 'Scans uploaded without their expiry date: add it so renewals are tracked.'),
    ['Photos on File', `${c.photos} / ${n}`, false, () => hxPeopleList('Staff without a photo', sm.people.filter(x => !x.photo)), false, 'Click for the staff still without a photo.', 'drill'],
    ['Files Stored', cnt(c.files), false, () => { HX.view = 'timeline'; HX.status = null; HX.month = null; render(); }, false, 'Every photo and scan uploaded (Branch filter applies). Click for the full list by expiry.', 'drill']
  ]);

  const types = FHHR.DOC_TYPES;
  const sel = [];
  if (HX.status) sel.push(['status', FHHR.DOC_STATUS[HX.status].label]);
  if (HX.type) sel.push(['type', FHHR.DOC_TYPE[HX.type].label]);
  if (HX.month) sel.push(['month', HX.month === 'expired' ? 'Already expired' : FHHR.monthLabel(HX.month)]);
  $('#hx-bar').innerHTML = `<div class="hx-views" role="tablist">${[['person', 'By person'], ['type', 'By document type'], ['timeline', 'Expiry timeline']].map(([k, l]) => `<button type="button" role="tab" class="fe-btn${HX.view === k ? '' : ' ghost'}" data-view="${k}" aria-selected="${HX.view === k}">${l}</button>`).join('')}</div>
    <label class="hx-f">Type <select id="hxType"><option value="">All types</option>${types.map(t => `<option value="${t.key}"${HX.type === t.key ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></label>
    <input id="hxQ" class="hx-q" type="search" placeholder="Search name or ID" value="${esc(HX.q)}" aria-label="Search staff">
    ${sel.map(([k, l]) => `<span class="hr-chip">${k === 'status' ? 'Status' : k === 'type' ? 'Type' : 'Expiry'}: <b>${esc(l)}</b> <button type="button" data-clear="${k}" aria-label="Clear ${k}">✕</button></span>`).join('')}
    <span class="hx-sp"></span>
    <button type="button" class="btn-yellow" id="hxAdd">+ Add documents</button>`;
  $$('#hx-bar [data-view]').forEach(b => { b.onclick = () => { HX.view = b.dataset.view; render(); }; });
  $('#hxType').onchange = e => { HX.type = e.target.value; render(); };
  const q = $('#hxQ');
  q.oninput = () => { HX.q = q.value; hxDrawView(sm); };
  $$('#hx-bar [data-clear]').forEach(b => { b.onclick = () => { HX[b.dataset.clear] = b.dataset.clear === 'type' ? '' : null; render(); }; });
  $('#hxAdd').onclick = () => hxUpload({});
  hxDrawView(sm);
}
function hxDrawView(sm) {
  const box = $('#hx-view');
  const ql = HX.q.trim().toLowerCase();
  const nameOk = x => !ql || FHHR.fullName(x.p).toLowerCase().includes(ql) || x.p.id.toLowerCase().includes(ql);
  const people = sm.people.filter(nameOk).filter(x => !hxFiltered() || FHHR.DOC_TYPES.some(t => hxCellOk(x.cells[t.key])))
    .sort((a, b) => FHHR.DOC_STATUS[a.worst].rank - FHHR.DOC_STATUS[b.worst].rank || FHHR.fullName(a.p).localeCompare(FHHR.fullName(b.p)));
  const types = FHHR.DOC_TYPES.filter(t => !HX.type || t.key === HX.type);
  if (HX.view === 'person') {
    const card = x => `<div class="hx-card hx-tone-${FHHR.DOC_STATUS[x.worst].tone}" data-person="${esc(x.p.id)}" tabindex="0" role="button" aria-label="Open ${esc(FHHR.fullName(x.p))}">
        <div class="hx-card-h">${hxAvatar(x.p, x.photo)}<div><b>${esc(FHHR.fullName(x.p))}</b><span class="muted small">${esc(x.p.id)} · ${esc(x.p.role || '')}</span><span class="muted small">${esc(hrLocName(x.p))}</span></div></div>
        <div class="hx-chips">${types.filter(t => t.key !== 'other' || x.cells.other.doc).map(t => { const c = x.cells[t.key]; const dim = hxFiltered() && !hxCellOk(c); return `<button type="button" class="hx-cell hx-st-${FHHR.DOC_STATUS[c.status].tone}${dim ? ' hx-dim' : ''}" data-cell="${esc(x.p.id)}|${t.key}" title="${esc(t.label + ': ' + FHHR.DOC_STATUS[c.status].label + (c.doc && c.doc.expiry ? ' · ' + c.doc.expiry + ' (' + hxLeft(c) + ')' : '') + (c.status === 'missing' && c.onSheet ? ' · number on the salary sheet, no scan' : ''))}">${esc(t.label)}${c.list.length > 1 ? ` <i>${c.list.length}</i>` : ''}</button>`; }).join('')}</div>
      </div>`;
    box.innerHTML = people.length ? hrByLocation(people, x => x.p.location).map(g => `<div class="hr-grp-h"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} ${g.items.length === 1 ? 'person' : 'people'}</span></div><div class="hx-grid">${g.items.map(card).join('')}</div>`).join('') : '<div class="panel hx-empty"><p>Nobody matches these filters.</p></div>';
  } else if (HX.view === 'type') {
    box.innerHTML = `<div class="hx-board">${types.map(t => {
      const rows = people.map(x => ({ x, c: x.cells[t.key] })).filter(({ c }) => c.status !== 'na' && hxCellOk(c) && (t.key !== 'other' || c.doc))
        .sort((a, b) => FHHR.DOC_STATUS[a.c.status].rank - FHHR.DOC_STATUS[b.c.status].rank || String(a.c.doc && a.c.doc.expiry || '9').localeCompare(String(b.c.doc && b.c.doc.expiry || '9')));
      const by = {}; rows.forEach(({ c }) => { by[c.status] = (by[c.status] || 0) + 1; });
      return `<div class="hx-col"><div class="hx-col-h"><b>${esc(t.label)}</b><span>${Object.entries(by).sort((a, b) => FHHR.DOC_STATUS[a[0]].rank - FHHR.DOC_STATUS[b[0]].rank).map(([k, v]) => `<span class="hx-dot" style="background:${HX_TONE[FHHR.DOC_STATUS[k].tone]}" title="${esc(FHHR.DOC_STATUS[k].label)}"></span>${v}`).join(' ')}</span></div>
        ${rows.length ? rows.map(({ x, c }) => `<button type="button" class="hx-item" data-cell="${esc(x.p.id)}|${t.key}">${c.doc && !hxIsPdf(c.doc) ? `<img class="hx-av hx-av-sm" data-hx="${esc(c.doc.id)}" alt="">` : c.doc ? '<span class="hx-av hx-av-sm hx-pdf">PDF</span>' : hxAvatar(x.p, x.photo, 'hx-av-sm')}<span class="hx-item-t"><b>${esc(FHHR.fullName(x.p))}</b><span class="muted small">${c.doc && c.doc.expiry ? 'Expires ' + hrDate(c.doc.expiry) + ' · ' + hxLeft(c) : c.status === 'missing' ? (c.onSheet ? 'Number on sheet, no scan' : 'No scan') : c.doc ? 'No expiry date' : ''}</span></span>${hxChip(c.status)}</button>`).join('') : '<p class="muted small hx-none">Nothing here.</p>'}
      </div>`;
    }).join('')}</div>`;
  } else {
    // Expiries by month for the next 12 months (plus already expired), by type.
    const today = hxToday();
    const months = []; for (let i = 0; i < 12; i++) { const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + i, 1)); months.push(d.toISOString().slice(0, 7)); }
    const keys = ['expired'].concat(months);
    const all = [];
    people.forEach(x => FHHR.DOC_TYPES.forEach(t => x.cells[t.key].list.forEach(d => all.push({ x, d, t, st: FHHR.docStatus(d, today), best: x.cells[t.key].doc === d }))));
    const dated = all.filter(e => e.best && e.d.expiry && (!HX.type || e.t.key === HX.type));
    const pal = ['#FCD258', '#1d1d1d', '#1e88e5', '#ff7043', '#8e24aa', '#26a69a', '#7cb342', '#795548'];
    const list = all.filter(e => (!HX.type || e.t.key === HX.type) && (!HX.status || e.st === HX.status) && (!HX.month || (e.d.expiry && (HX.month === 'expired' ? e.st === 'expired' : e.d.expiry.slice(0, 7) === HX.month && e.st !== 'expired'))))
      .sort((a, b) => String(a.d.expiry || '9999').localeCompare(String(b.d.expiry || '9999')));
    box.innerHTML = `<div class="panel fe-chart hx-tl"><div class="ph">Expiries by month <span class="muted small">(current copy of each document; click a bar to list it)</span></div><div class="pb"><canvas id="c-hx-exp"></canvas></div></div>
      <div class="panel fe-tblp"><div class="ph">Every file <span class="muted small">(${list.length}; click a row to open it)</span></div><div class="tbl-wrap hr-tw"><table class="fe-table" id="hx-list"><thead><tr><th scope="col"></th><th scope="col">Employee</th><th scope="col">Type</th><th scope="col">Label</th><th scope="col">Issued</th><th scope="col">Expiry</th><th scope="col">Status</th><th scope="col" class="num">Size</th><th scope="col">Uploaded</th></tr></thead><tbody>${
        list.length ? list.map(e => `<tr class="fe-click" data-doc="${esc(e.d.id)}"><td>${hxIsPdf(e.d) ? '<span class="hx-av hx-av-sm hx-pdf">PDF</span>' : `<img class="hx-av hx-av-sm" data-hx="${esc(e.d.id)}" alt="">`}</td><td><b>${esc(FHHR.fullName(e.x.p))}</b> <span class="muted small">${esc(e.x.p.id)}</span></td><td>${esc(e.t.label)}${e.best ? '' : ' <span class="muted small">(older copy)</span>'}</td><td>${esc(e.d.label || '')}</td><td>${e.d.issued ? hrDate(e.d.issued) : '–'}</td><td>${e.d.expiry ? hrDate(e.d.expiry) : '–'}</td><td>${hxChip(e.st)}${e.d.expiry ? ` <span class="muted small">${hxLeft({ left: FHHR.daysLeft(e.d, today) })}</span>` : ''}</td><td class="num">${(e.d.size / 1024).toFixed(0)} KB</td><td>${hrDate(dkey(e.d.uploadedAt))}</td></tr>`).join('')
          : '<tr><td colspan="9" class="fe-empty">No files match. Use “+ Add documents” to upload.</td></tr>'}</tbody></table></div></div>`;
    const stacks = FHHR.DOC_TYPES.filter(t => t.expiry).map((t, i) => ({
      label: t.label, stack: 's', backgroundColor: keys.map(k => (HX.month && HX.month !== k ? '#e6e6e6' : k === 'expired' ? HX_TONE.bad : pal[i % pal.length])),
      data: keys.map(k => dated.filter(e => e.t.key === t.key && (k === 'expired' ? e.st === 'expired' : e.st !== 'expired' && e.d.expiry.slice(0, 7) === k)).length),
      datalabels: { display: false }
    }));
    mk('c-hx-exp', dated.length ? {
      type: 'bar',
      data: { labels: keys.map(k => (k === 'expired' ? 'Expired' : FHHR.monthLabel(k))), datasets: stacks },
      options: baseOpts({
        plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } }, tooltip: Object.assign({}, pbiTooltip) },
        scales: { x: { stacked: true, ...gridless }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0, maxTicksLimit: 5 }, grid: { color: '#eee' } } },
        onClick: (e, els) => { const el = els && els[0]; if (el) setTimeout(() => { const k = keys[el.index]; HX.month = HX.month === k ? null : k; HX.status = null; render(); }, 0); },
        onHover: (e, els) => { if (e.native && e.native.target) e.native.target.style.cursor = els && els.length ? 'pointer' : 'default'; }
      })
    } : { __empty: true, __emptyText: 'No expiry dates yet: add them when uploading passports, visas, Emirates IDs, labour cards and insurance.' });
  }
  hxWireView(box);
}
function hxWireView(box) {
  hxWireThumbs(box);
  if (box._hxWired) return;
  box._hxWired = true;
  box.addEventListener('click', e => {
    const doc = e.target.closest('[data-doc]');
    if (doc) { hxView(doc.dataset.doc); return; }
    const cell = e.target.closest('[data-cell]');
    if (cell) { const [id, type] = cell.dataset.cell.split('|'); const d = hxBest(id, type); if (d) hxView(d.id); else hxUpload({ staffId: id, type }); return; }
    const card = e.target.closest('[data-person]');
    if (card) hrPerson(card.dataset.person);
  });
  box.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-person]')) { e.preventDefault(); hrPerson(e.target.dataset.person); } });
}
function hxBest(staffId, type) {
  const p = HR.roster && HR.roster.staff.find(x => x.id === staffId);
  if (!p) return null;
  return FHHR.docSummary({ staff: [p] }, HX.docs || [], hxToday()).people[0].cells[type].doc;
}
function hxPeopleList(title, rows) {
  hrPeopleModal(title, `${rows.length} staff`, rows.map(x => x.p), [{ label: 'Role', val: p => esc(p.role) }, { label: 'Location', val: p => esc(hrLocName(p)) }]);
}

// The viewer: one document large, the person's others alongside; edit, download, delete.
async function hxView(id) {
  const d = hxDoc(id);
  if (!d) return;
  const p = HR.roster.staff.find(x => x.id === d.staffId) || { id: d.staffId, firstName: d.staffId, lastName: '' };
  const mine = (HX.docs || []).filter(x => x.staffId === d.staffId).sort((a, b) => FHHR.DOC_TYPES.findIndex(t => t.key === a.type) - FHHR.DOC_TYPES.findIndex(t => t.key === b.type) || (b.uploadedAt - a.uploadedAt));
  const i = mine.indexOf(d);
  const t = FHHR.DOC_TYPE[d.type];
  const st = FHHR.docStatus(d, hxToday());
  feModal(`${FHHR.fullName(p)} · ${t.label}`, `${p.id} · ${i + 1} of ${mine.length} documents`, `<div class="hx-viewer">
    <div class="hx-stage" id="hxStage"><span class="muted">Loading…</span></div>
    <div class="hx-side">
      <div class="hx-nav"><button type="button" class="fe-btn ghost" id="hxPrev" ${i > 0 ? '' : 'disabled'} aria-label="Previous document">‹</button><button type="button" class="fe-btn ghost" id="hxNext" ${i < mine.length - 1 ? '' : 'disabled'} aria-label="Next document">›</button><button type="button" class="fe-btn ghost" id="hxProfile">Profile</button></div>
      <div>${hxChip(st)}${d.expiry ? ` <span class="muted small">${hxLeft({ left: FHHR.daysLeft(d, hxToday()) })}</span>` : ''}</div>
      <form id="hxEdit" class="hx-form">
        <label>Type <select name="type">${FHHR.DOC_TYPES.filter(x => x.key !== 'photo' || !hxIsPdf(d)).map(x => `<option value="${x.key}"${x.key === d.type ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
        <label>Issued <input type="date" name="issued" value="${esc(d.issued || '')}"></label>
        <label>Expiry <input type="date" name="expiry" value="${esc(d.expiry || '')}"></label>
        <label>Label <input type="text" name="label" maxlength="80" value="${esc(d.label || '')}" placeholder="e.g. renewed copy"></label>
        <div class="hx-row"><button type="submit" class="btn-yellow">Save</button><button type="button" class="fe-btn ghost" id="hxReread" title="Read the document on this device and fill in the form">Read again</button><span class="small" id="hxMsg"></span></div>
        ${hxIsPdf(d) ? '' : `<div class="hx-row">${d.hasOriginal ? `<span class="hx-seg" role="group" aria-label="Show"><button type="button" class="fe-btn ghost hx-mini hx-on" data-show="crop">Cropped</button><button type="button" class="fe-btn ghost hx-mini" data-show="orig">Original</button></span>` : ''}<button type="button" class="fe-btn ghost hx-mini" id="hxRecrop">${d.hasOriginal ? 'Crop again' : 'Auto-crop'}</button><span class="small" id="hxCropMsg"></span></div>`}
      </form>
      <div id="hxRereadOut"></div>
      <div class="muted small">${esc(d.fileName)} · ${(d.size / 1024).toFixed(0)} KB · uploaded ${hrDate(dkey(d.uploadedAt))}</div>
      <div class="hx-row"><a class="fe-btn ghost" id="hxDl" download="${esc(d.fileName)}" href="#">⤓ Download</a><button type="button" class="fe-btn ghost hx-del" id="hxDel">Delete</button></div>
      <div class="hx-strip">${mine.map(x => `<button type="button" class="hx-th${x === d ? ' hx-on' : ''}" data-doc="${esc(x.id)}">${hxIsPdf(x) ? '<span class="hx-pdf">PDF</span>' : `<img data-hx="${esc(x.id)}" alt="">`}<span class="hx-th-l">${esc(FHHR.DOC_TYPE[x.type].label)}</span></button>`).join('')}</div>
      <button type="button" class="fe-btn ghost" id="hxAddFor">+ Add for ${esc(p.firstName || p.id)}</button>
    </div></div>`);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  hxWireThumbs(body);
  $$('.hx-strip [data-doc]', body).forEach(b => { b.onclick = () => hxView(b.dataset.doc); });
  if (i > 0) $('#hxPrev').onclick = () => hxView(mine[i - 1].id);
  if (i < mine.length - 1) $('#hxNext').onclick = () => hxView(mine[i + 1].id);
  $('#hxProfile').onclick = () => hrPerson(d.staffId);
  $('#hxAddFor').onclick = () => hxUpload({ staffId: d.staffId });
  $('#hxReread').onclick = () => hxReadAgain(d);
  const show = async orig => {
    $$('[data-show]', body).forEach(b => b.classList.toggle('hx-on', (b.dataset.show === 'orig') === orig));
    try { const u = await hxUrl(d.id, orig); const img = $('#hxStage img'); if (img) img.src = u; const dl = $('#hxDl'); if (dl) { dl.href = u; dl.download = orig ? d.fileName.replace(/(\.[^.]+)?$/, '-original$1') : d.fileName; } } catch (e) { $('#hxCropMsg').textContent = 'Could not load: ' + e.message; }
  };
  $$('[data-show]', body).forEach(b => { b.onclick = () => show(b.dataset.show === 'orig'); });
  const rc = $('#hxRecrop');
  if (rc) rc.onclick = async () => {
    const msg = $('#hxCropMsg');
    rc.disabled = true; msg.className = 'small muted'; msg.textContent = 'Cropping on this device…';
    try {
      const blob = await (await fetch(await hxUrl(d.id, d.hasOriginal))).blob();
      const file = new File([blob], d.fileName, { type: blob.type });
      const f = { file, type: d.type, n: 0 };
      await hxAutoCrop(f);
      if (!f.crop) throw new Error(f.cropErr || 'Could not crop');
      msg.textContent = '';
      let v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box });
      while (v && v.rotate) { f.rot = ((f.rot || 0) + 1) % 4; await hxAutoCrop(f); v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box }); }
      if (!v || v.original) { rc.disabled = false; return; }
      const out = await FHCrop.apply(f.crop.source, f.crop.kind, v.shape);
      msg.textContent = 'Saving…';
      const { status, j } = await hxApi('POST', '', { docs: 'recrop', id: d.id, data: await hxBlobUrl(await FHCrop.toBlob(out.canvas)) });
      if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
      hxForget(d.id); HX.docs = HX.docs.map(x => (x.id === d.id ? j.doc : x));
      render(); hxView(d.id);
    } catch (e) { rc.disabled = false; msg.className = 'small fe-bad'; msg.textContent = e.message; }
  };
  const kd = e => { if ($('#kpiModal').hidden || !$('#hxStage')) { document.removeEventListener('keydown', kd); return; } if (e.target.closest('input,select,textarea')) return; if (e.key === 'ArrowLeft' && i > 0) { document.removeEventListener('keydown', kd); hxView(mine[i - 1].id); } if (e.key === 'ArrowRight' && i < mine.length - 1) { document.removeEventListener('keydown', kd); hxView(mine[i + 1].id); } };
  document.addEventListener('keydown', kd);
  $('#hxEdit').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target), msg = $('#hxMsg');
    const m = { docs: 'update', id: d.id, type: f.get('type'), issued: f.get('issued') || null, expiry: f.get('expiry') || null, label: f.get('label') };
    const err = FHHR.validateDocMeta(m);
    if (err) { msg.className = 'small fe-bad'; msg.textContent = err; return; }
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    const { status, j } = await hxApi('POST', '', m);
    if (status !== 200) { msg.className = 'small fe-bad'; msg.textContent = j.error || 'HTTP ' + status; return; }
    HX.docs = HX.docs.map(x => (x.id === d.id ? j.doc : x));
    render(); hxView(d.id);
  };
  const del = $('#hxDel');
  del.onclick = async () => {
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Delete for good? Click again'; del.classList.add('hx-sure'); setTimeout(() => { if (del.isConnected) { delete del.dataset.sure; del.textContent = 'Delete'; del.classList.remove('hx-sure'); } }, 4000); return; }
    del.disabled = true; del.textContent = 'Deleting…';
    const { status, j } = await hxApi('POST', '', { docs: 'delete', id: d.id });
    if (status !== 200) { del.disabled = false; del.textContent = 'Failed: ' + (j.error || status); return; }
    HX.docs = HX.docs.filter(x => x.id !== d.id); hxForget(d.id);
    const next = mine[i + 1] || mine[i - 1];
    render();
    if (next) hxView(next.id); else $('#kpiModal').hidden = true;
  };
  try {
    const u = await hxUrl(d.id);
    const stage = $('#hxStage');
    if (!stage) return;
    stage.innerHTML = hxIsPdf(d) ? `<iframe title="${esc(d.fileName)}" src="${u}"></iframe>` : `<img src="${u}" alt="${esc(t.label)} of ${esc(FHHR.fullName(p))}">`;
    const dl = $('#hxDl'); if (dl) dl.href = u;
  } catch (e) { const stage = $('#hxStage'); if (stage) stage.innerHTML = `<span class="fe-bad">Could not load the file (${esc(e.message)}).</span>`; }
}

// Upload: one person, one or more files, each with its type and dates.
const HX_MAX = 3 * 1024 * 1024;
function hxShrink(file, max, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a readable image')); };
    img.src = url;
  });
}
const hxRead = file => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(file); });
function hxGuessType(name) {
  const n = name.toLowerCase();
  return /photo|face|selfie|pic/.test(n) ? 'photo' : /passport|pp\b/.test(n) ? 'passport' : /emirates|\beid\b|\bid card/.test(n) ? 'eid' : /visa|residen/.test(n) ? 'visa' : /labour|labor|\bmol\b|work permit/.test(n) ? 'labour' : /insur|medical/.test(n) ? 'insurance' : /contract|offer|agreement/.test(n) ? 'contract' : '';
}
// ---- Auto-crop (public/hr-crop.js, FHCrop): documents straightened and
// cleaned, staff photos cut to a 4:5 head-and-shoulders. Runs on the device.
const hxCropKind = type => (type === 'photo' ? 'photo' : 'document');
const hxThumb64 = (c, max = 140) => { const k = Math.min(1, max / Math.max(c.width, c.height)); const t = document.createElement('canvas'); t.width = Math.max(1, Math.round(c.width * k)); t.height = Math.max(1, Math.round(c.height * k)); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', 0.8); };
const hxBlobUrl = b => new Promise((ok, fail) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => fail(fr.error); fr.readAsDataURL(b); });
// The crop editor: four corners for a document, a 4:5 box for a photo.
// Resolves { shape } (corners or box), { rotate: true }, { original: true } or null.
function hxCropEditor({ source, kind, corners, box }) {
  return new Promise(resolve => {
    const ov = document.createElement('div');
    ov.className = 'hx-crop-ov';
    ov.innerHTML = `<div class="hx-crop-box" role="dialog" aria-label="Adjust the crop"><div class="hx-crop-h"><b>${kind === 'photo' ? 'Adjust the photo crop' : 'Adjust the document corners'}</b><span class="muted small">${kind === 'photo' ? 'Drag the box to move it, a corner to resize (4:5).' : 'Drag each corner onto the edge of the card or page.'}</span></div>
      <canvas class="hx-crop-cv"></canvas>
      <div class="hx-row"><button type="button" class="btn-yellow" data-a="ok">Apply crop</button><button type="button" class="fe-btn ghost" data-a="reset">Reset</button><button type="button" class="fe-btn ghost" data-a="rotate">Rotate 90°</button><button type="button" class="fe-btn ghost" data-a="original">Use original</button><button type="button" class="fe-btn ghost" data-a="cancel">Cancel</button></div></div>`;
    document.body.appendChild(ov);
    const cv = ov.querySelector('canvas'), g = cv.getContext('2d');
    const k = Math.min(1, Math.min(window.innerWidth * 0.86, 1100) / source.width, (window.innerHeight * 0.68) / source.height);
    cv.width = Math.round(source.width * k); cv.height = Math.round(source.height * k);
    const W = source.width, H = source.height;
    const start = () => (kind === 'photo' ? Object.assign({}, box || FHCrop.centreBox(W, H)) : (corners || [{ x: W * 0.05, y: H * 0.05 }, { x: W * 0.95, y: H * 0.05 }, { x: W * 0.95, y: H * 0.95 }, { x: W * 0.05, y: H * 0.95 }]).map(p => ({ x: p.x, y: p.y })));
    let shape = start();
    const pts = () => (kind === 'photo' ? [{ x: shape.x, y: shape.y }, { x: shape.x + shape.w, y: shape.y }, { x: shape.x + shape.w, y: shape.y + shape.h }, { x: shape.x, y: shape.y + shape.h }] : shape);
    const draw = () => {
      g.drawImage(source, 0, 0, cv.width, cv.height);
      const q = pts().map(p => ({ x: p.x * k, y: p.y * k }));
      g.save(); g.fillStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.rect(0, 0, cv.width, cv.height);
      g.moveTo(q[0].x, q[0].y); for (let i = 3; i >= 0; i--) g.lineTo(q[i].x, q[i].y); g.closePath(); g.fill('evenodd'); g.restore();
      g.strokeStyle = '#FDCB3C'; g.lineWidth = 2; g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); g.stroke();
      q.forEach(p => { g.fillStyle = '#FDCB3C'; g.strokeStyle = '#1d1d1d'; g.beginPath(); g.arc(p.x, p.y, 9, 0, 7); g.fill(); g.stroke(); });
    };
    let drag = null;
    const at = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / k * (cv.width / r.width), y: (e.clientY - r.top) / k * (cv.height / r.height) }; };
    const clampP = p => ({ x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) });
    cv.addEventListener('pointerdown', e => {
      const p = at(e), q = pts();
      const near = q.map((c, i) => [Math.hypot(c.x - p.x, c.y - p.y) * k, i]).sort((a, b) => a[0] - b[0])[0];
      if (near[0] < 22) drag = { corner: near[1], from: p, shape0: structuredClone(shape) };
      else if (kind === 'photo' && p.x > shape.x && p.x < shape.x + shape.w && p.y > shape.y && p.y < shape.y + shape.h) drag = { move: true, from: p, shape0: Object.assign({}, shape) };
      if (drag) { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
    });
    cv.addEventListener('pointermove', e => {
      if (!drag) return;
      const p = clampP(at(e));
      if (kind !== 'photo') { shape[drag.corner] = p; draw(); return; }
      const s0 = drag.shape0;
      if (drag.move) { shape.x = Math.max(0, Math.min(W - s0.w, s0.x + p.x - drag.from.x)); shape.y = Math.max(0, Math.min(H - s0.h, s0.y + p.y - drag.from.y)); draw(); return; }
      // Resize from a corner, the opposite corner fixed, keeping 4:5.
      const opp = [{ x: s0.x + s0.w, y: s0.y + s0.h }, { x: s0.x, y: s0.y + s0.h }, { x: s0.x, y: s0.y }, { x: s0.x + s0.w, y: s0.y }][drag.corner];
      let w = Math.max(60, Math.abs(p.x - opp.x)); let h = w / FHCrop.PHOTO;
      if (Math.abs(p.y - opp.y) > h) { h = Math.max(75, Math.abs(p.y - opp.y)); w = h * FHCrop.PHOTO; }
      let x = p.x < opp.x ? opp.x - w : opp.x, y = p.y < opp.y ? opp.y - h : opp.y;
      if (x < 0 || y < 0 || x + w > W || y + h > H) return;
      shape = { x, y, w, h }; draw();
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    const done = v => { ov.remove(); document.removeEventListener('keydown', esc); resolve(v); };
    const esc = e => { if (e.key === 'Escape') done(null); };
    document.addEventListener('keydown', esc);
    ov.querySelector('.hx-row').addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'ok') { if (kind !== 'photo' && !FHCrop.isPlausibleQuad(FHCrop.orderCorners(shape), W, H) && FHCrop.quadArea(FHCrop.orderCorners(shape)) < W * H * 0.05) return; done({ shape: kind === 'photo' ? shape : FHCrop.orderCorners(shape) }); }
      if (a === 'reset') { shape = start(); draw(); }
      if (a === 'rotate') done({ rotate: true });
      if (a === 'original') done({ original: true });
      if (a === 'cancel') done(null);
    });
    draw();
  });
}
// Run auto-crop for an upload row (f): sets f.crop, f.cropFile, thumbnails.
async function hxAutoCrop(f) {
  f.cropping = true;
  try {
    const r = await FHCrop.auto(f.file, hxCropKind(f.type), { rot: f.rot || 0 });
    f.crop = r; f.useOriginal = false; f.cropErr = '';
    f.cropFile = new File([await FHCrop.toBlob(r.canvas)], f.file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    f.thumbs = { before: hxThumb64(r.source), after: hxThumb64(r.canvas) };
  } catch (e) { f.crop = null; f.cropFile = null; f.cropErr = e.message; }
  f.cropping = false;
}
async function hxAdjustCrop(f, redraw) {
  if (!f.crop) return;
  const v = await hxCropEditor({ source: f.crop.source, kind: f.crop.kind, corners: f.crop.corners, box: f.crop.box });
  if (!v) return;
  if (v.original) { f.useOriginal = true; redraw(); return; }
  if (v.rotate) { f.rot = ((f.rot || 0) + 1) % 4; await hxAutoCrop(f); redraw(); return hxAdjustCrop(f, redraw); }
  const out = await FHCrop.apply(f.crop.source, f.crop.kind, v.shape);
  if (f.crop.kind === 'photo') f.crop.box = v.shape; else f.crop.corners = v.shape;
  f.crop.canvas = out.canvas; f.crop.note = 'Crop adjusted by hand'; f.crop.confidence = 1; f.useOriginal = false;
  f.cropFile = new File([await FHCrop.toBlob(out.canvas)], f.file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  f.thumbs.after = hxThumb64(out.canvas);
  redraw();
}
function hxUpload({ staffId = '', type = '' }) {
  const staff = (HR.roster.staff || []).slice().sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  const files = [];
  const today = hxToday();
  feModal('Add documents', 'Each picture is auto-cropped (straightened, colours as taken) and read on this device as soon as it is added: type, dates and the person fill in for you to check. The crop is kept with the original as taken, privately, opened only with the HR PIN.', `<div class="hx-up">
    <label>Employee <select id="hxUpWho"><option value="">Pick a person, or add a file to recognise them…</option>${staff.map(p => `<option value="${esc(p.id)}"${p.id === staffId ? ' selected' : ''}>${esc(FHHR.fullName(p))} (${esc(p.id)})</option>`).join('')}</select></label>
    <label class="hx-drop" id="hxDrop" tabindex="0"><input type="file" id="hxUpFile" accept="image/*,application/pdf" multiple hidden><b>Drop files here</b> or click to choose (on a phone you can take a photo)</label>
    <table class="fe-table hx-up-t" id="hxUpList"><thead><tr><th scope="col">File</th><th scope="col">Type</th><th scope="col">Issued</th><th scope="col">Expiry</th><th scope="col">Label</th><th scope="col"></th></tr></thead><tbody></tbody></table>
    <div class="hx-row"><button type="button" class="btn-yellow" id="hxUpGo" disabled>Save</button><span class="small" id="hxUpMsg"></span></div>
  </div>`);
  const list = $('#hxUpList tbody'), go = $('#hxUpGo'), msg = $('#hxUpMsg'), whoSel = $('#hxUpWho');
  const who = () => whoSel.value;
  const person = () => HR.roster.staff.find(p => p.id === who());
  // Roster changes this reading supports, for the chosen person.
  const proposals = f => {
    const r = f.read, p = person();
    if (!r || !p || f.state === 'done') return [];
    const out = [];
    const sure = r.confidence >= 0.6 && (r.checksOk !== false);
    const live = f.expiry && f.expiry > today;
    if ((f.type === 'visa' || f.type === 'eid') && live && !/^done$/i.test(p.visaStatus || '')) out.push({ key: 'visa', label: `Visa status: ${p.visaStatus || '–'} → Done`, set: { visaStatus: 'Done' }, on: sure });
    const mark = (k, last4) => {
      const had = p.docs && p.docs[k];
      if (had && had.onFile && (!last4 || had.last4 === last4)) return;
      out.push({ key: k, label: `${FHHR.DOC_LABEL[k]}: ${had && had.onFile ? '••' + had.last4 : 'missing'} → on file${last4 ? ' ••' + last4 : ''}`, set: { docs: { [k]: { onFile: true, last4: last4 || '' } } }, on: sure && !(had && had.onFile && last4 && had.last4 !== last4) });
    };
    if (f.type === 'passport') mark('passport', r.mrz && r.mrz.kind === 'passport' ? r.last4 : '');
    if (f.type === 'eid') mark('eid', r.mrz && r.mrz.kind === 'eid' ? r.last4 : '');
    if (f.type === 'labour') mark('mol', '');
    if (r.nationality && FHOcr.nationalityName(r.nationality) && !FHOcr.sameNationality(p.nationality || '', r.nationality)) {
      const name = FHOcr.nationalityName(r.nationality);
      out.push({ key: 'nat', label: `Nationality: ${p.nationality || '–'} → ${name}`, set: { nationality: name }, on: !p.nationality && sure });
    }
    return out.map(x => Object.assign(x, { on: f.picks && x.key in f.picks ? f.picks[x.key] : x.on }));
  };
  const readLine = f => {
    if (f.reading != null) return `<div class="hx-ocr"><span class="hx-ocr-bar"><i id="hxp-${f.n}" style="width:${Math.round(f.reading * 100)}%"></i></span> Reading the document on this device…</div>`;
    if (f.readErr) return `<div class="hx-ocr hx-ocr-warn">Could not read it (${esc(f.readErr)}): fill in the details.</div>`;
    const r = f.read; if (!r) return '';
    const bits = [];
    bits.push(`<b>${esc(FHHR.DOC_TYPE[r.type] ? FHHR.DOC_TYPE[r.type].label : r.type)}</b> ${Math.round(r.confidence * 100)}%`);
    if (r.name) bits.push('Name: ' + esc(r.name));
    if (r.person) { const p = HR.roster.staff.find(x => x.id === r.person.id); if (p) bits.push('Looks like <b>' + esc(FHHR.fullName(p)) + '</b>'); }
    if (r.nationality) bits.push('Nationality: ' + esc(FHOcr.nationalityName(r.nationality) || r.nationality));
    if (r.expiry) bits.push('Expiry ' + hrDate(r.expiry));
    if (r.checksOk != null) bits.push(r.checksOk ? '<span class="fe-ok">check digits ✓</span>' : '<span class="fe-bad">check digits ✗ — compare with the document</span>');
    const warn = r.person && who() && r.person.id !== who() ? `<div class="fe-bad small">The name on it looks like ${esc(FHHR.fullName(HR.roster.staff.find(x => x.id === r.person.id)))}, not the person picked above.</div>` : '';
    const low = r.confidence < 0.6 || r.checksOk === false;
    const props = proposals(f);
    return `<div class="hx-ocr${low ? ' hx-ocr-warn' : ''}">Read from the scan: ${bits.join(' · ')}${low ? ' · <b>please check</b>' : ''}${warn}
      ${props.length ? `<div class="hx-prop"><b>Also update the roster</b> ${props.map(x => `<label><input type="checkbox" data-pick="${x.key}"${x.on ? ' checked' : ''}> ${esc(x.label)}</label>`).join('')}</div>` : ''}</div>`;
  };
  const cropCell = f => {
    if (f.isPdf) return '';
    if (f.cropping) return '<div class="hx-crop-st muted small">Cropping on this device…</div>';
    if (f.cropErr) return `<div class="hx-crop-st small fe-warn">Not cropped (${esc(f.cropErr)}): kept as taken.</div>`;
    if (!f.crop) return '';
    const ok = f.crop.confidence > 0;
    return `<div class="hx-crop-row"><img class="hx-crop-th" src="${f.thumbs.before}" alt="As taken"><span aria-hidden="true">→</span><img class="hx-crop-th${f.useOriginal ? ' hx-crop-off' : ''}" src="${f.useOriginal ? f.thumbs.before : f.thumbs.after}" alt="Saved picture"></div>
      <div class="hx-crop-st small ${f.useOriginal ? 'muted' : ok ? 'fe-ok' : 'fe-warn'}">${f.useOriginal ? 'Original kept, not cropped' : (ok ? 'Auto-cropped ✓ ' : '') + esc(f.crop.note)}</div>
      <div class="hx-row hx-crop-btns"><button type="button" class="fe-btn ghost hx-mini" data-adjust="${f.n}">Adjust crop</button>${f.useOriginal ? `<button type="button" class="fe-btn ghost hx-mini" data-usecrop="${f.n}">Use the crop</button>` : `<button type="button" class="fe-btn ghost hx-mini" data-useorig="${f.n}">Use original</button>`}</div>`;
  };
  const auto = (f, k) => (f.auto && f.auto[k] && !(f.touched && f.touched[k]) ? ' hx-auto" title="Read from the scan' : '');
  const draw = () => {
    list.innerHTML = files.length ? files.map((f, i) => `<tr data-i="${i}"><td class="hr-wrap">${cropCell(f)}${esc(f.file.name)} <span class="muted small">${(f.file.size / 1024).toFixed(0)} KB</span>${f.state ? `<div class="small ${f.state === 'done' ? 'fe-ok' : f.state === 'busy' ? 'muted' : 'fe-bad'}">${esc(f.note || '')}</div>` : ''}</td>
      <td><select data-k="type" class="${auto(f, 'type')}"><option value="">Pick…</option>${FHHR.DOC_TYPES.map(t => `<option value="${t.key}"${f.type === t.key ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></td>
      <td><input type="date" data-k="issued" value="${esc(f.issued || '')}" class="${auto(f, 'issued')}"></td>
      <td><input type="date" data-k="expiry" value="${esc(f.expiry || '')}" class="${auto(f, 'expiry')}"${f.type && !FHHR.DOC_TYPE[f.type].expiry ? ' disabled title="Not needed for this type"' : ''}></td>
      <td><input type="text" data-k="label" maxlength="80" value="${esc(f.label || '')}"></td>
      <td><button type="button" class="fe-btn ghost" data-rm="${i}" aria-label="Remove ${esc(f.file.name)}">✕</button></td></tr>
      <tr class="hx-ocr-row" data-i="${i}"><td colspan="6">${readLine(f)}</td></tr>`).join('') : '<tr><td colspan="6" class="fe-empty">No files chosen yet.</td></tr>';
    go.disabled = !files.some(f => f.state !== 'done') || files.some(f => f.reading != null || f.cropping);
    go.textContent = files.some(f => f.cropping) ? 'Cropping…' : files.some(f => f.reading != null) ? 'Reading…' : 'Save';
  };
  // Read files one at a time (one OCR engine), as soon as they are added.
  let queue = Promise.resolve(), n = 0;
  const readFile = f => {
    f.reading = 0;
    queue = queue.then(async () => {
      if (!files.includes(f)) return;
      if (!f.isPdf) { draw(); await hxAutoCrop(f); if (list.isConnected) draw(); }
      try {
        const r = await FHOcr.read(f.cropFile || f.file, { staff: HR.roster.staff, asOf: today, onProgress: p => { f.reading = p; const bar = document.getElementById('hxp-' + f.n); if (bar) bar.style.width = Math.round(p * 100) + '%'; } });
        f.read = r; f.auto = {};
        const t = f.touched || {};
        if (!t.type && (r.confidence >= 0.5 || !f.type)) { f.type = r.type; f.auto.type = true; }
        if (!t.issued && r.issued) { f.issued = r.issued; f.auto.issued = true; }
        if (!t.expiry && r.expiry && FHHR.DOC_TYPE[f.type] && FHHR.DOC_TYPE[f.type].expiry) { f.expiry = r.expiry; f.auto.expiry = true; }
        if (!who() && r.person) whoSel.value = r.person.id;
        if (f.crop && hxCropKind(f.type) !== f.crop.kind) await hxAutoCrop(f); // the reader says it is a photo, or the other way round
      } catch (e) { f.readErr = e.message; }
      f.reading = null;
      if (list.isConnected) draw();
    });
  };
  const add = fl => {
    [...fl].forEach(file => { const f = { n: ++n, file, isPdf: file.type === 'application/pdf' || /\.pdf$/i.test(file.name), type: type || hxGuessType(file.name), issued: '', expiry: '', label: '', touched: type ? { type: true } : {} }; files.push(f); readFile(f); });
    type = ''; draw();
  };
  const inp = $('#hxUpFile'), drop = $('#hxDrop');
  inp.onchange = () => { add(inp.files); inp.value = ''; };
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('hx-over'); };
  drop.ondragleave = () => drop.classList.remove('hx-over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('hx-over'); add(e.dataTransfer.files); };
  whoSel.onchange = () => draw();
  list.addEventListener('input', e => {
    const tr = e.target.closest('tr[data-i]'); if (!tr) return;
    const f = files[+tr.dataset.i];
    if (e.target.dataset.pick) { f.picks = Object.assign({}, f.picks, { [e.target.dataset.pick]: e.target.checked }); return; }
    if (!e.target.dataset.k) return;
    f[e.target.dataset.k] = e.target.value; f.touched[e.target.dataset.k] = true;
    if (e.target.dataset.k === 'type' && f.crop && !f.cropping && hxCropKind(f.type) !== f.crop.kind) { hxAutoCrop(f).then(draw); draw(); return; }
    if (e.target.dataset.k === 'type' || e.target.dataset.k === 'expiry') draw();
  });
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-rm]'); if (b) { files.splice(+b.dataset.rm, 1); draw(); return; }
    const byN = el => files.find(x => String(x.n) === el.dataset.adjust || String(x.n) === el.dataset.useorig || String(x.n) === el.dataset.usecrop);
    const a = e.target.closest('[data-adjust],[data-useorig],[data-usecrop]'); if (!a) return;
    const f = byN(a); if (!f) return;
    if (a.dataset.adjust) hxAdjustCrop(f, draw);
    else { f.useOriginal = !!a.dataset.useorig; draw(); }
  });
  go.onclick = async () => {
    const sid = who();
    if (!sid) { msg.className = 'small fe-bad'; msg.textContent = 'Pick the employee first.'; return; }
    const todo = files.filter(f => f.state !== 'done');
    for (const f of todo) {
      if (!f.type) { msg.className = 'small fe-bad'; msg.textContent = `Pick a type for ${f.file.name}.`; return; }
      const err = FHHR.validateDocMeta({ type: f.type, issued: f.issued || null, expiry: f.expiry || null, label: f.label });
      if (err) { msg.className = 'small fe-bad'; msg.textContent = `${f.file.name}: ${err}`; return; }
    }
    go.disabled = true; msg.className = 'small muted'; msg.textContent = 'Saving…';
    let ok = 0, changed = 0;
    for (const f of todo) {
      const picks = proposals(f).filter(x => x.on);
      f.state = 'busy'; f.note = 'Uploading…'; draw(); go.disabled = true;
      try {
        const isPdf = f.file.type === 'application/pdf' || /\.pdf$/i.test(f.file.name);
        if (isPdf && f.file.size > HX_MAX) throw new Error(`${(f.file.size / 1048576).toFixed(1)} MB: the limit is 3 MB. Scan at a lower resolution or split it.`);
        const cropped = !isPdf && f.crop && f.cropFile && !f.useOriginal;
        const data = isPdf ? await hxRead(f.file) : cropped ? await hxBlobUrl(f.cropFile) : await hxShrink(f.file, f.type === 'photo' ? 800 : 1600);
        let original;
        if (cropped) for (const q of [0.92, 0.85, 0.75]) { original = await hxShrink(f.file, 3000, q); if (original.length * 0.75 <= 2.8 * 1048576) break; } // stay under 3 MB
        const { status, j } = await hxApi('POST', '', { docs: 'upload', staffId: sid, type: f.type, issued: f.issued || null, expiry: FHHR.DOC_TYPE[f.type].expiry ? f.expiry || null : null, label: f.label, fileName: isPdf ? f.file.name : f.file.name.replace(/\.[^.]+$/, '') + '.jpg', data, original });
        if (status !== 200) throw new Error(j.error || 'HTTP ' + status);
        if (j.replaced) HX.docs.filter(x => x.staffId === sid && x.type === 'photo').forEach(x => hxForget(x.id));
        HX.docs = HX.docs.filter(x => !(j.replaced && x.staffId === sid && x.type === 'photo')).concat(j.doc);
        f.state = 'done'; f.note = 'Saved'; ok++;
        if (picks.length) {
          const upd = Object.assign({ staffId: sid, docId: j.doc.id }, ...picks.map(x => x.set));
          if (picks.filter(x => x.set.docs).length > 1) upd.docs = Object.assign({}, ...picks.filter(x => x.set.docs).map(x => x.set.docs));
          const res = await hxApi('POST', '', { scanUpdate: upd });
          if (res.status === 200) { hxPatchPerson(res.j.person); changed += picks.length; f.note = `Saved; roster updated (${picks.map(x => x.label.split(':')[0]).join(', ')})`; }
          else f.note = 'Saved, but the roster was not updated: ' + (res.j.error || res.status);
        }
      } catch (e) { f.state = 'fail'; f.note = e.message; }
      draw();
    }
    msg.className = 'small ' + (ok === todo.length ? 'fe-ok' : 'fe-bad');
    msg.textContent = (ok === todo.length ? `${ok} saved.` : `${ok} of ${todo.length} saved; see the errors above.`) + (changed ? ` ${changed} roster change${changed === 1 ? '' : 's'} applied.` : '');
    render();
  };
  draw();
  if (staffId && type) setTimeout(() => inp.click(), 0);
}
// A person's roster entry after a confirmed scan change (server's merged copy).
function hxPatchPerson(p) {
  if (!p || !HR.roster) return;
  HR.roster = Object.assign({}, HR.roster, { staff: HR.roster.staff.map(x => (x.id === p.id ? p : x)) });
}
// "Read again" for a stored document: fills the viewer's form for review and
// offers the same roster changes.
async function hxReadAgain(d) {
  const btn = $('#hxReread'), box = $('#hxRereadOut');
  if (!btn || !box) return;
  btn.disabled = true; btn.textContent = 'Reading…';
  try {
    const u = await hxUrl(d.id);
    const blob = await (await fetch(u)).blob();
    const r = await FHOcr.read(new File([blob], d.fileName, { type: d.mime }), { staff: HR.roster.staff, asOf: hxToday(), onProgress: p => { btn.textContent = `Reading… ${Math.round(p * 100)}%`; } });
    const ed = $('#hxEdit');
    if (!ed) return;
    const fill = (k, v) => { if (v && ed[k] && ed[k].value !== v) { ed[k].value = v; ed[k].classList.add('hx-auto'); } };
    if (r.confidence >= 0.5) fill('type', r.type);
    fill('issued', r.issued);
    if (FHHR.DOC_TYPE[ed.type.value].expiry) fill('expiry', r.expiry);
    const p = HR.roster.staff.find(x => x.id === d.staffId);
    const props = [];
    const t = ed.type.value, live = ed.expiry.value && ed.expiry.value > hxToday();
    if ((t === 'visa' || t === 'eid') && live && p && !/^done$/i.test(p.visaStatus || '')) props.push({ label: `Visa status → Done`, set: { visaStatus: 'Done' } });
    const k = t === 'passport' ? 'passport' : t === 'eid' ? 'eid' : t === 'labour' ? 'mol' : null;
    const last4 = r.mrz && ((k === 'passport' && r.mrz.kind === 'passport') || (k === 'eid' && r.mrz.kind === 'eid')) ? r.last4 : '';
    if (k && p && !(p.docs[k] && p.docs[k].onFile && (!last4 || p.docs[k].last4 === last4))) props.push({ label: `${FHHR.DOC_LABEL[k]} → on file${last4 ? ' ••' + last4 : ''}`, set: { docs: { [k]: { onFile: true, last4 } } } });
    if (r.nationality && p && FHOcr.nationalityName(r.nationality) && !FHOcr.sameNationality(p.nationality || '', r.nationality)) props.push({ label: `Nationality → ${FHOcr.nationalityName(r.nationality)}`, set: { nationality: FHOcr.nationalityName(r.nationality) }, off: !!p.nationality });
    box.innerHTML = `<div class="hx-ocr${r.confidence < 0.6 || r.checksOk === false ? ' hx-ocr-warn' : ''}">Read: <b>${esc(FHHR.DOC_TYPE[r.type].label)}</b> ${Math.round(r.confidence * 100)}%${r.expiry ? ' · expiry ' + hrDate(r.expiry) : ''}${r.checksOk != null ? (r.checksOk ? ' · <span class="fe-ok">check digits ✓</span>' : ' · <span class="fe-bad">check digits ✗</span>') : ''}${r.person && r.person.id !== d.staffId ? ' · <span class="fe-bad">the name looks like someone else</span>' : ''}. Changed fields are tinted: press Save to keep them.
      ${props.length ? `<div class="hx-prop"><b>Roster</b> ${props.map((x, i) => `<label><input type="checkbox" data-rp="${i}"${x.off ? '' : ' checked'}> ${esc(x.label)}</label>`).join('')}<button type="button" class="fe-btn ghost hx-mini" id="hxApplyRoster">Apply to roster</button></div>` : ''}</div>`;
    const ap = $('#hxApplyRoster');
    if (ap) ap.onclick = async () => {
      const picks = props.filter((x, i) => box.querySelector(`[data-rp="${i}"]`).checked);
      if (!picks.length) return;
      ap.disabled = true; ap.textContent = 'Applying…';
      const upd = Object.assign({ staffId: d.staffId, docId: d.id }, ...picks.map(x => x.set));
      const docs = picks.filter(x => x.set.docs); if (docs.length > 1) upd.docs = Object.assign({}, ...docs.map(x => x.set.docs));
      const res = await hxApi('POST', '', { scanUpdate: upd });
      if (res.status === 200) { hxPatchPerson(res.j.person); ap.textContent = 'Applied ✓'; render(); } else { ap.disabled = false; ap.textContent = 'Failed: ' + (res.j.error || res.status); }
    };
  } catch (e) { box.innerHTML = `<div class="hx-ocr hx-ocr-warn">Could not read it: ${esc(e.message)}</div>`; }
  if (btn.isConnected) { btn.disabled = false; btn.textContent = 'Read again'; }
}
// The HR PIN panel, shared by #hr and #hrdeck (one PIN per browser tab).
function hrLockInto(lock) {
  if (hrAllowed() && HR.state === 'locked' && !HR.loading && !HR.error) { hrLoad(); }
  lock.hidden = false;
  lock.innerHTML = HR.state === 'unset'
    ? `<h3>HR</h3><p>The HR PIN is not set on the server yet. In Vercel → Project → Settings → Environment Variables, add <b>HR_PIN</b> (at least 6 characters) and redeploy.</p>`
    : `<h3>HR · staff and payroll</h3><p class="muted small">Staff names and salaries. Enter the HR PIN to open. It is asked again after every refresh.</p>
      <form class="hr-pin"><input type="password" inputmode="numeric" autocomplete="off" placeholder="HR PIN" aria-label="HR PIN" required minlength="6"><button type="submit" class="btn-yellow">Open</button></form>
      ${HR.error ? `<p class="fe-bad small">${esc(HR.error)}</p>` : ''}`;
  const f = lock.querySelector('.hr-pin');
  if (f) f.onsubmit = e => { e.preventDefault(); hrSetPin(f.querySelector('input').value.trim()); HR.error = ''; lock.querySelector('button').disabled = true; hrLoad(); };
}
function renderHr() {
  const lock = $('#hr-lock'), body = $('#hr-body');
  if (!lock || !body) return;
  if (HR.state !== 'open') {
    body.hidden = true;
    hrLockInto(lock);
    return;
  }
  lock.hidden = true; body.hidden = false;
  const r = hrScoped();
  const bar = $('#hr-bar');
  if (!r || !r.staff) {
    bar.innerHTML = hrBarHtml(null);
    hrWireBar();
    $('#kpi-hr').innerHTML = '';
    ['hr-checks', 'hr-roster', 'hr-pay', 'hr-sal'].forEach(id => { const t = $('#' + id); if (t) t.innerHTML = `<tbody><tr><td class="fe-empty">No salary sheet uploaded yet. Use “Upload salary sheet” above.</td></tr></tbody>`; });
    ['c-hr-pay', 'c-hr-role', 'c-hr-team'].forEach(id => mk(id, { __empty: true, __emptyText: 'Upload the salary sheet to see this.' }));
    return;
  }
  const months = r.months || [];
  if (!HR.month || !months.includes(HR.month)) HR.month = months[months.length - 1];
  const m = HR.month;
  // A role or team picked on a chart narrows everything but the two charts.
  if (HR.sel && !r.staff.some(hrSelOk)) HR.sel = null;
  const rAll = r;
  const rs = HR.sel ? Object.assign({}, r, { staff: r.staff.filter(hrSelOk), unmatched: [], sheetTotals: null }) : r;
  bar.innerHTML = hrBarHtml(r);
  hrWireBar();
  const today = dkey(Date.now());
  const s = FHHR.summary(rs, m, { asOf: today });
  const net = hrNetByMonth();
  const totals = FHHR.monthlyTotals(rs);
  const payPct = net[m] && !HR.sel ? totals[m] / net[m] : null;
  const dctx = { m, months, staff: rs.staff, active: rs.staff.filter(p => FHHR.activeIn(p, m)), today, totals, net };
  renderHrSalary(rs);
  const dr = k => hrDrill(k, dctx);
  const asOfTxt = hrDate(s.asOf);
  kpis('kpi-hr', [
    ['Headcount', cnt(s.headcount), false, dr('headcount'), false, `Staff who had joined by the end of ${FHHR.monthLabel(m)}${(S.f.location || 'All') !== 'All' ? ' in the selected branch' : ''}.`, 'drill'],
    ['New Joiners', cnt(s.joiners), false, dr('joiners'), false, s.joinerNames.length ? 'Joined this month: ' + s.joinerNames.join(', ') : 'Nobody joined this month.', 'drill'],
    ['Avg Tenure', s.avgTenureMonths.toFixed(1) + ' mo', false, dr('tenure'), false, `Average service as of ${asOfTxt}.`, 'drill'],
    ['Paid in Month', money(s.paid), false, dr('paid'), false, `Salaries paid for ${FHHR.monthLabel(m)} as recorded on the sheet (joiners pro-rata). The finance pages use this as payroll for the month.`, 'drill'],
    ['Monthly Package', money(s.package), false, dr('package'), false, 'Sum of full monthly packages (basic + housing + travel + other) of staff on board.', 'drill'],
    ['Payroll % of Net Sales', payPct != null ? pc(payPct, 1) : '–', false, HR.sel ? null : dr('pct'), false, HR.sel ? 'Not split by role or team: clear the selection to see it.' : payPct != null ? `${money(totals[m])} paid ÷ ${money(net[m])} Net Sales in ${FHHR.monthLabel(m)}${(S.f.location || 'All') !== 'All' ? ' (branch staff and branch sales only; central kitchen and head office are left out)' : ''}.` : 'No full month of sales for this month (order history starts 17 Aug 2026).', HR.sel ? undefined : 'drill'],
    ['Avg Package', money(s.avgPackage), false, dr('package'), false, `Basic is ${s.basicShare != null ? pc(s.basicShare, 1) : '–'} of packages; basic drives gratuity and leave pay.`, 'drill'],
    ['Missing IBAN (WPS)', cnt(s.noIban), false, dr('iban'), false, 'Staff with no bank IBAN on the sheet: their salary cannot be paid through WPS.', 'drill'],
    ['Visa Pending', cnt(s.visaPending), false, dr('visa'), false, 'Visa status other than "Done".', 'drill'],
    ['Missing Emirates ID', cnt(s.noEid), false, dr('eid'), false, 'No Emirates ID number on the sheet.', 'drill'],
    ['Missing MOL', cnt(s.noMol), false, dr('mol'), false, 'No MOL (work permit) number on the sheet.', 'drill'],
    ['Gratuity Accrued', money(s.gratuity), false, dr('gratuity'), false, `Estimate as of ${asOfTxt}: basic ÷ 30 × 21 days × years of service, for each person (UAE rule for the first 5 years). Payable after one year of service; shown as the provision building up.`, 'drill'],
    ['Leave Accrued', money(s.leaveValue), false, dr('leave'), false, `Estimate as of ${asOfTxt}: 30 days a year of service, paid on basic + housing ÷ 30, assuming no leave taken yet.`, 'drill'],
    ['In Probation', cnt(s.inProbation), false, dr('probation'), false, `Staff within 6 months of joining as of ${asOfTxt}; ${s.probationSoon} end${s.probationSoon === 1 ? 's' : ''} within 30 days.`, 'drill']
  ]);

  // Paid vs package by month, with payroll % of Net Sales.
  const pkgBy = months.map(mm => rs.staff.filter(p => FHHR.activeIn(p, mm)).reduce((a, p) => a + p.total, 0));
  mk('c-hr-pay', {
    type: 'bar',
    data: { labels: months.map(FHHR.monthLabel), datasets: [
      { type: 'bar', label: 'Paid', data: months.map(mm => totals[mm]), backgroundColor: months.map(mm => (mm === m ? K : Y)), order: 2, datalabels: lbl(money, { align: 'end', anchor: 'end' }) },
      { type: 'line', label: 'Full package', data: pkgBy, borderColor: GREY, backgroundColor: GREY, borderDash: [5, 4], pointRadius: 3, order: 1, datalabels: { display: false } },
      { type: 'line', label: 'Payroll % of Net Sales', hidden: !!HR.sel, data: months.map(mm => (net[mm] && !HR.sel ? totals[mm] / net[mm] * 100 : null)), borderColor: BLUE, backgroundColor: BLUE, pointRadius: 3, yAxisID: 'y1', order: 0, datalabels: { display: true, color: BLUE, align: 'top', font: { size: 12, weight: 700 }, formatter: v => (v == null ? '' : v.toFixed(1) + '%') } }
    ] },
    options: baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => (c.dataset.yAxisID === 'y1' ? `${c.dataset.label}: ${c.raw == null ? '–' : c.raw.toFixed(1) + '%'}` : `${c.dataset.label}: ${feAmt(c.raw)}`) } }) },
      scales: { x: { ...gridless }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } }, y1: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { callback: v => v + '%', maxTicksLimit: 5 } } },
      onClick: (e, els) => { const el = els && els[0]; if (el) setTimeout(() => { HR.month = months[el.index]; render(); }, 0); }
    })
  });
  const active = rAll.staff.filter(p => FHHR.activeIn(p, m));
  const byRole = {}, byTeam = {};
  active.forEach(p => { byRole[p.role || '(no role)'] = (byRole[p.role || '(no role)'] || 0) + 1; byTeam[hrLocName(p)] = (byTeam[hrLocName(p)] || 0) + 1; });
  const roleRows = Object.entries(byRole).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  const teamRows = Object.entries(byTeam).map(([k, v]) => ({ k, v })).sort((a, b) => b.v - a.v);
  hbar('c-hr-role', roleRows, { fmt: v => String(v), name: 'Staff' });
  donut('c-hr-team', teamRows, { fmt: v => String(v) });
  hrChartClick('c-hr-role', 'role', roleRows);
  hrChartClick('c-hr-team', 'location', teamRows, ['#FCD258', '#3a3a3a', '#1e88e5', '#ff7043', '#8e24aa', '#ec407a', '#26a69a', '#7cb342', '#795548', '#9e9e9e']);

  // Checks.
  const ch = FHHR.checks(rs, { asOf: today, docs: HX.docs, absence: HA.doc, absenceMonths: haMarkedMonths() });
  const sev = { error: ['fe-bad', 'Fix'], warn: ['fe-warn', 'Follow up'], info: ['muted', 'Note'] };
  $('#hr-checks').innerHTML = `<thead><tr><th scope="col">Priority</th><th scope="col">Area</th><th scope="col">Employee</th><th scope="col">Issue</th><th scope="col">Action</th></tr></thead><tbody>${
    ch.length ? ch.map(c => `<tr${c.id ? ` class="fe-click" data-key="${esc(c.id)}" title="Open ${esc(c.who)}"` : ''}><td><span class="hr-sev hr-sev-${c.severity}">${sev[c.severity][1]}</span></td><td>${esc(c.area)}</td><td>${esc(c.who || '–')}${c.id ? ` <span class="muted small">${esc(c.id)}</span>` : ''}</td><td class="hr-wrap">${esc(c.issue)}</td><td class="hr-wrap muted">${esc(c.action)}${c.teamName ? ` <button type="button" class="fe-btn ghost hr-rm" data-name="${esc(c.teamName)}" title="Take ${esc(c.teamName)} off this list; stays off when the sheet is uploaded again">Remove</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="5" class="fe-empty">Nothing to fix.</td></tr>'}</tbody>`;
  $('#hr-checks-count').textContent = `${ch.filter(c => c.severity === 'error').length} to fix · ${ch.filter(c => c.severity === 'warn').length} to follow up · ${ch.filter(c => c.severity === 'info').length} notes`;

  // Roster.
  const staff = rs.staff.slice().sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const rosterRow = p => { const sd = FHHR.serviceDays(p, today), pe = FHHR.probationEnd(p); return `<tr data-key="${esc(p.id)}" class="fe-click${FHHR.activeIn(p, m) ? '' : ' fe-it-out'}" title="${FHHR.activeIn(p, m) ? 'Open ' + esc(FHHR.fullName(p)) : 'Joined after this month'}"><td>${esc(p.id)}</td><td class="hx-namecell">${hxAvatar(p, hxBest(p.id, 'photo'), 'hx-av-xs')}${esc(FHHR.fullName(p))}</td><td>${hrPickHtml(p, 'role')}</td><td><select class="hr-locsel" data-loc="${esc(p.id)}" aria-label="Location of ${esc(FHHR.fullName(p))}" title="${p.locationSet ? 'Picked on the dashboard' : p.location ? 'From the team sheet' : 'Not set: shows only under Branch All'}">${hrLocOptions(p.location)}</select></td><td>${hrPickHtml(p, 'station')}</td><td>${hrDate(p.joiningDate)}</td><td class="num">${sd ? (sd / 30.4375).toFixed(1) + ' mo' : '–'}</td><td>${esc(p.nationality)}</td><td class="num">${feAmt(p.basic)}</td><td class="num">${feAmt(p.housing)}</td><td class="num">${feAmt(p.travel)}</td><td class="num">${feAmt(p.other)}</td><td class="num"><b>${feAmt(p.total)}</b></td><td>${/^done$/i.test(p.visaStatus) ? '<span class="fe-ok">Done</span>' : `<span class="fe-warn">${esc(p.visaStatus || '–')}</span>`}</td><td>${hrDoc(p.docs.iban)}</td><td>${hrDoc(p.docs.eid)}</td><td>${hrDoc(p.docs.mol)}</td><td>${hrDoc(p.docs.passport)}</td><td${pe && pe > today ? '' : ' class="muted"'}>${pe ? hrDate(pe) + (pe <= today ? ' (passed)' : '') : '–'}</td><td class="num">${feAmt(FHHR.gratuity(p, today))}</td></tr>`; };
  const grpHead = g => { const act = g.items.filter(p => FHHR.activeIn(p, m)); const paid = act.reduce((a, p) => a + (+p.paid[m] || 0), 0); return `<tr class="hr-grp${g.loc ? '' : ' hr-grp-none'}"><td colspan="20"><b>${esc(g.label)}</b> <span class="muted small">${act.length} staff in ${FHHR.monthLabel(m)} · package AED ${feAmt(act.reduce((a, p) => a + p.total, 0))} a month · paid AED ${feAmt(paid)}${g.loc ? '' : ' · shows only under Branch: All'}</span>${g.loc ? '' : ' <button type="button" class="fe-link" data-assign="1">Assign</button>'}</td></tr>`; };
  $('#hr-roster').innerHTML = `<thead><tr><th scope="col">ID</th><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Location</th><th scope="col">Station</th><th scope="col">Joined</th><th scope="col" class="num">Service</th><th scope="col">Nationality</th><th scope="col" class="num">Basic</th><th scope="col" class="num">Housing</th><th scope="col" class="num">Travel</th><th scope="col" class="num">Other</th><th scope="col" class="num">Package</th><th scope="col">Visa</th><th scope="col">IBAN</th><th scope="col">Emirates ID</th><th scope="col">MOL</th><th scope="col">Passport</th><th scope="col">Probation ends</th><th scope="col" class="num">Gratuity est.</th></tr></thead><tbody>${
    hrByLocation(staff).map(g => grpHead(g) + g.items.map(rosterRow).join('')).join('')
  }<tr class="fe-total"><td></td><td>Total (${staff.length})</td><td colspan="6"></td><td class="num">${feAmt(sum(staff, p => p.basic))}</td><td class="num">${feAmt(sum(staff, p => p.housing))}</td><td class="num">${feAmt(sum(staff, p => p.travel))}</td><td class="num">${feAmt(sum(staff, p => p.other))}</td><td class="num">${feAmt(sum(staff, p => p.total))}</td><td colspan="6"></td><td class="num">${feAmt(sum(staff, p => FHHR.gratuity(p, today)))}</td></tr></tbody>`;

  // Pay by month against what was expected.
  $('#hr-pay').innerHTML = `<thead><tr><th scope="col">ID</th><th scope="col">Name</th><th scope="col">Joined</th><th scope="col" class="num">Package</th>${months.map(mm => `<th scope="col" class="num${mm === m ? ' fe-sorted' : ''}">${FHHR.monthLabel(mm)}</th>`).join('')}<th scope="col" class="num">Total paid</th></tr></thead><tbody>${
    hrByLocation(staff).map(g => `<tr class="hr-grp${g.loc ? '' : ' hr-grp-none'}"><td colspan="${months.length + 5}"><b>${esc(g.label)}</b> <span class="muted small">${g.items.length} staff · paid AED ${feAmt(g.items.reduce((a, p) => a + months.reduce((b, mm) => b + (+p.paid[mm] || 0), 0), 0))} over ${months.length} month${months.length === 1 ? '' : 's'}</span></td></tr>` + g.items.map(p => `<tr class="fe-click" data-key="${esc(p.id)}"><td>${esc(p.id)}</td><td>${esc(FHHR.fullName(p))}</td><td>${hrDate(p.joiningDate)}</td><td class="num">${feAmt(p.total)}</td>${months.map(mm => {
      const v = p.paid[mm], e = FHHR.expectedPay(p, mm);
      const ok = e.kind === 'before' ? !(v > 0) : v != null && e.amounts.some(a => Math.abs(a - v) <= 1);
      const tip = e.kind === 'before' ? 'Before joining: nothing expected' : e.kind === 'joiner' ? `Joining month, pro-rata: ${e.amounts.map(feAmt).join(' or ')}` : `Full month: ${feAmt(e.amounts[0])}`;
      const txt = v == null ? (e.kind === 'before' ? '<span class="muted">–</span>' : 'not recorded') : feAmt(v);
      const ed = p.edited && p.edited.paid[mm];
      const etip = ed ? ` · Edited on the dashboard (sheet: ${p.sheet.paid[mm] == null ? 'not recorded' : feAmt(p.sheet.paid[mm])})` : '';
      return `<td class="num hr-paycell${ok ? '' : ' hr-bad'}${e.kind === 'joiner' && ok ? ' hr-joiner' : ''}${ed ? ' hr-edited' : ''}" data-pay="${esc(p.id)}|${mm}" title="${esc(tip + etip)} · Click to edit">${txt}</td>`;
    }).join('')}<td class="num"><b>${feAmt(months.reduce((a, mm) => a + (+p.paid[mm] || 0), 0))}</b></td></tr>`).join('')).join('')
  }<tr class="fe-total"><td></td><td>Total</td><td></td><td class="num">${feAmt(sum(staff, p => p.total))}</td>${months.map(mm => `<td class="num">${feAmt(totals[mm])}</td>`).join('')}<td class="num">${feAmt(months.reduce((a, mm) => a + totals[mm], 0))}</td></tr></tbody>`;
  ['hr-checks', 'hr-roster', 'hr-pay'].forEach(hrWireRows);
  hxWireThumbs($('#hr-roster'));
  hrWirePicks($('#hr-roster'));
  $$('#hr-roster select.hr-locsel').forEach(sel => {
    sel.onclick = e => e.stopPropagation();
    sel.onchange = async () => { sel.disabled = true; try { await hrSetLocation([sel.dataset.loc], sel.value); render(); } catch (err) { sel.disabled = false; sel.title = err.message; sel.classList.add('fe-bad'); } };
  });
}
const hrScrollChecks = () => { const el = $('#hr-checks-panel'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
function hrBarHtml(r) {
  const full = HR.roster;
  const months = (full && full.months) || [];
  return `<label class="hr-month">Month <select id="hrMonth">${months.map(mm => `<option value="${mm}"${mm === HR.month ? ' selected' : ''}>${FHHR.monthLabel(mm)}</option>`).join('')}</select></label>
    <label class="btn-yellow hr-up">Upload salary sheet<input type="file" id="hrFile" accept=".xlsx,.xls" hidden></label>
    <span class="muted small">${full && full.uploadedAt ? `From ${esc(full.fileName || 'the salary sheet')}, uploaded ${new Date(full.uploadedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. ${cnt(full.staff.length)} staff, ${months.length} month${months.length === 1 ? '' : 's'}.` : 'No sheet uploaded yet.'} Bank, passport, Emirates ID, MOL and mobile numbers are never stored: only whether each is on file.</span>
    ${full && (full.removedUnmatched || []).length ? `<span class="muted small">${full.removedUnmatched.length} team-sheet name${full.removedUnmatched.length === 1 ? '' : 's'} removed (${esc(full.removedUnmatched.map(u => u.name).join(', '))}) · <button type="button" class="fe-link" id="hrRestore">Restore</button></span>` : ''}
    ${HR.sel ? `<span class="hr-chip">${HR.sel.kind === 'role' ? 'Role' : 'Location'}: <b>${esc(HR.sel.value)}</b> <button type="button" id="hrSelClear" aria-label="Clear selection" title="Show everyone">✕</button></span>` : '<span class="muted small hr-hint">Click a tile, a role bar or location slice, or a person for details.</span>'}
    ${full && full.staff.some(p => !p.location) ? `<button type="button" class="fe-btn hr-locbtn" id="hrLocMissing" title="Staff with no location show only under Branch: All">${full.staff.filter(p => !p.location).length} with no location · Assign</button>` : full ? '<button type="button" class="fe-btn ghost" id="hrLocEdit">Locations</button>' : ''}
    <button type="button" class="fe-btn ghost hr-lockbtn" id="hrLockBtn">Lock</button>`;
}
function hrWireBar() {
  const sel = $('#hrMonth');
  if (sel) sel.onchange = () => { HR.month = sel.value; render(); };
  const rst = $('#hrRestore');
  if (rst) rst.onclick = () => hrMoveUnmatched('restoreUnmatched', HR.roster.removedUnmatched.map(u => u.name), rst);
  const clr = $('#hrSelClear');
  if (clr) clr.onclick = () => { HR.sel = null; render(); };
  const lm = $('#hrLocMissing'); if (lm) lm.onclick = () => hrAssignLocations(true);
  const le = $('#hrLocEdit'); if (le) le.onclick = () => hrAssignLocations(false);
  const lockBtn = $('#hrLockBtn');
  if (lockBtn) lockBtn.onclick = () => { HX.docs = null; [...HX.urls.keys()].forEach(hxForget); destroyAllCharts(); pinLock(); };
  const f = $('#hrFile');
  if (f) f.onchange = async () => {
    const file = f.files && f.files[0];
    f.value = '';
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
      const parsed = FHHR.parseWorkbook(sheets, { fileName: file.name });
      if (parsed.error) { feModal('Salary sheet', '', `<p class="fe-bad">${esc(parsed.error)}</p>`); return; }
      hrPreview(FHHR.cleanRoster(parsed), parsed.warnings || []);
    } catch (e) { feModal('Salary sheet', '', `<p class="fe-bad">Could not read the file: ${esc(e.message)}</p>`); }
  };
}
// What the upload will store, before saving.
function hrPreview(doc, warnings) {
  const t = FHHR.monthlyTotals(doc);
  const pk = doc.staff.reduce((a, p) => a + p.total, 0);
  const st = doc.sheetTotals;
  const rows = doc.months.map(mm => `<tr><td>${FHHR.monthLabel(mm)}</td><td class="num">${feAmt(t[mm])}</td><td class="num">${st && st.paid[mm] != null ? feAmt(st.paid[mm]) : '–'}</td><td>${st && st.paid[mm] != null ? (Math.abs(st.paid[mm] - t[mm]) <= 1 ? '<span class="fe-ok">matches</span>' : '<span class="fe-bad">differs</span>') : ''}</td></tr>`).join('');
  const prev = HR.roster;
  feModal('Upload salary sheet', doc.fileName, `<div class="hr-prev">
    <p><b>${doc.staff.length}</b> staff · package ${feAmt(pk)}${st && st.package != null ? ` (sheet total ${feAmt(st.package)} ${Math.abs(st.package - pk) <= 1 ? '<span class="fe-ok">matches</span>' : '<span class="fe-bad">differs</span>'})` : ''} · ${doc.unmatched.length} name${doc.unmatched.length === 1 ? '' : 's'} on the team sheet not on payroll.</p>
    <table class="fe-table"><thead><tr><th scope="col">Month</th><th scope="col" class="num">Rows add up to</th><th scope="col" class="num">Sheet total</th><th scope="col"></th></tr></thead><tbody>${rows}</tbody></table>
    <p class="small"><b>Stored:</b> employee ID, name, role, team and station, joining date, nationality, salary breakdown, visa status and pay by month.<br><b>Not stored:</b> bank IBAN, passport, Emirates ID, MOL and mobile numbers. Only whether each is on file and its last 4 characters are kept.</p>
    <p class="small muted">Monthly pay totals (no names) become the payroll on Accounts & Sales, EBITDA and Accounting for ${doc.months.map(FHHR.monthLabel).join(', ')}.${prev && prev.staff ? ' This replaces the sheet uploaded before.' : ''}</p>
    ${warnings.length ? `<p class="fe-warn small">${warnings.map(esc).join('<br>')}</p>` : ''}
    <div class="fe-form-foot"><span class="fe-msg" id="hrUpMsg" role="status"></span><button type="button" class="btn-yellow" id="hrUpSave">Save for HR</button></div></div>`);
  $('#hrUpSave').onclick = async () => {
    const b = $('#hrUpSave'), msg = $('#hrUpMsg');
    b.disabled = true; msg.textContent = 'Saving…';
    const { status, j } = await hrFetch('POST', { roster: doc }).catch(e => ({ status: 0, j: { error: e.message } }));
    if (status !== 200) { msg.textContent = j.error || 'Could not save (HTTP ' + status + ')'; msg.className = 'fe-msg fe-bad'; b.disabled = false; if (status === 401) { HR.state = 'locked'; hrSetPin(''); } return; }
    msg.textContent = 'Saved.'; msg.className = 'fe-msg fe-ok';
    HR.month = null;
    // The finance pages pick up the new monthly payroll.
    if (typeof feSettingsReq !== 'undefined') { feSettingsReq = null; feLoadSettings(); }
    await hrLoad();
    setTimeout(() => { $('#kpiModal').hidden = true; }, 600);
  };
}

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
  const r = await fetch('/api/attendance', { method, cache: 'no-store', keepalive: !!body, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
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
