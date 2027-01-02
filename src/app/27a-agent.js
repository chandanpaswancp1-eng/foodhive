
// ---------- Ask FoodHive: the dashboard assistant ----------
// One button on every page. The question goes to /api/agent (Claude); the tools
// Claude asks for run here, on the figures the pages already worked out, so the
// assistant quotes what the screen shows. Actions wait for a Confirm click.
// Rules and the tool list: api/_lib/agent.js.
const AG = { busy: false, messages: [], restore: null, el: null };
const AG_ROUNDS = 12, AG_MAX_TEXT = 40000;
const agClean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const agWait = ms => new Promise(r => setTimeout(r, ms));

// Waits until the page has stopped filling (finance pages fill after their data arrives).
async function agSettle(page) {
  const root = () => $('#page-' + page);
  await agWait(1500);
  let last = -1;
  for (let i = 0; i < 18; i++) {
    const n = root() ? root().textContent.length : 0;
    if (n === last && i > 1) return;
    last = n;
    await agWait(600);
  }
}
async function agGoto(page, from, to, branch) {
  if (!RENDER[page] || page === 'team') throw new Error('There is no page called ' + page);
  if (pinLocked(page)) throw new Error('This page is not open to this person');
  show(page);
  if (from && to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new Error('Dates must be YYYY-MM-DD, from on or before to');
    setDates(from, to);
    if (S.source === 'live' && S.loadedRange && (from < S.loadedRange[0] || to > S.loadedRange[1])) await loadLive(from, to);
    setDates(from, to);
  }
  if (branch) S.f.location = ['Motor City', 'Jaddaf'].includes(branch) ? branch : 'All';
  // Targets shows one month from its own picker, not the date range (it read February for a December question).
  if (page === 'targets' && from) tgtMonth = from.slice(0, 7);
  syncFilterUI();
  render();
  await agSettle(page);
}
const agTableTitle = t => agClean((t.closest('.panel') && t.closest('.panel').querySelector('.ph') || {}).textContent || (t.caption && t.caption.textContent) || t.id || 'Table').slice(0, 90);
const agRowsOf = t => [...t.rows].map(r => [...r.cells].map(c => agClean(c.textContent).slice(0, 80)));
function agPageText(page, rows, only) {
  const root = $('#page-' + page);
  if (!root) return 'The page did not open.';
  const out = [`Page: ${page}. ${page === 'targets' ? 'Month ' + tgtMonth : `Dates ${S.f.from || '?'} to ${S.f.to || '?'}`}. Branch ${Array.isArray(S.f.location) ? S.f.location.join(' + ') : S.f.location}.`];
  const want = String(only || '').toLowerCase();
  if (!want) {
    const tiles = [...root.querySelectorAll('.kpi')].map(k => {
      // child nodes joined with a space: a note inside the value ("90" + "1 duplicate excluded") read as 901
      const g = c => { const e = k.querySelector(c); return e ? agClean([...e.childNodes].map(n => n.textContent).join(' ')) : ''; };
      return `${g('.kh')}: ${g('.kv')}${g('.ks') ? ' (' + g('.ks') + ')' : ''}`;
    });
    // The procurement board draws its own tiles (.pob-tile), not .kpi.
    root.querySelectorAll('.pob-tile').forEach(k => {
      const g = c => { const e = k.querySelector(c); return e ? agClean([...e.childNodes].map(n => n.textContent).join(' ')) : ''; };
      tiles.push(`${g('.pob-k')}: ${g('.pob-v')}${g('.pob-sub') ? ' (' + g('.pob-sub') + ')' : ''}${g('.pob-s') ? ' [' + g('.pob-s') + ']' : ''}`);
    });
    if (tiles.length) out.push('Tiles:\n' + tiles.join('\n'));
    const notes = [...root.querySelectorAll('.fe-status, .zoho-note')].map(e => agClean(e.textContent)).filter(Boolean);
    if (notes.length) out.push('Notes:\n' + notes.join('\n'));
  }
  const n = Math.min(300, Math.max(1, rows || 30));
  let tables = 0;
  for (const t of root.querySelectorAll('table')) {
    const title = agTableTitle(t);
    if (want && !title.toLowerCase().includes(want)) continue;
    const R = agRowsOf(t).filter(r => r.some(Boolean));
    if (R.length < 2) continue;
    tables++;
    out.push(`Table "${title}" (${R.length - 1} rows):\n` + R.slice(0, n + 1).map(r => r.join(' | ')).join('\n') + (R.length > n + 1 ? `\n(${R.length - n - 1} more rows: ask with rows or table to see them; the last row is: ${R[R.length - 1].join(' | ')})` : ''));
  }
  if (out.length === 1) out.push(tables || !want ? agClean(root.innerText).slice(0, 6000) || 'The page shows nothing for these dates.' : `No table titled "${only}" on this page.`);
  const text = out.join('\n\n');
  return text.length > AG_MAX_TEXT ? text.slice(0, AG_MAX_TEXT) + '\n(cut: ask for one table with fewer rows)' : text;
}
const agKeep = () => { if (!AG.restore) AG.restore = { page: S.page, f: JSON.parse(JSON.stringify(S.f)), tgtMonth }; };

const AG_ACTIONS = {
  open_page: i => `Open ${i.page}${i.from ? ` for ${i.from} to ${i.to}` : ''}${i.branch ? `, ${i.branch}` : ''}`,
  sync_now: () => 'Run Sync Now for both kitchens',
  download: i => `Download "${i.table}" from ${i.page} as CSV`,
};
const AG_TOOLS = {
  async read_page(i) { agKeep(); await agGoto(i.page, i.from, i.to, i.branch); return agPageText(i.page, i.rows, i.table); },
  async query_orders(i) {
    if (S.source === 'live' && S.loadedRange && i.from && i.to && (i.from < S.loadedRange[0] || i.to > S.loadedRange[1])) { agKeep(); await loadLive(i.from, i.to); }
    return JSON.stringify(FHQuery.run(S.orders, i, { dkey, hour: dubaiHour }));
  },
  async definition(i) {
    const q = String(i.name || '').toLowerCase();
    const hits = FHMetrics.LIST.filter(m => m.label.toLowerCase().includes(q)).slice(0, 8);
    return hits.length ? JSON.stringify(hits) : 'No figure with that name. The Definitions page lists them all.';
  },
  async data_sources() {
    const r = await dataFetch('/api/sources');
    if (!r.ok) throw new Error('Data Sources is not open to this person');
    const j = await r.json();
    const slim = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 200) : v]));
    return JSON.stringify({ summary: j.summary, sources: (j.sources || []).map(slim), connections: (j.connections || []).map(slim) });
  },
  async staff(i) {
    if (!hrAllowed()) throw new Error('Staff data is not open to this person');
    if (!HR.roster) await hrLoad();
    if (!HR.roster) throw new Error('The staff roster did not load');
    const q = String(i.query || '').toLowerCase();
    // Named fields only: no document or identity fields leave the browser.
    const rows = (HR.roster.staff || []).map(p => ({ name: `${p.firstName || ''} ${p.lastName || ''}`.trim(), role: p.role, team: p.team, station: p.station, kitchen: p.location, joined: p.joiningDate, visa: p.visaStatus, basic: p.basic, housing: p.housing, travel: p.travel, other: p.other, package: p.total, paidByMonth: p.paid }))
      .filter(p => !q || [p.name, p.role, p.team, p.station, p.kitchen].some(v => String(v || '').toLowerCase().includes(q)));
    return JSON.stringify({ count: rows.length, staff: rows.slice(0, 120) });
  },
  async open_page(i) { await agGoto(i.page, i.from, i.to, i.branch); AG.restore = null; return 'Opened.'; },
  async sync_now() { if (!$('#btnSync')) throw new Error('Sync Now is not on this screen'); syncNow(); return 'Sync started. The status line next to Sync Now shows the result.'; },
  async download(i) {
    agKeep();
    await agGoto(i.page, i.from, i.to, i.branch);
    const want = String(i.table || '').toLowerCase();
    const t = [...$('#page-' + i.page).querySelectorAll('table')].find(x => agTableTitle(x).toLowerCase().includes(want) && x.rows.length > 1);
    if (!t) throw new Error('No table with that title on the page');
    const R = agRowsOf(t);
    feCsvDownload(`FoodHive-${i.page}-${dkey(Date.now())}.csv`, R[0], R.slice(1));
    return `Downloaded ${R.length - 1} rows.`;
  },
};
async function agRunTool(name, input) {
  if (!AG_TOOLS[name]) return { text: 'Unknown tool', bad: true };
  try {
    if (AG_ACTIONS[name] && !(await agConfirm(AG_ACTIONS[name](input || {})))) return { text: 'The person declined this action.', bad: false };
    return { text: String(await AG_TOOLS[name](input || {})), bad: false };
  } catch (e) { return { text: 'Failed: ' + (e && e.message || 'error'), bad: true }; }
}

// ----- panel -----
// Escaped first; then bold, code and pipe tables only.
function agMd(text) {
  const lines = esc(text).split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\|.*\|\s*$/.test(lines[i])) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map(c => c.trim())); i++; }
      i--;
      out.push('<div class="ag-tw"><table>' + rows.map((r, k) => '<tr>' + r.map(c => (k ? `<td>${c}</td>` : `<th scope="col">${c}</th>`)).join('') + '</tr>').join('') + '</table></div>');
    } else out.push(lines[i].replace(/^#{1,4}\s+(.*)$/, '<strong>$1</strong>') + '<br>');
  }
  return out.join('').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(<br>)+$/, '');
}
function agAdd(kind, html) {
  const d = document.createElement('div');
  d.className = 'ag-msg ag-' + kind;
  d.innerHTML = html;
  const log = $('#agLog');
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
  return d;
}
function agConfirm(what) {
  return new Promise(done => {
    const d = agAdd('confirm', `<div>${esc(what)}?</div><div class="ag-btns"><button type="button" class="ag-b ag-go" data-y="1">Confirm</button><button type="button" class="ag-b">Cancel</button></div>`);
    d.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      const yes = !!b.dataset.y;
      d.innerHTML = `<div>${esc(what)}: ${yes ? 'confirmed' : 'cancelled'}</div>`;
      done(yes);
    }));
  });
}
const AG_DOING = { read_page: i => 'Reading ' + i.page, query_orders: () => 'Adding up orders', definition: () => 'Looking up the definition', data_sources: () => 'Checking data sources', staff: () => 'Reading the staff roster' };

async function agAsk(text) {
  if (AG.busy || !text.trim()) return;
  if (!accessNow()) { agAdd('error', 'Sign in first.'); return; }
  AG.busy = true; AG.restore = null;
  $('#agSend').disabled = true;
  agAdd('user', esc(text));
  const loc = Array.isArray(S.f.location) ? S.f.location.join(' + ') : S.f.location;
  AG.messages.push({ role: 'user', content: `[Dashboard context: today is ${dkey(Date.now())} (Dubai); open page ${S.page}; dates ${S.f.from} to ${S.f.to}; Branch ${loc}]\n${text}` });
  const wait = agAdd('note', 'Thinking…');
  try {
    for (let round = 0; round < AG_ROUNDS; round++) {
      const r = await dataFetch('/api/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: AG.messages }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'The assistant could not answer (HTTP ' + r.status + ')');
      AG.messages.push({ role: 'assistant', content: j.content });
      const said = (j.content || []).filter(b => b.type === 'text' && b.text.trim()).map(b => b.text).join('\n');
      if (said) agAdd('bot', agMd(said));
      if (j.stop_reason === 'refusal') { agAdd('error', 'The assistant declined to answer this.'); break; }
      if (j.stop_reason !== 'tool_use') break;
      const results = [];
      for (const c of j.content.filter(b => b.type === 'tool_use')) {
        wait.textContent = (AG_DOING[c.name] ? AG_DOING[c.name](c.input || {}) : 'Working') + '…';
        $('#agLog').appendChild(wait);
        const out = await agRunTool(c.name, c.input);
        results.push({ type: 'tool_result', tool_use_id: c.id, content: out.text, is_error: out.bad });
      }
      AG.messages.push({ role: 'user', content: results });
      if (round === AG_ROUNDS - 1) agAdd('error', 'Stopped after ' + AG_ROUNDS + ' steps. Ask again with a narrower question.');
    }
  } catch (e) {
    agAdd('error', esc(e.message || 'The assistant could not answer'));
  }
  wait.remove();
  // Put back the page and filters the reads replaced (an Open page action keeps its page).
  if (AG.restore) {
    const back = AG.restore; AG.restore = null;
    Object.assign(S.f, back.f);
    tgtMonth = back.tgtMonth;
    show(back.page);
    if (back.f.from && back.f.to) setDates(back.f.from, back.f.to);
    syncFilterUI();
  }
  AG.busy = false;
  $('#agSend').disabled = false;
  $('#agText').focus();
}
(function agInit() {
  const fab = document.createElement('button');
  fab.type = 'button'; fab.id = 'agFab'; fab.className = 'ag-fab'; fab.textContent = 'Ask AI';
  fab.setAttribute('aria-haspopup', 'dialog'); fab.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('section');
  panel.id = 'agPanel'; panel.className = 'ag-panel'; panel.hidden = true;
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Ask FoodHive assistant');
  panel.innerHTML = `<header class="ag-head"><strong>Ask FoodHive</strong><span class="ag-head-btns"><button type="button" class="ag-b" id="agNew" title="Forget this conversation">New</button><button type="button" class="ag-b" id="agClose" aria-label="Close">✕</button></span></header>
    <div class="ag-log" id="agLog" aria-live="polite"><div class="ag-msg ag-note">Ask about sales, costs, payouts, suppliers or staff. Answers come from the pages you can open; what they show is sent to the AI service to be answered. Actions wait for your Confirm.</div></div>
    <form class="ag-form" id="agForm"><textarea id="agText" rows="2" placeholder="Ask a question…" aria-label="Question"></textarea><button type="submit" class="ag-b ag-go" id="agSend">Send</button></form>`;
  document.body.append(fab, panel);
  const open = on => { panel.hidden = !on; fab.setAttribute('aria-expanded', String(on)); if (on) $('#agText').focus(); };
  fab.addEventListener('click', () => open(panel.hidden));
  $('#agClose').addEventListener('click', () => open(false));
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { open(false); fab.focus(); } });
  $('#agNew').addEventListener('click', () => { if (AG.busy) return; AG.messages = []; [...$('#agLog').children].slice(1).forEach(c => c.remove()); });
  const send = () => { const t = $('#agText'); const q = t.value; if (AG.busy || !q.trim()) return; t.value = ''; agAsk(q); };
  $('#agForm').addEventListener('submit', e => { e.preventDefault(); send(); });
  $('#agText').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
})();
