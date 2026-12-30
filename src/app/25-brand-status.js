// ================= BRAND STATUS (#brands) =================
// Live or offline per brand and aggregator, from captures of each partner
// portal (public/brand-status.js holds the rules). Each state is as of its
// capture; the dashboard's own orders only add the cross-check flags.
const BS_DAY = 864e5;
let bsLoading = false;
function loadBrandStatus() {
  if (S.brandStatus || bsLoading) return;
  bsLoading = true;
  dataFetch('/api/brand-status', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(doc => { S.brandStatus = doc; S.bsErr = ''; })
    .catch(e => { S.bsErr = e.message; })
    .finally(() => { bsLoading = false; if (S.page === 'brandstatus') render(); });
}
function bsAgo(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
// Brand × kitchen pairs sold in the last 30 days, under the Brand and Branch filters.
function bsPairs(now) {
  const from = dkey(now - 30 * BS_DAY);
  const seen = new Map();
  for (const o of S.orders) {
    if (o.cancelled || !o.brand || !o.location || oDay(o) < from) continue;
    if (!eq(o.brand, S.f.brand) || !eq(o.location, S.f.location)) continue;
    seen.set(o.brand + '|' + o.location, { brand: o.brand, location: o.location });
  }
  return [...seen.values()].sort((a, b) => a.brand.localeCompare(b.brand) || a.location.localeCompare(b.location));
}
// Health figures from the dashboard's own orders, for the last 7 days against the 7 before.
function bsHealth(orders, now, ratingOf) {
  // Today and the 6 days before = 7 days; the 7 before that to compare.
  // The change compares complete days only (the 7 to yesterday against the 7 before):
  // with today's part-day in, a flat brand read about 10% down every morning.
  const wk = dkey(now - 6 * BS_DAY), today = dkey(now), c7 = dkey(now - 7 * BS_DAY), p7 = dkey(now - 14 * BS_DAY);
  let net7 = 0, cur = 0, net14 = 0, cancel7 = 0, all7 = 0, last = 0;
  const lastBy = {}, week = [];
  for (const o of orders) {
    const d = oDay(o);
    if (!o.cancelled) {
      if (d >= wk) net7 += o.netSales || 0;
      if (d < today) { if (d >= c7) cur += o.netSales || 0; else if (d >= p7) net14 += o.netSales || 0; }
      if (o.receivedAt > (lastBy[o.channel] || 0)) lastBy[o.channel] = o.receivedAt;
      if (o.receivedAt > last) last = o.receivedAt;
    }
    if (d >= wk) { all7++; week.push(o); if (o.cancelled) cancel7++; }
  }
  const delayed = week.length ? wkValues(week.filter(o => !o.cancelled), []).delayed : null;
  return { net7, change: net14 ? (cur - net14) / net14 : null, cancelRate: all7 ? cancel7 / all7 : null, delayed, rating: ratingOf, last, lastBy, orders: all7 };
}
const BS_STATE = { online: ['On', 'bs-on'], offline: ['Off', 'bs-off'], paused: ['Paused', 'bs-pause'], notListed: ['Not in capture', 'bs-na'], notCaptured: ['Not captured', 'bs-na'] };
function bsCellHtml(cell, flag) {
  const [txt, cls] = BS_STATE[cell.state] || BS_STATE.notCaptured;
  const when = cell.capturedAt ? `Captured ${bsAgo(cell.capturedAt)}` : 'No capture yet';
  const note = flag === 'quiet' ? '<div class="bs-flag">Quiet: no order for 3 h</div>' : flag === 'captureOld' ? '<div class="bs-flag">Capture may be old: order in the last hour</div>' : '';
  return `<td class="${cls}${cell.stale ? ' bs-stale' : ''}" title="${esc(when)}">${txt}${cell.stale ? ' · stale' : ''}${note}</td>`;
}
function renderBrandStatus() {
  const main = $('#bs-main'), hl = $('#bs-headline');
  if (!main) return;
  if (!S.brandStatus) {
    if (S.bsErr) { if (hl) hl.textContent = 'Could not load brand status: ' + S.bsErr; kpis('kpi-brandstatus', []); main.innerHTML = ''; return; }
    loadBrandStatus();
    if (hl) hl.textContent = 'Loading brand status…';
    kpis('kpi-brandstatus', []); main.innerHTML = '';
    return;
  }
  const now = Date.now();
  const doc = S.brandStatus;
  const pairs = bsPairs(now);
  const m = FHBrandStatus.matrix(doc, pairs, now);
  const t = FHBrandStatus.summary(m);
  const captured = m.channels.filter(c => c.captured);
  const stale = captured.filter(c => c.stale).length;
  if (hl) hl.innerHTML = captured.length
    ? `${captured.length} of 5 aggregators captured${stale ? `, <span class="bs-stale-txt">${stale} stale (over 6 h)</span>` : ''}. States are as of each capture; nothing is assumed online.`
    : 'No aggregator captured yet. Use <b>Update status</b> to capture a store list from a partner portal you can see.';
  kpis('kpi-brandstatus', [
    ['Brands Live Everywhere', cnt(t.liveEverywhere), false, null, false, FHMetrics.tip('Brands Live Everywhere')],
    ['Brands With an Offline Listing', cnt(t.withOffline), false, null, false, FHMetrics.tip('Brands With an Offline Listing')],
    ['Offline Listings', cnt(t.offlineListings), false, null, false, FHMetrics.tip('Offline Listings')],
    ['Oldest Capture', t.oldestCapture ? bsAgo(t.oldestCapture) : '–', false, null, false, FHMetrics.tip('Oldest Capture')]
  ]);
  $('#bsUpdate') && ($('#bsUpdate').onclick = openBrandStatusModal);
  if (!pairs.length) { main.innerHTML = '<p class="muted">No brand sold in the last 30 days for these filters.</p>'; return; }
  // Orders for the pairs in view, grouped once.
  const want = new Set(pairs.map(p => p.brand + '|' + p.location));
  const byPair = new Map();
  for (const o of S.orders) { const k = o.brand + '|' + o.location; if (want.has(k)) { if (!byPair.has(k)) byPair.set(k, []); byPair.get(k).push(o); } }
  if (!S.brandRatings) { loadBrandRatings().then(() => { if (S.page === 'brandstatus') render(); }); }
  const ratingRows = FHRatings.matrix(S.brandRatings || FHRatings.empty()).rows;
  const ratingOf = b => { const r = ratingRows.find(x => x.brand === b); return r && r.overall ? r.overall.rating : null; };
  const heads = m.channels.map(c => `<th scope="col">${esc(c.channel)}<div class="bs-sub">${c.captured ? (c.stale ? 'stale · ' : '') + bsAgo(c.capturedAt) : 'not captured'}</div></th>`).join('');
  const body = m.rows.map(r => {
    const h = bsHealth(byPair.get(r.brand + '|' + r.location) || [], now, ratingOf(r.brand));
    const cells = FHBrandStatus.CHANNELS.map(ch => {
      const c = r.cells[ch];
      const flag = (c.state === 'online' || c.state === 'offline' || c.state === 'paused') ? FHBrandStatus.crossCheck(c.state, h.lastBy[ch], now) : null;
      return bsCellHtml(c, flag);
    }).join('');
    const chg = h.change == null ? '–' : `<span class="${h.change >= 0 ? 'bs-up' : 'bs-down'}">${h.change >= 0 ? '+' : ''}${pc(h.change, 1)}</span>`;
    return `<tr class="bs-row" data-key="${esc(r.brand + '|' + r.location)}"><td class="ex-tl"><b>${esc(r.brand)}</b></td><td>${esc(r.location)}</td>${cells}`
      + `<td>${money(h.net7)}</td><td>${chg}</td><td>${h.cancelRate == null ? '–' : pc(h.cancelRate, 1)}</td>`
      + `<td>${h.delayed == null ? '–' : pc(h.delayed, 1)}</td><td>${h.rating == null ? '–' : h.rating.toFixed(2) + '★'}</td>`
      + `<td>${h.last ? bsAgo(h.last) : '–'}</td></tr>`;
  }).join('');
  main.innerHTML = `<div class="bs-wrap"><table class="bs-table kc-table"><thead><tr><th scope="col" class="ex-tl">Brand</th><th scope="col">Kitchen</th>${heads}`
    + `<th scope="col">Net Sales 7 d</th><th scope="col" title="The 7 complete days to yesterday against the 7 before">vs prior 7 d</th><th scope="col">Cancel 7 d</th><th scope="col">Delayed 7 d</th><th scope="col">Rating</th><th scope="col">Last order</th></tr></thead><tbody>${body}</tbody></table></div>`
    + `<p class="muted small">Health figures use the dashboard's own orders (last 7 days, cancelled orders excluded from sales). Rating is the brand's average across the aggregators. Click a row for its stores and the pages for that brand.</p>`;
  pageRows($('table', main), { key: 'bs-main' });
  main.onclick = e => {
    const tr = e.target.closest('tr[data-key]');
    if (tr) { const [brand, location] = tr.dataset.key.split('|'); openBrandPanel(brand, location, doc, now); }
  };
}
function openBrandPanel(brand, location, doc, now) {
  openKpiModal(brand, location);
  const rows = FHBrandStatus.CHANNELS.map(ch => {
    const c = FHBrandStatus.cellOf(doc, brand, location, ch, now);
    const [txt, cls] = BS_STATE[c.state] || BS_STATE.notCaptured;
    return `<tr><td>${esc(ch)}</td><td class="${cls}">${txt}${c.stale ? ' · stale' : ''}</td><td class="muted small">${c.store ? esc(c.store) : ''}</td><td class="muted small">${c.capturedAt ? 'captured ' + bsAgo(c.capturedAt) : 'no capture'}</td></tr>`;
  }).join('');
  const go = [['sales', 'Order Details'], ['cancel', 'Cancellations'], ['prep', 'Prep Time'], ['delayed', 'Delayed Orders'], ['items', 'Items Detail'], ['ratings', 'Ratings']];
  $('#kpiModalBody').innerHTML = `<table class="kc-table"><thead><tr><th scope="col" class="ex-tl">Aggregator</th><th scope="col">State</th><th scope="col">Store</th><th scope="col">Capture</th></tr></thead><tbody>${rows}</tbody></table>`
    + `<div class="row" style="gap:6px;margin-top:12px;flex-wrap:wrap">${go.map(([p, l]) => `<button class="btn-dark" data-bs-go="${p}" style="padding:4px 10px;font-size:11px">${l}</button>`).join('')}</div>`;
  $('#kpiModalBody').onclick = e => {
    const b = e.target.closest('[data-bs-go]');
    if (!b) return;
    S.f.brand = brand; S.f.location = location;
    show(b.dataset.bsGo);
  };
}
// Paste formats: the bookmarklet's JSON, or lines "Store name, state" (channel picked in the box).
function parseBrandStatusPaste(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (t[0] === '{') {
    const j = JSON.parse(t);
    return { channel: j.channel || null, capturedAt: j.capturedAt || null, rows: (j.rows || []).map(r => ({ store: String(r.store || ''), state: String(r.state || '') })) };
  }
  const rows = t.split(/\r?\n/).map(l => l.split(/[,\t]/).map(x => x.trim())).filter(c => c[0] && c[1]).map(c => ({ store: c[0], state: c[1] }));
  return { channel: null, capturedAt: null, rows };
}
function openBrandStatusModal() {
  openKpiModal('Update brand status', 'Run the capture bookmarklet on a partner portal store list while signed in, then paste the result here. Or paste lines like "Bagel Bloom - Motor City, online".');
  const chOpts = FHBrandStatus.CHANNELS.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('#kpiModalBody').innerHTML = `<div class="agg-form">
    <div>1. Drag <a class="agg-bm" id="bsBookmarklet" href="#" title="Drag me to your bookmarks bar">🟢 FoodHive status</a> to your bookmarks bar, open the store list on the partner portal, click it, then copy the text it shows.</div>
    <div>2. <label>Aggregator <select id="bsChannel"><option value="">Choose…</option>${chOpts}</select></label></div>
    <div>3. Paste here <textarea id="bsPaste" rows="6" style="width:100%" placeholder='JSON from the bookmarklet, or lines like "Bagel Bloom - Motor City, online"'></textarea></div>
    <div><button class="btn-yellow" id="bsRead" style="padding:4px 12px;font-size:12px">Read</button></div>
    <div id="bsPreview"></div>
    <div id="bsMsg" class="muted small"></div></div>`;
  fetch('brand-status-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#bsBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').trim()); }).catch(() => {});
  $('#bsBookmarklet').onclick = e => { e.preventDefault(); };
  $('#bsRead').onclick = () => bsReadPaste();
}
let bsDraft = null;
function bsReadPaste() {
  const msg = $('#bsMsg');
  let p;
  try { p = parseBrandStatusPaste($('#bsPaste').value); } catch (e) { msg.textContent = 'Not valid JSON: ' + e.message; return; }
  if (!p || !p.rows.length) { msg.textContent = 'Nothing to read.'; return; }
  if (p.channel && FHBrandStatus.CHANNELS.includes(p.channel)) $('#bsChannel').value = p.channel;
  const brands = aggBrandList();
  const al = (S.brandStatus && S.brandStatus.aliases) || {};
  bsDraft = { capturedAt: p.capturedAt, rows: p.rows.map(r => {
    const m = FHRatings.matchStore(r.store, brands, al);
    const channel = $('#bsChannel').value;
    return { store: r.store, stateWord: r.state, state: FHBrandStatus.stateOf(r.state), brand: m.brand, location: FHBrandStatus.kitchenOf(channel, r.store, m.brand, m.location), auto: m.brand };
  }) };
  const brandOpts = b => `<option value=""${b ? '' : ' selected'}>– pick –</option>` + brands.map(x => `<option${x === b ? ' selected' : ''}>${esc(x)}</option>`).join('');
  $('#bsPreview').innerHTML = `<table class="kc-table"><thead><tr><th scope="col" class="ex-tl">Store</th><th scope="col">State</th><th scope="col">Brand</th><th scope="col">Kitchen</th></tr></thead><tbody>${bsDraft.rows.map((r, i) => `<tr><td class="ex-tl">${esc(r.store)}</td><td class="${r.state ? '' : 'bs-na'}">${r.state || 'unknown: ' + esc(r.stateWord)}</td><td><select data-bs-brand="${i}">${brandOpts(r.brand)}</select></td><td><select data-bs-loc="${i}"><option value="">– choose –</option><option value="Motor City"${r.location === 'Motor City' ? ' selected' : ''}>Motor City</option><option value="Jaddaf"${r.location === 'Jaddaf' ? ' selected' : ''}>Jaddaf</option><option value="both">Both kitchens</option></select></td></tr>`).join('')}</tbody></table>
    <div class="row" style="gap:6px;margin-top:8px"><button class="btn-yellow" id="bsSave" style="padding:4px 12px;font-size:12px">Save status</button></div>`;
  $('#bsSave').onclick = () => bsSave();
  msg.textContent = `${bsDraft.rows.length} stores read. Check the brand and kitchen of each, then save.`;
}
async function bsSave() {
  const msg = $('#bsMsg');
  const channel = $('#bsChannel').value;
  if (!channel) { msg.textContent = 'Choose the aggregator first.'; return; }
  const aliases = {};
  const rows = bsDraft.rows.map((r, i) => {
    const brand = document.querySelector(`[data-bs-brand="${i}"]`).value;
    const pick = document.querySelector(`[data-bs-loc="${i}"]`).value;
    const loc = pick === 'both' ? null : pick || '';
    if (brand && brand !== r.auto) aliases[FHRatings.splitLocation(r.store).name] = brand;
    return { brand, location: loc, store: r.store, state: r.state };
  });
  const bad = rows.filter(r => !r.brand || !r.state);
  if (bad.length) { msg.textContent = `${bad.length} store${bad.length > 1 ? 's' : ''} need a brand and a valid state (online, offline or paused).`; return; }
  const noKitchen = rows.filter(r => r.location === '');
  if (noKitchen.length) { msg.textContent = `${noKitchen.length} store${noKitchen.length > 1 ? 's need' : ' needs'} a kitchen: Motor City, Jaddaf or Both kitchens.`; return; }
  const payload = { channel, capturedAt: bsDraft.capturedAt || Date.now(), aliases, rows };
  const err = FHBrandStatus.validate(payload);
  if (err) { msg.textContent = err; return; }
  $('#bsSave').disabled = true;
  try {
    const res = await pinFetch('/api/brand-status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
    S.brandStatus = j.doc;
    bsDraft = null;
    $('#kpiModal').hidden = true;
    render();
  } catch (e) {
    msg.textContent = 'Could not save: ' + e.message;
    $('#bsSave').disabled = false;
  }
}

const RENDER = { breakeven: renderBreakEven, team: renderTeam,  brandstatus: renderBrandStatus,  competitors: renderCompetitors, itemcost: renderItemCost, hr: renderHr, hrdocs: renderHrDocs, foodsafety: renderFoodSafety, payouts: renderPayoutsReceived, kitchendocs: renderKitchenDocs, hrattend: renderHrAttend, hrdeck: renderHrDeck, sources: renderSources, sales: renderSales, comparison: renderComparison, cancel: renderCancel, prep: renderPrep, ratings: renderRatings, items: renderItemsPage, delayed: renderDelayed, commission: renderCommission, ebitda: renderEbitda, targets: renderTargets, finance: renderFinance, expenses: renderExpenses, procpos: renderProcPos, payables: renderPayablesPage, inventory: renderInventoryPage, acctsales: renderAcctSales, zoholive: renderZohoLive, procsales: renderProcSales, export: renderExport, exec: renderExec, weekly: renderWeekly, pnlreport: renderPnlReport, defs: renderDefs };
// Public names in the address bar (#pnl) for pages whose internal id kept
// its old name; old links (#ebitda) still open them.
const HASH_OF = { ebitda: 'pnl', acctsales: 'cash', procsales: 'purchasing', brandstatus: 'brands', zoholive: 'zoho' };
// Retired pages: Accounting became Finance Overview + Cash & Receivables (Dec 2026).
const PAGE_OF_HASH = Object.assign({ accounting: 'finance' }, Object.fromEntries(Object.entries(HASH_OF).map(([p, h]) => [h, p])));
const pageOfHash = h => PAGE_OF_HASH[h] || h;
function render() { if (pinLocked(S.page)) { renderPinGate(); return; } ensureLineItems(); RENDER[S.page](); }

function show(page) {
  S.page = page;
  // A drill-down belongs to the page it was opened on (Back or a hash link
  // used to leave it over the next page).
  if ($('#kpiModal')) $('#kpiModal').hidden = true;
  destroyAllCharts();
  try { const h = HASH_OF[page] || page; if (location.hash.slice(1) !== h) location.hash = h; } catch (_) {}
  const gate = pinLocked(page);
  $$('.page').forEach(p => p.classList.toggle('on', p.id === (gate ? 'page-pinlock' : 'page-' + page)));
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.page === page));
  pinUi();
  if (page === 'prep' && $('#rangeCol') && !$('#rangeCol').children.length) initRanges();
  buildFilters();
  // Finance pages open on their latest month; other pages get back the
  // range those pages replaced (feAutoRange / feRestoreRange).
  if (S.orders.length) { const r = feAutoRange(page); if (r) setDates(...r); else feRestoreRange(page); }
  buildToggles();
  requestAnimationFrame(render);
}
$$('#nav a[data-page]').forEach(a => { if (PIN_PAGES.has(a.dataset.page)) a.classList.add('pin-page'); a.onclick = () => show(a.dataset.page); });
{ const nl = $('#navLock'); if (nl) nl.onclick = e => { e.preventDefault(); pinLock(); }; }
window.addEventListener('hashchange', () => {
  const p = pageOfHash(location.hash.slice(1));
  if (RENDER[p] && p !== S.page) show(p);
});
$('#srchBrand').oninput = () => fillList('#lstBrand', '#srchBrand', uniq(S.orders.map(o => o.brand)).sort(), S.selBrands);
$('#srchLoc').oninput = () => fillList('#lstLoc', '#srchLoc', uniq(S.orders.map(o => o.location)).sort(), S.selLocs);
$('#cmpBrandSearch').oninput = e => { S.ui.cmpBrandSearch = e.target.value; renderBrandDeltaTable(); };
$('#cmpDateA').onchange = e => { S.ui.cmpDateA = e.target.value; renderDateCompareTable(); };
$('#cmpDateB').onchange = e => { S.ui.cmpDateB = e.target.value; renderDateCompareTable(); };


function setDates(from, to) {
  S.f.from = from; S.f.to = to;
  // Does NOT touch S.loadedRange -- that tracks what's actually been
  // fetched into S.orders (set by setData()/loadLive() below), which is a
  // separate concept from "what the user is currently filtering the view
  // to". Conflating the two here used to mean picking any narrower range
  // (e.g. "Month") silently shrank what the app believed was cached, so a
  // later "All" click would only reflect that narrow window instead of the
  // full history already sitting in memory.
  const targetId = S.page === 'prep' ? 'filters-prep' : 'filters-' + S.page;
  const root = $('#' + targetId) || document;
  const a = $('#fFrom', root) || $('#fFrom'), b = $('#fTo', root) || $('#fTo');
  if (a && b) { a.value = from; b.value = to; }
  initDateSlider();
}
function fullRange() {
  const ts = S.orders.map(o => o.receivedAt).concat(S.items.map(i => i.at));
  if (!ts.length) return ['', ''];
  return [dkey(minOf(ts)), dkey(maxOf(ts))];
}

// Sidebar Buttons
function resetFilters() {
  Object.keys(S.f).forEach(k => {
    if (k === 'ratingFilter') S.f[k] = 'all';
    else if (k === 'onlyDelayed') S.f[k] = false;
    else if (!['from', 'to'].includes(k)) S.f[k] = 'All';
  });
}

$('#btnAll').onclick = () => {
  resetFilters();
  S.selBrands.clear(); S.selLocs.clear();
  // resetFilters() only iterates S.f -- the Comparison page's date-wise
  // picker and brand search live in S.ui, so they need their own reset,
  // or they'd silently survive a "Reset All Filters" click. Sort order and
  // the Net Sales|Orders toggle are left alone: those are view preferences,
  // the same category as S.ui.metric/group/cmetric on other pages, none of
  // which #btnAll resets either.
  S.ui.cmpDateA = ''; S.ui.cmpDateB = ''; S.ui.cmpDateInited = false;
  S.ui.cmpBrandSearch = '';
  const cbs = $('#cmpBrandSearch'); if (cbs) cbs.value = '';
  setDates(...fullRange());
  initRanges();
  buildFilters();
  render();
};
$('#btnPrev').onclick = () => {
  const [, hi] = fullRange();
  if (hi) {
    const k = addDays(hi, -1);
    setDates(k, k);
    render();
  }
};

