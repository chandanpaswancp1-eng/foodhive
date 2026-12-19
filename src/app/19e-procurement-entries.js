// ---------- entry tables, form and upload ----------
const FE_LIMIT = 300;
function feSection(book, section, rows, extra = [], { onRow, rowTitle, cells = {} } = {}) {
  const el = $(`#fe-sec-${book}-${section}`);
  if (!el) return;
  const spec = FHEntries.SECTIONS[book][section];
  const dk = spec.dateKey;
  const sorted = rows.slice().sort((a, b) => String(b[dk]).localeCompare(String(a[dk])) || (b.updatedAt || 0) - (a.updatedAt || 0));
  const shown = sorted.slice(0, FE_LIMIT);
  const head = l => l.replace(/ \(AED\)/, '').replace(/ ex-VAT/, '');
  const cell = (fd, r) => (cells[fd.key] ? cells[fd.key](r) : fd.key === 'category' && r.catBy === 'supplier' ? `<td title="A lump-sum Zoho line with no item: category taken from what this supplier usually sells">${esc(r.category)} <span class="muted small">(by supplier)</span></td>` : fd.type === 'num' ? `<td class="num">${feAmt(r[fd.key])}</td>` : fd.key === 'ref' && r.ref ? `<td title="${esc(String(r.ref).replace(/<[^>]*>/g, ''))}"><span class="fe-ellip">${esc(String(r.ref).replace(/<[^>]*>/g, ''))}</span></td>` : `<td>${esc(r[fd.key] == null ? '' : r[fd.key])}</td>`);
  const total = spec.fields.filter(fd => fd.type === 'num' && fd.key !== 'qty' && fd.key !== 'unitCost');
  const page = book === 'acct' ? 'acctsales' : 'procsales';
  const narrowed = Object.keys(FE.sel[page]).length > 0;
  el.innerHTML = `<div class="ph fe-ph"><span>${esc(spec.label)} <span class="fe-count">${cnt(rows.length)} ${narrowed ? 'selected' : 'in range'}</span></span>
      <span class="fe-tools">
        <button type="button" class="fe-btn" data-act="add">+ Add</button>
        <button type="button" class="fe-btn" data-act="upload">Upload / paste</button>
        <button type="button" class="fe-btn ghost" data-act="template">Template</button>
        <button type="button" class="fe-btn ghost" data-act="export"${rows.length ? '' : ' disabled'}>Export CSV</button>
      </span></div>
    <p class="fe-help muted small">${esc(spec.help)}${onRow && rows.length ? ' ' + esc(rowTitle || '') + '.' : ''}</p>
    <div class="tbl-wrap fe-tw"><table class="fe-table">
      <thead><tr>${spec.fields.map(fd => `<th${fd.type === 'num' ? ' class="num"' : ''}>${esc(head(fd.label))}</th>`).join('')}${extra.map(x => `<th scope="col" class="num"${x.tip ? ` title="${esc(x.tip)}"` : ''}>${esc(x.label)}</th>`).join('')}<th scope="col" class="fe-act">${rows.some(r => r.source || r.readOnly) ? 'Source' : ''}</th></tr></thead>
      <tbody>${shown.length ? shown.map(r => `<tr data-id="${esc(r.id)}"${onRow ? ` class="fe-click" title="${esc(rowTitle || '')}"` : ''}>${spec.fields.map(fd => cell(fd, r)).join('')}${extra.map(x => `<td class="num">${x.val(r)}</td>`).join('')}<td class="fe-act">${r.readOnly ? (r.source === 'grpo' ? `<span class="fe-ro fe-ro-z" title="${esc('From the team\u2019s PO & invoice tracker (not booked in Zoho)' + (r.invoiceNo ? ': invoice ' + r.invoiceNo : ''))}">GRPO</span>` : r.source === 'zoho' ? `<span class="fe-ro fe-ro-z" title="${esc('From Zoho Books' + (r.invoiceNo ? ': bill ' + r.invoiceNo : r.account ? ': ' + r.account : ''))}">Zoho</span>` : r.source === 'inventory' ? `<span class="fe-ro" title="${esc('From the inventory count' + (r.fileName ? ' ' + r.fileName : '') + ' (Inventory tab)')}">count</span>` : r.source === 'email' ? `<span class="fe-ro fe-ro-z" title="${esc('From the platform\u2019s payment email (company mailbox)' + (r.ref ? ': ' + r.ref : ''))}">Email</span>` : r.source === 'portal' ? `<span class="fe-ro fe-ro-z" title="${esc('From the platform\u2019s partner portal' + (r.ref ? ': ' + r.ref : ''))}">Portal</span>` : r.source === 'bank' ? `<span class="fe-ro fe-ro-z" title="${esc('Bank (EIB) credit in the settlements workbook' + (r.ref ? ': ' + r.ref : ''))}">Bank</span>` : '<span class="fe-ro" title="Set under ⚙ Targets &amp; payroll">auto</span>') : '<button type="button" class="fe-ico" data-act="edit" title="Edit" aria-label="Edit">✎</button><button type="button" class="fe-ico" data-act="del" title="Delete" aria-label="Delete">✕</button>'}</td></tr>`).join('')
        + (rows.length > 1 && total.length ? `<tr class="fe-total">${spec.fields.map((fd, i) => (total.includes(fd) ? `<td class="num">${feAmt(sum(rows, x => x[fd.key] || 0))}</td>` : `<td>${i === 0 ? 'Total' : ''}</td>`)).join('')}${extra.map(x => (x.sum ? `<td class="num">${feAmt(sum(rows, x.sum))}</td>` : '<td></td>')).join('')}<td></td></tr>` : '')
        : `<tr><td colspan="${spec.fields.length + extra.length + 1}" class="fe-empty">${narrowed ? 'Nothing matches the selection. Clear it above the tiles.' : 'Nothing entered for this range yet. Use + Add, or Upload / paste from Excel.'}</td></tr>`}</tbody>
    </table>${rows.length > FE_LIMIT ? `<p class="muted small fe-more">Showing the latest ${FE_LIMIT} of ${cnt(rows.length)}. Export CSV for all of them.</p>` : ''}</div>`;
  const byId = new Map(rows.map(r => [r.id, r]));
  $$('.fe-ilink', el).forEach(a => { a.onclick = e => { e.preventDefault(); e.stopPropagation(); feDrillItem(a.dataset.item); }; });
  pageRows($('table', el), { key: `fe-${book}-${section}` });
  if (onRow) $$('tbody tr.fe-click', el).forEach(tr => { tr.onclick = e => { if (e.target.closest('.fe-act')) return; const r = byId.get(tr.dataset.id); if (r) onRow(r); }; });
  $$('.fe-btn', el).forEach(b => {
    b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'add') feOpenForm(book, section, null);
      else if (a === 'upload') feOpenUpload(book, section);
      else if (a === 'template') downloadBlob(`foodhive-${section}-template.csv`, FHEntries.templateCsv(book, section), 'text/csv;charset=utf-8;');
      else if (a === 'export') {
        const [from, to] = feRange();
        const labels = spec.fields.map(fd => fd.label).concat(extra.map(x => x.label));
        const strip = h => String(h).replace(/<[^>]*>/g, '').replace(/,/g, '');
        downloadCSV(`foodhive-${section}-${from}-to-${to}.csv`, labels, sorted.map(r => Object.fromEntries(spec.fields.map(fd => [fd.label, r[fd.key] == null ? '' : r[fd.key]]).concat(extra.map(x => [x.label, strip(x.val(r))])))));
      }
    };
  });
  $$('.fe-ico', el).forEach(b => {
    b.onclick = async e => {
      e.stopPropagation();
      const r = byId.get(b.closest('tr').dataset.id);
      if (!r) return;
      if (b.dataset.act === 'edit') { feOpenForm(book, section, r); return; }
      // Delete takes a second click, so one stray click never removes a row.
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm'); b.textContent = 'Delete?';
        setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.textContent = '✕'; } }, 4000);
        return;
      }
      b.disabled = true;
      try {
        await fePost({ book, section, month: FHEntries.monthOf(book, section, r), op: 'delete', ids: [r.id] });
        render();
      } catch (err) { b.disabled = false; b.textContent = '!'; b.title = 'Not deleted: ' + err.message; }
    };
  });
}

async function fePost(body) {
  const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
  FE.docs[body.book][body.month] = j.doc;
  FE.ver++;
  if (j.index) FE.index = j.index;
  return j;
}

// Suggestions for typed fields, from what is already saved.
function feSuggest(book, section, key) {
  const vals = new Set();
  Object.values(FE.docs[book]).forEach(d => ((d && d[section]) || []).forEach(r => { if (r[key]) vals.add(r[key]); }));
  return [...vals].sort().slice(0, 300);
}
function feInput(book, section, fd, v) {
  const val = v == null ? '' : v;
  const req = fd.required ? ' required' : '';
  if (fd.type === 'date') return `<input type="date" name="${fd.key}" value="${esc(val)}"${req}>`;
  if (fd.type === 'branch' || fd.type === 'branchGroup' || fd.type === 'enum') {
    const opts = fd.type === 'branch' ? FHEntries.BRANCHES : fd.type === 'branchGroup' ? FHEntries.BRANCHES_GROUP : fd.options;
    return `<select name="${fd.key}"${req}><option value="">Choose…</option>${opts.map(o => `<option${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  }
  if (fd.type === 'num') return `<input type="number" name="${fd.key}" value="${esc(val)}" step="0.01" min="0" inputmode="decimal"${req}>`;
  const list = fd.type === 'unit' ? FHEntries.UNITS.concat(feSuggest(book, section, fd.key)) : ['supplier', 'item', 'vendor'].includes(fd.key) ? feSuggest(book, section, fd.key) : null;
  const lid = list ? `fe-dl-${fd.key}` : '';
  return `<input type="text" name="${fd.key}" value="${esc(val)}" maxlength="200"${lid ? ` list="${lid}" autocomplete="off"` : ''}${req}>${list ? `<datalist id="${lid}">${uniq(list).map(o => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
}
function feDefaults(book, section) {
  const [, to] = feRange();
  const day = to < feToday() ? to : feToday();
  const loc = typeof S.f.location === 'string' && S.f.location !== 'All' ? S.f.location : (Array.isArray(S.f.location) && S.f.location.length === 1 ? S.f.location[0] : '');
  const d = { location: loc };
  if (section === 'stock') d.countedOn = addDays(day.slice(0, 7) + '-01', -1);
  else if (section === 'payouts') d.receivedOn = day;
  else d.date = day;
  return d;
}

function feOpenForm(book, section, row, prefill) {
  const spec = FHEntries.SECTIONS[book][section];
  openKpiModal((row ? 'Edit: ' : 'Add: ') + spec.label, spec.help);
  const body = $('#kpiModalBody');
  const vals = row || Object.assign(feDefaults(book, section), prefill || {});
  body.innerHTML = `<form class="fe-form" id="feForm" novalidate>
      <div class="fe-fields">${spec.fields.map(fd => `<label class="fe-field${fd.key === 'note' || fd.key === 'item' ? ' wide' : ''}"><span>${esc(fd.label)}${fd.required ? ' <b>*</b>' : ''}</span>${feInput(book, section, fd, vals[fd.key])}</label>`).join('')}</div>
      <div class="fe-calc muted small" id="feCalc"></div>
      <div class="fe-form-foot">
        <span class="fe-msg" id="feMsg" role="status"></span>
        ${row ? '' : '<label class="fe-keep"><input type="checkbox" id="feKeep" checked> Add another after saving</label>'}
        <button type="submit" class="btn-yellow" id="feSave">${row ? 'Save changes' : 'Save'}</button>
      </div>
    </form>`;
  const form = $('#feForm');
  const msg = $('#feMsg');
  const read = () => {
    const raw = {};
    spec.fields.forEach(fd => {
      const v = form.elements[fd.key].value;
      raw[fd.key] = fd.type === 'num' ? (v === '' ? '' : Number(v)) : v;
    });
    return raw;
  };
  const calc = () => {
    if (section !== 'purchases') return;
    const r = read();
    $('#feCalc').textContent = r.qty && r.unitCost ? `Line total: AED ${feAmt(r.qty * r.unitCost)} ex-VAT` : '';
  };
  form.oninput = calc; calc();
  const first = form.querySelector('input,select'); if (first) first.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const raw = read();
    if (row) raw.id = row.id;
    const out = FHEntries.cleanRow(book, section, raw);
    if (out.error) { msg.className = 'fe-msg fe-bad'; msg.textContent = out.error; return; }
    const month = FHEntries.monthOf(book, section, out.row);
    const btn = $('#feSave'); btn.disabled = true;
    msg.className = 'fe-msg'; msg.textContent = 'Saving…';
    try {
      const oldMonth = row ? FHEntries.monthOf(book, section, row) : month;
      if (row && oldMonth !== month) {
        // Moved to another month: add it there, then remove the old copy.
        const moved = Object.assign({}, out.row); delete moved.id;
        await fePost({ book, section, month, op: 'upsert', rows: [moved] });
        await fePost({ book, section, month: oldMonth, op: 'delete', ids: [row.id] });
      } else {
        await fePost({ book, section, month, op: 'upsert', rows: [out.row] });
      }
      render();
      const keep = $('#feKeep');
      if (keep && keep.checked) {
        // Keep date, branch, supplier and category; clear the figures.
        spec.fields.forEach(fd => { if (fd.type === 'num' || ['item', 'note', 'ref', 'vendor'].includes(fd.key)) form.elements[fd.key].value = ''; });
        msg.className = 'fe-msg fe-ok'; msg.textContent = 'Saved. Add the next one.';
        btn.disabled = false; calc();
        const n = spec.fields.find(fd => fd.key === 'item' || fd.type === 'num');
        if (n) form.elements[n.key].focus();
      } else {
        $('#kpiModal').hidden = true;
      }
    } catch (err) {
      btn.disabled = false;
      msg.className = 'fe-msg fe-bad'; msg.textContent = 'Not saved: ' + err.message;
    }
  };
}

// ⚙ Targets & payroll: the food-cost target and the monthly payroll rows,
// saved for everyone (finance_settings.json). A pay change is a new row with
// its own "from" month, so earlier months keep their amount.
function feOpenSettings() {
  openKpiModal('Targets & payroll', 'Saved for everyone. The food-cost target is also the estimate used for any branch-month with no food purchases entered. Payroll is a company total per month, split between the kitchens by each month\'s Net Sales share.');
  const body = $('#kpiModalBody');
  const st = structuredClone(FE.settings);
  const draw = msg => {
    body.innerHTML = `<form class="fe-form" id="feSetForm" novalidate>
      <div class="fe-fields">
        <label class="fe-field"><span>Food cost target (% of Net Sales) <b>*</b></span><input type="number" name="target" min="1" max="99" step="0.1" value="${esc((st.foodCostTarget * 100).toFixed(1))}" required></label>
      </div>
      <h4 class="fe-set-h">Monthly payroll (company total, AED)</h4>
      <table class="fe-table fe-pay"><thead><tr><th scope="col">From month</th><th scope="col" class="num">Monthly payroll</th><th scope="col"></th></tr></thead><tbody>
        ${st.payroll.map((r, i) => `<tr><td><input type="month" data-i="${i}" data-f="from" value="${esc(r.from)}" required></td><td class="num"><input type="number" data-i="${i}" data-f="monthly" min="0" step="0.01" value="${esc(r.monthly)}" required></td><td class="fe-act"><button type="button" class="fe-ico" data-rm="${i}" title="Remove this row" aria-label="Remove">✕</button></td></tr>`).join('')}
      </tbody></table>
      <button type="button" class="fe-btn ghost" id="feAddPay">+ Pay change from a month</button>
      <div class="fe-form-foot"><span class="fe-msg" id="feSetMsg" role="status">${msg || ''}</span><button type="submit" class="btn-yellow" id="feSetSave">Save</button></div>
    </form>`;
    const read = () => {
      st.foodCostTarget = (+body.querySelector('[name="target"]').value || 0) / 100;
      $$('[data-f]', body).forEach(inp => { st.payroll[+inp.dataset.i][inp.dataset.f] = inp.dataset.f === 'monthly' ? (inp.value === '' ? NaN : +inp.value) : inp.value; });
    };
    $$('[data-rm]', body).forEach(b => { b.onclick = () => { read(); st.payroll.splice(+b.dataset.rm, 1); draw(); }; });
    $('#feAddPay').onclick = () => { read(); st.payroll.push({ from: feMonthNow(), monthly: st.payroll.length ? st.payroll[st.payroll.length - 1].monthly : 0 }); draw(); };
    $('#feSetForm').onsubmit = async e => {
      e.preventDefault();
      read();
      const msgEl = $('#feSetMsg');
      const err = FHEntries.validateSettings(st);
      if (err) { msgEl.className = 'fe-msg fe-bad'; msgEl.textContent = err; return; }
      $('#feSetSave').disabled = true;
      msgEl.className = 'fe-msg'; msgEl.textContent = 'Saving…';
      try {
        const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: st }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
        FE.settings = Object.assign({}, j.settings, FE.settings.payrollActual ? { payrollActual: FE.settings.payrollActual, payrollActualAt: FE.settings.payrollActualAt } : {});
        render();
        $('#kpiModal').hidden = true;
      } catch (er) {
        $('#feSetSave').disabled = false;
        msgEl.className = 'fe-msg fe-bad'; msgEl.textContent = 'Not saved: ' + er.message;
      }
    };
  };
  draw();
}

function feOpenUpload(book, section) {
  const spec = FHEntries.SECTIONS[book][section];
  openKpiModal('Upload: ' + spec.label, 'Paste cells copied from Excel with the header row, or choose a .csv or .xlsx file. Columns are matched by header name; the Template button shows them.');
  const body = $('#kpiModalBody');
  body.innerHTML = `<div class="fe-up">
      <div class="fe-up-row">
        <label class="btn-yellow fe-file">Choose file<input type="file" id="feFile" accept=".csv,.tsv,.txt,.xlsx,.xls" hidden></label>
        <span class="muted small" id="feFileName">or paste below</span>
        <button type="button" class="fe-btn ghost" id="feTpl">Download template</button>
      </div>
      <textarea id="fePaste" rows="6" spellcheck="false" placeholder="${esc(spec.fields.map(fd => fd.label).join('\t'))}"></textarea>
      <div class="fe-up-row"><button type="button" class="btn-yellow" id="feCheck">Check rows</button></div>
      <div id="feUpOut"></div>
    </div>`;
  $('#feTpl').onclick = () => downloadBlob(`foodhive-${section}-template.csv`, FHEntries.templateCsv(book, section), 'text/csv;charset=utf-8;');
  $('#feCheck').onclick = () => fePreview(book, section, FHEntries.parseTable($('#fePaste').value));
  $('#feFile').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    $('#feFileName').textContent = file.name;
    try {
      let table;
      if (/\.xlsx?$/i.test(file.name)) {
        if (typeof XLSX === 'undefined') throw new Error('The Excel reader did not load; save the sheet as CSV instead');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        table = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      } else {
        table = FHEntries.parseTable(await file.text());
      }
      fePreview(book, section, table);
    } catch (err) {
      $('#feUpOut').innerHTML = `<p class="fe-bad">Could not read ${esc(file.name)}: ${esc(err.message)}</p>`;
    }
  };
}

async function fePreview(book, section, table) {
  const out = $('#feUpOut');
  const res = FHEntries.rowsFromTable(book, section, table);
  if (res.error) { out.innerHTML = `<p class="fe-bad">${esc(res.error)}</p>`; return; }
  if (!res.items.length) { out.innerHTML = '<p class="fe-bad">No rows under the header.</p>'; return; }
  out.innerHTML = '<p class="muted small">Checking against saved entries…</p>';
  const months = uniq(res.items.filter(i => i.row).map(i => FHEntries.monthOf(book, section, i.row)));
  try { await feFetch(book, months); } catch (e) { out.innerHTML = `<p class="fe-bad">Could not load saved entries to check duplicates: ${esc(e.message)}</p>`; return; }
  const saved = new Set();
  months.forEach(m => ((FE.docs[book][m] && FE.docs[book][m][section]) || []).forEach(r => saved.add(FHEntries.dupKey(section, r))));
  const seen = new Set();
  res.items.forEach(i => {
    if (!i.row) return;
    const k = FHEntries.dupKey(section, i.row);
    if (section === 'stock') { if (saved.has(k)) i.note = 'Replaces the saved count'; }
    else if (saved.has(k)) i.dup = 'Already saved';
    else if (seen.has(k)) i.dup = 'Repeated in this upload';
    seen.add(k);
  });
  const ok = res.items.filter(i => i.row && !i.dup), dups = res.items.filter(i => i.dup), bad = res.items.filter(i => i.error);
  const spec = FHEntries.SECTIONS[book][section];
  const show = res.items.slice(0, 200);
  out.innerHTML = `<p class="fe-up-sum"><b>${ok.length}</b> ready · <b>${dups.length}</b> duplicate${dups.length === 1 ? '' : 's'} · <b class="${bad.length ? 'fe-bad' : ''}">${bad.length}</b> with errors</p>
    ${dups.length ? '<label class="fe-keep"><input type="checkbox" id="feDupAlso"> Save duplicates too</label>' : ''}
    <div class="tbl-wrap fe-up-tw"><table class="fe-table"><thead><tr><th scope="col">Line</th><th scope="col">Check</th>${spec.fields.map(fd => `<th scope="col">${esc(fd.label.replace(/ \(AED\)/, ''))}</th>`).join('')}</tr></thead><tbody>${
      show.map(i => `<tr class="${i.error ? 'fe-row-bad' : i.dup ? 'fe-row-dup' : ''}"><td>${i.line}</td><td class="fe-chk">${i.error ? `<span class="fe-bad">${esc(i.error)}</span>` : i.dup ? `<span class="fe-warn">${esc(i.dup)}</span>` : `<span class="fe-ok">OK${i.note ? ' · ' + esc(i.note) : ''}</span>`}</td>${spec.fields.map(fd => `<td>${esc(i.raw[fd.key] == null ? '' : i.raw[fd.key])}</td>`).join('')}</tr>`).join('')
    }</tbody></table></div>
    ${res.items.length > 200 ? `<p class="muted small">Showing the first 200 of ${res.items.length} rows.</p>` : ''}
    <div class="fe-form-foot"><span class="fe-msg" id="feUpMsg" role="status"></span><button type="button" class="btn-yellow" id="feUpSave"${ok.length || dups.length ? '' : ' disabled'}>Save ${ok.length} row${ok.length === 1 ? '' : 's'}</button></div>`;
  const dupBox = $('#feDupAlso');
  const btn = $('#feUpSave');
  const pick = () => res.items.filter(i => i.row && (!i.dup || (dupBox && dupBox.checked)));
  if (dupBox) dupBox.onchange = () => { const n = pick().length; btn.textContent = `Save ${n} row${n === 1 ? '' : 's'}`; btn.disabled = !n; };
  btn.onclick = async () => {
    const rows = pick().map(i => i.row);
    if (!rows.length) return;
    btn.disabled = true;
    const msg = $('#feUpMsg');
    const byMonth = {};
    rows.forEach(r => { const m = FHEntries.monthOf(book, section, r); (byMonth[m] = byMonth[m] || []).push(r); });
    let done = 0;
    try {
      for (const [m, list] of Object.entries(byMonth)) {
        for (let i = 0; i < list.length; i += FHEntries.MAX_POST_ROWS) {
          const part = list.slice(i, i + FHEntries.MAX_POST_ROWS);
          msg.className = 'fe-msg'; msg.textContent = `Saving ${done + part.length} of ${rows.length}…`;
          await fePost({ book, section, month: m, op: 'upsert', rows: part });
          done += part.length;
        }
      }
      msg.className = 'fe-msg fe-ok'; msg.textContent = `Saved ${done} row${done === 1 ? '' : 's'}.`;
      btn.textContent = 'Saved';
      render();
    } catch (e) {
      msg.className = 'fe-msg fe-bad'; msg.textContent = `Saved ${done} of ${rows.length}; stopped: ${e.message}`;
      btn.disabled = false;
      render();
    }
  };
}

