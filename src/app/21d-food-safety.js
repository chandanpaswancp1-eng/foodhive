// ---- Food Safety (#foodsafety): each person's food safety certificate ----
// The certificates are staff documents (type 'foodsafety', or an older "Other"
// food handler certificate; FHHR.isFoodSafety), loaded with Staff Documents
// (hxLoad) and opened in its viewer. No expiry unless one is typed (user, 21 Dec 2026).
const FS = { only: null }; // 'yes' | 'no' | null: the tile filter
function renderFoodSafety() {
  const lock = $('#fs-lock'), body = $('#fs-body');
  if (!lock || !body) return;
  if (HR.state !== 'open') { body.hidden = true; hrLockInto(lock); return; }
  lock.hidden = true; body.hidden = false;
  const r = hrScoped(), view = $('#fs-view');
  if (!r || !r.staff) { $('#kpi-foodsafety').innerHTML = ''; view.innerHTML = `<div class="panel hx-empty"><p>No staff roster yet. Upload the salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a> first.</p></div>`; return; }
  if (HX.docs == null) { view.innerHTML = `<div class="panel hx-empty"><p>${HX.error ? `<span class="fe-bad">${esc(HX.error)}</span>` : 'Loading certificates…'}</p></div>`; hxLoad(); return; }
  const rows = FHHR.foodSafety(r.staff, HX.docs, hxToday());
  const photos = {}; FHHR.docSummary(r, HX.docs, hxToday()).people.forEach(x => { photos[x.p.id] = x.photo; });
  // An expired certificate (when an expiry was typed) does not count as certified.
  const ok = x => !!x.doc && x.status !== 'expired';
  const has = rows.filter(ok), n = rows.length;
  const latest = has.map(x => x.doc.issued).filter(Boolean).sort().pop();
  const tile = (h, v, k, tip) => [h, v, false, () => { FS.only = FS.only === k ? null : k; render(); }, FS.only === k, tip, 'filter'];
  kpis('kpi-foodsafety', [
    tile('Staff Certified', `${has.length} / ${n}`, 'yes', 'Staff with a food safety certificate on file. Click to show only them.'),
    ['Certified %', n ? pc(has.length / n, 0) : '–', false, null, false, 'Certified staff ÷ staff (Branch filter applies).'],
    tile('No Certificate', cnt(n - has.length), 'no', 'Staff with no food safety certificate on file. Click to show only them.'),
    ['Latest Course', latest ? hrDate(latest) : '–', false, null, false, 'The most recent course date on file.']
  ]);
  const shown = rows.filter(x => !FS.only || (FS.only === 'yes') === ok(x))
    .sort((a, b) => (!!b.doc - !!a.doc) || FHHR.fullName(a.p).localeCompare(FHHR.fullName(b.p)));
  const row = x => {
    const d = x.doc;
    const st = d ? hxChip(x.status, x.status === 'valid' ? 'Certified' : null) : hxChip('missing', 'No certificate');
    return `<tr class="fe-click" data-person="${esc(x.p.id)}"><td>${hxAvatar(x.p, photos[x.p.id], 'hx-av-sm')}</td><td><b>${esc(FHHR.fullName(x.p))}</b> <span class="muted small">${esc(x.p.id)}</span></td>
      <td>${d ? esc(d.label || FHHR.DOC_TYPE.foodsafety.label) : '–'}</td><td>${d && d.issued ? hrDate(d.issued) : '–'}</td><td>${st}${d && d.expiry ? ` <span class="muted small">to ${hrDate(d.expiry)}</span>` : ''}</td>
      <td>${d ? `<button type="button" class="fe-btn ghost hx-mini" data-doc="${esc(d.id)}">View</button>` : `<button type="button" class="fe-btn ghost hx-mini" data-up="${esc(x.p.id)}">Upload</button>`}</td></tr>`;
  };
  const filt = FS.only ? `<span class="hr-chip">Showing: <b>${FS.only === 'yes' ? 'Certified' : 'No certificate'}</b> <button type="button" data-clear aria-label="Show everyone">✕</button></span>` : '';
  view.innerHTML = `<div class="hr-bar hx-bar">${filt}<span class="hx-sp"></span><button type="button" class="fe-btn ghost" id="fsCsv">⤓ CSV</button><button type="button" class="btn-yellow" id="fsAdd">+ Add certificate</button></div>
    ${shown.length ? hrByLocation(shown, x => x.p.location).map(g => `<div class="panel"><div class="hr-grp-h"><b>${esc(g.label)}</b> <span class="muted small">${g.items.filter(ok).length} of ${g.items.length} certified</span></div>
      <div class="tbl-wrap"><table class="fe-table fs-table"><thead><tr><th scope="col"></th><th scope="col">Employee</th><th scope="col">Course</th><th scope="col">Course date</th><th scope="col">Status</th><th scope="col"></th></tr></thead><tbody>${g.items.map(row).join('')}</tbody></table></div></div>`).join('')
      : '<div class="panel hx-empty"><p>No staff match.</p></div>'}`;
  $$('.fs-table', view).forEach((t, i) => pageRows(t, { key: 'fs-' + i }));
  hxWireThumbs(view);
  const clr = $('[data-clear]', view); if (clr) clr.onclick = () => { FS.only = null; render(); };
  $('#fsAdd').onclick = () => hxUpload({ type: 'foodsafety' });
  $('#fsCsv').onclick = () => feCsvDownload(`FoodHive-Food-Safety-${hxToday()}.csv`, ['Employee ID', 'Name', 'Location', 'Course', 'Course date', 'Status'],
    shown.map(x => [x.p.id, FHHR.fullName(x.p), x.p.location || '', x.doc ? x.doc.label || '' : '', x.doc ? x.doc.issued || '' : '', x.doc ? (x.status === 'valid' ? 'Certified' : FHHR.DOC_STATUS[x.status].label) : 'No certificate']));
  if (!view._fsWired) {
    view._fsWired = true;
    view.addEventListener('click', e => {
      const doc = e.target.closest('[data-doc]'); if (doc) { hxView(doc.dataset.doc); return; }
      const up = e.target.closest('[data-up]'); if (up) { hxUpload({ staffId: up.dataset.up, type: 'foodsafety' }); return; }
      const tr = e.target.closest('tr[data-person]'); if (tr) hrPerson(tr.dataset.person);
    });
  }
}
