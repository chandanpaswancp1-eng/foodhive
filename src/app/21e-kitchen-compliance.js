// Kitchen Compliance (#kitchendocs, user 22 Dec 2026): the documents each kitchen
// must hold (service contracts, calibration, permits, licences), with status,
// expiry and contract cost. Rules in public/kitchen-docs.js (FHKitchenDocs);
// files and index through /api/hr ?kdocs= (api/_lib/kitchen-docs.js).
const KD = { docs: null, req: null, err: '', open: new Set(), urls: new Map(), armDel: null };
function kdLoad(force) {
  if (KD.req || (KD.docs && !force)) return KD.req;
  KD.req = pinFetch('/api/hr?kdocs=1', { cache: 'no-store' }).then(r => r.json())
    .then(j => { if (j && j.ok) { KD.docs = j.docs || []; KD.err = ''; } else KD.err = (j && j.error) || 'Could not load the documents'; })
    .catch(() => { KD.err = 'Could not load the documents'; })
    .finally(() => { KD.req = null; if (S.page === 'kitchendocs') render(); });
  return KD.req;
}
// Files open as object URLs kept for the tab (the request needs the sign-in headers).
function kdOpen(id) {
  const win = window.open('', '_blank');
  const go = u => { if (win) win.location.href = u; else window.open(u, '_blank'); };
  if (KD.urls.has(id)) return go(KD.urls.get(id));
  fetch('/api/hr?kdocs=file&id=' + encodeURIComponent(id), { cache: 'no-store', headers: pinHeaders() })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
    .then(b => { const u = URL.createObjectURL(b); KD.urls.set(id, u); go(u); })
    .catch(e => { if (win) win.close(); alertBar('Could not open the file: ' + e.message); });
}
function alertBar(msg) { const el = $('#kd-note'); if (el) el.innerHTML = `<span class="fe-bad">${esc(msg)}</span>`; }

const KD_CHIP = { valid: 'ok', soon60: 'warn', soon30: 'warn', unsigned: 'warn', expired: 'bad', missing: 'bad' };
const kdDay = d => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');

function renderKitchenDocs() {
  kdLoad();
  const branches = FHKitchenDocs.BRANCHES.filter(b => eq(b, S.f.location));
  const sum = FHKitchenDocs.summary(KD.docs || [], feToday(), branches);
  const tot = k => sum.reduce((a, s) => a + (Array.isArray(s[k]) ? s[k].length : s[k]), 0);
  const ready = !!KD.docs;
  const v = x => (ready ? x : '–');
  kpis('kpi-kitchendocs', [
    ['Required on File', v(`${tot('onFile')} / ${tot('required')}`), false, null, false, 'Required documents with a copy on file, out of every required document for the kitchens shown.'],
    ['Missing Documents', v(cnt(tot('missing'))), false, null, false, sum.map(s => `${s.branch}: ${s.missing.map(r => r.type.label).join(', ') || 'none'}`).join(' · ')],
    ['Expiring in 60 Days', v(cnt(tot('expiring'))), false, null, false, 'Required documents whose copy expires within 60 days.'],
    ['Expired or Not Signed', v(cnt(tot('expired') + tot('unsigned'))), false, null, false, 'Required documents past their expiry, plus service contracts held only as an unsigned copy.'],
    ['AMC Cost a Year', v(money(tot('amcCost'))), false, null, false, 'Yearly cost incl. VAT of the service contracts on file.']
  ]);
  $('#kd-note').innerHTML = KD.err ? `<span class="fe-bad">${esc(KD.err)}</span>` : ready ? 'Every kitchen must hold the documents below; a missing one shows Missing. Contracts with only an unsigned copy show Not signed.' : 'Loading the documents…';
  if (!ready) { $('#kd-view').innerHTML = ''; return; }

  const canEdit = true; // the API refuses edits from view-only roles
  const copyLine = d => {
    const bits = [d.label ? esc(d.label) : '', d.supplier ? esc(d.supplier) : '', d.contractNo ? 'No. ' + esc(d.contractNo) : '', d.part ? 'part ' + esc(d.part) : ''].filter(Boolean).join(' · ');
    const sig = FHKitchenDocs.needsSign(FHKitchenDocs.TYPE[d.type]) ? (d.signed === false ? '<span class="fe-badge warn">Unsigned</span>' : '<span class="fe-badge ok">Signed</span>') : '';
    const inst = (d.instruments || []).length ? ` <button type="button" class="btn-mini" data-inst="${d.id}">${d.instruments.length} instruments</button>` : '';
    return `<div class="kd-copy">${sig} ${bits || esc(d.fileName)}${inst}
      <span class="kd-acts"><button type="button" class="btn-mini" data-view="${d.id}">View</button>${canEdit ? ` <button type="button" class="btn-mini" data-edit="${d.id}">Edit</button> <button type="button" class="btn-mini${KD.armDel === d.id ? ' danger' : ''}" data-del="${d.id}">${KD.armDel === d.id ? 'Confirm delete' : 'Delete'}</button>` : ''}</span>
      ${KD.open.has(d.id) ? `<div class="kd-inst"><table class="fe-table"><thead><tr><th scope="col">Instrument</th><th scope="col">Location</th><th scope="col">Asset</th></tr></thead><tbody>${d.instruments.map(i => `<tr><td>${esc(i.name)}</td><td>${esc(i.location)}</td><td>${esc(i.asset)}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
  };
  $('#kd-view').innerHTML = sum.map(s => `
    <div class="panel kd-card"><div class="ph">${esc(s.branch)} <span class="muted small">${s.onFile} of ${s.required} required on file${s.amcCost ? ` · AMC ${money(s.amcCost)} a year` : ''}</span>${canEdit ? ` <button type="button" class="btn-mini" data-up="${esc(s.branch)}|">+ Add document</button>` : ''}</div>
      <div class="tbl-wrap"><table class="fe-table kd-table"><thead><tr><th scope="col">Document</th><th scope="col">Status</th><th scope="col">Expiry</th><th scope="col" class="num">Visits a year</th><th scope="col" class="num">Cost a year</th><th scope="col">Copies</th></tr></thead><tbody>
      ${FHKitchenDocs.GROUPS.map(([g, gl]) => {
        const rows = s.rows.filter(r => r.type.group === g);
        if (!rows.length) return '';
        return `<tr class="fe-total"><td colspan="6"><b>${esc(gl)}</b></td></tr>` + rows.map(r => {
          const b = r.best;
          return `<tr><td>${esc(r.type.label)}${r.type.required ? '' : ' <span class="muted small">(not required)</span>'}</td>
            <td><span class="fe-badge ${KD_CHIP[r.status]}">${esc(FHKitchenDocs.STATUS_LABEL[r.status])}</span></td>
            <td>${b ? kdDay(b.expiry) + (b.renews ? ' <span class="muted small">auto-renews</span>' : '') : ''}</td>
            <td class="num">${b && b.visits != null ? b.visits : ''}</td><td class="num">${b && b.yearlyCost != null ? money(b.yearlyCost) : ''}</td>
            <td>${r.list.map(copyLine).join('') || (canEdit ? `<button type="button" class="btn-mini" data-up="${esc(s.branch)}|${r.type.key}">Upload</button>` : '')}</td></tr>`;
        }).join('');
      }).join('')}
      </tbody></table></div></div>`).join('') + `<p><button type="button" class="btn-mini" id="kd-csv">⤓ CSV</button></p>`;

  const view = $('#kd-view');
  view.onclick = e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.view) kdOpen(t.dataset.view);
    else if (t.dataset.inst) { KD.open.has(t.dataset.inst) ? KD.open.delete(t.dataset.inst) : KD.open.add(t.dataset.inst); render(); }
    else if (t.dataset.up != null) { const [branch, type] = t.dataset.up.split('|'); kdForm({ branch, type: type || '' }); }
    else if (t.dataset.edit) kdForm(KD.docs.find(d => d.id === t.dataset.edit));
    else if (t.dataset.del) {
      if (KD.armDel !== t.dataset.del) { KD.armDel = t.dataset.del; render(); return; }
      KD.armDel = null;
      kdPost({ kdocs: 'delete', id: t.dataset.del });
    } else if (t.id === 'kd-csv') {
      feCsvDownload(`kitchen-documents-${feToday()}.csv`, ['Kitchen', 'Document', 'Required', 'Status', 'Supplier', 'Contract no.', 'Issued', 'Expiry', 'Visits a year', 'Cost a year', 'Signed', 'Copies'],
        sum.flatMap(s => s.rows.map(r => { const b = r.best || {}; return [s.branch, r.type.label, r.type.required ? 'yes' : 'no', FHKitchenDocs.STATUS_LABEL[r.status], b.supplier || '', b.contractNo || '', b.issued || '', b.expiry || '', b.visits == null ? '' : b.visits, b.yearlyCost == null ? '' : b.yearlyCost, b.id ? (b.signed === false ? 'no' : 'yes') : '', r.list.length]; })));
    }
  };
}

function kdPost(body) {
  $('#kd-note').textContent = 'Saving…';
  return pinFetch('/api/hr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).then(j => {
      if (!j.ok) throw new Error(j.error || 'Not saved');
      KD.urls.forEach(u => URL.revokeObjectURL(u)); KD.urls.clear();
      return kdLoad(true);
    })
    .catch(e => alertBar(e.message));
}

// Upload (no id) or edit (an existing document's details; the file stays).
function kdForm(d) {
  const editing = !!(d && d.id);
  const opt = (list, cur) => list.map(([k, l]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
  openKpiModal(editing ? 'Edit kitchen document' : 'Add kitchen document', editing ? esc(d.fileName) : 'PDF, JPG, PNG or WEBP, 3 MB at most.');
  $('#kpiModalBody').innerHTML = `<form class="kd-form" id="kd-form">
    <label>Kitchen <select name="branch">${opt(FHKitchenDocs.BRANCHES.map(b => [b, b]), d.branch)}</select></label>
    <label>Document <select name="type"><option value="">Pick…</option>${opt(FHKitchenDocs.TYPES.map(t => [t.key, t.label]), d.type)}</select></label>
    <label>Label <input name="label" maxlength="100" value="${esc(d.label || '')}"></label>
    <label>Supplier <input name="supplier" maxlength="80" value="${esc(d.supplier || '')}"></label>
    <label>Contract no. <input name="contractNo" maxlength="40" value="${esc(d.contractNo || '')}"></label>
    <label>Issued / start <input type="date" name="issued" value="${esc(d.issued || '')}"></label>
    <label>Expiry / due <input type="date" name="expiry" value="${esc(d.expiry || '')}"></label>
    <label>Visits a year <input type="number" min="0" max="366" name="visits" value="${d.visits == null ? '' : d.visits}"></label>
    <label>Cost a year incl. VAT (AED) <input type="number" min="0" step="0.01" name="yearlyCost" value="${d.yearlyCost == null ? '' : d.yearlyCost}"></label>
    <label class="kd-check"><input type="checkbox" name="signed"${d.signed === false ? '' : ' checked'}> Signed copy</label>
    <label class="kd-check"><input type="checkbox" name="renews"${d.renews ? ' checked' : ''}> Renews automatically</label>
    ${editing ? '' : '<label>File <input type="file" name="file" accept=".pdf,image/jpeg,image/png,image/webp" required></label>'}
    <div class="kd-form-acts"><button type="submit" class="btn-yellow">${editing ? 'Save' : 'Upload'}</button> <span class="muted small" id="kd-form-msg"></span></div>
  </form>`;
  $('#kd-form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, msg = $('#kd-form-msg');
    const body = { kdocs: editing ? 'update' : 'upload' };
    ['branch', 'type', 'label', 'supplier', 'contractNo', 'issued', 'expiry', 'visits', 'yearlyCost'].forEach(k => { body[k] = f[k].value.trim() || null; });
    body.signed = f.signed.checked; body.renews = f.renews.checked;
    const err = FHKitchenDocs.validateMeta(body);
    if (err) { msg.textContent = err; return; }
    if (editing) body.id = d.id;
    else {
      const file = f.file.files[0];
      if (!file) { msg.textContent = 'Pick a file'; return; }
      if (file.size > 3 * 1024 * 1024) { msg.textContent = `The file is ${(file.size / 1048576).toFixed(1)} MB; the limit is 3 MB. Split it or scan at a lower resolution.`; return; }
      body.fileName = file.name; body.data = await hxRead(file);
    }
    msg.textContent = 'Saving…';
    const r = await pinFetch('/api/hr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Not saved' }));
    if (!r.ok) { msg.textContent = r.error || 'Not saved'; return; }
    $('#kpiModal').hidden = true;
    kdLoad(true);
  };
}
