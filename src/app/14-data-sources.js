// ================= DATA SOURCES =================
// Health of every source behind the dashboard (/api/sources), shown as the
// sidebar pill and on the Data Sources page.
S.sources = null;
function agoText(ms) {
  if (ms == null) return 'never';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  return h < 48 ? h + ' h ago' : Math.round(h / 24) + ' days ago';
}
async function refreshSources() {
  try {
    const j = await pinFetch('/api/sources').then(r => r.json());
    if (!j || !Array.isArray(j.sources)) return;
    S.sources = j;
    const pill = $('#sourcesPill');
    if (pill) {
      const st = j.summary.status;
      pill.className = 'sources-pill ' + (st === 'ok' ? '' : st === 'renew' ? 'stale' : st);
      pill.textContent = st === 'ok' ? '● Sources: all fresh' : `● ${j.summary.problems.length} source${j.summary.problems.length > 1 ? 's' : ''} need attention`;
      pill.title = st === 'ok' ? 'All data sources are fresh' : 'Needs attention: ' + j.summary.problems.join(', ');
    }
    if (S.page === 'sources') render();
  } catch (_) {}
}
function renderSources() {
  const j = S.sources;
  if (!j) { refreshSources(); kpis('kpi-sources', [['Data Sources', 'Loading…', true, null, false, '', '']]); return; }
  const list = j.sources;
  const n = st => list.filter(s => s.status === st).length;
  kpis('kpi-sources', [
    ['Sources', String(list.length), false, null, false, 'Data sources feeding the dashboard.', ''],
    ['Fresh', String(n('ok')), false, null, false, 'Sources whose latest data is within their freshness limit.', ''],
    ['Need Attention', String(n('stale') + n('renew') + n('error')), false, null, false, 'Sources that are stale, need reconnecting soon, or whose last attempt failed.', ''],
    ['Waiting', String(n('waiting')), false, null, false, 'Set up, but no data has arrived yet (for example Jaddaf before go-live).', ''],
    ['Not Configured', String(n('off')), false, null, false, 'Sources with no credentials set on this server.', ''],
    ['Checked', agoText(Date.now() - j.checkedAt), false, () => refreshSources(), false, 'When this status was last checked. Click to check again.', 'nav']
  ]);
  const conns = $('#sourcesConns');
  const CONN_WORD = { ok: 'connected', renew: 'renew soon', error: 'needs you', off: 'not set', manual: 'captured by hand' };
  const CONN_CLASS = { ok: 'ok', renew: 'renew', error: 'error', off: 'off', manual: 'waiting' };
  if (conns) conns.innerHTML = (j.connections || []).length ? `<h3 class="src-conns-h">Connections</h3><div class="src-conn-wrap"><table class="kc-table src-conn-table"><thead><tr><th scope="col">Connection</th><th scope="col">Kitchen</th><th scope="col">State</th><th scope="col">Detail</th><th scope="col">To fix</th></tr></thead><tbody>${j.connections.map(c => `
    <tr><td>${esc(c.name)}</td><td>${esc(c.kitchen)}</td><td><span class="src-status ${CONN_CLASS[c.state] || ''}">${esc(CONN_WORD[c.state] || c.state)}</span></td><td>${esc(c.detail || '–')}</td><td>${esc(c.fix || '')}</td></tr>`).join('')}</tbody></table></div>` : '';
  const grid = $('#sourcesGrid');
  if (grid) grid.innerHTML = list.map(s => `
    <div class="src-card ${s.status}">
      <h3>${esc(s.name)}</h3>
      <div class="src-k">${esc(s.kitchen)}</div>
      <div class="src-what">${esc(s.what)}</div>
      <dl>
        <dt>Status</dt><dd><span class="src-status ${s.status}">${esc(s.status === 'off' ? 'not configured' : s.status === 'renew' ? 'reconnect soon' : s.status)}</span></dd>
        <dt>Last update</dt><dd>${s.lastSync ? esc(agoText(s.ageMs)) : '–'}</dd>
        ${s.records != null ? `<dt>Records</dt><dd>${Number(s.records).toLocaleString()}</dd>` : ''}
        ${s.error ? `<dt>Error</dt><dd>${esc(s.error)}</dd>` : ''}
        ${s.note ? `<dt>Note</dt><dd>${esc(s.note)}</dd>` : ''}
      </dl>
      ${s.atlas ? '<button class="btn-yellow src-atlas" style="margin-top:8px;padding:4px 12px;font-size:12px">Update from Atlas</button>' : ''}
    </div>`).join('');
  $$('.src-atlas', grid || document).forEach(b => { b.onclick = () => openAtlasModal(); });
  renderFinBooks();
  renderNoonPaste();
}

// ---------- Finance workbooks (public/fin-workbooks.js, FHBooks) ----------
// The finance team's three workbooks: management accounts, bank settlements
// with contract dates, verified rates. Read in the browser (only cleaned
// figures are sent), checked, compared with the saved copy, and saved only
// when every check passes. Pages read them through fbDoc(kind); the copy is
// dropped when its save time (settings refsAt fin_<kind>) moves.
const FB = { docs: {}, req: {}, pending: [], msg: '' };
function fbLoad(kind) {
  if (FB.docs[kind] !== undefined || FB.req[kind]) return FB.req[kind] || Promise.resolve();
  FB.req[kind] = pinFetch('/api/entries?fin=' + kind).then(r => r.json())
    .then(j => { FB.docs[kind] = j && j.data ? j : null; })
    .catch(() => { FB.docs[kind] = null; })
    // FE.ver keys the cached statements (flash, month comparison, budget
    // baselines): a workbook arriving after them must rebuild them.
    .finally(() => { FB.req[kind] = null; FE.ver++; if (typeof render === 'function') setTimeout(() => { try { if (S.page) render(); } catch (_) {} }, 0); });
  return FB.req[kind];
}
// The saved workbook's data, or null (starts loading it once).
function fbDoc(kind) { if (FB.docs[kind] === undefined) { fbLoad(kind); return null; } return FB.docs[kind] && FB.docs[kind].data; }
function fbRefsChanged(refsAt, old) {
  let changed = false;
  Object.keys(FHBooks.DOC_KEYS).forEach(k => { if (old && (refsAt['fin_' + k] || 0) !== (old['fin_' + k] || 0) && FB.docs[k] !== undefined) { delete FB.docs[k]; changed = true; } });
  return changed;
}
// What a new upload changes against the saved copy, in words.
function fbDiff(kind, d, old) {
  const out = [];
  const f = v => aed(v);
  if (!old) return ['Nothing saved yet: everything is new.'];
  if (kind === 'statements') {
    Object.keys(d.months).sort().forEach(m => {
      const a = d.months[m], b = old.months && old.months[m];
      if (!b) out.push(`${m}: new month, net result ${f(a.net)}`);
      else if (Math.abs(a.net - b.net) >= 1 || Math.abs(a.revenue.total - b.revenue.total) >= 1) out.push(`${m}: net result ${f(b.net)} → ${f(a.net)}, revenue ${f(b.revenue.total)} → ${f(a.revenue.total)}`);
    });
    const nd = (d.balance.dates || []).filter(x => !((old.balance && old.balance.dates) || []).includes(x));
    if (nd.length) out.push(`Balance sheet: new date${nd.length > 1 ? 's' : ''} ${nd.join(', ')}`);
  } else if (kind === 'settlements') {
    FHBooks.PLATFORMS.forEach(p => {
      const a = d.platforms[p], b = old.platforms && old.platforms[p];
      if (!a) return;
      const bRuns = b ? b.rows.length : 0;
      if (!b || a.rows.length !== bRuns || Math.abs(a.totals.received - b.totals.received) >= 0.01) out.push(`${p}: ${a.rows.length - bRuns >= 0 ? '+' : ''}${a.rows.length - bRuns} settlement${Math.abs(a.rows.length - bRuns) === 1 ? '' : 's'}, received ${f(b ? b.totals.received : 0)} → ${f(a.totals.received)}`);
    });
    if ((d.contracts || []).length !== ((old.contracts || []).length)) out.push(`Contracts: ${(old.contracts || []).length} → ${d.contracts.length}`);
  } else {
    const card = FHBooks.cardFee(d), oc = FHBooks.cardFee(old);
    if (card !== oc) out.push(`Card fee ${(oc * 100).toFixed(2)}% → ${(card * 100).toFixed(2)}%`);
    if ((d.rows || []).length !== (old.rows || []).length) out.push(`Rates: ${(old.rows || []).length} → ${d.rows.length} rows`);
  }
  return out.length ? out : ['Same figures as the saved copy.'];
}
async function fbPick(files) {
  FB.msg = '';
  FB.pending = [];
  for (const file of files) {
    try {
      if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
      // raw serial dates (no cellDates): FHBooks reads Excel day numbers.
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const r = FHBooks.parse(FHBooks.sheetsFrom(XLSX, wb));
      if (r.error) { FB.pending.push({ file: file.name, error: r.error }); continue; }
      const data = FHBooks.clean(r.kind, r.data);
      await fbLoad(r.kind);
      const old = FB.docs[r.kind] && FB.docs[r.kind].data;
      FB.pending.push({ file: file.name, kind: r.kind, data, checks: r.checks, ok: r.ok, summary: FHBooks.summaryOf(r.kind, data), asOf: FHBooks.asOfOf(r.kind, data), diff: fbDiff(r.kind, data, old) });
    } catch (e) { FB.pending.push({ file: file.name, error: e.message }); }
  }
  // One workbook of each kind: the last picked wins.
  const seen = new Set();
  FB.pending = FB.pending.reverse().filter(p => !p.kind || (!seen.has(p.kind) && seen.add(p.kind))).reverse();
  renderFinBooks();
}
async function fbSave() {
  const todo = FB.pending.filter(p => p.kind && p.ok);
  if (!todo.length) return;
  const done = [];
  for (const p of todo) {
    try {
      const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fin: p.kind, data: p.data, fileName: p.file }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
      delete FB.docs[p.kind];
      done.push(FHBooks.LABELS[p.kind]);
    } catch (e) { FB.msg = `<span class="fe-bad">${esc(FHBooks.LABELS[p.kind])}: ${esc(e.message)}</span>`; renderFinBooks(); return; }
  }
  FB.pending = [];
  FB.msg = `<span class="fe-ok">✓ Saved ${esc(done.join(', '))}. Every finance page now uses them.</span>`;
  refreshSources();
  renderFinBooks();
}
function renderFinBooks() {
  const el = $('#finBooks');
  if (!el) return;
  Object.keys(FHBooks.DOC_KEYS).forEach(k => fbDoc(k));
  const saved = Object.keys(FHBooks.DOC_KEYS).map(k => {
    const d = FB.docs[k];
    const st = d === undefined ? 'Loading…' : d ? `As of ${esc(FHBooks.asOfOf(k, d.data) || '–')} · ${esc(FHBooks.summaryOf(k, d.data))} · ${esc(d.fileName || '')}` : 'Not uploaded yet';
    return `<tr><td><b>${esc(FHBooks.LABELS[k])}</b></td><td>${st}</td><td class="muted">${d && d.savedAt ? esc(agoText(Date.now() - d.savedAt)) : ''}</td></tr>`;
  }).join('');
  const pend = FB.pending.map(p => {
    if (p.error) return `<div class="fb-file bad"><div class="fb-h"><b>${esc(p.file)}</b> <span class="fe-badge bad">not read</span></div><div class="fe-bad">${esc(p.error)}</div></div>`;
    const failed = p.checks.filter(c => !c.ok);
    return `<div class="fb-file ${p.ok ? 'ok' : 'bad'}">
      <div class="fb-h"><b>${esc(p.file)}</b> <span class="fe-badge blue">${esc(FHBooks.LABELS[p.kind])}</span> <span class="fe-badge ${p.ok ? 'ok' : 'bad'}">${p.ok ? `${p.checks.length} checks passed` : `${failed.length} of ${p.checks.length} checks failed`}</span></div>
      <div class="small">As of <b>${esc(p.asOf || '–')}</b> · ${esc(p.summary)}</div>
      ${failed.length ? `<ul class="fb-list fe-bad">${failed.map(c => `<li>${esc(c.label)}${c.detail ? ` (${esc(c.detail)})` : ''}</li>`).join('')}</ul><div class="small">Fix these in the workbook and pick it again; nothing is saved while a check fails.</div>` : ''}
      <div class="small muted" style="margin-top:4px">Changes against the saved copy:</div>
      <ul class="fb-list">${p.diff.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>`;
  }).join('');
  const canSave = FB.pending.some(p => p.kind && p.ok);
  el.innerHTML = `<div class="ph">Finance workbooks</div>
    <div class="pb">
      <p class="small muted" style="margin:0 0 8px">Management accounts (P&amp;L, balance sheet, cash flow), aggregator bank settlements with contract dates, and the verified rates. Each workbook is read in this browser and checked (lines add up, the balance sheet balances, settlements match the sheet's totals); only figures, dates and contract numbers are saved, never notes, names or bank details.</p>
      <table class="fb-saved"><tbody>${saved}</tbody></table>
      <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
        <label class="btn-yellow" style="padding:4px 14px;font-size:12px;cursor:pointer">⤒ Pick workbooks<input type="file" id="fbFile" accept=".xlsx,.xls" multiple hidden></label>
        ${canSave ? '<button class="btn-dark" id="fbSave" style="padding:4px 14px;font-size:12px">Save checked workbooks</button><button class="btn-dark" id="fbCancel" style="padding:4px 14px;font-size:12px">Cancel</button>' : ''}
        <span id="fbMsg" class="small">${FB.msg}</span>
      </div>
      ${pend ? `<div class="fb-pending">${pend}</div>` : ''}
    </div>`;
  $('#fbFile').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) fbPick(f); };
  if ($('#fbSave')) $('#fbSave').onclick = () => { $('#fbSave').disabled = true; fbSave(); };
  if ($('#fbCancel')) $('#fbCancel').onclick = () => { FB.pending = []; FB.msg = ''; renderFinBooks(); };
}

// Jaddaf runs on UrbanPiper Atlas, which has no read API and no webhook set
// up. The Atlas bookmarklet (atlas-capture.js) copies orders or the
// catalogue from a signed-in Atlas tab; pasting it here saves it for
// everyone through /api/up-import (shared rules in public/atlas.js).
// Receiving end of the bookmarklet's "Connect dashboard": it opens this page
// with ?atlas-connect=1 and posts the Atlas session here (postMessage, never
// in a URL). Only messages from the Atlas origin are accepted.
const ATLAS_ORIGIN = 'https://atlas.urbanpiper.com';
(function atlasConnectReceiver() {
  let params;
  try { params = new URLSearchParams(location.search); } catch (_) { return; }
  if (!params.has('atlas-connect') || !window.opener) return;
  try { history.replaceState(null, '', location.pathname + '#sources'); } catch (_) {}
  let handled = false;
  window.addEventListener('message', async e => {
    if (e.origin !== ATLAS_ORIGIN || !e.data || e.data.type !== 'fh-atlas-token' || handled) return;
    // Signed out, the request would never be sent: say so, and let the next press try again.
    if (!accessNow()) { try { e.source.postMessage({ type: 'fh-atlas-connected', ok: false, error: 'Sign in to the dashboard in the window that opened, then press Connect dashboard again.' }, ATLAS_ORIGIN); } catch (_) {} return; }
    handled = true;
    let j;
    try {
      const r = await pinFetch('/api/up-connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: e.data.token }) });
      j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
    } catch (err) { j = { ok: false, error: err.message }; }
    try { e.source.postMessage({ type: 'fh-atlas-connected', ok: !!j.ok, error: j.error || null, useUntil: j.useUntil || null }, ATLAS_ORIGIN); } catch (_) {}
    const t = j.ok ? `Atlas connected until ${new Date(j.useUntil).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })}. Syncing Jaddaf with Motor City…` : 'Atlas not connected: ' + j.error;
    const m = $('#syncMsg'); if (m) { m.textContent = t; m.className = 'sync-msg' + (j.ok ? ' ok' : ' err'); }
    refreshSources();
    if (j.ok) syncNow(false);
  });
  try { window.opener.postMessage({ type: 'fh-atlas-ready' }, ATLAS_ORIGIN); } catch (_) {}
})();

function openAtlasModal(msg) {
  const body = $('#kpiModalBody');
  const up = S.sources && S.sources.sources.find(x => x.id === 'upOrders');
  body.innerHTML = `<div class="agg-form">
    <div><b>Live orders (set up once):</b> in Atlas open <b>Settings → Webhooks → Add Webhook</b>, URL <code>${esc(location.origin)}/api/up-webhook</code>, events <b>Order Relay</b> and <b>Order Status Update</b>, retry on. Under <b>Headers</b> add <code>X-FH-Webhook-Key</code> with the key from your Vercel setting <code>UP_WEBHOOK_SECRET</code>, for both events. Jaddaf orders then arrive by themselves, with no reconnecting.
      ${up && up.note ? `<div class="muted small" style="margin-top:4px">${esc(up.note)}</div>` : ''}</div>
    <div><b>Optional, for the menu catalogue and the daily cross-check:</b> drag <a class="agg-bm" id="atlasBookmarklet" href="#" title="Drag me to your bookmarks bar">🍽 FoodHive Atlas</a> to your bookmarks bar (once), then in a signed-in <a href="https://atlas.urbanpiper.com/orders" target="_blank" rel="noopener">Atlas</a> tab click it and press <b>Connect dashboard</b>. The session lasts about 7 days.</div>
    <div>Without a connection you can still capture by hand: in the bookmark press <b>Capture orders</b> (or <b>Capture catalogue</b>), then paste here:
      <textarea id="atlasPaste" placeholder='{"kind":"orders","orders":[...]}'></textarea></div>
    <div id="atlasMsg" class="${msg && msg.err ? 'agg-err' : ''}">${msg ? esc(msg.text) : ''}</div>
    <div class="row" style="gap:6px"><button class="btn-yellow" id="atlasSave" style="padding:4px 14px;font-size:12px">Save to dashboard</button>
      <span class="muted small">Orders are matched by Atlas order id, so capturing the same days again just updates them. Test orders are skipped.</span></div>
  </div>`;
  openKpiModal('Update Jaddaf from Atlas', 'Orders arrive by UrbanPiper webhook. The optional Atlas session (about 7 days) is stored privately on the server and never shown.');
  fetch('atlas-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#atlasBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').replace('__FH_DASHBOARD__', location.origin).trim()); }).catch(() => {});
  $('#atlasBookmarklet').onclick = e => { e.preventDefault(); };
  const say = (text, err) => { const m = $('#atlasMsg'); m.textContent = text; m.className = err ? 'agg-err' : ''; };
  $('#atlasPaste').oninput = () => {
    const t = $('#atlasPaste').value.trim();
    if (!t) return say('');
    try { const p = JSON.parse(t); const e = FHAtlas.validate(p); say(e || 'Ready to save: ' + FHAtlas.summary(p) + '.', !!e); }
    catch (_) { say('That is not a complete capture. Copy it again from the Atlas bookmark.', true); }
  };
  $('#atlasSave').onclick = async () => {
    let p;
    try { p = JSON.parse($('#atlasPaste').value.trim()); } catch (_) { return say('Paste the capture from the Atlas bookmark first.', true); }
    const e = FHAtlas.validate(p);
    if (e) return say(e, true);
    $('#atlasSave').disabled = true;
    say('Saving…');
    try {
      const r = await pinFetch('/api/up-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status);
      $('#atlasPaste').value = '';
      say(j.kind === 'orders'
        ? `Saved: ${j.added} new and ${j.updated} updated Jaddaf orders${j.skippedTests ? `, ${j.skippedTests} test orders skipped` : ''}. ${j.total} Jaddaf orders in total. Reloading data…`
        : `Saved ${j.items} catalogue items (${j.disabled} switched off). Reloading data…`);
      await loadLive();
      refreshSources();
      say($('#atlasMsg').textContent.replace('Reloading data…', 'Dashboard updated.'));
    } catch (err) { say('Could not save: ' + err.message, true); }
    finally { const b = $('#atlasSave'); if (b) b.disabled = false; }
  };
}
$('#sourcesPill') && ($('#sourcesPill').onclick = () => show('sources'));
refreshSources();
setInterval(() => { if (document.visibilityState !== 'hidden') refreshSources(); }, 60 * 1000);

// ---------- noon payouts: paste the portal capture (api/portal-capture.js) ----------
function renderNoonPaste() {
  const el = $('#finBooks');
  if (!el || $('#noonPaste')) return;
  const box = document.createElement('div');
  box.id = 'noonPaste';
  box.innerHTML = '<h3 style="margin:0 0 6px">noon payouts</h3>'
    + '<p class="small">On noon\'s Payments page press the FoodHive portal capture bookmarklet, then paste the copied text here.</p>'
    + '<textarea id="noonPasteText" rows="4" style="width:100%;font-family:monospace;font-size:12px" placeholder="Paste the copied capture text"></textarea>'
    + '<div style="margin-top:6px"><button class="btn-dark" id="noonPasteSave" style="padding:4px 14px;font-size:12px">Save noon payouts</button> <span id="noonPasteMsg" class="small"></span></div>';
  el.parentNode.insertBefore(box, el);
  $('#noonPasteSave').onclick = saveNoonPaste;
}
async function saveNoonPaste() {
  const msg = $('#noonPasteMsg');
  let body;
  try { body = JSON.parse($('#noonPasteText').value); } catch (e) { msg.textContent = 'Not valid JSON'; return; }
  msg.textContent = 'Saving…';
  try {
    const res = await pinFetch('/api/portal-capture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || 'HTTP ' + res.status);
    const p = j.payouts || { payouts: 0, months: [] };
    msg.textContent = p.payouts ? `Saved ${p.payouts} noon payment line(s) for ${p.months.join(', ')}.` : 'Saved the capture; it held no noon payment lines.';
  } catch (e) { msg.textContent = e.message; }
}
