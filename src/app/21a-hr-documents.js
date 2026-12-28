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
  if (['hr', 'hrdocs', 'foodsafety', 'hrdeck', 'hrattend'].includes(S.page)) render();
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
  // One arrow-key handler at a time: buttons and thumbnails reopen the viewer
  // without a key press, and each left its old handler behind.
  const kd = e => { if ($('#kpiModal').hidden || !$('#hxStage')) { document.removeEventListener('keydown', kd); return; } if (e.target.closest('input,select,textarea')) return; if (e.key === 'ArrowLeft' && i > 0) hxView(mine[i - 1].id); if (e.key === 'ArrowRight' && i < mine.length - 1) hxView(mine[i + 1].id); };
  if (HX.kd) document.removeEventListener('keydown', HX.kd);
  HX.kd = kd;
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
  return /photo|face|selfie|pic/.test(n) ? 'photo' : /passport|pp\b/.test(n) ? 'passport' : /emirates|\beid\b|\bid card/.test(n) ? 'eid' : /visa|residen/.test(n) ? 'visa' : /labour|labor|\bmol\b|work permit/.test(n) ? 'labour' : /insur|medical/.test(n) ? 'insurance' : /contract|offer|agreement/.test(n) ? 'contract' : /health\s*card|occupational|\bohc\b/.test(n) ? 'healthcard' : /food\s*(safety|handl|hygien)|\bbf[hs]\b/.test(n) ? 'foodsafety' : '';
}
