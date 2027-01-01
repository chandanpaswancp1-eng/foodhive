// ---------------- live data refresh ----------------
// lastSync of the dataset currently in S.orders. Used to tell a real update
// from a no-op poll, and as the completion signal for background syncs.
let lastOrdersSync = 0;
let backgroundWaitActive = false;

async function fetchOrdersAndRender(opts = {}) {
  const { initial = false, force = false } = opts;
  kickLineItemSync();
  const [ordRes, availRes, oiRes] = await Promise.all([
    dataFetch('/api/orders'),
    dataFetch('/api/availability'),
    dataFetch('/api/order-items')
  ]);
  if (!ordRes.ok) throw new Error('orders HTTP ' + ordRes.status);
  const ordData = await ordRes.json();
  if (!ordData || !Array.isArray(ordData.orders) || !ordData.orders.length) return null;

  let items = S.items;
  try { const j = await availRes.json(); if (Array.isArray(j.items) && j.items.length) items = j.items; if (j.current) S.itemsNow = j.current; } catch (_) {}
  let lineItems = S.lineItems;
  try { lineItems = mergeLineItemsByDay(S.lineItems, await oiRes.json()); } catch (_) {}

  // Detect an "All"/"Today" view BEFORE swapping the dataset, so a refresh
  // that lands after midnight can move those ranges forward. Without this,
  // a dashboard left open overnight keeps S.f.to pinned to yesterday and
  // newly synced orders look like they never arrived.
  const oldRange = fullRange();
  const wasAll = !!(oldRange[0] && S.f.from === oldRange[0] && S.f.to === oldRange[1]);
  const wasToday = !!(oldRange[1] && S.f.from === oldRange[1] && S.f.to === oldRange[1]);

  const changed = force || initial || ordData.lastSync !== lastOrdersSync || ordData.orders.length !== S.orders.length;
  if (changed) {
    setData(ordData.orders, items, lineItems, 'live', `● Live · GrubCENTER (${ordData.orders.length})`, { preserveFilters: !initial });
    if (initial) {
      setDates(...getDefaultPeriod());
    } else if (wasAll || wasToday) {
      const nr = fullRange();
      if (nr[1] && nr[1] !== oldRange[1]) {
        setDates(...(wasAll ? nr : [nr[1], nr[1]]));
        buildFilters();
        render();
      }
    }
  }
  if (ordData.lastSync != null) {
    lastOrdersSync = ordData.lastSync;
    updateLastSyncIndicator(ordData.lastSync);
  }
  return ordData;
}

// A stale /api/orders response starts a sync in the background (waitUntil on
// Vercel, fire-and-forget locally) but still returns the OLD cache. Poll
// /api/status until lastSync moves past what we rendered, then repaint
// automatically -- otherwise the page keeps showing the previous totals
// until the user manually reloads. Vercel's /api/status does not expose a
// `syncing` flag, so lastSync advancing is the only reliable completion
// signal. Also used by the Sync Now button via syncNow().
async function pollForSync(since, opts = {}) {
  const deadline = Date.now() + (opts.timeoutMs || 4 * 60 * 1000);
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, opts.intervalMs || 5000));
    // The background/boot poll can stop when the tab is hidden; a manual
    // Sync Now must keep waiting even if the user switches tabs.
    if (!opts.allowHidden && document.visibilityState === 'hidden') return false;
    const st = await dataFetch('/api/status').then(r => r.json()).catch(() => null);
    if (st && st.lastSync > since) {
      try { await fetchOrdersAndRender({ force: true }); } catch (_) {}
      return true;
    }
  }
  return false;
}

async function waitForBackgroundSync(since, opts = {}) {
  if (backgroundWaitActive) return false;
  backgroundWaitActive = true;
  try {
    const done = await pollForSync(since, opts);
    // Repaint source health now, not on its next 60 s poll, so the
    // GrubCENTER card leaves "Stale" as soon as the fresh data is in.
    if (done) refreshSources();
    return done;
  }
  finally { backgroundWaitActive = false; }
}

// ---------------- instant parallel boot ----------------
(async function boot() {
  const pageNow = () => (RENDER[pageOfHash(location.hash.slice(1))] ? pageOfHash(location.hash.slice(1)) : 'sales');
  // Signed out: show the sign-in screen and load nothing until someone signs in.
  if (!accessNow()) { show(pageNow()); await whenSignedIn; }
  const initialPage = pageNow();

  // 1. Immediately fetch pre-warmed FoodHive master orders in parallel (<15ms)
  let first = null;
  try {
    first = await fetchOrdersAndRender({ initial: true });
  } catch (err) {
    console.warn('Fast boot error:', err);
  }

  // Fallback if needed: a failed load shows the empty state, never fake orders
  if (!S.orders.length) {
    try { await loadCached(); } catch (err) { console.warn('Cached load failed:', err); }
  }
  show(initialPage);

  // 2. Accounting KPIs (Zoho Books) — independent of the orders fetch above, non-blocking
  const refreshAccounting = () => pinFetch('/api/accounting').then(r => r.json()).then(z => {
    if (!S.zoho || !z || S.zoho.lastSync !== z.lastSync) FE.ver++; // Zoho expenses feed cached statements
    S.zoho = z;
    if (FE_PAGES.includes(S.page) || S.page === 'payouts') render();
  }).catch(() => {});
  refreshAccounting();
  setInterval(refreshAccounting, 10 * 60 * 1000);

  // 2b. If the cache was stale on load, follow the background sync that the
  // orders request just kicked off and repaint when it lands.
  if (first && first.stale && first.lastSync != null) waitForBackgroundSync(first.lastSync);

  // 2c. Check live status non-blockingly in the background
  dataFetch('/api/status').then(r => r.json()).then(st => {
    if (st && st.connected) {
      const badge = $('#srcBadge');
      if (badge) {
        badge.textContent = `● Live · GrubCENTER (${S.orders.length})`;
        badge.className = 'src-badge live';
      }
      if (st.lastSync) updateLastSyncIndicator(st.lastSync);
    }
  }).catch(() => {});

  // 3. Client auto-refresh every 2 minutes. The server only does the real
  // GrubCENTER pull every 10 minutes, so most polls are cheap and simply
  // return the current cache; when the cache IS stale the response triggers
  // a background sync and the follow-up poll above paints its result.
  setInterval(async () => {
    if (document.visibilityState === 'hidden') return;
    try {
      const ordData = await fetchOrdersAndRender();
      if (ordData && ordData.stale && ordData.lastSync != null) waitForBackgroundSync(ordData.lastSync);
    } catch (_) {}
    // Finance pages: refetch only the months that changed (feRefresh).
    feRefresh().catch(() => {});
  }, 2 * 60 * 1000);
  // Record the finance change stamps once the page has its data.
  setTimeout(() => { feRefresh().catch(() => {}); }, 15 * 1000);

  // 4. Live view: every 10 s pull today's orders straight from GrubCENTER via
  // /api/live (shared and cached server-side for 10 s, never written to
  // storage) and merge them in. Fields the live feed lacks, such as prep
  // timings from the full sync, are kept. Repaints only when something
  // actually changed, so an idle dashboard does not redraw its charts.
  // Compared against the current S.orders every time (not the previous live
  // response): the 2-minute refresh can swap in an older stored copy, and
  // the next live poll must restore today's newer orders.
  let liveBusy = false;
  setInterval(async () => {
    if (liveBusy || document.visibilityState === 'hidden' || S.source !== 'live') return;
    liveBusy = true;
    try {
      const d = await dataFetch('/api/live').then(r => r.json());
      if (!d || !d.ok || !Array.isArray(d.orders) || !d.orders.length) return;
      const byId = new Map(S.orders.map(o => [String(o.id), o]));
      let changed = false;
      for (const o of d.orders) {
        const id = String(o.id), prev = byId.get(id);
        if (!prev) { byId.set(id, o); changed = true; continue; }
        const next = { ...prev };
        for (const k in o) if (o[k] != null && o[k] !== '') next[k] = o[k];
        if (next.netSales !== prev.netSales || next.cancelled !== prev.cancelled || next.reason !== prev.reason) changed = true;
        byId.set(id, next);
      }
      if (!changed) return;
      const orders = [...byId.values()];
      setData(orders, null, null, 'live', `● Live · GrubCENTER (${orders.length})`, { preserveFilters: true });
    } catch (_) {
    } finally { liveBusy = false; }
  }, 10000);

  window.S = S;
  window.show = show;
  window.render = render;
  window.charts = charts;
  window.timeRangeForGrain = timeRangeForGrain;
  window.syncFilterUI = syncFilterUI;
  window.FoodHive = { S, show, render, setData, base, syncFilterUI, charts, syncNow, agentTool: agRunTool };
})();

// "Last synced Xm ago", independent of any particular data fetch so it
// stays accurate even between page interactions. Makes the inherent lag
// between a 10-minute sync cycle and GrubCENTER's own live totals visible
// instead of silently looking like a data mismatch -- the gap is expected
// and self-corrects every sync, but only if the user can see it's there.
function updateLastSyncIndicator(lastSync) {
  const el = $('#lastSyncAgo');
  if (!el) return;
  if (!lastSync) { el.textContent = 'Not synced yet'; el.classList.add('stale'); return; }
  const mins = Math.max(0, Math.round((Date.now() - lastSync) / 60000));
  el.textContent = mins < 1 ? 'Synced just now' : `Synced ${mins}m ago`;
  el.classList.toggle('stale', mins >= 10);
}
async function tickLastSync() {
  if (!accessNow()) return;
  try { const st = await dataFetch('/api/status').then(r => r.json()); updateLastSyncIndicator(st.lastSync); } catch (_) {}
}
tickLastSync();
setInterval(tickLastSync, 20000);
})();

// Phone menu: on narrow screens the sidebar body (navigation, toggles and
// footer) is behind one button that shows the current page name. Desktop never
// shows the button and keeps the full sidebar.
(function initPhoneMenu() {
  const side = document.querySelector('.side');
  const nav = document.getElementById('nav');
  const logoSub = document.querySelector('.logo-sub');
  if (!side || !nav || !logoSub) return;
  const phone = window.matchMedia('(max-width: 760px)');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'sideMenu';
  btn.className = 'side-menu-btn';
  btn.setAttribute('aria-controls', 'nav');
  btn.setAttribute('aria-expanded', 'false');
  logoSub.after(btn);
  const label = () => {
    const on = nav.querySelector('a.on span');
    btn.innerHTML = `<span>${on ? on.textContent.replace(/&/g, '&amp;').replace(/</g, '&lt;') : 'Menu'}</span><span class="side-menu-caret" aria-hidden="true">▾</span>`;
  };
  const setOpen = open => {
    side.classList.toggle('side-open', open);
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => setOpen(!side.classList.contains('side-open')));
  // Choosing a page on a phone closes the menu so the page is in view.
  nav.addEventListener('click', e => { if (phone.matches && e.target.closest('a[data-page]')) setOpen(false); });
  new MutationObserver(label).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  label();
  setOpen(false);
  phone.addEventListener('change', () => { if (!phone.matches) setOpen(false); });
})();

// Laptop/desktop sidebar: collapse to an icon-only rail and expand again. The
// choice is remembered in this browser. Phones use the menu button above
// instead (initPhoneMenu), so this button is hidden there.
(function initSideRail() {
  const side = document.querySelector('.side');
  if (!side) return;
  const KEY = 'fh_side_rail_v1';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'sideRail';
  btn.className = 'side-rail-btn';
  btn.setAttribute('aria-controls', 'nav');
  const set = rail => {
    side.classList.toggle('side-rail', rail);
    btn.textContent = rail ? '»' : '«';
    btn.title = rail ? 'Expand sidebar' : 'Collapse sidebar';
    btn.setAttribute('aria-label', rail ? 'Expand sidebar' : 'Collapse sidebar');
    btn.setAttribute('aria-expanded', String(!rail));
  };
  side.prepend(btn);
  let rail = false;
  try { rail = localStorage.getItem(KEY) === '1'; } catch (_) {}
  set(rail);
  btn.addEventListener('click', () => {
    rail = !side.classList.contains('side-rail');
    set(rail);
    try { localStorage.setItem(KEY, rail ? '1' : '0'); } catch (_) {}
  });
})();
