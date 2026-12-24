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
    <span class="muted small">${full && full.uploadedAt ? `From ${esc(full.fileName || 'the salary sheet')}, uploaded ${new Date(full.uploadedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dubai' })}. ${cnt(full.staff.length)} staff, ${months.length} month${months.length === 1 ? '' : 's'}.` : 'No sheet uploaded yet.'} Bank, passport, Emirates ID, MOL and mobile numbers are never stored: only whether each is on file.</span>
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

