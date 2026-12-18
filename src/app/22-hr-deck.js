// ---------- HR Review deck (#hrdeck, nav Reports) ----------
// The same slides as the PowerPoint (FHHRDeck in public/hr-deck.js builds the
// figures and words for both). Behind the HR PIN, like #hr: unlocking one
// unlocks both for this browser tab. Own viewer (hdScale/hdGo), as the
// Executive Summary and Weekly decks keep theirs.
const HD = { idx: 0, month: null, wired: false, pptxLib: null };
// Net Sales per month and the first sales day, for the Branch filter.
function hdSales() {
  const net = {};
  let first = null;
  S.orders.forEach(o => { if (o.cancelled || !eq(o.location, S.f.location)) return; const d = dkey(o.receivedAt); if (!first || d < first) first = d; const m = d.slice(0, 7); net[m] = (net[m] || 0) + (o.netSales || 0); });
  return { net, first };
}
function hdContext() {
  const sales = hdSales();
  return FHHRDeck.context(HR.roster, { month: HD.month, team: S.f.location || 'All', netByMonth: sales.net, firstSalesDay: sales.first, docs: HX.docs });
}
function hdBuild(c) {
  exChartN = 0; exChartPre = 'hdc';
  const T = FHHRDeck.text(c), s = c.s, D = FHHRDeck;
  const scope = c.all ? 'Motor City · Jaddaf · Central Kitchen · Head Office' : [].concat(c.team).join(' · ');
  const bullets = arr => `<div class="ex-notes hd-notes">${arr.filter(Boolean).map(t => `<div>${esc(t)}</div>`).join('')}</div>`;
  const ok = (f, txt = '✓') => (f ? `<span class="fe-ok">${txt}</span>` : '<span class="hd-miss">✗ missing</span>');
  const table = (head, rows, cls = '') => `<div class="ex-tablewrap"><table class="ex-table hd-table ${cls}"><thead><tr>${head.map((h, i) => `<th${i === 0 ? ' class="ex-tl"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td class="ex-tl" colspan="${head.length}">None</td></tr>`}</tbody></table></div>`;
  const tone = { red: 'hd-red', amber: 'hd-amber', green: 'hd-green' };
  const slides = [];
  slides.push({
    cls: 'ex-cover-slide', noFoot: true,
    body: `<div class="ex-cover"><img src="assets/logo.png" alt="FoodHive" class="ex-cover-logo">
      <div class="ex-cover-num" aria-hidden="true">${esc(c.mLabel.slice(0, 3).toUpperCase())}</div>
      <div class="ex-cover-k">People · Payroll · Compliance</div><div class="ex-cover-t">HR &amp; Payroll Review</div>
      <div class="ex-cover-m">${esc(c.mLabel)}</div>
      <div class="ex-cover-s">${esc(scope)} · ${c.r.staff.length} staff · ${esc(c.range)}</div>
      <div class="ex-cover-f">From ${esc(c.fileName)} · figures as of ${esc(D.dt(c.asOf))} · Confidential: names and salaries</div></div>`
  });
  slides.push({
    title: T.glanceTitle, kick: 'At a glance',
    body: `<div class="hd-cards">${T.cards.map(x => `<div class="ex-kc hd-kc"><div class="ex-kl">${esc(x.label)}</div><div class="ex-kv ${x.tone ? tone[x.tone] : ''}">${esc(x.value)}</div><div class="ex-kn">${esc(x.note)}</div></div>`).join('')}</div>`
  });
  {
    const a = exCid(), b = exCid();
    slides.push({
      title: 'Headcount by role and location', kick: 'People',
      body: `<div class="hd-3"><div class="hd-col">${exBox(a, 'By role', `${s.headcount} staff`)}</div><div class="hd-col">${exBox(b, 'By team')}${bullets(T.people)}</div>
        <div class="hd-col hd-narrow">${table(['Nationality', 'Staff'], c.nats.map(([k, v]) => `<tr><td class="ex-tl">${esc(k)}</td><td>${v}</td></tr>`))}</div></div>`,
      draw: () => { exChart(a, 'bar', c.roles.map(x => x[0]), [{ label: 'Staff', data: c.roles.map(x => x[1]) }], v => String(v), { horizontal: true }); exChart(b, 'bar', c.teams.map(x => x[0]), [{ label: 'Staff', data: c.teams.map(x => x[1]), color: K }], v => String(v), { horizontal: true }); }
    });
  }
  {
    const a = exCid();
    slides.push({
      title: 'Salary structure', kick: 'Pay',
      body: `<div class="hd-2"><div class="hd-col">${exBox(a, 'Monthly package by component', `AED ${D.fmt0(s.package)} a month`)}</div><div class="hd-col">
        <div class="hd-2 hd-tight hd-stacked">${table(['Package band (AED)', 'Staff', 'Monthly'], c.bands.map(b => `<tr><td class="ex-tl">${esc(b.label)}</td><td>${b.n}</td><td>${D.fmt0(b.total)}</td></tr>`))}
        ${table(['Not on 40/30/20/10', 'Basic %', 'Package'], c.odd.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${D.pct(p.basic / p.total, 0)}</td><td>${D.fmt0(p.total)}</td></tr>`))}</div>
        ${bullets(T.salary)}</div></div>`,
      draw: () => exChart(a, 'bar', ['Basic', 'Housing', 'Travel', 'Other'], [{ label: 'AED a month', data: c.comp.map(v => Math.round(v)) }], v => D.fmt0(v))
    });
  }
  {
    const a = exCid();
    slides.push({
      title: 'Paid vs package, and payroll as % of Net Sales', kick: 'Payroll',
      body: `<div class="hd-2"><div class="hd-col">${exBox(a, 'Paid vs full package', 'AED')}</div><div class="hd-col">
        ${table(['Month', 'Staff', 'Paid', 'Net Sales', 'Payroll %'], c.months3.map(x => `<tr${x.m === c.M ? ' class="ex-tot"' : ''}><td class="ex-tl">${esc(x.label)}</td><td>${x.staff}</td><td>${D.fmt(x.paid)}</td><td>${x.net ? D.fmt0(x.net) : '–'}</td><td class="${x.pct > 0.3 ? 'ex-bad' : ''}">${x.partial ? 'part month' : D.pct(x.pct)}</td></tr>`))}
        ${bullets(T.payroll)}</div></div>`,
      draw: () => exChart(a, 'bar', c.months3.map(x => x.label), [{ label: 'Paid', data: c.months3.map(x => x.paid) }, { label: 'Full package', data: c.months3.map(x => x.pkg), color: '#bfc6c9' }], v => D.k1(v))
    });
  }
  slides.push({
    title: 'New joiners and joining-month pay', kick: 'Joiners',
    body: `${table(['Name', 'Role', 'Joined', 'Package', 'Expected (pro-rata)', 'Paid', ''], c.joiners.slice(0, 15).map(j => `<tr><td class="ex-tl">${esc(j.name)}</td><td>${esc(j.p.role)}</td><td>${esc(D.dt(j.p.joiningDate))}</td><td>${D.fmt0(j.p.total)}</td><td>${j.expected.map(D.fmt).join(' / ')}</td><td class="${j.ok ? '' : 'ex-bad'}">${j.paid == null ? 'not recorded' : D.fmt(j.paid)}</td><td>${j.ok ? '<span class="fe-ok">✓</span>' : '<span class="hd-miss">Check</span>'}</td></tr>`))}
      <p class="hd-fine">${esc(T.joinerNote)}</p>`
  });
  slides.push({
    title: 'WPS, Emirates ID, work permit and visa', kick: 'Compliance',
    body: `${table(['Name', 'Joined', 'IBAN (WPS)', 'Emirates ID', 'MOL permit', 'Passport', 'Visa'], c.flagged.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${esc(D.dt(p.joiningDate))}</td><td>${ok(p.docs.iban.onFile)}</td><td>${ok(p.docs.eid.onFile)}</td><td>${ok(p.docs.mol.onFile)}</td><td>${ok(p.docs.passport.onFile)}</td><td class="${D.isDone(p.visaStatus) ? '' : 'hd-amber'}">${esc(p.visaStatus || '–')}</td></tr>`))}
      <div class="hd-row"><div class="ex-kc hd-kc hd-small"><div class="ex-kl">Fully documented</div><div class="ex-kv hd-green">${c.r.staff.length - c.flagged.length} / ${c.r.staff.length}</div><div class="ex-kn">IBAN, EID, MOL, passport and visa all in place.</div></div>${bullets(T.compliance)}</div>`
  });
  slides.push({
    title: 'Gratuity, leave and probation (estimates)', kick: 'Liabilities',
    body: `<div class="hd-side"><div class="hd-stack">
        <div class="ex-kc hd-kc"><div class="ex-kl">Gratuity accrued</div><div class="ex-kv">${D.fmt0(s.gratuity)}</div><div class="ex-kn">${esc(T.gratuityNote)}</div></div>
        <div class="ex-kc hd-kc"><div class="ex-kl">Leave accrued</div><div class="ex-kv">${D.fmt0(s.leaveValue)}</div><div class="ex-kn">${esc(T.leaveNote)}</div></div>
        <div class="ex-kc hd-kc"><div class="ex-kl">In probation</div><div class="ex-kv">${s.inProbation} / ${s.headcount}</div><div class="ex-kn">6 months from joining.</div></div></div>
      ${table(['Name', 'Joined', 'Probation ends', 'Gratuity est.', 'Leave est.'], c.liab.map(x => `<tr><td class="ex-tl">${esc(x.name)}</td><td>${esc(D.dt(x.p.joiningDate))}</td><td>${esc(D.dt(x.probationEnd))}</td><td>${D.fmt(x.gratuity)}</td><td>${D.fmt(x.leave)}</td></tr>`), c.liab.length > 16 ? 'hd-dense' : '')}</div>`
  });
  slides.push({
    title: 'Salary sheet: what to fix', kick: 'Data quality',
    body: `${table(['', 'Employee', 'Issue', 'Action'], c.issues.slice(0, 12).map(x => `<tr><td class="ex-tl ${x.severity === 'error' ? 'ex-bad' : 'hd-amber'}">${x.severity === 'error' ? 'Fix' : 'Follow up'}</td><td>${esc(x.who || 'Sheet')}</td><td class="hd-wrap">${esc(x.issue)}</td><td class="hd-wrap muted">${esc(x.action)}</td></tr>`), 'hd-left')}${bullets(T.sheet)}`
  });
  slides.push({
    title: 'Staffing gaps', kick: 'Rota vs payroll',
    body: `<div class="hd-2">${table(['On the team sheet, not on payroll', 'Team', 'Note'], c.unmatched.map(u => `<tr><td class="ex-tl">${esc(u.name)}</td><td>${esc(u.team + (u.station ? ' · ' + u.station : ''))}</td><td class="hd-wrap muted">${esc(u.note || '')}</td></tr>`), 'hd-left')}
      ${table(['On payroll, no team or station', 'Role'], c.noTeam.map(p => `<tr><td class="ex-tl">${esc(FHHR.fullName(p))}</td><td>${esc(p.role || '')}</td></tr>`), 'hd-left')}</div>${bullets(T.rota)}`
  });
  slides.push({
    title: 'Actions and owners', kick: 'Next steps',
    body: table(['Area', 'Action', 'Owner', 'By'], c.actions.map(a => `<tr><td class="ex-tl"><span class="hr-sev hr-sev-${a.sev}">${esc(a.area)}</span></td><td class="hd-wrap">${esc(a.action)}</td><td>${esc(a.owner)}</td><td>${esc(a.by)}</td></tr>`), 'hd-left hd-acts')
  });
  return slides;
}
function hdScale() {
  const deck = $('#hdDeck'); if (!deck) return;
  const present = deck.classList.contains('ex-present');
  $$('.ex-wrap', deck).forEach(w => {
    const W = w.clientWidth, H = w.clientHeight;
    const s = present ? Math.min(W / EX_W, H / EX_H) : W / EX_W;
    const sl = w.firstElementChild; if (!sl) return;
    sl.style.transform = `translate(${present ? (W - EX_W * s) / 2 : 0}px, ${present ? (H - EX_H * s) / 2 : 0}px) scale(${s})`;
  });
}
function hdGo(i, scroll = true, replay = true) {
  const deck = $('#hdDeck'), wraps = $$('#hdDeck .ex-wrap'), n = wraps.length; if (!n) return;
  HD.idx = Math.max(0, Math.min(n - 1, i));
  wraps.forEach((w, j) => w.classList.toggle('cur', j === HD.idx));
  const c = $('#hdCount'); if (c) c.textContent = `${HD.idx + 1} / ${n}`;
  if (replay) deckPresentGo(deck, HD.idx);
  else deck.style.setProperty('--prog', `${((HD.idx + 1) / n) * 100}%`);
  if (scroll && !deck.classList.contains('ex-present')) wraps[HD.idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  hdScale();
}
// PowerPoint in the browser: pptxgenjs loads on the first click only.
function hdLoadPptx() {
  if (window.PptxGenJS) return Promise.resolve(window.PptxGenJS);
  if (!HD.pptxLib) HD.pptxLib = new Promise((ok, fail) => {
    const el = document.createElement('script');
    el.src = 'https://cdn.jsdelivr.net/npm/pptxgenjs@4.0.1/dist/pptxgen.bundle.js';
    el.integrity = 'sha384-qb0Xhi7LLYpvW1HCK6oMrmDLSY9sy7vwm6ZlV6KjtrlL9yg30+YN4neTwnmX+Kp8'; el.crossOrigin = 'anonymous';
    el.onload = () => (window.PptxGenJS ? ok(window.PptxGenJS) : fail(new Error('PowerPoint library did not load')));
    el.onerror = () => { HD.pptxLib = null; fail(new Error('Could not load the PowerPoint library')); };
    document.head.appendChild(el);
  });
  return HD.pptxLib;
}
function renderHrDeck() {
  const lock = $('#hd-lock'), deck = $('#hdDeck'), bar = $('#hdBar');
  if (!lock || !deck || !bar) return;
  if (HR.state !== 'open') { bar.innerHTML = ''; deck.innerHTML = ''; deck.hidden = true; hrLockInto(lock); return; }
  lock.hidden = true; deck.hidden = false;
  if (!HR.roster || !HR.roster.staff || !HR.roster.staff.length) {
    bar.innerHTML = '';
    deck.innerHTML = '<div class="panel hr-lock"><h3>No salary sheet yet</h3><p>Upload the month\'s salary sheet on <a href="#hr">HR → Staff &amp; Payroll</a>; the deck builds from it.</p></div>';
    return;
  }
  const c = hdContext();
  HD.month = c.M;
  const slides = hdBuild(c);
  const foot = `FoodHive · HR & Payroll · ${c.mLabel} · Confidential`;
  bar.innerHTML = `
    <label class="ex-sel">Month <select id="hdMonth">${c.months.slice().reverse().map(m => `<option value="${m}"${m === c.M ? ' selected' : ''}>${esc(FHHR.monthLabel(m))}</option>`).join('')}</select></label>
    <span class="ex-sp"></span>
    <button class="btn-dark" id="hdPrevBtn" title="Previous slide" aria-label="Previous slide">‹</button><span id="hdCount" class="ex-count"></span><button class="btn-dark" id="hdNextBtn" title="Next slide" aria-label="Next slide">›</button>
    <button class="btn-yellow" id="hdPresent" title="Full screen, one slide at a time (arrow keys or click to move, Esc to leave)">▶ Present</button>
    <button class="btn-dark" id="hdPdf" title="Print or save as PDF, one slide per page">⤓ Save as PDF</button>
    <button class="btn-dark" id="hdPptx" title="Download as an editable PowerPoint file (made in this browser; nothing is uploaded)">⤓ PowerPoint</button>`;
  deck.innerHTML = slides.map((s, i) => `<div class="ex-wrap"><article class="ex-slide hd-slide ${s.cls || ''}">
    ${s.title ? `<header class="ex-top"><div><span class="ex-kick">${pad(i + 1)} · ${esc(s.kick)}</span><h2>${esc(s.title)}</h2></div><span class="ex-when">${esc(c.mLabel)}</span></header>` : ''}
    <div class="ex-body">${s.body}</div>
    ${s.noFoot ? '' : `<footer class="ex-foot"><img src="assets/logo.png" alt=""><span>${esc(foot)}</span><i class="ex-prog"><i style="width:${((i + 1) / slides.length * 100).toFixed(1)}%"></i></i><b>${i + 1}</b></footer>`}
  </article></div>`).join('');
  slides.forEach(s => s.draw && s.draw());
  deckReveal(deck, `${c.M}|${[].concat(S.f.location || 'All').join(',')}|${HR.roster.uploadedAt || ''}`);
  hdGo(HD.idx, false, false);
  $('#hdMonth').onchange = e => { HD.month = e.target.value; HD.idx = 0; render(); };
  $('#hdPrevBtn').onclick = () => hdGo(HD.idx - 1);
  $('#hdNextBtn').onclick = () => hdGo(HD.idx + 1);
  $('#hdPresent').onclick = () => {
    deck.classList.add('ex-present'); hdGo(HD.idx, false);
    (deck.requestFullscreen ? deck.requestFullscreen() : Promise.reject()).catch(() => { deck.classList.remove('ex-present'); hdScale(); });
  };
  $('#hdPdf').onclick = () => { deckFinish(deck); document.body.classList.add('hd-print'); hdScale(); setTimeout(() => window.print(), 50); };
  $('#hdPptx').onclick = async () => {
    const b = $('#hdPptx'), t = b.textContent;
    b.disabled = true; b.textContent = 'Building…';
    try {
      const Lib = await hdLoadPptx();
      const px = new Lib();
      const ctx = hdContext();
      FHHRDeck.pptx(px, ctx);
      await px.writeFile({ fileName: FHHRDeck.fileName(ctx) });
    } catch (e) { b.title = 'PowerPoint download failed: ' + e.message; b.textContent = '⚠ Failed'; await new Promise(r => setTimeout(r, 2500)); }
    b.disabled = false; b.textContent = t;
  };
  if (!HD.wired) {
    HD.wired = true;
    new ResizeObserver(() => hdScale()).observe(deck);
    document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement !== deck) { deck.classList.remove('ex-present'); requestAnimationFrame(hdScale); } else hdScale(); });
    window.addEventListener('afterprint', () => { if (document.body.classList.contains('hd-print')) { document.body.classList.remove('hd-print'); hdScale(); } });
    deck.addEventListener('click', e => { if (deck.classList.contains('ex-present') && !e.target.closest('canvas')) hdGo(HD.idx + 1); });
    document.addEventListener('keydown', e => {
      if (S.page !== 'hrdeck' || !deck.classList.contains('ex-present') || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); hdGo(HD.idx + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); hdGo(HD.idx - 1); }
      if (e.key === 'Escape' && !document.fullscreenElement) { deck.classList.remove('ex-present'); hdScale(); }
    });
  }
}

