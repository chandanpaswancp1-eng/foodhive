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
