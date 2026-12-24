/* FoodHive HR Review deck (FHHRDeck), shared by the dashboard's Reports page
   (#hrdeck, HTML slides and the in-browser PowerPoint download) and
   scripts/hr-deck.js (PowerPoint from a salary sheet on disk).
     context(roster, { month, team, netByMonth, firstSalesDay }) -> every figure and list the slides use
     pptx(pptx, ctx)                                             -> adds the 11 slides to a PptxGenJS deck
   Rules come from FHHR (public/hr.js). The roster holds no identity numbers. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./hr.js'));
  else root.FHHRDeck = factory(root.FHHR);
})(typeof self !== 'undefined' ? self : this, function (HR) {
  'use strict';
  const SLIDES = 11;
  const fmt = n => (n == null || !isFinite(n) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const fmt0 = n => (n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'));
  const k1 = n => (Math.abs(n) >= 1000 ? (n / 1000).toFixed(1) + 'K' : fmt0(n));
  const pct = (n, d = 1) => (n == null || !isFinite(n) ? '–' : (n * 100).toFixed(d) + '%');
  const dt = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');
  const isDone = v => /^done$/i.test(v || '');
  const inTeam = (team, t) => !team || team === 'All' || (Array.isArray(team) ? !team.length || team.includes(t) : team === t);
  const countBy = (list, key) => { const o = {}; list.forEach(p => { const k = key(p); o[k] = (o[k] || 0) + 1; }); return Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };

  // Everything the slides show, for one month and team selection.
  function context(roster, { month, team = 'All', netByMonth = {}, firstSalesDay = null, docs: scans = null, now = Date.now() } = {}) {
    const all = !team || team === 'All' || (Array.isArray(team) && !team.length);
    const r = Object.assign({}, roster, {
      // Branch = where people work (location picked on the dashboard, else the team sheet's kitchen).
      staff: (roster.staff || []).filter(p => inTeam(team, p.location != null ? p.location : HR.teamLocation(p.team))),
      unmatched: (roster.unmatched || []).filter(u => inTeam(team, HR.teamLocation(u.team))),
      sheetTotals: all ? roster.sheetTotals : null
    });
    const months = r.months || [];
    const M = months.includes(month) ? month : months[months.length - 1];
    // The month in progress is measured as of today (as the HR page is), not its last day.
    const todayKey = new Date(now + 4 * 3600e3).toISOString().slice(0, 10);
    const asOf = HR.monthEnd(M) < todayKey ? HR.monthEnd(M) : todayKey;
    const s = HR.summary(r, M, { asOf });
    const totals = HR.monthlyTotals(r);
    const checks = HR.checks(r, { asOf, docs: scans });
    const active = r.staff.filter(p => HR.activeIn(p, M));
    // A month the order history only partly covers gets no payroll %.
    // The month in progress (Dubai) has only part of its sales, so no payroll % either.
    const partialMonth = firstSalesDay && firstSalesDay.slice(8) > '02' ? firstSalesDay.slice(0, 7) : null;
    const nowMonth = new Date(now + 4 * 3600e3).toISOString().slice(0, 7);
    const payPct = {};
    months.forEach(m => { payPct[m] = netByMonth[m] && m !== partialMonth && m < nowMonth ? totals[m] / netByMonth[m] : null; });
    const comp = ['basic', 'housing', 'travel', 'other'].map(c => active.reduce((a, p) => a + p[c], 0));
    const bands = [[0, 2500], [2500, 3500], [3500, 5000], [5000, Infinity]].map(([a, b]) => {
      const ps = active.filter(p => p.total >= a && p.total < b);
      return { label: b === Infinity ? `${fmt0(a)}+` : `${fmt0(a)} – ${fmt0(b - 1)}`, n: ps.length, total: ps.reduce((x, p) => x + p.total, 0) };
    });
    const odd = active.filter(p => p.total && Object.keys(HR.SPLIT).some(k => Math.abs(p[k] - p.total * HR.SPLIT[k]) > 1));
    const months3 = months.map(m => ({ m, label: HR.monthLabel(m), staff: r.staff.filter(p => HR.activeIn(p, m)).length, paid: totals[m], pkg: r.staff.filter(p => HR.activeIn(p, m)).reduce((a, p) => a + p.total, 0), net: netByMonth[m] || null, pct: payPct[m], partial: m === partialMonth }));
    const prev = months[months.indexOf(M) - 1];
    const growth = prev && totals[prev] ? totals[M] / totals[prev] - 1 : null;
    const joiners = r.staff.slice().sort((a, b) => (a.joiningDate || '').localeCompare(b.joiningDate || '')).filter(p => {
      const jm = (p.joiningDate || '').slice(0, 7);
      return months.includes(jm) && jm <= M && p.joiningDate.slice(8) !== '01';
    }).map(p => {
      const jm = p.joiningDate.slice(0, 7), e = HR.expectedPay(p, jm), paid = p.paid[jm];
      return { p, name: HR.fullName(p), month: jm, expected: e.amounts, paid, ok: paid != null && e.amounts.some(a => Math.abs(a - paid) <= 1) };
    });
    const flagged = r.staff.filter(p => !p.docs.iban.onFile || !p.docs.eid.onFile || !p.docs.mol.onFile || !p.docs.passport.onFile || (p.visaStatus && !isDone(p.visaStatus)));
    const liab = active.slice().sort((a, b) => (HR.probationEnd(a) || '').localeCompare(HR.probationEnd(b) || '')).map(p => ({ p, name: HR.fullName(p), probationEnd: HR.probationEnd(p), gratuity: HR.gratuity(p, asOf), leave: HR.leaveValue(p, asOf) }));
    const issues = checks.filter(c => ['Pay', 'Sheet', 'Salary'].includes(c.area) && c.severity !== 'info');
    const noTeam = r.staff.filter(p => !p.team);
    const pk = r.staff.reduce((a, p) => a + p.total, 0);
    const totalRowOff = !!(r.sheetTotals && r.sheetTotals.package != null && Math.abs(r.sheetTotals.package - pk) > 1);
    // Actions with owners, from the checks.
    const name = c => c.who || 'Sheet';
    const group = f => checks.filter(f);
    const actions = [];
    const pay = group(c => c.area === 'Pay' && c.severity === 'error');
    if (pay.length) actions.push({ area: 'Payroll', action: `Resolve ${pay.length} pay error${pay.length === 1 ? '' : 's'}: ${pay.map(name).join(', ')}`, owner: 'HR + Accounts', by: 'Before next payroll', sev: 'error' });
    const wps = group(c => c.area === 'WPS');
    if (wps.length) actions.push({ area: 'WPS', action: `Collect IBANs: ${wps.map(name).join(', ')}`, owner: 'HR', by: 'This week', sev: 'error' });
    const renew = group(c => c.area === 'Expiry');
    if (renew.length) actions.push({ area: 'Renewals', action: `Renew expired or expiring documents: ${[...new Set(renew.map(name))].join(', ')}`, owner: 'PRO / HR', by: renew.some(c => c.severity === 'error') ? 'Now' : 'Within 30 days', sev: renew.some(c => c.severity === 'error') ? 'error' : 'warn' });
    const docs = group(c => c.area === 'Documents' || c.area === 'Visa');
    if (docs.length) actions.push({ area: 'Visa & permits', action: `Complete EID / MOL / visa: ${[...new Set(docs.map(name))].join(', ')}`, owner: 'PRO / HR', by: '2 weeks', sev: 'warn' });
    const over = group(c => c.area === 'Pay' && c.severity === 'warn');
    if (over.length) actions.push({ area: 'Pay records', action: `Record reasons for extra pay: ${over.map(name).join(', ')}`, owner: 'HR', by: 'This week', sev: 'warn' });
    const teams = group(c => c.area === 'Teams');
    if (teams.length) actions.push({ area: 'Rota', action: `Match the team sheet to payroll (${teams.length} name${teams.length === 1 ? '' : 's'})`, owner: 'Kitchen managers', by: '2 weeks', sev: 'warn' });
    const prob = group(c => c.area === 'Probation');
    if (prob.length) actions.push({ area: 'Probation', action: `Reviews due: ${prob.map(name).join(', ')}`, owner: 'Line managers', by: 'Before end date', sev: 'info' });
    actions.push({ area: 'Provision', action: `Book gratuity (${fmt0(s.gratuity)}) and leave (${fmt0(s.leaveValue)}) provisions in Zoho`, owner: 'Accounts', by: 'Month end', sev: 'info' });
    actions.push({ area: 'Dashboard', action: 'Upload each month\'s salary sheet on the HR page so payroll on the finance pages is actual pay', owner: 'HR', by: 'Monthly', sev: 'info' });
    return {
      r, all, team, months, M, mLabel: HR.monthLabel(M), asOf, s, totals, checks, active, payPct, partialMonth, firstSalesDay, net: netByMonth,
      errs: checks.filter(c => c.severity === 'error').length, warns: checks.filter(c => c.severity === 'warn').length,
      roles: countBy(active, p => p.role || '(no role)'), teams: countBy(active, p => (p.location != null ? p.location : HR.teamLocation(p.team)) || 'No location'), nats: countBy(active, p => p.nationality || '–'),
      kitchenShare: active.length ? active.filter(p => /chef|baker|helper|kitchen/i.test(p.role)).length / active.length : null,
      comp, bands, odd, months3, growth, joiners, flagged, liab, issues, noTeam, unmatched: r.unmatched, totalRowOff, actions,
      fileName: r.fileName || 'the salary sheet', range: months.length ? (months.length > 1 ? `${HR.monthLabel(months[0])} – ${HR.monthLabel(months[months.length - 1])}` : HR.monthLabel(months[0])) : ''
    };
  }

  // ---------- PowerPoint (PptxGenJS, 13.33 x 7.5 in) ----------
  const Y = 'FDCB3C', K = '1D1D1D', BLUE = '1B2A9B', LINE = 'D9DFE1', GREY = '666666', RED = 'B3261E', AMBER = '7A5200', GREEN = '1E7B34', SOFT = 'F6F7F8', FONT = 'Calibri';
  function pptx(px, c) {
    px.layout = 'LAYOUT_WIDE';
    px.author = 'FoodHive HR';
    px.title = `FoodHive HR & Payroll · ${c.mLabel}`;
    const W = 13.33, s = c.s;
    let n = 0;
    function slide(kicker, title) {
      const sl = px.addSlide();
      n++;
      sl.background = { color: 'FFFFFF' };
      sl.addShape(px.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.12, fill: { color: Y }, line: { color: Y } });
      sl.addText(kicker.toUpperCase(), { x: 0.6, y: 0.35, w: 9, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: BLUE, charSpacing: 2 });
      sl.addText(title, { x: 0.6, y: 0.62, w: 12, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color: K });
      sl.addShape(px.ShapeType.rect, { x: 0.6, y: 1.25, w: 1.4, h: 0.06, fill: { color: Y }, line: { color: Y } });
      sl.addShape(px.ShapeType.line, { x: 0.6, y: 7.05, w: W - 1.2, h: 0, line: { color: LINE, width: 0.75 } });
      sl.addText(`FoodHive · HR & Payroll · ${c.mLabel}${c.all ? '' : ' · ' + [].concat(c.team).join(', ')} · Confidential`, { x: 0.6, y: 7.08, w: 8, h: 0.3, fontFace: FONT, fontSize: 9, color: GREY });
      sl.addText(`${n} / ${SLIDES}`, { x: W - 1.6, y: 7.08, w: 1, h: 0.3, fontFace: FONT, fontSize: 9, color: GREY, align: 'right' });
      sl.addShape(px.ShapeType.rect, { x: 0, y: 7.44, w: W * n / SLIDES, h: 0.06, fill: { color: Y }, line: { color: Y } });
      return sl;
    }
    function card(sl, x, y, w, h, label, value, note, color = K) {
      sl.addShape(px.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: SOFT }, line: { color: LINE, width: 0.75 } });
      sl.addShape(px.ShapeType.rect, { x, y: y + 0.18, w: 0.07, h: 0.45, fill: { color: Y }, line: { color: Y } });
      sl.addText(label, { x: x + 0.2, y: y + 0.1, w: w - 0.3, h: 0.35, fontFace: FONT, fontSize: 11, color: GREY });
      sl.addText(value, { x: x + 0.2, y: y + 0.42, w: w - 0.3, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color });
      if (note) sl.addText(note, { x: x + 0.2, y: y + 1.0, w: w - 0.3, h: h - 1.05, fontFace: FONT, fontSize: 9.5, color: GREY, valign: 'top' });
    }
    function bullets(sl, items, o) {
      sl.addText(items.filter(Boolean).map(t => ({ text: t, options: { bullet: { code: '25A0' }, paraSpaceAfter: 6 } })), Object.assign({ fontFace: FONT, fontSize: 13, color: K, valign: 'top' }, o));
    }
    const th = t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: K }, fontSize: 10 } });
    function table(sl, head, rows, o) {
      sl.addTable([head.map(th)].concat(rows), Object.assign({ fontFace: FONT, fontSize: 9.5, color: K, border: { type: 'solid', pt: 0.5, color: LINE }, rowH: 0.27, autoPage: false, valign: 'middle' }, o));
    }
    const cell = (text, o = {}) => ({ text: String(text), options: o });
    const T = SLIDE_TEXT(c);

    // 1. Cover.
    {
      const sl = px.addSlide();
      n++;
      sl.background = { color: K };
      sl.addShape(px.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: 7.5, fill: { color: Y }, line: { color: Y } });
      sl.addText('FOODHIVE', { x: 1, y: 1.6, w: 10, h: 0.5, fontFace: FONT, fontSize: 16, bold: true, color: Y, charSpacing: 6 });
      sl.addText('HR & Payroll Review', { x: 1, y: 2.1, w: 11, h: 1.1, fontFace: FONT, fontSize: 48, bold: true, color: 'FFFFFF' });
      sl.addText(`${c.mLabel} · ${c.range}${c.all ? '' : ' · ' + [].concat(c.team).join(', ')}`, { x: 1, y: 3.2, w: 11, h: 0.5, fontFace: FONT, fontSize: 20, color: 'DDDDDD' });
      sl.addShape(px.ShapeType.rect, { x: 1, y: 3.95, w: 2, h: 0.07, fill: { color: Y }, line: { color: Y } });
      sl.addText(`People · Payroll · Compliance · Liabilities · Actions\nSource: ${c.fileName}. ${c.r.staff.length} staff. Figures as of ${dt(c.asOf)}.`, { x: 1, y: 4.2, w: 11, h: 0.9, fontFace: FONT, fontSize: 13, color: 'BBBBBB' });
      sl.addText('CONFIDENTIAL · names and salaries · do not forward', { x: 1, y: 6.6, w: 11, h: 0.4, fontFace: FONT, fontSize: 11, bold: true, color: Y });
    }
    // 2. At a glance.
    {
      const sl = slide('At a glance', T.glanceTitle);
      const col = { red: RED, amber: AMBER, green: GREEN };
      T.cards.forEach((x, i) => card(sl, 0.6 + (i % 4) * 3.07, 1.6 + Math.floor(i / 4) * 2.55, 2.87, 2.3, x.label, x.value, x.note, x.tone ? col[x.tone] : K));
    }
    // 3. Headcount & teams.
    {
      const sl = slide('People', 'Headcount by role and location');
      if (c.roles.length) sl.addChart(px.ChartType.bar, [{ name: 'Staff', labels: c.roles.map(x => x[0]), values: c.roles.map(x => x[1]) }], { x: 0.6, y: 1.5, w: 6.2, h: 5.3, barDir: 'bar', chartColors: [Y], catAxisLabelFontSize: 10, valAxisHidden: true, valGridLine: { style: 'none' }, showValue: true, dataLabelFontSize: 10, catAxisOrientation: 'maxMin', showTitle: true, title: 'By role', titleFontSize: 12 });
      if (c.teams.length) sl.addChart(px.ChartType.doughnut, [{ name: 'Location', labels: c.teams.map(x => x[0]), values: c.teams.map(x => x[1]) }], { x: 7, y: 1.5, w: 3.6, h: 3.4, chartColors: [Y, K, '1E88E5', 'FF7043', '8E24AA'], showLegend: true, legendPos: 'b', legendFontSize: 9, showValue: true, showPercent: false, dataLabelColor: 'FFFFFF', dataLabelFontSize: 10, holeSize: 55, showTitle: true, title: 'By team', titleFontSize: 12 });
      table(sl, ['Nationality', 'Staff'], c.nats.map(([k, v]) => [cell(k), cell(v, { align: 'right' })]), { x: 10.8, y: 1.6, w: 2, colW: [1.4, 0.6] });
      bullets(sl, T.people, { x: 7, y: 5.1, w: 5.8, h: 1.7, fontSize: 12 });
    }
    // 4. Salary structure.
    {
      const sl = slide('Pay', 'Salary structure');
      if (c.comp.some(Boolean)) sl.addChart(px.ChartType.doughnut, [{ name: 'Package', labels: ['Basic', 'Housing', 'Travel', 'Other'], values: c.comp }], { x: 0.6, y: 1.5, w: 4.2, h: 4.2, chartColors: [K, Y, '1E88E5', 'BDBDBD'], showLegend: true, legendPos: 'b', legendFontSize: 10, showPercent: true, showValue: false, dataLabelColor: 'FFFFFF', holeSize: 50, showTitle: true, title: `Package ${fmt0(s.package)} a month`, titleFontSize: 12 });
      table(sl, ['Package band (AED)', 'Staff', 'Monthly'], c.bands.map(b => [cell(b.label), cell(b.n, { align: 'right' }), cell(fmt0(b.total), { align: 'right' })]), { x: 5.2, y: 1.6, w: 3.6, colW: [1.8, 0.7, 1.1] });
      table(sl, ['Not on the 40/30/20/10 split', 'Basic %', 'Package'], c.odd.map(p => [cell(HR.fullName(p)), cell(pct(p.basic / p.total, 0), { align: 'right' }), cell(fmt0(p.total), { align: 'right' })]), { x: 9.1, y: 1.6, w: 3.7, colW: [2.1, 0.7, 0.9] });
      bullets(sl, T.salary, { x: 5.2, y: 4.4, w: 7.6, h: 2.4, fontSize: 12 });
    }
    // 5. Payroll trend.
    {
      const sl = slide('Payroll', 'Paid vs package, and payroll as % of Net Sales');
      if (c.months3.length) sl.addChart([
        { type: px.ChartType.bar, data: [{ name: 'Paid', labels: c.months3.map(x => x.label), values: c.months3.map(x => x.paid) }], options: { chartColors: [Y], barGapWidthPct: 60 } },
        { type: px.ChartType.line, data: [{ name: 'Full package', labels: c.months3.map(x => x.label), values: c.months3.map(x => x.pkg) }], options: { chartColors: [GREY], lineDash: 'dash', lineDataSymbolSize: 6 } }
      ], { x: 0.6, y: 1.5, w: 7.6, h: 5.3, showLegend: true, legendPos: 't', legendFontSize: 10, valAxisLabelFormatCode: '#,##0', valGridLine: { color: 'EEEEEE', size: 0.5 }, showValue: false, catAxisLabelFontSize: 11 });
      const rows = c.months3.map(x => [cell(x.label, { bold: x.m === c.M }), cell(fmt0(x.staff), { align: 'right' }), cell(fmt(x.paid), { align: 'right' }), cell(x.net ? fmt0(x.net) : '–', { align: 'right' }), cell(x.partial ? 'part month' : pct(x.pct), { align: 'right', bold: true, color: x.pct > 0.3 ? RED : K })]);
      table(sl, ['Month', 'Staff', 'Paid', 'Net Sales', 'Payroll %'], rows, { x: 8.5, y: 1.6, w: 4.3, colW: [1, 0.55, 1, 1, 0.75] });
      bullets(sl, T.payroll, { x: 8.5, y: 1.9 + 0.3 * (rows.length + 1), w: 4.3, h: 3, fontSize: 11 });
    }
    // 6. New joiners & pro-rata.
    {
      const sl = slide('Joiners', 'New joiners and joining-month pay');
      const rows = c.joiners.slice(0, 15).map(j => [cell(j.name), cell(j.p.role), cell(dt(j.p.joiningDate)), cell(fmt0(j.p.total), { align: 'right' }), cell(j.expected.map(fmt).join(' / '), { align: 'right' }), cell(j.paid == null ? 'not recorded' : fmt(j.paid), { align: 'right', bold: !j.ok, color: j.ok ? K : RED }), cell(j.ok ? '✓' : 'Check', { align: 'center', color: j.ok ? GREEN : RED, bold: true })]);
      table(sl, ['Name', 'Role', 'Joined', 'Package', 'Expected (pro-rata)', 'Paid', ''], rows, { x: 0.6, y: 1.5, w: 12.1, colW: [3, 2, 1.4, 1.1, 2.2, 1.5, 0.9] });
      sl.addText(T.joinerNote, { x: 0.6, y: 1.6 + 0.27 * (rows.length + 1) + 0.15, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 10.5, color: GREY });
    }
    // 7. Compliance.
    {
      const sl = slide('Compliance', 'WPS, Emirates ID, work permit and visa');
      const yes = f => cell(f.onFile ? '✓' : '✗ missing', { align: 'center', color: f.onFile ? GREEN : RED, bold: !f.onFile });
      table(sl, ['Name', 'Joined', 'IBAN (WPS)', 'Emirates ID', 'MOL permit', 'Passport', 'Visa'], c.flagged.map(p => [cell(HR.fullName(p)), cell(dt(p.joiningDate)), yes(p.docs.iban), yes(p.docs.eid), yes(p.docs.mol), yes(p.docs.passport), cell(p.visaStatus || '–', { color: isDone(p.visaStatus) ? GREEN : AMBER, bold: true })]), { x: 0.6, y: 1.5, w: 12.1, colW: [3.2, 1.4, 1.5, 1.5, 1.5, 1.3, 1.7] });
      const y0 = 1.6 + 0.27 * (c.flagged.length + 1) + 0.3;
      card(sl, 0.6, y0, 2.9, 1.7, 'Fully documented', `${c.r.staff.length - c.flagged.length} / ${c.r.staff.length}`, 'IBAN, EID, MOL, passport and visa all in place.', GREEN);
      bullets(sl, T.compliance, { x: 3.8, y: y0, w: 9, h: 1.9, fontSize: 12 });
    }
    // 8. Liabilities.
    {
      const sl = slide('Liabilities', 'Gratuity, leave and probation (estimates)');
      card(sl, 0.6, 1.5, 3.1, 1.8, 'Gratuity accrued', fmt0(s.gratuity), T.gratuityNote);
      card(sl, 0.6, 3.5, 3.1, 1.8, 'Leave accrued', fmt0(s.leaveValue), T.leaveNote);
      card(sl, 0.6, 5.5, 3.1, 1.4, 'In probation', `${s.inProbation} / ${s.headcount}`, '6 months from joining.');
      const rows = c.liab.map(x => [cell(x.name), cell(dt(x.p.joiningDate)), cell(dt(x.probationEnd)), cell(fmt(x.gratuity), { align: 'right' }), cell(fmt(x.leave), { align: 'right' })]);
      table(sl, ['Name', 'Joined', 'Probation ends', 'Gratuity est.', 'Leave est.'], rows, { x: 4, y: 1.5, w: 8.7, colW: [3.1, 1.4, 1.6, 1.3, 1.3], rowH: Math.min(0.26, 4.9 / (rows.length + 1)), fontSize: rows.length > 18 ? 8.5 : 9.5 });
    }
    // 9. Data issues.
    {
      const sl = slide('Data quality', 'Salary sheet: what to fix');
      const sev = x => cell(x.severity === 'error' ? 'Fix' : 'Follow up', { bold: true, color: x.severity === 'error' ? RED : AMBER });
      const list = c.issues.slice(0, 12);
      table(sl, ['', 'Employee', 'Issue', 'Action'], list.length ? list.map(x => [sev(x), cell(x.who || 'Sheet'), cell(x.issue), cell(x.action, { color: GREY })]) : [[cell(''), cell(''), cell('Nothing to fix.'), cell('')]], { x: 0.6, y: 1.5, w: 12.1, colW: [1, 2.6, 5, 3.5], rowH: 0.4 });
      bullets(sl, T.sheet, { x: 0.6, y: Math.min(1.6 + 0.4 * (Math.max(list.length, 1) + 1) + 0.2, 6), w: 12.1, h: 1, fontSize: 12 });
    }
    // 10. Staffing gaps.
    {
      const sl = slide('Rota vs payroll', 'Staffing gaps');
      table(sl, ['On the team sheet, not on payroll', 'Team', 'Note'], (c.unmatched.length ? c.unmatched : [{ name: 'None', team: '', note: '' }]).map(u => [cell(u.name), cell(u.team + (u.station ? ' · ' + u.station : '')), cell(u.note || '', { color: GREY })]), { x: 0.6, y: 1.5, w: 6.6, colW: [2.2, 2.2, 2.2] });
      table(sl, ['On payroll, no team or station', 'Role'], (c.noTeam.length ? c.noTeam.map(p => [HR.fullName(p), p.role || '']) : [['None', '']]).map(([a, b]) => [cell(a), cell(b)]), { x: 7.6, y: 1.5, w: 5.1, colW: [3, 2.1] });
      bullets(sl, T.rota, { x: 0.6, y: 5.75, w: 12.1, h: 1.2, fontSize: 12 });
    }
    // 11. Actions.
    {
      const sl = slide('Next steps', 'Actions and owners');
      table(sl, ['Area', 'Action', 'Owner', 'By'], c.actions.map(a => [cell(a.area, { bold: true }), cell(a.action), cell(a.owner), cell(a.by)]), { x: 0.6, y: 1.5, w: 12.1, colW: [1.7, 6.8, 2, 1.6], rowH: 0.48 });
    }
    return n;
  }

  // Words shared by the PowerPoint and the HTML slides.
  function SLIDE_TEXT(c) {
    const s = c.s, M = c.mLabel;
    const noTeamN = c.noTeam.length;
    return {
      glanceTitle: `${M}: ${s.headcount} ${s.headcount === 1 ? 'person' : 'people'}, ${fmt0(s.paid)} paid`,
      cards: [
        { label: 'Headcount', value: String(s.headcount), note: `${s.joiners} joined in ${M}${s.joinerNames.length ? ': ' + s.joinerNames.join(', ') : ''}.` },
        { label: 'Paid in month', value: k1(s.paid), note: `Salaries recorded for ${M}, joiners pro-rata.` },
        { label: 'Monthly package', value: k1(s.package), note: `Full packages of staff on board; avg ${fmt0(s.avgPackage)}.` },
        { label: 'Payroll % of Net Sales', value: pct(c.payPct[c.M]), note: c.payPct[c.M] != null ? `${fmt0(c.totals[c.M])} ÷ ${fmt0(c.net[c.M])} Net Sales${c.all ? ' (both kitchens)' : ''}.` : c.M === c.partialMonth ? 'Order history covers only part of this month.' : 'Net Sales not loaded.' },
        { label: 'Missing IBAN (WPS)', value: String(s.noIban), note: 'Cannot be paid through WPS until collected.', tone: s.noIban ? 'red' : 'green' },
        { label: 'Visa pending', value: String(s.visaPending), note: 'Visa status other than "Done".', tone: s.visaPending ? 'amber' : 'green' },
        { label: 'Gratuity accrued (est.)', value: k1(s.gratuity), note: '21 days of basic per year of service, from joining.' },
        { label: 'Items to fix now', value: String(c.errs), note: `${c.warns} more to follow up; see the action slide.`, tone: c.errs ? 'red' : 'green' }
      ],
      people: [`${noTeamN} ${noTeamN === 1 ? 'person has' : 'people have'} no branch or station on the team sheet.`, c.kitchenShare != null ? `Kitchen roles are ${pct(c.kitchenShare, 0)} of staff.` : ''],
      salary: [
        `Standard split: 40% basic, 30% housing, 20% travel, 10% other. Basic is ${pct(s.basicShare, 1)} of all packages.`,
        'Basic drives end-of-service gratuity and leave pay, so a higher basic share raises both liabilities.',
        c.odd.length ? `${c.odd.length} contract${c.odd.length === 1 ? '' : 's'} differ from the standard split: confirm each matches the signed offer letter.` : 'Every contract follows the standard split.'
      ],
      payroll: [
        c.growth != null ? `Pay ${c.growth >= 0 ? 'rose' : 'fell'} ${pct(Math.abs(c.growth), 0)} on the month before${c.growth >= 0 ? ' as joiners reached full months' : ''}.` : '',
        `At full strength the team costs ${fmt0(s.package)} a month; ${M} paid ${fmt0(s.paid)}.`,
        c.partialMonth ? `Order history starts ${dt(c.firstSalesDay)}, so ${HR.monthLabel(c.partialMonth)} has no payroll %.` : '',
        'Benchmark: staff cost for delivery kitchens usually runs 20–30% of net sales.'
      ],
      joinerNote: 'Joining month: package × days worked ÷ 30. The sheet counts days both from the calendar month and from a 30-day month; either is accepted. Staff joining on the 1st are paid in full.',
      compliance: [
        'No IBAN means salary cannot be paid through WPS; paying outside WPS risks MOHRE penalties.',
        'Working before the visa and MOL permit are issued is a labour-law breach: complete them first for new joiners.',
        'Only on file / missing is kept in the dashboard; the numbers stay in the HR file.'
      ],
      gratuityNote: `Basic ÷ 30 × 21 days × years of service, as of ${dt(c.asOf)}. Payable after one year; book it monthly as a provision.`,
      leaveNote: '30 days a year on basic + housing, assuming none taken.',
      sheet: [
        !c.all ? '' : c.totalRowOff ? 'The total row adds up columns it should not (e.g. mobile numbers): sum only the pay columns.' : 'The sheet total row matches its rows.',
        'Keep one row per person with the joining date; record any extra pay (overtime, arrears) in its own column with a reason.'
      ],
      rota: [
        c.unmatched.length ? `${c.unmatched.length} name${c.unmatched.length === 1 ? ' is' : 's are'} on the rota but not on payroll: anyone working must be on payroll with a visa and permit.` : 'Everyone on the rota is on payroll.',
        c.noTeam.length ? `${c.noTeam.length} ${c.noTeam.length === 1 ? 'person' : 'people'} on payroll ${c.noTeam.length === 1 ? 'has' : 'have'} no branch: assign them so labour cost splits by kitchen correctly.` : 'Everyone on payroll has a branch.'
      ]
    };
  }

  const fileName = c => `FoodHive-HR-Payroll-${c.mLabel.replace(' ', '-')}${c.all ? '' : '-' + [].concat(c.team).join('-').replace(/\s+/g, '')}.pptx`;
  return { SLIDES, context, pptx, text: SLIDE_TEXT, fileName, fmt, fmt0, k1, pct, dt, isDone };
});
