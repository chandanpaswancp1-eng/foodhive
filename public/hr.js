/* HR: staff, pay and compliance from the monthly staff salary sheet
   ("FOODHIVE STAFF SALARY FTM <MON><YEAR>.xlsx"). Shared by the browser (the
   HR page, #hr), the server (/api/hr on Vercel and in server.js) and
   scripts/hr-deck.js, like finance-entries.js.

   Privacy: the sheet carries bank IBANs, passport and Emirates ID numbers,
   MOL numbers and mobile numbers. parseWorkbook keeps none of them: each
   becomes { onFile, last4 }, enough for HR to see what is missing (no IBAN
   means no WPS payment) without the number. The browser parses the file, so
   full numbers never leave the computer; the server keeps only whitelisted
   fields (cleanRoster) and refuses anything shaped like an IBAN, passport or
   Emirates ID (validateRoster). The stored roster is read and written only
   with the HR PIN (api/hr.js).

   Rules, as the sheet's own pay shows them:
   - A joiner's first month is pro-rata on a 30-day month: package × days ÷ 30,
     days counted from the joining day to the month's end, on either the
     calendar month (Aug: 31 − 17 + 1 = 15) or a 30-day month (Oct: 30 − 26 + 1
     = 5). Both are accepted; anything else is listed as a check.
   - Standard split of the package: 40% basic, 30% housing, 20% travel,
     10% other.
   - UAE estimates (labelled as estimates): end-of-service gratuity is a
     provision accrued from the first day (payable only after one year):
     21 days' basic a year for the first 5 years, 30 days a year after,
     never more than 2 years' total pay; annual leave accrues 30 days a
     year from the first day (a provision; taking it starts at 6 months),
     paid on basic + housing, assuming none taken; probation ends 6 months
     after joining. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHHR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 86400000;
  const DOC_KEY = 'hr_roster.json';
  const PAYROLL_KEY = 'hr_payroll.json';
  const MAX_STAFF = 500;
  const SPLIT = { basic: 0.4, housing: 0.3, travel: 0.2, other: 0.1 };
  const TEAMS = ['Motor City', 'Jaddaf', 'Central Kitchen', 'Head Office'];
  // Where a person works: one of the two kitchens (user, 5 Dec 2026). Picked on
  // the dashboard and kept in the roster's `locations` (staff id -> kitchen),
  // which a new salary sheet never overwrites; without a pick, the team sheet's
  // kitchen team gives it. Central Kitchen / Head Office staff have none until
  // one is picked.
  const LOCATIONS = ['Motor City', 'Jaddaf'];
  const teamLocation = t => (LOCATIONS.includes(t) ? t : '');
  function cleanLocations(m, ids) {
    const out = {};
    Object.entries(m || {}).forEach(([id, loc]) => { if (ids.has(id) && LOCATIONS.includes(loc)) out[id] = loc; });
    return out;
  }
  // Each person gets `location` (picked, else from the team) and `locationSet`.
  function applyLocations(roster) {
    if (!roster || !roster.staff) return roster;
    const m = roster.locations || {};
    return Object.assign({}, roster, { staff: roster.staff.map(p => Object.assign({}, p, { location: m[p.id] || teamLocation(p.team), locationSet: !!m[p.id] })) });
  }
  // Corrections typed on the dashboard (user, 5 Dec 2026): role, station and
  // the amount paid in a month. Kept in the roster's `edits` (staff id ->
  // { role, station, paid: { YYYY-MM: amount } }); a new salary sheet never
  // overwrites them; "Reset to sheet" clears a person's. GET applies them on
  // top of the sheet (applyEdits), and hr_payroll.json totals include them.
  function cleanEdits(e, ids, months) {
    const out = {};
    Object.entries(e || {}).forEach(([id, x]) => {
      if (!ids.has(id) || !x || typeof x !== 'object') return;
      const o = {};
      if (typeof x.role === 'string' && clean(x.role)) o.role = clean(x.role).slice(0, 60);
      if (typeof x.station === 'string') o.station = clean(x.station).slice(0, 40);
      const paid = {};
      Object.entries(x.paid || {}).forEach(([m, v]) => { const n = num(v); if (months.includes(m) && n != null && n >= 0 && n < 1e6) paid[m] = round2(n); });
      if (Object.keys(paid).length) o.paid = paid;
      if (Object.keys(o).length) { o.at = +x.at || Date.now(); out[id] = o; }
    });
    return out;
  }
  // null when fine: { staffId, role?, station?, paid?: { month: amount | null }, reset? }.
  function validateEdit(u, roster) {
    if (!u || typeof u !== 'object') return 'Expected the change';
    const p = ((roster && roster.staff) || []).find(x => x.id === String(u.staffId || ''));
    if (!p) return 'Not on the roster';
    if (u.reset) return null;
    if (u.role != null && (typeof u.role !== 'string' || !clean(u.role) || clean(u.role).length > 60)) return 'Role must be 1–60 characters';
    if (u.station != null && (typeof u.station !== 'string' || clean(u.station).length > 40)) return 'Station must be at most 40 characters';
    if ((u.role && leaks(u.role)) || (u.station && leaks(u.station))) return 'That looks like an identity or account number';
    const paid = u.paid || {};
    for (const [m, v] of Object.entries(paid)) {
      if (!(roster.months || []).includes(m)) return `${m} is not a month on the salary sheet`;
      if (v != null && !(typeof v === 'number' && isFinite(v) && v >= 0 && v < 1e6)) return 'Paid must be a number from 0';
    }
    if (u.role == null && u.station == null && !Object.keys(paid).length) return 'Nothing to change';
    return null;
  }
  // Applies one validated change; a value equal to the sheet's clears that edit.
  function addEdit(edits, u, sheetPerson) {
    const out = Object.assign({}, edits || {});
    if (u.reset) { delete out[u.staffId]; return out; }
    const o = Object.assign({}, out[u.staffId] || {}, { paid: Object.assign({}, (out[u.staffId] || {}).paid) });
    if (u.role != null) { if (clean(u.role) === (sheetPerson.role || '')) delete o.role; else o.role = clean(u.role); }
    if (u.station != null) { if (clean(u.station) === (sheetPerson.station || '')) delete o.station; else o.station = clean(u.station); }
    Object.entries(u.paid || {}).forEach(([m, v]) => { const sv = sheetPerson.paid ? sheetPerson.paid[m] : null; if (v == null || (sv != null && Math.abs(sv - v) < 0.005)) delete o.paid[m]; else o.paid[m] = round2(v); });
    if (!Object.keys(o.paid).length) delete o.paid;
    o.at = Date.now();
    if (Object.keys(o).length > 1) out[u.staffId] = o; else delete out[u.staffId];
    return out;
  }
  // Sheet values with dashboard edits on top; `p.edited` lists them and
  // `p.sheet` keeps what the sheet said.
  function applyEdits(roster) {
    if (!roster || !roster.staff || !roster.edits) return roster;
    const staff = roster.staff.map(p => {
      const e = roster.edits[p.id];
      if (!e) return p;
      const q = Object.assign({}, p, { paid: Object.assign({}, p.paid), edited: { at: e.at, paid: {} }, sheet: { paid: {} } });
      if (e.role != null) { q.sheet.role = p.role; q.role = e.role; q.edited.role = true; }
      if (e.station != null) { q.sheet.station = p.station; q.station = e.station; q.edited.station = true; }
      Object.entries(e.paid || {}).forEach(([m, v]) => { q.sheet.paid[m] = p.paid[m]; q.paid[m] = v; q.edited.paid[m] = true; });
      return q;
    });
    return Object.assign({}, roster, { staff });
  }
  // null when fine: { staffIds: [...], location: 'Motor City' | 'Jaddaf' | '' ('' = back to the team sheet) }.
  function validateLocationUpdate(u, roster) {
    if (!u || !Array.isArray(u.staffIds) || !u.staffIds.length) return 'Pick at least one person';
    if (u.staffIds.length > MAX_STAFF) return `At most ${MAX_STAFF} staff`;
    if (u.location !== '' && !LOCATIONS.includes(u.location)) return `Location must be ${LOCATIONS.join(' or ')}`;
    const ids = new Set(((roster && roster.staff) || []).map(p => p.id));
    const bad = u.staffIds.filter(id => !ids.has(String(id)));
    return bad.length ? `Not on the roster: ${bad.slice(0, 5).join(', ')}` : null;
  }
  function setLocations(locations, u) {
    const out = Object.assign({}, locations || {});
    u.staffIds.forEach(id => { if (u.location) out[String(id)] = u.location; else delete out[String(id)]; });
    return out;
  }
  const DOCS = ['iban', 'passport', 'eid', 'mol', 'companyMol', 'mobile'];
  const DOC_LABEL = { iban: 'Bank IBAN', passport: 'Passport', eid: 'Emirates ID', mol: 'MOL number', companyMol: 'Company MOL ID', mobile: 'Mobile' };
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const round2 = n => Math.round((+n || 0) * 100) / 100;
  const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const isMonth = v => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
  const daysInMonth = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  const monthEnd = m => `${m}-${String(daysInMonth(m)).padStart(2, '0')}`;
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
  const addMonthsToDate = (d, n) => {
    const t = new Date(d + 'T00:00:00Z');
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + n, day = t.getUTCDate();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
  };

  // A spreadsheet date: an Excel serial, a Date, or text (YYYY-MM-DD or D/M/YYYY).
  function toDate(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * DAY).toISOString().slice(0, 10);
    // A Date read in any time zone: the nearest midnight is the day meant.
    if (v instanceof Date && !isNaN(v)) return new Date(Math.round(v.getTime() / DAY) * DAY).toISOString().slice(0, 10);
    const s = clean(v);
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  }
  const num = v => {
    if (v == null || v === '') return null;
    // Accounting negatives "(1,200)" read as −1200 (they came back positive).
    const t = String(v).trim(), neg = typeof v !== 'number' && /^\(.*\)$/.test(t);
    const n = typeof v === 'number' ? v : parseFloat(t.replace(/[^0-9.-]/g, '')) * (neg ? -1 : 1);
    return isFinite(n) ? round2(n) : null;
  };
  // An identity document: only whether it is on file and its last 4 characters.
  function docFlag(v) {
    const s = clean(v).replace(/^iban\s*:?\s*/i, '');
    if (!s || /^(n\/?a|na|nil|none|-|0)$/i.test(s)) return { onFile: false, last4: '' };
    const alnum = s.replace(/[^a-z0-9]/gi, '');
    return { onFile: alnum.length >= 4, last4: alnum.slice(-4).toUpperCase() };
  }

  const FIELD = {
    'first name': 'firstName', 'last name': 'lastName', 'employee id': 'id', 'emp id': 'id', 'designation': 'role', 'position': 'role',
    'joining date': 'joiningDate', 'date of joining': 'joiningDate', 'nationality': 'nationality',
    'basic salary': 'basic', 'basic': 'basic', 'housing allowance': 'housing', 'travel allowance': 'travel', 'transport allowance': 'travel',
    'other allowances': 'other', 'other allowance': 'other', 'total': 'total', 'total salary': 'total', 'visa status': 'visaStatus',
    'company mol id': 'companyMol', 'mol number': 'mol', 'mol no': 'mol', 'bank account no': 'iban', 'iban': 'iban',
    'passport no': 'passport', 'passport number': 'passport', 'eid no': 'eid', 'emirates id': 'eid', 'mobile no': 'mobile', 'mobile': 'mobile'
  };
  // "Salary FTM Nov-2026" -> '2026-11'
  function payMonth(h) {
    const m = /salary\s*(?:ftm)?\s*([a-z]{3})[a-z]*[\s-]*(\d{4})/i.exec(clean(h));
    if (!m) return null;
    const i = MONTHS.indexOf(m[1].toLowerCase());
    return i < 0 ? null : `${m[2]}-${String(i + 1).padStart(2, '0')}`;
  }

  // The staff sheet: the one whose header row names Employee ID and First Name.
  function findHeader(rows) {
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const h = (rows[i] || []).map(norm);
      if (h.includes('employee id') && (h.includes('first name') || h.includes('name'))) return i;
    }
    return -1;
  }

  // Team sheet: columns headed DMC / Al Jaddaf Team / CK Team, each followed
  // by a Stations column. Station "CK" is the central kitchen, "HO" head office.
  const TEAM_HEAD = [[/^dmc$|motor ?city/, 'Motor City'], [/jaddaf/, 'Jaddaf'], [/^ck( team)?$|central kitchen/, 'Central Kitchen'], [/^ho$|head office/, 'Head Office']];
  function readTeams(rows) {
    const out = [];
    let hr = -1, cols = [];
    for (let i = 0; i < Math.min(rows.length, 10) && hr < 0; i++) {
      const found = [];
      (rows[i] || []).forEach((c, j) => { const n = norm(c); const t = TEAM_HEAD.find(([re]) => re.test(n)); if (t) found.push({ col: j, team: t[1] }); });
      if (found.length >= 2) { hr = i; cols = found; }
    }
    if (hr < 0) return out;
    const header = rows[hr] || [];
    for (let i = hr + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      cols.forEach((c, k) => {
        const name = clean(r[c.col]);
        if (!name || /^\d+$/.test(name)) return;
        const hasStation = norm(header[c.col + 1]) === 'stations' || norm(header[c.col + 1]) === 'station';
        const station = hasStation ? clean(r[c.col + 1]) : '';
        // Free text after the last team's columns (e.g. "Ask Amar", "confirm ... visa").
        const after = k === cols.length - 1 ? r.slice(c.col + 1).map(clean).filter(Boolean).join('; ') : '';
        const team = /^ck$/i.test(station) ? 'Central Kitchen' : /^ho$/i.test(station) ? 'Head Office' : c.team;
        out.push({ name, team, station: /^(ck|ho)$/i.test(station) ? '' : station, note: after.slice(0, 200) });
      });
    }
    return out;
  }

  // sheets: [{ name, rows: [[cell, ...], ...] }] (SheetJS header:1 rows).
  // Returns { staff, months, unmatched, sheetTotals, warnings } with no
  // identity numbers in it.
  function parseWorkbook(sheets, { fileName = '' } = {}) {
    const warnings = [];
    let staffSheet = null, h = -1;
    for (const s of sheets || []) { const i = findHeader(s.rows || []); if (i >= 0) { staffSheet = s; h = i; break; } }
    if (!staffSheet) return { error: 'No staff sheet found: a sheet needs a header row with "Employee ID" and "First Name".' };
    const header = staffSheet.rows[h] || [];
    const map = header.map(c => FIELD[norm(c)] || (payMonth(c) ? 'pay:' + payMonth(c) : null));
    const months = [...new Set(map.filter(k => k && k.startsWith('pay:')).map(k => k.slice(4)))].sort();
    if (!map.includes('id') || !map.includes('total')) return { error: 'The staff sheet needs "Employee ID" and "Total" columns.' };
    const staff = [];
    let sheetTotals = null;
    for (const r of staffSheet.rows.slice(h + 1)) {
      const raw = {};
      map.forEach((k, j) => { if (k && raw[k] === undefined) raw[k] = r[j]; });
      const id = clean(raw.id), first = clean(raw.firstName), last = clean(raw.lastName);
      if (!id && !first && !last) {
        // The sheet's own total row (no name): keep its totals to cross-check.
        if (num(raw.total)) {
          sheetTotals = { package: num(raw.total), paid: {} };
          months.forEach(m => { sheetTotals.paid[m] = num(raw['pay:' + m]); });
        }
        continue;
      }
      const p = {
        id: id.slice(0, 20), firstName: first.slice(0, 60), lastName: last.slice(0, 80), role: clean(raw.role).slice(0, 60),
        joiningDate: toDate(raw.joiningDate), nationality: clean(raw.nationality).slice(0, 40), visaStatus: clean(raw.visaStatus).slice(0, 40),
        basic: num(raw.basic) || 0, housing: num(raw.housing) || 0, travel: num(raw.travel) || 0, other: num(raw.other) || 0, total: num(raw.total) || 0,
        paid: {}, docs: {}, team: '', station: ''
      };
      months.forEach(m => { const v = num(raw['pay:' + m]); p.paid[m] = v; });
      DOCS.forEach(d => { p.docs[d] = docFlag(raw[d]); });
      if (!p.joiningDate) warnings.push(`${p.id || first}: joining date not readable`);
      staff.push(p);
    }
    // Teams: match each listed first name to one employee (exact first name,
    // else a unique name that starts with it, e.g. "Gopi" -> Gopinathan).
    const unmatched = [];
    for (const s of sheets || []) {
      if (s === staffSheet) continue;
      for (const t of readTeams(s.rows || [])) {
        const n = norm(t.name);
        let hits = staff.filter(p => norm(p.firstName) === n);
        if (!hits.length && n.length >= 3) hits = staff.filter(p => norm(p.firstName).startsWith(n));
        if (hits.length === 1) {
          const p = hits[0];
          // The first listing sets the team; a later one only fills a missing station.
          if (!p.team) { p.team = t.team; p.station = t.station; } else if (!p.station && t.station) p.station = t.station;
        } else if (!unmatched.some(u => norm(u.name) === n)) unmatched.push({ name: t.name.slice(0, 40), team: t.team, station: t.station, note: t.note, reason: hits.length ? 'More than one employee has this first name' : 'Not on the salary sheet' });
      }
    }
    return { staff, months, unmatched, sheetTotals, warnings, fileName: clean(fileName).slice(0, 120) };
  }

  // ---------- figures ----------
  const fullName = p => clean(`${p.firstName} ${p.lastName}`);
  const activeIn = (p, m) => !!p.joiningDate && p.joiningDate <= monthEnd(m);
  function monthlyTotals(roster) {
    const out = {};
    (roster.months || []).forEach(m => { out[m] = round2((roster.staff || []).reduce((s, p) => s + (+p.paid[m] || 0), 0)); });
    return out;
  }
  // What a month's pay should be: full package, nothing before joining, or
  // pro-rata in the joining month (both day counts the sheet uses).
  function expectedPay(p, m) {
    if (!p.joiningDate || p.joiningDate > monthEnd(m)) return { kind: 'before', amounts: [0] };
    // Joined on the 1st: a whole month, not a pro-rata of the calendar days.
    if (p.joiningDate < m + '-01' || p.joiningDate.slice(8, 10) === '01') return { kind: 'full', amounts: [p.total] };
    const day = +p.joiningDate.slice(8, 10);
    const cal = daysInMonth(m) - day + 1, thirty = Math.max(0, 30 - day + 1);
    return { kind: 'joiner', days: [cal, thirty], amounts: [...new Set([round2(p.total * Math.min(cal, 30) / 30), round2(p.total * thirty / 30)])] };
  }
  const serviceDays = (p, asOf) => (p.joiningDate && p.joiningDate <= asOf ? dayDiff(p.joiningDate, asOf) + 1 : 0);
  // Estimates as of a day (see the header for the rules).
  // 21 days' basic a year for the first 5 years, 30 after; capped at 2 years' pay.
  const gratuity = (p, asOf) => {
    const years = serviceDays(p, asOf) / 365, daily = (p.basic || 0) / 30;
    const g = daily * 21 * Math.min(years, 5) + daily * 30 * Math.max(0, years - 5);
    return round2(Math.min(g, (p.total || 0) * 24 || g));
  };
  const leaveDays = (p, asOf) => Math.round(30 * serviceDays(p, asOf) / 365 * 10) / 10;
  const leaveValue = (p, asOf) => round2((p.basic + p.housing) / 30 * leaveDays(p, asOf));
  // The month's share of end-of-service gratuity and leave: the value at the
  // month's end less the value at the previous month's end (expensed as earned,
  // so the P&L carries the cost of benefits in the month they are earned).
  // Zero before joining. Uses the current basic and housing, so it is an estimate.
  const provisionSplit = (p, m) => {
    const none = { gratuity: 0, leave: 0 };
    if (!p.joiningDate || !activeIn(p, m)) return none;
    const [y, mo] = m.split('-').map(Number);
    const prevEnd = mo === 1 ? `${y - 1}-12-31` : monthEnd(`${y}-${String(mo - 1).padStart(2, '0')}`);
    const at = (fn, d) => (d < p.joiningDate ? 0 : fn(p, d));
    return {
      gratuity: round2(at(gratuity, monthEnd(m)) - at(gratuity, prevEnd)),
      leave: round2(at(leaveValue, monthEnd(m)) - at(leaveValue, prevEnd))
    };
  };
  const provisionFor = (p, m) => { const v = provisionSplit(p, m); return round2(v.gratuity + v.leave); };
  const probationEnd = p => (p.joiningDate ? addMonthsToDate(p.joiningDate, 6) : null);

  // Every check, each { severity: 'error'|'warn'|'info', area, who, id, issue, action }.
  function checks(roster, { asOf, docs, absence, absenceMonths } = {}) {
    const out = [];
    const add = (severity, area, p, issue, action) => out.push({ severity, area, who: p ? fullName(p) : '', id: p ? p.id : '', issue, action });
    const months = roster.months || [];
    for (const p of roster.staff || []) {
      // Pay against the package and the joining date.
      for (const m of months) {
        const paid = p.paid[m];
        const e = expectedPay(p, m);
        const label = monthLabel(m);
        if (e.kind === 'before') { if (paid > 0) add('error', 'Pay', p, `Paid ${fmt(paid)} for ${label}, before joining on ${p.joiningDate}.`, 'Check the month: it may belong to another employee or month.'); continue; }
        if (paid == null) { add('error', 'Pay', p, `No pay recorded for ${label} (joined ${p.joiningDate}; expected ${fmt(e.amounts[0])}).`, 'Confirm whether it was paid; fill the sheet.'); continue; }
        if (!e.amounts.some(a => Math.abs(a - paid) <= 1)) {
          const diff = round2(paid - e.amounts[0]);
          add(diff > 0 ? 'warn' : 'error', 'Pay', p, `${label}: paid ${fmt(paid)}, expected ${e.amounts.map(fmt).join(' or ')}${e.kind === 'joiner' ? ' (joining month, pro-rata)' : ''}: ${diff > 0 ? '+' : ''}${fmt(diff)}.`, diff > 0 ? 'Record the reason (overtime, arrears, bonus) or correct it.' : 'Check for unpaid days or deductions and record the reason.');
        }
      }
      // Package adds up and follows the standard split.
      const parts = round2(p.basic + p.housing + p.travel + p.other);
      if (Math.abs(parts - p.total) > 1) add('error', 'Salary', p, `Components add up to ${fmt(parts)}, but the total is ${fmt(p.total)}.`, 'Correct the breakdown in the contract record.');
      else if (p.total && Object.keys(SPLIT).some(k => Math.abs(p[k] - p.total * SPLIT[k]) > 1)) add('info', 'Salary', p, `Non-standard split: basic ${pct(p.basic / p.total)}, housing ${pct(p.housing / p.total)}, travel ${pct(p.travel / p.total)}, other ${pct(p.other / p.total)} (standard 40/30/20/10).`, 'Fine if the contract says so; basic drives gratuity and leave pay.');
      // Documents.
      if (!p.docs.iban.onFile) add('error', 'WPS', p, 'No bank IBAN on file.', 'Collect the IBAN: salary cannot go through WPS without it.');
      if (!p.docs.eid.onFile) add('warn', 'Documents', p, 'No Emirates ID number.', 'Follow up the Emirates ID application.');
      if (!p.docs.mol.onFile) add('warn', 'Documents', p, 'No MOL (work permit) number.', 'Complete the MOHRE work permit.');
      if (!p.docs.passport.onFile) add('warn', 'Documents', p, 'No passport number.', 'Collect a passport copy.');
      if (p.visaStatus && !/^done$/i.test(p.visaStatus)) add('warn', 'Visa', p, `Visa status: ${p.visaStatus}.`, 'Track to completion; working without a visa risks MOHRE fines.');
      if (!p.team) add('info', 'Teams', p, 'Not on the team / station sheet.', 'Assign a branch and station.');
    }
    for (const u of roster.unmatched || []) {
    add('warn', 'Teams', null, `${u.name} (${u.team}${u.station ? ', ' + u.station : ''}) is on the team sheet but ${u.reason === 'Not on the salary sheet' ? 'not on the salary sheet' : 'matches more than one employee'}${u.note ? ` — note: ${u.note}` : ''}.`, 'Add to payroll with a visa, or remove from the rota.');
      out[out.length - 1].teamName = u.name;
    }
    if (roster.sheetTotals) {
      const t = monthlyTotals(roster);
      const pk = round2((roster.staff || []).reduce((s, p) => s + p.total, 0));
      if (roster.sheetTotals.package != null && Math.abs(roster.sheetTotals.package - pk) > 1) add('error', 'Sheet', null, `The sheet's total package is ${fmt(roster.sheetTotals.package)}, but its rows add up to ${fmt(pk)}.`, 'Fix the total row formula.');
      months.forEach(m => { const s = roster.sheetTotals.paid[m]; if (s != null && Math.abs(s - t[m]) > 1) add('error', 'Sheet', null, `The sheet's ${monthLabel(m)} total is ${fmt(s)}, but its rows add up to ${fmt(t[m])}.`, 'Fix the total row formula.'); });
    }
    if (asOf) for (const p of roster.staff || []) {
      const pe = probationEnd(p);
      if (pe && pe >= asOf && dayDiff(asOf, pe) <= 30) add('info', 'Probation', p, `Probation ends ${pe}.`, 'Review and confirm, extend or end before that day.');
    }
    if (asOf && docs) docChecks(roster, docs, asOf, add);
    if (absence) absenceChecks(roster, absence, absenceMonths || (roster.months || []).slice(-1), add);
    const rank = { error: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.area.localeCompare(b.area) || a.who.localeCompare(b.who));
  }

  // Headline figures for a month, as of asOf (default: the month's end).
  function summary(roster, month, { asOf, team } = {}) {
    const end = monthEnd(month);
    const at = asOf && asOf < end ? asOf : end;
    const staff = (roster.staff || []).filter(p => !team || team === 'All' || p.team === team || (Array.isArray(team) && team.includes(p.team)));
    const active = staff.filter(p => activeIn(p, month));
    const joiners = active.filter(p => p.joiningDate >= month + '-01');
    const pk = round2(active.reduce((s, p) => s + p.total, 0));
    const paid = round2(staff.reduce((s, p) => s + (+(p.paid[month]) || 0), 0));
    const started = active.filter(p => p.joiningDate && p.joiningDate <= at);
    const tenure = started.length ? started.reduce((s, p) => s + serviceDays(p, at), 0) / started.length / 30.4375 : 0;
    const count = f => active.filter(f).length;
    return {
      month, asOf: at, headcount: active.length, joiners: joiners.length, joinerNames: joiners.map(fullName),
      package: pk, paid, hasPay: (roster.months || []).includes(month), avgPackage: active.length ? round2(pk / active.length) : 0,
      basicShare: pk ? active.reduce((s, p) => s + p.basic, 0) / pk : null, avgTenureMonths: Math.round(tenure * 10) / 10,
      gratuity: round2(active.reduce((s, p) => s + gratuity(p, at), 0)), leaveValue: round2(active.reduce((s, p) => s + leaveValue(p, at), 0)),
      noIban: count(p => !p.docs.iban.onFile), noEid: count(p => !p.docs.eid.onFile), noMol: count(p => !p.docs.mol.onFile),
      visaPending: count(p => !/^done$/i.test(String(p.visaStatus || '').trim())), // a blank status is not Done, so it is pending
      probationSoon: count(p => { const pe = probationEnd(p); return pe && pe >= at && dayDiff(at, pe) <= 30; }),
      inProbation: count(p => { const pe = probationEnd(p); return !!p.joiningDate && p.joiningDate <= at && pe && pe > at; })
    };
  }

  // ---------- storage checks (server) ----------
  const STAFF_KEYS = ['id', 'firstName', 'lastName', 'role', 'joiningDate', 'nationality', 'visaStatus', 'basic', 'housing', 'travel', 'other', 'total', 'paid', 'docs', 'team', 'station'];
  // Numbers that must never be stored: IBANs, Emirates IDs, passport-like
  // codes and long digit runs (account, MOL, phone numbers).
  const LEAK = [/\bAE\d{2}\s?\d{3}/i, /784[-\s]?\d{4}[-\s]?\d{7}/, /\d{9,}/, /\b[A-Z]{1,2}\d{6,8}[A-Z]?\b/];
  function leaks(s) { return LEAK.some(re => re.test(String(s))); }
  function cleanRoster(doc) {
    const months = ((doc && doc.months) || []).filter(isMonth).sort().slice(-36);
    const str = (v, n) => clean(v).slice(0, n);
    const staff = ((doc && doc.staff) || []).slice(0, MAX_STAFF).map(p => {
      const o = {};
      o.id = str(p.id, 20); o.firstName = str(p.firstName, 60); o.lastName = str(p.lastName, 80); o.role = str(p.role, 60);
      o.joiningDate = isDate(p.joiningDate) ? p.joiningDate : null; o.nationality = str(p.nationality, 40); o.visaStatus = str(p.visaStatus, 40);
      ['basic', 'housing', 'travel', 'other', 'total'].forEach(k => { o[k] = num(p[k]) || 0; });
      o.paid = {}; months.forEach(m => { const v = p.paid ? num(p.paid[m]) : null; o.paid[m] = v; });
      o.docs = {}; DOCS.forEach(d => { const f = (p.docs && p.docs[d]) || {}; o.docs[d] = { onFile: !!f.onFile, last4: String(f.last4 || '').replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase() }; });
      o.team = TEAMS.includes(p.team) ? p.team : ''; o.station = str(p.station, 40);
      return o;
    });
    const cu = u => ({ name: str(u.name, 40), team: TEAMS.includes(u.team) ? u.team : '', station: str(u.station, 40), note: str(u.note, 200), reason: str(u.reason, 60) });
    // Team-sheet names HR removed stay removed when the sheet is uploaded again.
    const removedUnmatched = ((doc && doc.removedUnmatched) || []).slice(0, 100).map(cu);
    const gone = new Set(removedUnmatched.map(u => u.name.toLowerCase()));
    const unmatched = ((doc && doc.unmatched) || []).slice(0, 100).map(cu).filter(u => !gone.has(u.name.toLowerCase()));
    const st = doc && doc.sheetTotals;
    const sheetTotals = st ? { package: num(st.package), paid: Object.fromEntries(months.map(m => [m, st.paid ? num(st.paid[m]) : null])) } : null;
    const ids = new Set(staff.map(p => p.id));
    const fromScans = cleanScans(doc && doc.fromScans, ids);
    const locations = cleanLocations(doc && doc.locations, ids);
    const edits = cleanEdits(doc && doc.edits, ids, months);
    return { version: 1, fileName: str(doc && doc.fileName, 120), months, staff, unmatched, removedUnmatched, sheetTotals, fromScans, locations, edits };
  }
  // null when fine, else the reason it is refused.
  function validateRoster(doc) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.staff)) return 'Expected { staff: [...] }';
    if (!doc.staff.length) return 'No staff in the upload';
    if (doc.staff.length > MAX_STAFF) return `At most ${MAX_STAFF} staff`;
    for (const p of doc.staff) {
      if (!p || typeof p !== 'object') return 'Every staff entry must be an object';
      const extra = Object.keys(p).filter(k => !STAFF_KEYS.includes(k));
      if (extra.length) return `Field${extra.length > 1 ? 's' : ''} not allowed: ${extra.join(', ')} (identity numbers are never stored)`;
      for (const k of ['id', 'firstName', 'lastName', 'role', 'nationality', 'visaStatus', 'station']) if (p[k] != null && leaks(p[k]) && k !== 'id') return `${k} of ${p.id || '?'} looks like an identity or account number`;
      if (p.docs) for (const d of Object.keys(p.docs)) { if (!DOCS.includes(d)) return `Unknown document ${d}`; const f = p.docs[d] || {}; if (String(f.last4 || '').length > 4) return 'Only the last 4 characters of a document may be stored'; }
    }
    for (const u of (doc.unmatched || []).concat(doc.removedUnmatched || [])) if (leaks(u.name) || leaks(u.note)) return 'A team-sheet note looks like an identity or account number';
    return null;
  }




  // ---------- attendance: absences and the month's salary ----------
  // One document per month, hr_absence_YYYY-MM.json = { month, days: { staffId:
  // { 'YYYY-MM-DD': code } }, notes: { staffId: text }, updatedAt }, plus the
  // list of months that have one (hr_absence_months.json). Pages work on the
  // months merged (mergeAbsence): { days: { staffId: { date: code } },
  // notes: { staffId: { 'YYYY-MM': text } } }. Deduction for an
  // unpaid day = package ÷ days in that month. UAE defaults: annual leave is
  // paid against its balance; sick leave per service year (from each joining
  // anniversary) is 15 days full pay, 30 half pay, then unpaid, and unpaid
  // during probation.
  const ABSENCE_INDEX = 'hr_absence_months.json';
  const absenceKey = m => `hr_absence_${m}.json`;
  // Month documents ({ 'YYYY-MM': doc }) as one view for the rules.
  function mergeAbsence(byMonth) {
    const out = { days: {}, notes: {}, updatedAt: 0 };
    Object.keys(byMonth || {}).sort().forEach(m => {
      const d = byMonth[m] || {};
      Object.entries(d.days || {}).forEach(([id, x]) => { out.days[id] = Object.assign(out.days[id] || {}, x); });
      Object.entries(d.notes || {}).forEach(([id, t]) => { (out.notes[id] = out.notes[id] || {})[m] = t; });
      out.updatedAt = Math.max(out.updatedAt, d.updatedAt || 0);
    });
    return out;
  }
  const ABSENCE = {
    A: { label: 'Absent', long: 'Absent without leave', unpaid: 1 },
    H: { label: 'Half day', long: 'Half day absent', unpaid: 0.5 },
    U: { label: 'Unpaid leave', long: 'Unpaid leave', unpaid: 1 },
    L: { label: 'Annual leave', long: 'Annual leave (paid)', unpaid: 0 },
    S: { label: 'Sick', long: 'Sick leave', unpaid: null },
    O: { label: 'Off', long: 'Day off / public holiday (paid)', unpaid: 0 }
  };
  const SICK_FULL = 15, SICK_HALF = 30;
  const monthDays = m => Array.from({ length: daysInMonth(m) }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
  // Start of the service year a date falls in (the latest joining anniversary).
  function serviceYearStart(p, date) {
    let y = +date.slice(0, 4);
    let start = `${y}${p.joiningDate.slice(4)}`;
    if (p.joiningDate.slice(5) === '02-29') start = `${y}-02-28`;
    if (start > date) { y--; start = `${y}${p.joiningDate.slice(4)}`; if (p.joiningDate.slice(5) === '02-29') start = `${y}-02-28`; }
    return start < p.joiningDate ? p.joiningDate : start;
  }
  // Pay band of every sick day of a person: { date: 'full'|'half'|'unpaid' }.
  function sickBands(p, days) {
    const out = {};
    const count = {};
    const pe = probationEnd(p);
    Object.keys(days || {}).filter(d => days[d] === 'S').sort().forEach(d => {
      // No joining date means no service year: unpaid, never a crash.
      if (!p.joiningDate || (pe && d < pe)) { out[d] = 'unpaid'; return; }
      const y = serviceYearStart(p, d);
      const n = (count[y] = (count[y] || 0) + 1);
      out[d] = n <= SICK_FULL ? 'full' : n <= SICK_FULL + SICK_HALF ? 'half' : 'unpaid';
    });
    return out;
  }
  // Annual leave earned by a date: 30 days a year from the first day (the same
  // rule as the leave provision, leaveDays), so the balance check and the
  // accrual agree.
  function leaveEarned(p, asOf) {
    if (!p.joiningDate || p.joiningDate > asOf) return 0;
    return leaveDays(p, asOf);
  }
  const leaveTaken = (days, upTo) => Object.keys(days || {}).filter(d => d <= upTo && days[d] === 'L').length;
  // One person's salary for a month from their absences.
  function monthSalary(p, m, days = {}) {
    const e = expectedPay(p, m);
    const base = e.kind === 'before' ? 0 : e.amounts[0];
    // Absence is charged on the same 30-day month as the pro-rata (expectedPay).
    const daily = round2(p.total / 30);
    const bands = sickBands(p, days);
    const c = { A: 0, H: 0, U: 0, L: 0, S: 0, O: 0, sickFull: 0, sickHalf: 0, sickUnpaid: 0 };
    let onRoll = 0;
    monthDays(m).forEach(d => {
      if (!p.joiningDate || d < p.joiningDate) return;
      onRoll++;
      const code = days[d];
      if (!code || !Object.prototype.hasOwnProperty.call(ABSENCE, code)) return;
      c[code]++;
      if (code === 'S') c['sick' + bands[d][0].toUpperCase() + bands[d].slice(1)]++;
    });
    const unpaid = c.A + c.U + 0.5 * c.H + c.sickUnpaid + 0.5 * c.sickHalf;
    const deduction = Math.min(base, round2(daily * unpaid));
    const salary = round2(base - deduction);
    const end = monthEnd(m);
    const earned = leaveEarned(p, end), taken = leaveTaken(days, end);
    const paidOnSheet = p.paid && p.paid[m] != null ? p.paid[m] : null;
    return {
      base, daily, dim: daysInMonth(m), onRoll, worked: onRoll - (c.A + c.U + c.L + c.S + c.O) - 0.5 * c.H,
      days: c, unpaid, deduction, salary, paidOnSheet, diff: paidOnSheet == null ? null : round2(paidOnSheet - salary),
      leave: { earned, taken, balance: round2(earned - taken), over: Math.max(0, round2(taken - earned)) },
      marked: c.A + c.H + c.U + c.L + c.S + c.O > 0
    };
  }
  // Checks from attendance for the given months.
  function absenceChecks(roster, absence, months, add) {
    const all = (absence && absence.days) || {};
    (roster.staff || []).forEach(p => {
      const days = all[p.id] || {};
      (months || []).forEach(m => {
        const r = monthSalary(p, m, days);
        if (!r.marked) return;
        const label = monthLabel(m);
        if (r.paidOnSheet != null && Math.abs(r.diff) > 1) add('warn', 'Attendance', p, `${label}: the sheet paid ${fmt(r.paidOnSheet)}, attendance gives ${fmt(r.salary)} (${fmt(r.unpaid)} unpaid day${r.unpaid === 1 ? '' : 's'}): ${r.diff > 0 ? '+' : ''}${fmt(r.diff)}.`, 'Correct the salary sheet or the absences before paying.');
        if (r.days.A >= 3) add('warn', 'Attendance', p, `${label}: ${r.days.A} days absent without leave.`, 'Follow up; a written warning is usual after repeated absence.');
        // UAE: annual leave can be taken once 6 months are served; it still
        // accrues from day one (the provision), so this is its own check.
        const six = p.joiningDate ? addMonthsToDate(p.joiningDate, 6) : null;
        const early = six ? Object.keys(days).filter(d => d.slice(0, 7) === m && days[d] === 'L' && d < six).length : 0;
        if (early) add('warn', 'Attendance', p, `${label}: ${early} day${early === 1 ? '' : 's'} of annual leave before 6 months of service (from ${six}).`, 'Mark them unpaid leave, or approve as an exception.');
        if (r.leave.over > 0) add('warn', 'Attendance', p, `${label}: annual leave taken ${r.leave.taken} days, earned ${r.leave.earned}; over by ${r.leave.over}.`, 'Approve as advance leave or mark the extra days unpaid.');
      });
    });
  }
  // null when fine, else why the change is refused.
  function validateAbsenceUpdate(u, p, today) {
    if (!u || typeof u !== 'object') return 'Expected the changes';
    if (!p) return 'Not on the roster';
    if (!isMonth(u.month)) return 'Month must be YYYY-MM';
    // Past months are closed: a change there would move an already-paid salary.
    if (u.month < today.slice(0, 7)) return 'Past months are closed: changes are for ' + today.slice(0, 7) + ' onward';
    const set = u.set || {};
    const dates = Object.keys(set);
    if (!dates.length && !u.note) return 'Nothing to change';
    if (dates.length > 62) return 'At most 62 days at a time';
    const limit = new Date(Date.parse(today + 'T00:00:00Z') + 60 * DAY).toISOString().slice(0, 10);
    for (const d of dates) {
      if (!isDate(d)) return `Not a date: ${d}`;
      if (d.slice(0, 7) !== u.month) return `${d} is not in ${u.month}: save each month on its own`;
      if (p.joiningDate && d < p.joiningDate) return `${d} is before ${fullName(p)} joined`;
      if (set[d] === 'S' && !p.joiningDate) return `Sick leave needs ${fullName(p)}'s joining date on the roster`;
      if (d > limit) return `${d} is more than 60 days ahead`;
      if (set[d] !== null && !Object.prototype.hasOwnProperty.call(ABSENCE, set[d])) return `Unknown code ${set[d]}`;
    }
    if (u.note) {
      if (u.note.month !== u.month) return 'The note must be for the same month';
      if (typeof u.note.text !== 'string' || u.note.text.length > 300 || leaks(u.note.text)) return 'The note must be short text without ID or account numbers';
    }
    return null;
  }
  // What the open Attendance page may see of a person (no PIN): never pay,
  // role, nationality, documents, scans or photos.
  const PUBLIC_STAFF = ['id', 'firstName', 'lastName', 'team', 'location', 'joiningDate'];
  const publicStaff = p => Object.fromEntries(PUBLIC_STAFF.map(k => [k, p[k] == null ? '' : p[k]]));
  // "Chrome on iPhone": a short label for the change log (no version numbers).
  function deviceLabel(ua) {
    const u = String(ua || '');
    const b = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : u ? 'Browser' : 'Unknown';
    const o = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : '';
    return o ? `${b} on ${o}` : b;
  }
  // A month's absence document with one update applied.
  function applyAbsence(doc, staffId, u) {
    const out = { month: u.month, days: Object.assign({}, doc && doc.days), notes: Object.assign({}, doc && doc.notes) };
    const mine = Object.assign({}, out.days[staffId]);
    Object.entries(u.set || {}).forEach(([d, c]) => { if (c) mine[d] = c; else delete mine[d]; });
    if (Object.keys(mine).length) out.days[staffId] = mine; else delete out.days[staffId];
    if (u.note) { if (u.note.text.trim()) out.notes[staffId] = u.note.text.trim(); else delete out.notes[staffId]; }
    return out;
  }

  // ---------- roster changes read from document scans ----------
  // HR confirms them on Staff Documents (the reading runs in the browser,
  // public/hr-ocr.js). Stored apart from the sheet's values, as
  // fromScans[staffId] = { visaStatus, nationality, docs: { passport|eid|mol } },
  // each { …, docId, at }, so a new salary sheet keeps them and deleting the
  // document they came from brings the sheet's value back.
  const SCAN_DOCS = ['passport', 'eid', 'mol'];
  const isId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
  function cleanScans(fs, ids) {
    const out = {};
    Object.entries(fs || {}).forEach(([id, f]) => {
      if (ids && !ids.has(id)) return;
      if (!f || typeof f !== 'object') return;
      const o = {};
      const stamp = x => ({ docId: isId(x.docId) ? x.docId : '', at: +x.at || 0 });
      if (f.visaStatus && f.visaStatus.value === 'Done') o.visaStatus = Object.assign({ value: 'Done' }, stamp(f.visaStatus));
      if (f.nationality && typeof f.nationality.value === 'string' && f.nationality.value.trim() && !leaks(f.nationality.value)) o.nationality = Object.assign({ value: clean(f.nationality.value).slice(0, 40) }, stamp(f.nationality));
      if (f.docs) SCAN_DOCS.forEach(k => { const d = f.docs[k]; if (d && d.onFile) { o.docs = o.docs || {}; o.docs[k] = Object.assign({ onFile: true, last4: String(d.last4 || '').replace(/[^A-Z0-9]/gi, '').slice(-4).toUpperCase() }, stamp(d)); } });
      if (Object.keys(o).length) out[id] = o;
    });
    return out;
  }
  // null when fine, else why the change is refused.
  function validateScanUpdate(u) {
    if (!u || typeof u !== 'object') return 'Expected the changes';
    const extra = Object.keys(u).filter(k => !['staffId', 'docId', 'visaStatus', 'nationality', 'docs'].includes(k));
    if (extra.length) return 'Not allowed: ' + extra.join(', ');
    if (!isId(u.staffId) || !isId(u.docId)) return 'Missing employee or document';
    if (u.visaStatus != null && u.visaStatus !== 'Done') return 'Visa status can only be set to Done from a scan';
    if (u.nationality != null && (typeof u.nationality !== 'string' || u.nationality.length > 40 || leaks(u.nationality))) return 'Nationality must be a short name';
    if (u.docs != null) {
      if (typeof u.docs !== 'object') return 'Bad documents';
      for (const [k, d] of Object.entries(u.docs)) {
        if (!SCAN_DOCS.includes(k)) return `Unknown document ${k}`;
        if (!d || d.onFile !== true) return 'A document can only be marked on file';
        if (d.last4 != null && !/^[A-Za-z0-9]{0,4}$/.test(String(d.last4))) return 'Only the last 4 characters of a document number may be kept';
      }
    }
    if (u.visaStatus == null && u.nationality == null && !(u.docs && Object.keys(u.docs).length)) return 'Nothing to change';
    return null;
  }
  // fromScans with one confirmed update merged in.
  function addScan(fromScans, u, at) {
    const out = structuredClone(fromScans || {});
    const o = out[u.staffId] = out[u.staffId] || {};
    const stamp = { docId: u.docId, at };
    if (u.visaStatus) o.visaStatus = Object.assign({ value: 'Done' }, stamp);
    if (u.nationality) o.nationality = Object.assign({ value: u.nationality }, stamp);
    if (u.docs) Object.entries(u.docs).forEach(([k, d]) => { o.docs = o.docs || {}; o.docs[k] = Object.assign({ onFile: true, last4: String(d.last4 || '').toUpperCase() }, stamp); });
    return out;
  }
  // fromScans without anything that came from this document.
  function dropScan(fromScans, docId) {
    const out = {};
    Object.entries(fromScans || {}).forEach(([id, f]) => {
      const o = {};
      if (f.visaStatus && f.visaStatus.docId !== docId) o.visaStatus = f.visaStatus;
      if (f.nationality && f.nationality.docId !== docId) o.nationality = f.nationality;
      if (f.docs) Object.entries(f.docs).forEach(([k, d]) => { if (d.docId !== docId) { o.docs = o.docs || {}; o.docs[k] = d; } });
      if (Object.keys(o).length) out[id] = o;
    });
    return out;
  }
  // The roster as pages see it: the sheet's values with confirmed scan
  // changes on top; p.scan lists what came from a scan and when.
  function applyScans(roster) {
    if (!roster || !roster.staff || !roster.fromScans) return roster;
    const staff = roster.staff.map(p => {
      const f = roster.fromScans[p.id];
      if (!f) return p;
      const q = Object.assign({}, p, { docs: Object.assign({}, p.docs) });
      const scan = [];
      if (f.visaStatus && !/^done$/i.test(p.visaStatus || '')) { scan.push({ field: 'Visa status', from: p.visaStatus || '–', to: 'Done', at: f.visaStatus.at, docId: f.visaStatus.docId }); q.visaStatus = 'Done'; }
      if (f.nationality && f.nationality.value !== p.nationality) { scan.push({ field: 'Nationality', from: p.nationality || '–', to: f.nationality.value, at: f.nationality.at, docId: f.nationality.docId }); q.nationality = f.nationality.value; }
      if (f.docs) Object.entries(f.docs).forEach(([k, d]) => {
        const had = p.docs && p.docs[k];
        if (had && had.onFile && (!d.last4 || had.last4 === d.last4)) return;
        scan.push({ field: DOC_LABEL[k], from: had && had.onFile ? '••' + had.last4 : 'missing', to: '••' + (d.last4 || '????'), at: d.at, docId: d.docId });
        q.docs[k] = { onFile: true, last4: d.last4 || (had && had.last4) || '' };
      });
      if (scan.length) q.scan = scan;
      return q;
    });
    return Object.assign({}, roster, { staff });
  }

  // ---------- staff documents (scans and photos; api/_lib/hr-docs.js) ----------
  // Files are kept privately and served only with the HR PIN. The index holds
  // what HR typed (type, issue and expiry dates, a short label); no document
  // number is ever typed in or read out of a scan.
  const DOCS_KEY = 'hr_docs.json';
  // need: 'all' = everyone should have one; 'visa' = once the visa is done.
  const DOC_TYPES = [
    { key: 'photo', label: 'Photo', expiry: false, need: 'all' },
    { key: 'passport', label: 'Passport', expiry: true, need: 'all', sheet: 'passport' },
    { key: 'visa', label: 'Visa / Residence', expiry: true, need: 'visa' },
    { key: 'eid', label: 'Emirates ID', expiry: true, need: 'visa', sheet: 'eid' },
    { key: 'labour', label: 'Labour card / MOL', expiry: true, need: 'visa', sheet: 'mol' },
    { key: 'insurance', label: 'Medical insurance', expiry: true, need: 'visa' },
    { key: 'contract', label: 'Contract', expiry: false, need: 'all' },
    // Not required of everyone (office staff), so never "Missing"; the Food Safety page lists who has none.
    { key: 'foodsafety', label: 'Food safety certificate', expiry: false, need: null },
    // Dubai Municipality Occupational Health Certificate (food handlers), renewed yearly; not asked of office staff.
    { key: 'healthcard', label: 'Health card', expiry: true, need: null },
    { key: 'other', label: 'Other', expiry: false, need: null }
  ];
  const DOC_TYPE = Object.fromEntries(DOC_TYPES.map(t => [t.key, t]));
  const DOC_STATUS = {
    expired: { label: 'Expired', tone: 'bad', rank: 0 },
    soon30: { label: 'Expires ≤ 30 days', tone: 'bad', rank: 1 },
    soon60: { label: 'Expires ≤ 60 days', tone: 'warn', rank: 2 },
    nodate: { label: 'No expiry date', tone: 'warn', rank: 3 },
    missing: { label: 'Missing', tone: 'miss', rank: 4 },
    valid: { label: 'Valid', tone: 'ok', rank: 5 },
    na: { label: 'Not needed yet', tone: 'na', rank: 6 }
  };
  const visaDone = p => /^done$/i.test(p.visaStatus || '');
  const docNeeded = (t, p) => (t.need === 'all' || (t.need === 'visa' && visaDone(p)));
  function docStatus(d, asOf) {
    const t = DOC_TYPE[d.type] || DOC_TYPE.other;
    if (!d.expiry) return t.expiry ? 'nodate' : 'valid';
    if (d.expiry < asOf) return 'expired';
    const left = dayDiff(asOf, d.expiry);
    return left <= 30 ? 'soon30' : left <= 60 ? 'soon60' : 'valid';
  }
  const daysLeft = (d, asOf) => (d.expiry ? (d.expiry < asOf ? -dayDiff(d.expiry, asOf) : dayDiff(asOf, d.expiry)) : null);
  // Per person: every document by type (newest first) and one cell per type
  // with its status; counts across everyone.
  function docSummary(roster, docs, asOf) {
    const byStaff = {};
    (docs || []).forEach(d => { (byStaff[d.staffId] = byStaff[d.staffId] || []).push(d); });
    const counts = { files: 0, people: 0, complete: 0, photos: 0 };
    Object.keys(DOC_STATUS).forEach(k => { counts[k] = 0; });
    const people = (roster.staff || []).map(p => {
      const mine = (byStaff[p.id] || []).slice().sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
      const cells = {};
      DOC_TYPES.forEach(t => {
        const list = mine.filter(d => d.type === t.key);
        // The document that counts: the dated one expiring last (a renewal beats
        // the old copy). An undated upload never hides a dated one.
        const dated = list.filter(d => d.expiry);
        const best = (dated.length ? dated : list).slice().sort((a, b) => String(b.expiry || '').localeCompare(String(a.expiry || '')))[0] || null;
        const status = best ? docStatus(best, asOf) : docNeeded(t, p) ? 'missing' : 'na';
        cells[t.key] = { type: t.key, status, doc: best, list, onSheet: t.sheet ? !!(p.docs && p.docs[t.sheet] && p.docs[t.sheet].onFile) : null, left: best ? daysLeft(best, asOf) : null };
        if (t.key !== 'other' || best) counts[status] = (counts[status] || 0) + 1;
      });
      counts.files += mine.length;
      if (mine.length) counts.people++;
      if (cells.photo.doc) counts.photos++;
      const worst = DOC_TYPES.map(t => cells[t.key].status).sort((a, b) => DOC_STATUS[a].rank - DOC_STATUS[b].rank)[0];
      const complete = DOC_TYPES.every(t => !['missing', 'expired', 'nodate'].includes(cells[t.key].status));
      if (complete) counts.complete++;
      return { p, docs: mine, cells, worst, complete, photo: cells.photo.doc };
    });
    return { people, counts };
  }
  // Checks from the documents (added to checks() when given opts.docs).
  function docChecks(roster, docs, asOf, add) {
    const { people } = docSummary(roster, docs, asOf);
    people.forEach(({ p, cells }) => {
      const missing = [];
      DOC_TYPES.forEach(t => {
        const c = cells[t.key];
        if (c.status === 'expired') add('error', 'Expiry', p, `${t.label} expired on ${c.doc.expiry}.`, 'Renew it now and upload the new copy.');
        else if (c.status === 'soon30') add('warn', 'Expiry', p, `${t.label} expires on ${c.doc.expiry} (${c.left} days).`, 'Start the renewal now.');
        else if (c.status === 'nodate') add('info', 'Scans', p, `${t.label} scan has no expiry date.`, 'Add the expiry date on Staff Documents.');
        else if (c.status === 'missing') missing.push(t.label);
      });
      if (missing.length) add('info', 'Scans', p, `No scan of: ${missing.join(', ')}.`, 'Upload them on Staff Documents.');
    });
  }
  // Food safety certificates: the type, or an older "Other" filed as a food handler certificate (BFH).
  const FOOD_RE = /food\s*(safety|handl|hygien)|\bbf[hs]\b/i;
  const isFoodSafety = d => !!d && (d.type === 'foodsafety' || (d.type === 'other' && FOOD_RE.test((d.label || '') + ' ' + (d.fileName || ''))));
  // One row per person: their latest certificate (by course date, then upload) and its status.
  function foodSafety(staff, docs, asOf) {
    return (staff || []).map(p => {
      const list = (docs || []).filter(d => d.staffId === p.id && isFoodSafety(d))
        .sort((a, b) => String(b.issued || '').localeCompare(String(a.issued || '')) || (b.uploadedAt || 0) - (a.uploadedAt || 0));
      const doc = list[0] || null;
      return { p, doc, list, status: doc ? docStatus(doc, asOf) : 'missing' };
    });
  }
  // null when fine, else why the details are refused.
  function validateDocMeta(m) {
    if (!m || typeof m !== 'object') return 'Expected document details';
    if (m.type != null && !DOC_TYPE[m.type]) return 'Unknown document type';
    for (const k of ['expiry', 'issued']) if (m[k] != null && m[k] !== '' && !isDate(m[k])) return `${k} must be a date (YYYY-MM-DD)`;
    if (m.issued && m.expiry && m.issued > m.expiry) return 'The issue date is after the expiry date';
    if (m.label != null && (String(m.label).length > 80 || leaks(m.label))) return 'The label must be short and must not hold a document number';
    return null;
  }

  // ---------- small helpers ----------
  function fmt(n) { return n == null ? '–' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct(x) { return x == null || !isFinite(x) ? '–' : (x * 100).toFixed(1) + '%'; }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1].replace(/^./, c => c.toUpperCase()) + ' ' + m.slice(0, 4); }

  return {
    DOC_KEY, PAYROLL_KEY, SPLIT, TEAMS, DOCS, DOC_LABEL, MAX_STAFF,
    parseWorkbook, docFlag, toDate, payMonth, monthlyTotals, expectedPay, checks, summary,
    serviceDays, gratuity, leaveDays, leaveValue, provisionFor, provisionSplit, probationEnd, fullName, activeIn, monthEnd, monthLabel,
    cleanRoster, validateRoster, leaks, isMonth,
    ABSENCE_INDEX, absenceKey, mergeAbsence, ABSENCE, PUBLIC_STAFF, publicStaff, deviceLabel, monthDays, sickBands, leaveEarned, monthSalary, validateAbsenceUpdate, applyAbsence, serviceYearStart,
    SCAN_DOCS, cleanScans, validateScanUpdate, addScan, dropScan, applyScans,
    LOCATIONS, teamLocation, applyLocations, validateLocationUpdate, setLocations,
    validateEdit, addEdit, applyEdits,
    DOCS_KEY, DOC_TYPES, DOC_TYPE, DOC_STATUS, docStatus, docSummary, docNeeded, daysLeft, validateDocMeta, isFoodSafety, foodSafety
  };
});
