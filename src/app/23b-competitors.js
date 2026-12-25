// Competitor menus: our dishes (sales under the filters) against the menus
// captured from delivery apps (public/competitors.js holds the rules).
let cpLoading = false;
function loadCompetitors() {
  if (S.competitors || cpLoading) return;
  cpLoading = true;
  dataFetch('/api/competitors', { cache: 'no-store' }).then(r => r.json())
    .then(j => { S.competitors = j && j.competitors ? j : FHCompetitors.empty(); })
    .catch(() => { S.competitors = FHCompetitors.empty(); })
    .finally(() => { cpLoading = false; if (S.page === 'competitors') render(); });
}
// Our dishes: units and the ex-VAT price per unit, shown VAT-inclusive for the comparison.
function competitorOurItems() {
  const { soldBase, revenueOf } = itemSalesBase();
  const m = new Map();
  soldBase.forEach(x => {
    const k = String(x.item || '').trim();
    if (!k) return;
    const r = m.get(k) || { item: k, units: 0, revenue: 0 };
    r.units += +x.qty || 0;
    r.revenue += revenueOf(x) || 0;
    m.set(k, r);
  });
  return [...m.values()].filter(r => r.units > 0)
    .map(r => ({ item: r.item, units: r.units, unitPrice: r.revenue / r.units * FHCompetitors.VAT }));
}
async function cpPost(body) {
  const res = await pinFetch('/api/competitors', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j.doc;
}
function renderCompetitors() {
  loadCompetitors();
  const main = $('#cp-main'), hl = $('#cp-headline');
  if (!main) return;
  const doc = S.competitors;
  if (!doc) { if (hl) hl.textContent = 'Loading competitor menus…'; main.innerHTML = ''; kpis('kpi-competitors', []); return; }
  const names = Object.keys(doc.competitors || {});
  if (!names.length) {
    if (hl) hl.innerHTML = 'No competitor menu captured yet. Use <b>Update menu</b> to capture one from a delivery-app page you can see.';
    kpis('kpi-competitors', []);
    main.innerHTML = '<div class="row" style="gap:6px"><button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>';
    $('#cpUpdate').onclick = openCompetitorModal;
    return;
  }
  if (!names.includes(S.cp)) S.cp = names[0];
  const cp = S.cp;
  const comp = doc.competitors[cp];
  const ours = competitorOurItems();
  const ourNames = ours.map(o => o.item);
  const matched = FHCompetitors.matchItems(doc, cp, ourNames);
  const prices = FHCompetitors.comparePrices(doc, cp, ours);
  const gap = prices.length ? prices.reduce((t, r) => t + r.gapPct, 0) / prices.length : null;
  const toConfirm = matched.filter(m => m.status === 'suggested').length;
  const g = FHCompetitors.gaps(doc, cp, ours);
  const pos = FHCompetitors.positioning(doc, ours);
  const cov = FHCompetitors.coverage(doc, ours);
  const capDate = comp.capturedAt ? new Date(comp.capturedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' }) : '–';
  if (hl) hl.innerHTML = `<b>${esc(cp)}</b>${comp.platform ? ' on ' + esc(comp.platform) : ''}: ${comp.items.length} items, menu captured ${capDate}. ` +
    (prices.length
      ? `Across ${prices.length} confirmed matching dishes we are ${gap >= 0 ? pc(gap, 1) + ' dearer' : pc(-gap, 1) + ' cheaper'} (ex-VAT).`
      : 'No dish is confirmed as the same as one of ours yet, so no price gap is shown.') +
    (toConfirm ? ` ${toConfirm} suggested match${toConfirm > 1 ? 'es' : ''} to confirm.` : '');
  kpis('kpi-competitors', [
    ['Average Price Gap vs Competitor', gap == null ? '–' : (gap >= 0 ? '+' : '') + pc(gap, 1), false, null, false, FHMetrics.tip('Average Price Gap vs Competitor')],
    ['Dishes Priced Against Competitor', cnt(prices.length), false, null, false, FHMetrics.tip('Dishes Priced Against Competitor')],
    ['Matches to Confirm', cnt(toConfirm), false, null, false, FHMetrics.tip('Matches to Confirm')],
    ['Their Dishes We Lack', cnt(g.theirOnly.length), false, null, false, FHMetrics.tip('Their Dishes We Lack')],
    ['Our Top Sellers They Lack', cnt(g.weDoNot.length), false, null, false, FHMetrics.tip('Our Top Sellers They Lack')]
  ]);
  const chips = names.map(n => `<button class="btn-dark${n === cp ? ' on' : ''}" data-cp-act="pick" data-cp="${esc(n)}" style="padding:4px 10px;font-size:11px;margin:0 4px 4px 0">${esc(n)}</button>`).join('');
  const statusText = { confirmed: 'Same dish', suggested: 'Suggested', rejected: 'Not the same', none: 'No match' };
  const act = m => {
    const a = (act2, label) => `<button class="btn-dark" data-cp-act="${act2}" data-item="${esc(m.item)}" data-ours="${esc(m.ours || '')}" style="padding:2px 6px;font-size:10px">${label}</button>`;
    if (m.status === 'suggested') return a('same', 'Same dish') + ' ' + a('diff', 'Not the same');
    if (m.status === 'confirmed') return a('unlink', 'Unlink');
    return '';
  };
  const priceOf = new Map(prices.map(p => [p.item, p]));
  main.innerHTML = `
    <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">${chips}
      <button class="btn-yellow" id="cpUpdate" style="padding:4px 12px;font-size:12px">Update menu</button></div>
    <div class="panel"><div class="ph">${esc(cp)} menu · matched to ours</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Their dish</th><th scope="col">Their category</th><th scope="col" class="num">Their price (incl. VAT)</th><th scope="col">Our dish</th><th scope="col" class="num">Our price (incl. VAT)</th><th scope="col" class="num">Gap</th><th scope="col">Match</th><th scope="col"></th></tr></thead><tbody>
      ${matched.map(m => { const p = priceOf.get(m.item); const ourRow = ours.find(o => o.item === m.ours); return `<tr>
        <td>${esc(m.item)}</td><td>${esc(comp.items.find(i => i.item === m.item).category || '')}</td>
        <td class="num">${money(m.price)}</td>
        <td>${m.ours ? esc(m.ours) : '–'}</td>
        <td class="num">${ourRow ? money(ourRow.unitPrice) : '–'}</td>
        <td class="num${p && p.gapPct > 0 ? ' kv-neg' : ''}" data-v="${p ? p.gapPct : ''}">${p ? (p.gapPct >= 0 ? '+' : '') + pc(p.gapPct, 1) : '–'}</td>
        <td>${statusText[m.status]}</td><td>${act(m)}</td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">No dishes in this menu.</td></tr>'}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Price positioning by category · average ex-VAT</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Category</th><th scope="col" class="num">Ours</th>${names.map(n => `<th scope="col" class="num">${esc(n)}</th>`).join('')}<th scope="col">Our position</th></tr></thead><tbody>
      ${pos.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${money(r.ourAvg)}</td>${names.map(n => { const x = r.rivals.find(v => v.who === n); return `<td class="num">${x ? money(x.avg) : '–'}</td>`; }).join('')}<td>${r.position === 'cheapest' ? 'Cheapest' : r.position === 'dearest' ? 'Dearest' : 'Middle'}</td></tr>`).join('') || `<tr><td colspan="${names.length + 3}" class="muted">Needs our sales and a competitor menu in the same categories.</td></tr>`}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Menu coverage · dishes per category</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Category</th><th scope="col" class="num">Ours</th>${names.map(n => `<th scope="col" class="num">${esc(n)}</th>`).join('')}</tr></thead><tbody>
      ${cov.map(r => `<tr><td>${esc(r.category)}</td><td class="num">${cnt(r.us)}</td>${names.map(n => `<td class="num">${cnt(r.rivals[n] || 0)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div></div>
    <div class="panel"><div class="ph">Gaps · ${esc(cp)}</div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Dishes ${esc(cp)} sells that we do not</th><th scope="col">Category</th><th scope="col" class="num">Their price</th></tr></thead><tbody>
      ${g.theirOnly.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(FHCompetitors.categoryOf(x.item))}</td><td class="num">${money(x.price)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None: every dish they list has a match with ours.</td></tr>'}
      </tbody></table></div>
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Our top sellers ${esc(cp)} does not list</th><th scope="col">Category</th><th scope="col" class="num">Units sold</th></tr></thead><tbody>
      ${g.weDoNot.map(x => `<tr><td>${esc(x.item)}</td><td>${esc(x.category)}</td><td class="num">${cnt(x.units)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">None in these dates.</td></tr>'}
      </tbody></table></div></div>`;
  $('#cpUpdate').onclick = openCompetitorModal;
}
// Clicks on the competitor page: pick a competitor, confirm or reject a match.
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-cp-act]');
  if (!b || S.page !== 'competitors') return;
  const act = b.dataset.cpAct;
  if (act === 'pick') { S.cp = b.dataset.cp; render(); return; }
  const cp = S.cp;
  // 'same' keeps the suggested dish; 'diff' and 'unlink' record that it is not ours.
  cpPost({ confirm: { competitor: cp, item: b.dataset.item, ours: act === 'same' ? b.dataset.ours : null } })
    .then(doc => { S.competitors = doc; render(); })
    .catch(err => alert('Could not save the match: ' + err.message));
});
function parseCompetitorPaste(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (t[0] === '{' || t[0] === '[') { const j = JSON.parse(t); return Array.isArray(j) ? { items: j } : j; }
  const items = t.split(/\r?\n/).map(l => l.split(',').map(c => c.trim())).filter(c => c.length >= 2)
    .map(c => ({ item: c[0], price: parseFloat(String(c[1]).replace(/[^\d.]/g, '')), category: c[2] || undefined }))
    .filter(r => r.item && isFinite(r.price));
  return { items };
}
function openCompetitorModal() {
  openKpiModal('Update competitor menu', 'Run the capture bookmarklet on a delivery-app menu page you can see, then paste the result here. Or paste lines like "Chicken Burger, 42, Burgers". Saving replaces that competitor\'s items; confirmed matches are kept.');
  const body = $('#kpiModalBody');
  body.innerHTML = `<div class="agg-form">
    <div>1. Drag <a class="agg-bm" id="cpBookmarklet" href="#" title="Drag me to your bookmarks bar">🍽 FoodHive competitor</a> to your bookmarks bar, open the competitor's menu page on the delivery app, click it, then paste the result below.</div>
    <div><label>Competitor <input id="cpName" placeholder="e.g. Shawarma Corner" style="width:200px"></label>
      <label style="margin-left:8px">Platform <input id="cpPlatform" placeholder="e.g. Talabat" style="width:120px"></label></div>
    <textarea id="cpPaste" style="width:100%;min-height:140px" placeholder='{"items":[{"item":"Chicken Burger","price":42,"category":"Burgers"}]}  or  Chicken Burger, 42, Burgers'></textarea>
    <div id="cpMsg" class="muted"></div>
    <div class="row" style="gap:6px"><button class="btn-yellow" id="cpSave" style="padding:4px 14px;font-size:12px">Save competitor menu</button></div>
  </div>`;
  fetch('competitor-capture.js', { cache: 'no-store' }).then(r => r.text()).then(src => { const a = $('#cpBookmarklet'); if (a) a.href = 'javascript:' + encodeURIComponent(src.replace(/\/\*[\s\S]*?\*\//g, '').trim()); }).catch(() => {});
  $('#cpBookmarklet').onclick = e => e.preventDefault();
  $('#cpSave').onclick = async () => {
    const msg = $('#cpMsg');
    try {
      const p = parseCompetitorPaste($('#cpPaste').value);
      const name = ($('#cpName').value || (p && p.competitor) || '').trim();
      if (!name) throw new Error('Type the competitor name.');
      if (!p || !p.items || !p.items.length) throw new Error('Nothing to read. Paste the capture or lines like "Item, price, category".');
      const payload = { competitor: name, platform: ($('#cpPlatform').value || p.platform || '').trim(), capturedAt: Date.now(), items: p.items };
      const err = FHCompetitors.validate(payload);
      if (err) throw new Error(err);
      S.competitors = await cpPost(payload);
      S.cp = name;
      $('#kpiModal').hidden = true;
      render();
    } catch (e) { msg.textContent = e.message; msg.style.color = '#b00020'; }
  };
}

