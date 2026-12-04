#!/usr/bin/env node
/* HR & Payroll deck (PowerPoint) from the staff salary sheet.
     node scripts/hr-deck.js "<salary sheet.xlsx>" [--out file.pptx] [--month YYYY-MM] [--base URL] [--no-sales]
   Rules come from public/hr.js (FHHR), the same as the dashboard's HR page.
   Net Sales per month (payroll %) come from the dashboard's /api/orders
   (--base, default production); --no-sales skips them. The deck holds names
   and salaries: it is written locally and never uploaded. Bank, passport,
   Emirates ID, MOL and mobile numbers are not in it (only on file / missing). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx-js-style');
const PptxGenJS = require('pptxgenjs');
const HR = require('../public/hr.js');

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const file = args.find((a, i) => !a.startsWith('--') && !['--out', '--month', '--base'].includes(args[i - 1]));
if (!file) { console.error('Usage: node scripts/hr-deck.js "<salary sheet.xlsx>" [--out file.pptx] [--month YYYY-MM] [--base URL] [--no-sales]'); process.exit(1); }
const BASE = opt('--base') || 'https://foodhive-ops-dashboard.vercel.app';

const Y = 'FDCB3C', K = '1D1D1D', BLUE = '1B2A9B', LINE = 'D9DFE1', GREY = '666666', RED = 'B3261E', AMBER = '7A5200', GREEN = '1E7B34', SOFT = 'F6F7F8';
const FONT = 'Calibri';
const fmt = n => (n == null || !isFinite(n) ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmt0 = n => (n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'));
const k1 = n => (Math.abs(n) >= 1000 ? (n / 1000).toFixed(1) + 'K' : fmt0(n));
const pct = (n, d = 1) => (n == null || !isFinite(n) ? '–' : (n * 100).toFixed(d) + '%');
const dt = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');

async function netSalesByMonth(months) {
  const out = {};
  let first = null;
  for (const m of months) {
    const [y, mo] = m.split('-').map(Number);
    const to = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    const r = await fetch(`${BASE}/api/orders?from=${m}-01&to=${to}`);
    if (!r.ok) throw new Error(`/api/orders ${m}: HTTP ${r.status}`);
    const j = await r.json();
    const orders = (j.orders || []).filter(o => !o.cancelled);
    out[m] = orders.reduce((s, o) => s + (o.netSales || 0), 0);
    const f = orders.map(o => o.receivedAt).sort()[0];
    if (f && (!first || f < first)) first = f;
  }
  // The order history starts 17 Aug 2026: a partly covered month has no %.
  if (first) {
    const d = new Date(new Date(first).getTime() + 4 * 3600e3).toISOString().slice(0, 10);
    if (d.slice(8) > '02' && out[d.slice(0, 7)] != null) out.partial = d;
  }
  return out;
}

(async () => {
  const wb = XLSX.readFile(file);
  const sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
  const parsed = HR.parseWorkbook(sheets, { fileName: path.basename(file) });
  if (parsed.error) { console.error(parsed.error); process.exit(1); }
  const r = HR.cleanRoster(parsed);
  const months = r.months;
  const M = opt('--month') || months[months.length - 1];
  const asOf = HR.monthEnd(M);
  const s = HR.summary(r, M, { asOf });
  const totals = HR.monthlyTotals(r);
  const checks = HR.checks(r, { asOf });
  const active = r.staff.filter(p => HR.activeIn(p, M));
  let net = {};
  if (!args.includes('--no-sales')) {
    try { net = await netSalesByMonth(months); } catch (e) { console.warn('Net Sales not loaded:', e.message); }
  }
  const partialMonth = net.partial ? net.partial.slice(0, 7) : null;
  const payPct = m => (net[m] && m !== partialMonth ? totals[m] / net[m] : null);
  const out = opt('--out') || path.join(os.homedir(), 'Downloads', `FoodHive-HR-Payroll-${HR.monthLabel(M).replace(' ', '-')}.pptx`);

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
  pptx.author = 'FoodHive HR';
  pptx.title = `FoodHive HR & Payroll · ${HR.monthLabel(M)}`;
  const W = 13.33;
  let n = 0;
  const TOTAL = 11;

  function slide(kicker, title) {
    const sl = pptx.addSlide();
    n++;
    sl.background = { color: 'FFFFFF' };
    sl.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.12, fill: { color: Y }, line: { color: Y } });
    sl.addText(kicker.toUpperCase(), { x: 0.6, y: 0.35, w: 9, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: BLUE, charSpacing: 2 });
    sl.addText(title, { x: 0.6, y: 0.62, w: 12, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color: K });
    sl.addShape(pptx.ShapeType.rect, { x: 0.6, y: 1.25, w: 1.4, h: 0.06, fill: { color: Y }, line: { color: Y } });
    sl.addShape(pptx.ShapeType.line, { x: 0.6, y: 7.05, w: W - 1.2, h: 0, line: { color: LINE, width: 0.75 } });
    sl.addText(`FoodHive · HR & Payroll · ${HR.monthLabel(M)} · Confidential`, { x: 0.6, y: 7.08, w: 8, h: 0.3, fontFace: FONT, fontSize: 9, color: GREY });
    sl.addText(`${n} / ${TOTAL}`, { x: W - 1.6, y: 7.08, w: 1, h: 0.3, fontFace: FONT, fontSize: 9, color: GREY, align: 'right' });
    sl.addShape(pptx.ShapeType.rect, { x: 0, y: 7.44, w: W * n / TOTAL, h: 0.06, fill: { color: Y }, line: { color: Y } });
    return sl;
  }
  function card(sl, x, y, w, h, label, value, note, color = K) {
    sl.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.08, fill: { color: SOFT }, line: { color: LINE, width: 0.75 } });
    sl.addShape(pptx.ShapeType.rect, { x, y: y + 0.18, w: 0.07, h: 0.45, fill: { color: Y }, line: { color: Y } });
    sl.addText(label, { x: x + 0.2, y: y + 0.1, w: w - 0.3, h: 0.35, fontFace: FONT, fontSize: 11, color: GREY });
    sl.addText(value, { x: x + 0.2, y: y + 0.42, w: w - 0.3, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color });
    if (note) sl.addText(note, { x: x + 0.2, y: y + 1.0, w: w - 0.3, h: h - 1.05, fontFace: FONT, fontSize: 9.5, color: GREY, valign: 'top' });
  }
  function bullets(sl, items, o) {
    sl.addText(items.map(t => ({ text: t, options: { bullet: { code: '25A0' }, paraSpaceAfter: 6 } })), Object.assign({ fontFace: FONT, fontSize: 13, color: K, valign: 'top' }, o));
  }
  const th = t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: K }, fontSize: 10 } });
  function table(sl, head, rows, o) {
    sl.addTable([head.map(th)].concat(rows), Object.assign({ fontFace: FONT, fontSize: 9.5, color: K, border: { type: 'solid', pt: 0.5, color: LINE }, rowH: 0.27, autoPage: false, valign: 'middle' }, o));
  }
  const cell = (text, o = {}) => ({ text: String(text), options: o });

  // 1. Cover.
  {
    const sl = pptx.addSlide();
    n++;
    sl.background = { color: K };
    sl.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: 7.5, fill: { color: Y }, line: { color: Y } });
    sl.addText('FOODHIVE', { x: 1, y: 1.6, w: 10, h: 0.5, fontFace: FONT, fontSize: 16, bold: true, color: Y, charSpacing: 6 });
    sl.addText('HR & Payroll Review', { x: 1, y: 2.1, w: 11, h: 1.1, fontFace: FONT, fontSize: 48, bold: true, color: 'FFFFFF' });
    sl.addText(`${HR.monthLabel(M)} · ${months.map(HR.monthLabel).join(' – ').replace(/ – .* – /, ' – ')}`, { x: 1, y: 3.2, w: 11, h: 0.5, fontFace: FONT, fontSize: 20, color: 'DDDDDD' });
    sl.addShape(pptx.ShapeType.rect, { x: 1, y: 3.95, w: 2, h: 0.07, fill: { color: Y }, line: { color: Y } });
    sl.addText(`People · Payroll · Compliance · Liabilities · Actions\nSource: ${parsed.fileName}. ${r.staff.length} staff. Figures as of ${dt(asOf)}.`, { x: 1, y: 4.2, w: 11, h: 0.9, fontFace: FONT, fontSize: 13, color: 'BBBBBB' });
    sl.addText('CONFIDENTIAL · names and salaries · do not forward', { x: 1, y: 6.6, w: 11, h: 0.4, fontFace: FONT, fontSize: 11, bold: true, color: Y });
  }

  // 2. At a glance.
  {
    const sl = slide('At a glance', `${HR.monthLabel(M)}: ${s.headcount} people, ${fmt0(s.paid)} paid`);
    const errs = checks.filter(c => c.severity === 'error').length;
    const cards = [
      ['Headcount', String(s.headcount), `${s.joiners} joined in ${HR.monthLabel(M)}${s.joinerNames.length ? ': ' + s.joinerNames.join(', ') : ''}.`],
      ['Paid in month', k1(s.paid), `Salaries recorded for ${HR.monthLabel(M)}, joiners pro-rata.`],
      ['Monthly package', k1(s.package), `Full packages of staff on board; avg ${fmt0(s.avgPackage)}.`],
      ['Payroll % of Net Sales', pct(payPct(M)), net[M] ? `${fmt0(totals[M])} ÷ ${fmt0(net[M])} Net Sales (both kitchens).` : 'Net Sales not loaded.'],
      ['Missing IBAN (WPS)', String(s.noIban), 'Cannot be paid through WPS until collected.', s.noIban ? RED : GREEN],
      ['Visa pending', String(s.visaPending), 'Visa status other than "Done".', s.visaPending ? AMBER : GREEN],
      ['Gratuity accrued (est.)', k1(s.gratuity), '21 days of basic per year of service, from joining.'],
      ['Items to fix now', String(errs), `${checks.filter(c => c.severity === 'warn').length} more to follow up; see the action slide.`, errs ? RED : GREEN]
    ];
    cards.forEach((c, i) => card(sl, 0.6 + (i % 4) * 3.07, 1.6 + Math.floor(i / 4) * 2.55, 2.87, 2.3, c[0], c[1], c[2], c[3]));
  }

  // 3. Headcount & teams.
  {
    const sl = slide('People', 'Headcount by role and team');
    const byRole = {}, byTeam = {}, byNat = {};
    active.forEach(p => { byRole[p.role || '(no role)'] = (byRole[p.role || '(no role)'] || 0) + 1; byTeam[p.team || 'Not on team sheet'] = (byTeam[p.team || 'Not on team sheet'] || 0) + 1; byNat[p.nationality || '–'] = (byNat[p.nationality || '–'] || 0) + 1; });
    const roles = Object.entries(byRole).sort((a, b) => b[1] - a[1]);
    sl.addChart(pptx.ChartType.bar, [{ name: 'Staff', labels: roles.map(x => x[0]), values: roles.map(x => x[1]) }], { x: 0.6, y: 1.5, w: 6.2, h: 5.3, barDir: 'bar', chartColors: [Y], catAxisLabelFontSize: 10, valAxisHidden: true, valGridLine: { style: 'none' }, showValue: true, dataLabelFontSize: 10, catAxisOrientation: 'maxMin', showTitle: true, title: 'By role', titleFontSize: 12 });
    const teams = Object.entries(byTeam).sort((a, b) => b[1] - a[1]);
    sl.addChart(pptx.ChartType.doughnut, [{ name: 'Team', labels: teams.map(x => x[0]), values: teams.map(x => x[1]) }], { x: 7, y: 1.5, w: 3.6, h: 3.4, chartColors: [Y, K, '1E88E5', 'FF7043', '8E24AA'], showLegend: true, legendPos: 'b', legendFontSize: 9, showValue: true, showPercent: false, dataLabelColor: 'FFFFFF', dataLabelFontSize: 10, holeSize: 55, showTitle: true, title: 'By team', titleFontSize: 12 });
    const nats = Object.entries(byNat).sort((a, b) => b[1] - a[1]);
    table(sl, ['Nationality', 'Staff'], nats.map(([k, v]) => [cell(k), cell(v, { align: 'right' })]), { x: 10.8, y: 1.6, w: 2, colW: [1.4, 0.6] });
    bullets(sl, [`${teams.find(t => t[0] === 'Not on team sheet') ? teams.find(t => t[0] === 'Not on team sheet')[1] : 0} people have no branch or station on the team sheet.`, `Kitchen roles are ${pct(active.filter(p => /chef|baker|helper|kitchen/i.test(p.role)).length / (active.length || 1), 0)} of staff.`], { x: 7, y: 5.1, w: 5.8, h: 1.7, fontSize: 12 });
  }

  // 4. Salary structure.
  {
    const sl = slide('Pay', 'Salary structure');
    const comp = ['basic', 'housing', 'travel', 'other'];
    const sums = comp.map(c => active.reduce((a, p) => a + p[c], 0));
    sl.addChart(pptx.ChartType.doughnut, [{ name: 'Package', labels: ['Basic', 'Housing', 'Travel', 'Other'], values: sums }], { x: 0.6, y: 1.5, w: 4.2, h: 4.2, chartColors: [K, Y, '1E88E5', 'BDBDBD'], showLegend: true, legendPos: 'b', legendFontSize: 10, showPercent: true, showValue: false, dataLabelColor: 'FFFFFF', holeSize: 50, showTitle: true, title: `Package ${fmt0(s.package)} a month`, titleFontSize: 12 });
    const bands = [[0, 2500], [2500, 3500], [3500, 5000], [5000, 1e9]];
    const bandRows = bands.map(([a, b]) => { const ps = active.filter(p => p.total >= a && p.total < b); return [cell(b > 1e8 ? `${fmt0(a)}+` : `${fmt0(a)} – ${fmt0(b - 1)}`), cell(ps.length, { align: 'right' }), cell(fmt0(ps.reduce((x, p) => x + p.total, 0)), { align: 'right' })]; });
    table(sl, ['Package band (AED)', 'Staff', 'Monthly'], bandRows, { x: 5.2, y: 1.6, w: 3.6, colW: [1.8, 0.7, 1.1] });
    const odd = active.filter(p => p.total && Object.keys(HR.SPLIT).some(k => Math.abs(p[k] - p.total * HR.SPLIT[k]) > 1));
    table(sl, ['Not on the 40/30/20/10 split', 'Basic %', 'Package'], (odd.length ? odd : []).map(p => [cell(HR.fullName(p)), cell(pct(p.basic / p.total, 0), { align: 'right' }), cell(fmt0(p.total), { align: 'right' })]), { x: 9.1, y: 1.6, w: 3.7, colW: [2.1, 0.7, 0.9] });
    bullets(sl, [
      `Standard split: 40% basic, 30% housing, 20% travel, 10% other. Basic is ${pct(s.basicShare, 1)} of all packages.`,
      'Basic drives end-of-service gratuity and leave pay, so a higher basic share raises both liabilities.',
      odd.length ? `${odd.length} contract${odd.length === 1 ? '' : 's'} differ from the standard split: confirm each matches the signed offer letter.` : 'Every contract follows the standard split.'
    ], { x: 5.2, y: 4.4, w: 7.6, h: 2.4, fontSize: 12 });
  }

  // 5. Payroll trend.
  {
    const sl = slide('Payroll', 'Paid vs package, and payroll as % of Net Sales');
    const pkgBy = months.map(m => r.staff.filter(p => HR.activeIn(p, m)).reduce((a, p) => a + p.total, 0));
    sl.addChart([
      { type: pptx.ChartType.bar, data: [{ name: 'Paid', labels: months.map(HR.monthLabel), values: months.map(m => totals[m]) }], options: { chartColors: [Y], barGapWidthPct: 60 } },
      { type: pptx.ChartType.line, data: [{ name: 'Full package', labels: months.map(HR.monthLabel), values: pkgBy }], options: { chartColors: [GREY], lineDash: 'dash', lineDataSymbolSize: 6 } }
    ], { x: 0.6, y: 1.5, w: 7.6, h: 5.3, showLegend: true, legendPos: 't', legendFontSize: 10, valAxisLabelFormatCode: '#,##0', valGridLine: { color: 'EEEEEE', size: 0.5 }, showValue: false, catAxisLabelFontSize: 11 });
    const rows = months.map(m => [cell(HR.monthLabel(m), { bold: m === M }), cell(fmt0(r.staff.filter(p => HR.activeIn(p, m)).length), { align: 'right' }), cell(fmt(totals[m]), { align: 'right' }), cell(net[m] ? fmt0(net[m]) : '–', { align: 'right' }), cell(m === partialMonth ? 'part month' : pct(payPct(m)), { align: 'right', bold: true, color: payPct(m) > 0.3 ? RED : K })]);
    table(sl, ['Month', 'Staff', 'Paid', 'Net Sales', 'Payroll %'], rows, { x: 8.5, y: 1.6, w: 4.3, colW: [1, 0.55, 1, 1, 0.75] });
    const growth = months.length > 1 ? totals[M] / totals[months[months.length - 2]] - 1 : null;
    bullets(sl, [
      growth != null ? `Pay rose ${pct(growth, 0)} on the month before as joiners reached full months.` : '',
      `At full strength the team costs ${fmt0(s.package)} a month; ${HR.monthLabel(M)} paid ${fmt0(s.paid)}.`,
      partialMonth ? `Order history starts ${dt(net.partial)}, so ${HR.monthLabel(partialMonth)} has no payroll %.` : '',
      'Benchmark: staff cost for delivery kitchens usually runs 20–30% of net sales.'
    ].filter(Boolean), { x: 8.5, y: 1.9 + 0.3 * (months.length + 1), w: 4.3, h: 3, fontSize: 11 });
  }

  // 6. New joiners & pro-rata.
  {
    const sl = slide('Joiners', 'New joiners and joining-month pay');
    const rows = [];
    r.staff.slice().sort((a, b) => (a.joiningDate || '').localeCompare(b.joiningDate || '')).forEach(p => {
      const jm = (p.joiningDate || '').slice(0, 7);
      if (!months.includes(jm) || p.joiningDate.slice(8) === '01') return;
      const e = HR.expectedPay(p, jm), paid = p.paid[jm];
      const ok = paid != null && e.amounts.some(a => Math.abs(a - paid) <= 1);
      rows.push([cell(HR.fullName(p)), cell(p.role), cell(dt(p.joiningDate)), cell(fmt0(p.total), { align: 'right' }), cell(e.amounts.map(fmt).join(' / '), { align: 'right' }), cell(paid == null ? 'not recorded' : fmt(paid), { align: 'right', bold: !ok, color: ok ? K : RED }), cell(ok ? '✓' : 'Check', { align: 'center', color: ok ? GREEN : RED, bold: true })]);
    });
    table(sl, ['Name', 'Role', 'Joined', 'Package', 'Expected (pro-rata)', 'Paid', ''], rows.slice(0, 15), { x: 0.6, y: 1.5, w: 12.1, colW: [3, 2, 1.4, 1.1, 2.2, 1.5, 0.9] });
    sl.addText('Joining month: package × days worked ÷ 30. The sheet counts days both from the calendar month and from a 30-day month; either is accepted. Staff joining on the 1st are paid in full.', { x: 0.6, y: 1.6 + 0.27 * (Math.min(rows.length, 15) + 1) + 0.15, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 10.5, color: GREY });
  }

  // 7. Compliance.
  {
    const sl = slide('Compliance', 'WPS, Emirates ID, work permit and visa');
    const flagged = r.staff.filter(p => !p.docs.iban.onFile || !p.docs.eid.onFile || !p.docs.mol.onFile || !p.docs.passport.onFile || (p.visaStatus && !/^done$/i.test(p.visaStatus)));
    const yes = f => cell(f.onFile ? '✓' : '✗ missing', { align: 'center', color: f.onFile ? GREEN : RED, bold: !f.onFile });
    table(sl, ['Name', 'Joined', 'IBAN (WPS)', 'Emirates ID', 'MOL permit', 'Passport', 'Visa'], flagged.map(p => [cell(HR.fullName(p)), cell(dt(p.joiningDate)), yes(p.docs.iban), yes(p.docs.eid), yes(p.docs.mol), yes(p.docs.passport), cell(p.visaStatus || '–', { color: /^done$/i.test(p.visaStatus) ? GREEN : AMBER, bold: true })]), { x: 0.6, y: 1.5, w: 12.1, colW: [3.2, 1.4, 1.5, 1.5, 1.5, 1.3, 1.7] });
    const y0 = 1.6 + 0.27 * (flagged.length + 1) + 0.3;
    card(sl, 0.6, y0, 2.9, 1.7, 'Fully documented', `${r.staff.length - flagged.length} / ${r.staff.length}`, 'IBAN, EID, MOL, passport and visa all in place.', GREEN);
    bullets(sl, [
      'No IBAN means salary cannot be paid through WPS; paying outside WPS risks MOHRE penalties.',
      'Working before the visa and MOL permit are issued is a labour-law breach: complete them first for new joiners.',
      'Only on file / missing is kept in the dashboard; the numbers stay in the HR file.'
    ], { x: 3.8, y: y0, w: 9, h: 1.9, fontSize: 12 });
  }

  // 8. Liabilities.
  {
    const sl = slide('Liabilities', 'Gratuity, leave and probation (estimates)');
    card(sl, 0.6, 1.5, 3.1, 1.8, 'Gratuity accrued', fmt0(s.gratuity), `Basic ÷ 30 × 21 days × years of service, as of ${dt(asOf)}. Payable after one year; book it monthly as a provision.`);
    card(sl, 0.6, 3.5, 3.1, 1.8, 'Leave accrued', fmt0(s.leaveValue), '30 days a year on basic + housing, assuming none taken.');
    card(sl, 0.6, 5.5, 3.1, 1.4, 'In probation', `${s.inProbation} / ${s.headcount}`, '6 months from joining.');
    const rows = active.slice().sort((a, b) => (HR.probationEnd(a) || '').localeCompare(HR.probationEnd(b) || '')).map(p => [cell(HR.fullName(p)), cell(dt(p.joiningDate)), cell(dt(HR.probationEnd(p))), cell(fmt(HR.gratuity(p, asOf)), { align: 'right' }), cell(fmt(HR.leaveValue(p, asOf)), { align: 'right' })]);
    table(sl, ['Name', 'Joined', 'Probation ends', 'Gratuity est.', 'Leave est.'], rows, { x: 4, y: 1.5, w: 8.7, colW: [3.1, 1.4, 1.6, 1.3, 1.3], rowH: Math.min(0.26, 4.9 / (rows.length + 1)), fontSize: rows.length > 18 ? 8.5 : 9.5 });
  }

  // 9. Data issues.
  {
    const sl = slide('Data quality', 'Salary sheet: what to fix');
    const issues = checks.filter(c => ['Pay', 'Sheet', 'Salary'].includes(c.area) && c.severity !== 'info');
    const sev = c => cell(c.severity === 'error' ? 'Fix' : 'Follow up', { bold: true, color: c.severity === 'error' ? RED : AMBER });
    table(sl, ['', 'Employee', 'Issue', 'Action'], issues.slice(0, 12).map(c => [sev(c), cell(c.who || 'Sheet'), cell(c.issue), cell(c.action, { color: GREY })]), { x: 0.6, y: 1.5, w: 12.1, colW: [1, 2.6, 5, 3.5], rowH: 0.4 });
    const y0 = 1.6 + 0.4 * (Math.min(issues.length, 12) + 1) + 0.2;
    bullets(sl, [
      parsed.sheetTotals && parsed.sheetTotals.package != null && Math.abs(parsed.sheetTotals.package - r.staff.reduce((a, p) => a + p.total, 0)) > 1 ? 'The total row adds up columns it should not (e.g. mobile numbers): sum only the pay columns.' : 'The sheet total row matches its rows.',
      'Keep one row per person with the joining date; record any extra pay (overtime, arrears) in its own column with a reason.'
    ], { x: 0.6, y: Math.min(y0, 6), w: 12.1, h: 1, fontSize: 12 });
  }

  // 10. Staffing gaps.
  {
    const sl = slide('Rota vs payroll', 'Staffing gaps');
    const noTeam = r.staff.filter(p => !p.team);
    table(sl, ['On the team sheet, not on payroll', 'Team', 'Note'], (r.unmatched.length ? r.unmatched : [{ name: 'None', team: '', note: '' }]).map(u => [cell(u.name), cell(u.team + (u.station ? ' · ' + u.station : '')), cell(u.note || '', { color: GREY })]), { x: 0.6, y: 1.5, w: 6.6, colW: [2.2, 2.2, 2.2] });
    table(sl, ['On payroll, no team or station', 'Role'], (noTeam.length ? noTeam : [{ firstName: 'None', role: '' }]).map(p => [cell(HR.fullName(p)), cell(p.role || '')]), { x: 7.6, y: 1.5, w: 5.1, colW: [3, 2.1] });
    bullets(sl, [
      r.unmatched.length ? `${r.unmatched.length} name${r.unmatched.length === 1 ? ' is' : 's are'} on the rota but not on payroll: anyone working must be on payroll with a visa and permit.` : 'Everyone on the rota is on payroll.',
      noTeam.length ? `${noTeam.length} people on payroll have no branch: assign them so labour cost splits by kitchen correctly.` : 'Everyone on payroll has a branch.'
    ], { x: 0.6, y: 5.75, w: 12.1, h: 1.2, fontSize: 12 });
  }

  // 11. Actions.
  {
    const sl = slide('Next steps', 'Actions and owners');
    const name = c => c.who || 'Sheet';
    const group = (f) => checks.filter(f);
    const acts = [];
    const pay = group(c => c.area === 'Pay' && c.severity === 'error');
    if (pay.length) acts.push(['Payroll', `Resolve ${pay.length} pay error${pay.length === 1 ? '' : 's'}: ${pay.map(name).join(', ')}`, 'HR + Accounts', 'Before next payroll']);
    const wps = group(c => c.area === 'WPS');
    if (wps.length) acts.push(['WPS', `Collect IBANs: ${wps.map(name).join(', ')}`, 'HR', 'This week']);
    const docs = group(c => c.area === 'Documents' || c.area === 'Visa');
    if (docs.length) acts.push(['Visa & permits', `Complete EID / MOL / visa: ${[...new Set(docs.map(name))].join(', ')}`, 'PRO / HR', '2 weeks']);
    const over = group(c => c.area === 'Pay' && c.severity === 'warn');
    if (over.length) acts.push(['Pay records', `Record reasons for extra pay: ${over.map(name).join(', ')}`, 'HR', 'This week']);
    const teams = group(c => c.area === 'Teams');
    if (teams.length) acts.push(['Rota', `Match the team sheet to payroll (${teams.length} names)`, 'Kitchen managers', '2 weeks']);
    const prob = group(c => c.area === 'Probation');
    if (prob.length) acts.push(['Probation', `Reviews due: ${prob.map(name).join(', ')}`, 'Line managers', 'Before end date']);
    acts.push(['Provision', `Book gratuity (${fmt0(s.gratuity)}) and leave (${fmt0(s.leaveValue)}) provisions in Zoho`, 'Accounts', 'Month end']);
    acts.push(['Dashboard', 'Upload each month\'s salary sheet on the HR page so payroll on the finance pages is actual pay', 'HR', 'Monthly']);
    table(sl, ['Area', 'Action', 'Owner', 'By'], acts.map(a => [cell(a[0], { bold: true }), cell(a[1]), cell(a[2]), cell(a[3])]), { x: 0.6, y: 1.5, w: 12.1, colW: [1.7, 6.8, 2, 1.6], rowH: 0.48 });
  }

  await pptx.writeFile({ fileName: out });
  console.log(`Wrote ${out}\n  ${r.staff.length} staff, ${months.length} months, ${checks.length} checks; Net Sales ${Object.keys(net).filter(k => k !== 'partial').length ? 'loaded' : 'not loaded'}.`);
})().catch(e => { console.error(e); process.exit(1); });
