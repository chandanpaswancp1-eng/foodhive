// ---------- HR (#hr): staff, pay and compliance from the salary sheet ----------
// Rules in public/hr.js (FHHR). The data is read and written only with the
// HR PIN (api/hr.js); the PIN is kept for this browser session only. The
// salary sheet is parsed here, in the browser, and only the cleaned roster
// is sent: bank, passport, Emirates ID, MOL and mobile numbers never leave
// the computer (each becomes "on file" + its last 4 characters).
const HR = { roster: null, state: 'locked', error: '', month: null, loading: false };
// The PIN is kept in this page's memory only (user, 5 Dec 2026): every
// refresh, new tab or Lock asks for it again. PINs older versions saved in
// the browser are wiped on load.
let hrPinMem = '';
try { localStorage.removeItem('fh_hr_pin_v2'); sessionStorage.removeItem('fh_hr_pin'); } catch (_) { /* storage blocked */ }
const hrPin = () => hrPinMem;
const hrSetPin = p => { hrPinMem = p ? String(p) : ''; };
// ---------- Dashboard PIN lock ----------
// Finance, HR (except Attendance & Salary), Reports and Data pages need the
// PIN (the HR PIN, env HR_PIN). One unlock opens them all until the page is
// refreshed or locked (hrPin, memory only). The APIs behind them (/api/entries, /api/accounting,
// /api/ops-review, /api/hr) check it too (api/_lib/pin.js), so the lock is
// not only on screen.
const PIN_PAGES = new Set(['kitchendocs', 'finance', 'breakeven', 'commission', 'ebitda', 'acctsales', 'payouts', 'zoholive', 'expenses', 'procsales', 'procpos', 'payables', 'inventory', 'itemcost', 'hr', 'hrdocs', 'foodsafety', 'exec', 'weekly', 'hrdeck', 'pnlreport', 'sources', 'export', 'defs']);
// ---------- Team access (per-person sign-in; the owner PIN still works) ----------
// accessNow(): the owner PIN (full access) or a signed-in person's access.
// A sign-in (a person's, or the owner's since 19 Dec 2026) is kept in this browser
// as a signed token (user: no PIN every visit) until Lock or a 401 (no
// expiry since 21 Dec 2026). The owner PIN itself is never stored.
const TEAM_SESSION_KEY = 'fh_team_session_v1';
let teamTok = '';
try {
  const saved = JSON.parse(localStorage.getItem(TEAM_SESSION_KEY) || 'null');
  if (saved && saved.token && saved.who) { teamTok = saved.token; S.access = saved.who; }
} catch (_) { /* storage blocked or bad JSON: sign in again */ }
const teamSave = (token, who) => { try { if (token) localStorage.setItem(TEAM_SESSION_KEY, JSON.stringify({ token, who })); else localStorage.removeItem(TEAM_SESSION_KEY); } catch (_) {} };
// Resolved once someone is signed in; boot waits for it before loading data.
let signedIn;
const whenSignedIn = new Promise(r => { signedIn = r; });
const accessNow = () => (hrPin() ? { owner: true, admin: true, superadmin: true, pages: null, name: 'Owner' } : (teamTok && S.access) || null);
// Whether the person may read the HR roster (the /api/hr pages).
const hrAllowed = () => { const a = accessNow(); return !!a && (a.superadmin || (a.pages || []).some(p => ['hr', 'hrdocs', 'foodsafety', 'hrdeck'].includes(p))); };
const pinLocked = page => {
  const a = accessNow();
  if (!a) return true; // signed out: every page shows the sign-in screen
  if (page === 'team') return !a.admin;
  if (!PIN_PAGES.has(page)) return false;
  return !(a.superadmin || (a.pages || []).includes(page));
};
// Headers for locked requests: the owner PIN and/or a person's token.
const pinHeaders = () => {
  const h = {};
  if (hrPin()) h['X-HR-Pin'] = hrPin();
  if (teamTok) h['X-Team-Token'] = teamTok;
  return h;
};
// fetch with the sign-in headers. Nothing signed in: rejects without a request.
// A 401 means the sign-in is no longer valid: it is forgotten and the page locks.
// A 403 means the role does not include this page: the caller shows it.
// The dashboard's own data (orders, items, live, status, sync, attendance):
// sent with the sign-in headers; a 401 signs out like pinFetch.
function dataFetch(url, opts = {}) {
  return fetch(url, Object.assign({}, opts, { headers: Object.assign({}, opts.headers || {}, pinHeaders()) })).then(r => {
    if (r.status === 401 && accessNow()) pinLock();
    return r;
  });
}
function pinFetch(url, opts = {}) {
  if (!accessNow()) return Promise.reject(new Error('Locked: sign in'));
  return fetch(url, Object.assign({}, opts, { headers: Object.assign({}, opts.headers || {}, pinHeaders()) })).then(r => {
    if (r.status === 401) { pinLock(); throw new Error('Wrong PIN or sign-in expired'); }
    return r;
  });
}
// The menu shows only the pages a person may open (the owner sees all).
function pinUi() {
  const a = accessNow();
  document.body.classList.toggle('pin-locked', !a);
  document.body.classList.toggle('signed-out', !a);
  const b = $('#navLock');
  if (b) b.hidden = !a;
  $$('#nav a[data-page]').forEach(l => {
    const p = l.dataset.page;
    const hide = p === 'team' ? !(a && a.admin) : !!a && !a.superadmin && PIN_PAGES.has(p) && !(a.pages || []).includes(p);
    l.hidden = hide;
  });
}
// A saved sign-in is checked once on load: a token the server no longer
// accepts (PIN reset, person removed) signs out. Offline keeps it.
if (teamTok) {
  fetch('/api/team?whoami=1', { cache: 'no-store', headers: { 'X-Team-Token': teamTok } }).then(async r => {
    if (r.status === 401 || r.status === 403) { pinLock(); return; }
    const j = await r.json().catch(() => null);
    if (r.ok && j && j.who) { S.access = j.who; teamSave(teamTok, j.who); pinUi(); }
  }).catch(() => {});
  signedIn();
}
function pinLock() {
  hrSetPin('');
  teamTok = ''; S.access = null; S.team = null; teamSave('');
  HR.roster = null; HR.state = 'locked'; HR.error = '';
  S.zoho = null;
  pinUi();
  show(S.page);
}
// After an unlock: go to the person's first allowed page when the current one is
// not theirs, drop anything a locked request cached as empty, and load the Zoho
// figures the pages need.
function pinUnlocked() {
  feSettingsReq = null; feIndexReq = null; S.opsReview = null; wkLoading = null;
  if (FE.zoho.pos && FE.zoho.pos.error) FE.zoho.pos = null;
  const a = accessNow();
  if (a && !a.superadmin && pinLocked(S.page)) {
    const first = [...PIN_PAGES].find(p => (a.pages || []).includes(p));
    S.page = first || 'sales'; // sales and operations pages are open to everyone signed in
  }
  if (a) signedIn();
  if (accessNow()) pinFetch('/api/accounting').then(r => r.json()).then(z => { S.zoho = z; FE.ver++; if (PIN_PAGES.has(S.page)) render(); }).catch(() => {});
  pinUi();
  show(S.page);
}

const PIN_TITLES = { team: 'Team & Access', finance: 'Finance Overview', breakeven: 'Break-even', commission: 'Platform Costs', ebitda: 'Profit & Loss', acctsales: 'Cash & Receivables', payouts: 'Payouts Received', kitchendocs: 'Kitchen Compliance', zoholive: 'Zoho Live', expenses: 'Expenses & Budget', procsales: 'Purchasing', procpos: 'POs & Invoices', payables: 'Payables & Terms', inventory: 'Inventory & COGS', hr: 'Staff & Payroll', hrdocs: 'Staff Documents', foodsafety: 'Food Safety', exec: 'Executive Summary', weekly: 'Weekly Ops Metrics', hrdeck: 'HR Review', sources: 'Data Sources', export: 'Data Export', defs: 'Definitions' };
function renderPinGate() {
  const g = $('#pin-gate');
  if (!g) return;
  // Signed in as a person whose role does not include this page: say so, and
  // offer another sign-in instead of the PIN box.
  if (teamTok && S.access && !S.access.superadmin) {
    g.innerHTML = `<div class="pin-card"><div class="pin-ico" aria-hidden="true">🔒</div><h3>No access to ${esc(PIN_TITLES[S.page] || 'this page')}</h3>
      <p class="muted small">You are signed in as ${esc(S.access.name || '')}, but your role does not include this page. Ask an admin to change your role, or sign in as someone else.</p>
      <p><button class="btn-yellow" id="pinOther" type="button">Sign in as someone else</button></p></div>`;
    $('#pinOther').onclick = () => pinLock();
    return;
  }
  // Signed out: the start screen. Nothing else of the dashboard shows (body.signed-out).
  g.innerHTML = `<div class="pin-card login-card"><img class="login-logo" src="assets/logo.png" alt="FoodHive">
    <h2>Sign in to FoodHive</h2>
    <p class="muted small">Your name and personal PIN. You stay signed in on this browser until you press <b>Lock</b>. Owner: leave the name empty and use the dashboard PIN.</p>
    <form class="hr-pin login-form" id="pinForm"><input type="text" autocomplete="username" placeholder="Name" aria-label="Name" maxlength="60"><input type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" aria-label="PIN" required minlength="6"><button type="submit" class="btn-yellow">Sign in</button></form>
    <p class="small" id="pinMsg" role="alert"></p></div>`;
  const f = $('#pinForm'), msg = $('#pinMsg');
  const nameIn = f.querySelector('input[type=text]'), pinIn = f.querySelector('input[type=password]');
  nameIn.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const name = nameIn.value.trim(), pin = pinIn.value.trim(), btn = f.querySelector('button');
    btn.disabled = true; msg.textContent = 'Checking…'; msg.className = 'small muted';
    try {
      if (name) {
        const r = await fetch('/api/team', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signin: { name, pin } }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.token) { teamTok = j.token; S.access = j.who; S.team = null; teamSave(j.token, j.who); pinUnlocked(); return; }
        msg.textContent = j.error || (r.status === 429 ? 'Too many wrong PINs. Try again later.' : 'Could not sign in (HTTP ' + r.status + ')');
      } else {
        // Owner: a signed token kept like a person's (never the PIN). Without
        // TEAM_SECRET on the server (503) the PIN is held in memory as before.
        const r = await fetch('/api/team', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signin: { owner: true, pin } }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.token) { teamTok = j.token; S.access = j.who; S.team = null; teamSave(j.token, j.who); pinUnlocked(); return; }
        if (r.status === 503) {
          const p = await fetch('/api/hr?ping=1', { cache: 'no-store', headers: { 'X-HR-Pin': pin } });
          if (p.ok) { hrSetPin(pin); pinUnlocked(); return; }
        }
        msg.textContent = r.status === 401 ? 'Wrong PIN' : (j.error || 'Could not check the PIN (HTTP ' + r.status + ')');
      }
    } catch (_) { msg.textContent = 'Could not reach the server'; }
    msg.className = 'small fe-bad'; btn.disabled = false; pinIn.select();
  };
}

// ---------- Team & Access (#team, admins only) ----------
S.team = null;
let tmMsg = '';
const TM_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const tmGenPin = () => Array.from(crypto.getRandomValues(new Uint32Array(10)), x => TM_CHARS[x % TM_CHARS.length]).join('');
async function loadTeam() {
  try {
    const r = await pinFetch('/api/team');
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
    S.team = j;
  } catch (e) { S.team = { error: e.message }; }
  if (S.page === 'team') render();
}
async function tmSend(change, okMsg) {
  try {
    const r = await pinFetch('/api/team', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ change }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
    S.team = Object.assign({}, S.team || {}, { people: j.people, roles: j.roles });
    tmMsg = typeof okMsg === 'function' ? okMsg(change) : (okMsg || 'Saved.');
    await loadTeam();
  } catch (e) { tmMsg = e.message; }
  render();
}
function renderTeam() {
  const main = $('#tm-main');
  if (!main) return;
  const a = accessNow();
  if (!a || !a.admin) { main.innerHTML = '<p class="muted">Only admins can manage the team.</p>'; return; }
  if (!S.team) { main.innerHTML = '<p class="muted">Loading…</p>'; loadTeam(); return; }
  if (S.team.error) { main.innerHTML = `<p class="fe-bad">${esc(S.team.error)}</p>`; return; }
  const t = S.team, roles = t.roles || {}, people = t.people || [], pages = t.pages || [];
  const roleOpts = sel => '<option value="">– none –</option>' + Object.keys(roles).map(r => `<option${r === sel ? ' selected' : ''}>${esc(r)}</option>`).join('');
  // Each page: no access, view only, or edit. Grouped by menu section (catalogue from the server).
  const cat = t.catalogue || { pages };
  const title = p => PIN_TITLES[p] || (($(`#nav a[data-page="${p}"]`) || {}).textContent || p).trim();
  const lvl = (perms, p, v) => (perms[p] || '') === v ? ' selected' : '';
  const pageBoxes = (perms, name) => Object.entries(cat).map(([sec, ps]) => `<div class="tm-sec"><span class="muted small">${esc(sec)}</span> ${ps.map(p => `<label class="tm-chk">${esc(title(p))} <select name="${name}" data-page="${p}"><option value=""${lvl(perms, p, '')}>–</option><option value="view"${lvl(perms, p, 'view')}>View</option><option value="edit"${lvl(perms, p, 'edit')}>Edit</option></select></label>`).join('')}</div>`).join('');
  const permsIn = (el, name) => Object.fromEntries([...el.querySelectorAll(`select[name=${name}]`)].filter(x => x.value).map(x => [x.dataset.page, x.value]));
  // Admins and roles are a superadmin's to change (the server checks too).
  const sup = !!(a.owner || a.superadmin);
  const rows = people.map(p => `<tr data-id="${esc(p.id)}">
      <td><b>${esc(p.name)}</b>${p.disabled ? ' <span class="fe-bad">disabled</span>' : ''}</td>
      <td><select data-tm="role">${roleOpts(p.role)}</select></td>
      <td><label><input type="checkbox" data-tm="admin"${p.admin ? ' checked' : ''}${sup ? '' : ' disabled'}> Admin</label>
        <label><input type="checkbox" data-tm="super"${p.superadmin ? ' checked' : ''}${sup ? '' : ' disabled'}> Superadmin</label></td>
      <td class="muted small">${p.pinSetAt ? 'PIN set ' + new Date(p.pinSetAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai' }) : ''}</td>
      <td class="tm-acts"><button class="btn-dark" data-act="disable">${p.disabled ? 'Enable' : 'Disable'}</button>
        <input type="text" placeholder="New PIN" data-tm="pin" minlength="6" maxlength="64" style="width:110px"><button class="btn-dark" data-act="reset">Set PIN</button>
        <button class="btn-dark" data-act="remove">Remove</button></td></tr>`).join('');
  const roleRows = Object.keys(roles).map(r => `<div class="tm-role" data-role="${esc(r)}"><b>${esc(r)}</b>
      <div class="tm-pages">${pageBoxes(roles[r].perms || Object.fromEntries((roles[r].pages || []).map(p => [p, 'edit'])), 'rp')}</div>
      <button class="btn-dark" data-act="saveRole">Save pages</button> <button class="btn-dark" data-act="deleteRole">Delete role</button></div>`).join('');
  const logRows = (t.log || []).map(l => `<tr><td class="muted small">${new Date(l.at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</td><td>${esc(l.who || '')}</td><td>${esc(l.what || '')}</td><td>${esc(l.target || '')}</td></tr>`).join('');
  main.innerHTML = `<p class="fe-ok small" id="tmMsg">${esc(tmMsg)}</p>
    <h3>People</h3>
    <table class="kc-table"><thead><tr><th scope="col" class="ex-tl">Name</th><th scope="col">Role</th><th scope="col">Admin</th><th scope="col">PIN</th><th scope="col">Actions</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">No one added yet. The dashboard PIN is still the owner\'s.</td></tr>'}</tbody></table>
    <h3>Add a person</h3>
    <form class="tm-form" id="tmAdd"><input type="text" name="name" placeholder="Name" maxlength="60" required>
      <select name="role">${roleOpts('')}</select>
      ${sup ? '<label><input type="checkbox" name="admin"> Admin</label> <label><input type="checkbox" name="superadmin"> Superadmin</label>' : ''}
      <input type="text" name="pin" placeholder="PIN (6+ characters)" minlength="6" maxlength="64" required>
      <button type="button" class="btn-dark" data-act="genAdd">Generate PIN</button>
      <button type="submit" class="btn-yellow">Add</button></form>
    <h3>Roles</h3>
    <p class="muted small">A role gives each page no access, View (read only) or Edit (read and change). Access is re-read on every request. Superadmins see and change everything; admins manage people without admin rights.</p>
    ${roleRows || '<p class="muted small">No roles yet.</p>'}
    <form class="tm-form" id="tmRole"><input type="text" name="name" placeholder="New role name" maxlength="40" required>
      <div class="tm-pages">${pageBoxes({}, 'np')}</div>
      <button type="submit" class="btn-yellow">Add role</button></form>
    ${sup ? `<h3>Reset team</h3>
    <p class="muted small">${a.owner ? 'Removes every person and custom role, signs everyone out, and brings back the default roles.' : 'Removes everyone except you, and every custom role, then brings back the default roles. You stay signed in.'} Recorded in the activity list.</p>
    <button class="btn-dark" data-act="resetTeam">Reset team</button>` : ''}
    <h3>Recent activity</h3>
    <table class="kc-table"><thead><tr><th scope="col" class="ex-tl">When (Dubai)</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Target</th></tr></thead><tbody>${logRows || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}</tbody></table>`;
  const cur = () => main;
  $('#tmAdd').onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    const pin = f.pin.value.trim();
    tmSend({ op: 'addPerson', name: f.name.value.trim(), role: f.role.value || null, admin: !!(f.admin && f.admin.checked), superadmin: !!(f.superadmin && f.superadmin.checked), pin }, () => `Added ${f.name.value.trim()}. PIN ${pin} is shown once: give it to them now.`);
  };
  $('#tmRole').onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    tmSend({ op: 'addRole', name: f.name.value.trim(), perms: permsIn(f, 'np') }, 'Role added.');
  };
  cur().onclick = e => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'genAdd') { const pin = tmGenPin(); $('#tmAdd').pin.value = pin; tmMsg = 'Generated PIN ' + pin + '. It is shown once when you add the person.'; render(); return; }
    if (act === 'saveRole') {
      const role = b.closest('.tm-role').dataset.role;
      tmSend({ op: 'setRolePerms', name: role, perms: permsIn(b.closest('.tm-role'), 'rp') }, 'Pages saved for ' + role + '.'); return;
    }
    if (act === 'deleteRole') { tmSend({ op: 'deleteRole', name: b.closest('.tm-role').dataset.role }, 'Role deleted.'); return; }
    if (act === 'resetTeam') {
      const everyone = !!a.owner;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = everyone ? 'Confirm: remove all people and roles' : 'Confirm: remove everyone except you'; return; }
      tmSend({ op: 'resetTeam' }, everyone ? 'Team reset. Everyone is signed out; the default roles are back.' : 'Team reset. Everyone else is removed; you stay signed in.'); return;
    }
    const row = b.closest('tr[data-id]');
    if (!row) return;
    const id = row.dataset.id;
    const name = (row.querySelector('b') || {}).textContent || '';
    if (act === 'disable') { const p = people.find(x => x.id === id); tmSend({ op: 'setDisabled', id, disabled: !p.disabled }, p.disabled ? name + ' enabled.' : name + ' disabled.'); return; }
    if (act === 'reset') {
      const pin = row.querySelector('input[data-tm=pin]').value.trim();
      if (!pin) { tmMsg = 'Type the new PIN first (6+ characters).'; render(); return; }
      tmSend({ op: 'resetPin', id, pin }, 'PIN reset for ' + name + '. Give them the new PIN now; it is not shown again.'); return;
    }
    if (act === 'remove') {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Confirm remove'; return; }
      tmSend({ op: 'remove', id }, name + ' removed.');
    }
  };
  cur().onchange = e => {
    const row = e.target.closest('tr[data-id]');
    if (!row) return;
    const id = row.dataset.id;
    if (e.target.dataset.tm === 'role') tmSend({ op: 'setRole', id, role: e.target.value || null }, 'Role changed.');
    if (e.target.dataset.tm === 'admin') tmSend({ op: 'setAdmin', id, admin: e.target.checked }, 'Admin changed.');
    if (e.target.dataset.tm === 'super') tmSend({ op: 'setSuperadmin', id, superadmin: e.target.checked }, 'Superadmin changed.');
  };
}

async function hrFetch(method, body) {
  const r = await fetch('/api/hr', { method, cache: 'no-store', headers: Object.assign(pinHeaders(), body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
async function hrLoad() {
  if (HR.loading) return;
  HR.loading = true;
  try {
    const { status, j } = await hrFetch('GET');
    if (status === 200) { HR.roster = j.roster || null; HR.state = 'open'; HR.error = ''; }
    else { HR.state = status === 503 ? 'unset' : 'locked'; HR.error = j.error || 'HTTP ' + status; if (status === 401) hrSetPin(''); }
  } catch (e) { HR.error = e.message; }
  HR.loading = false;
  if (HR.state === 'open') { hxLoad(); haLoad(); }
  if (['hr', 'hrdeck', 'hrdocs', 'foodsafety', 'hrattend'].includes(S.page)) render();
}
// Staff are split by where they work (p.location: Motor City / Jaddaf, picked
// on the dashboard, else from the team sheet; FHHR.applyLocations). The Branch
// filter narrows by it; staff with no location show only under All.
const hrInTeam = p => eq(p.location || '', S.f.location);
function hrScoped() {
  const r = HR.roster;
  if (!r) return null;
  const all = (S.f.location || 'All') === 'All';
  return Object.assign({}, r, { staff: r.staff.filter(hrInTeam), unmatched: (r.unmatched || []).filter(u => eq(FHHR.teamLocation(u.team), S.f.location)), sheetTotals: all ? r.sheetTotals : null });
}
const HR_NOLOC = 'No location';
const hrLocName = p => p.location || HR_NOLOC;
// People in location order: Motor City, Jaddaf, then no location.
function hrByLocation(list, locOf = p => p.location || '') {
  return FHHR.LOCATIONS.concat('').map(loc => ({ loc, label: loc || HR_NOLOC, items: list.filter(x => (locOf(x) || '') === loc) })).filter(g => g.items.length);
}
async function hrSetLocation(staffIds, location) {
  const { status, j } = await hrFetch('POST', { setLocation: { staffIds, location } }).catch(e => ({ status: 0, j: { error: e.message } }));
  if (status === 401) { HR.state = 'locked'; hrSetPin(''); render(); }
  if (status !== 200) throw new Error(j.error || 'Not saved (' + status + ')');
  const m = j.locations || {};
  HR.roster.staff.forEach(p => { p.location = m[p.id] || FHHR.teamLocation(p.team); p.locationSet = !!m[p.id]; });
  HA.staff = (HA.staff || []).map(p => { const q = HR.roster.staff.find(x => x.id === p.id); return q ? Object.assign({}, p, { location: q.location }) : p; });
}
const hrLocOptions = cur => `<option value=""${cur ? '' : ' selected'}>${HR_NOLOC}</option>${FHHR.LOCATIONS.map(l => `<option${l === cur ? ' selected' : ''}>${l}</option>`).join('')}`;
// Pick a location for many people at once (opens on the staff with none).
function hrAssignLocations(onlyMissing = true) {
  const list = HR.roster.staff.filter(p => !onlyMissing || !p.location).sort((a, b) => FHHR.fullName(a).localeCompare(FHHR.fullName(b)));
  feModal('Assign location', `Where each person works. Saved for everyone; a new salary sheet keeps it.${onlyMissing ? ' Showing the staff with no location.' : ''}`, `<form class="hx-form hr-locform" id="hrLocForm">
    <table class="fe-table"><thead><tr><th scope="col">Employee</th><th scope="col">Team sheet</th><th scope="col">Location</th></tr></thead><tbody>${list.map(p => `<tr><td>${esc(FHHR.fullName(p))} <span class="muted small">${esc(p.id)}</span></td><td class="muted">${esc([p.team, p.station].filter(Boolean).join(' · ') || '–')}</td><td><select name="${esc(p.id)}">${hrLocOptions(p.location)}</select></td></tr>`).join('') || '<tr><td colspan="3" class="fe-empty">Everyone has a location.</td></tr>'}</tbody></table>
    <div class="hx-row"><button type="submit" class="btn-yellow">Save</button>${onlyMissing ? '<button type="button" class="fe-link" id="hrLocAll">Show everyone</button>' : ''}<span class="small" id="hrLocMsg"></span></div></form>`);
  const all = $('#hrLocAll'); if (all) all.onclick = () => hrAssignLocations(false);
  $('#hrLocForm').onsubmit = async e => {
    e.preventDefault();
    const msg = $('#hrLocMsg'), by = {};
    new FormData(e.target).forEach((v, id) => { const p = HR.roster.staff.find(x => x.id === id); if (p && (p.location || '') !== v) (by[v] = by[v] || []).push(id); });
    if (!Object.keys(by).length) { $('#kpiModal').hidden = true; return; }
    msg.className = 'small muted'; msg.textContent = 'Saving…';
    try { for (const [loc, ids] of Object.entries(by)) await hrSetLocation(ids, loc); } catch (err) { msg.className = 'small fe-bad'; msg.textContent = err.message; return; }
    $('#kpiModal').hidden = true; render();
  };
}
// Net Sales per month for the same branches (cancelled orders left out).
// A month the order history only partly covers (it starts 17 Aug 2026) has
// no figure: a full month's pay against half a month's sales read 559%.
function hrNetByMonth() {
  const out = {};
  let first = '9999';
  S.orders.forEach(o => { if (o.cancelled || !eq(o.location, S.f.location)) return; const d = dkey(o.receivedAt); if (d < first) first = d; const m = d.slice(0, 7); out[m] = (out[m] || 0) + (o.netSales || 0); });
  // A part month is left out, the first (history starts mid-month) and the month
  // still in progress: their sales are not the whole month the pay covers.
  if (first.slice(8) > '02' && out[first.slice(0, 7)] != null) delete out[first.slice(0, 7)];
  const thisMonth = dkey(Date.now()).slice(0, 7);
  if (out[thisMonth] != null) delete out[thisMonth];
  return out;
}
const hrDoc = f => (f && f.onFile ? `<span class="fe-ok" title="On file">✓</span> <span class="muted small">••${esc(f.last4)}</span>` : '<span class="fe-bad">✗ missing</span>');
const hrDate = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');

