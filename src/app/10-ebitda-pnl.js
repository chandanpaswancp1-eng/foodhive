// ================= PAGE 8: EBITDA =================
// Manual cost categories (COGS, Labour, Controllable, Occupancy, G&A) are not
// derivable from order data, so the user enters them directly on this page,
// following the standard F&B operating P&L structure:
//   Net Sales - COGS = Gross Profit
//   Gross Profit - Labour - Commission - Other Controllable = Controllable Profit
//   Controllable Profit - Occupancy - G&A = EBITDA
// Persisted per-browser via localStorage -- there's no backend database for
// this app to store them in.
const COSTS_KEY = 'fh_ebitda_costs';
const COST_CATEGORIES = [
  { key: 'cogs', label: 'Cost of Goods Sold (Food & Beverage)', defaults: ['Food Cost', 'Beverage Cost / Packaging'] },
  { key: 'labor', label: 'Labour Cost', defaults: ['Kitchen / Hourly Labor', 'Management & Admin Payroll', 'Payroll Taxes & Benefits'] },
  { key: 'controllable', label: 'Other Controllable Expenses', defaults: ['Marketing (non-portal)', 'Repairs & Maintenance', 'Utilities', 'Supplies & Small Equipment'] },
  { key: 'occupancy', label: 'Occupancy Costs', defaults: ['Kitchen Rent / Lease', 'Insurance', 'Property Tax / CAM'] },
  { key: 'ga', label: 'General & Administrative (G&A)', defaults: ['Admin Salaries (HQ)', 'Professional Fees (Legal/Accounting)', 'Software & Subscriptions', 'Bank Charges'] }
];
// Best-guess keyword routing used only once, to migrate rows saved by the
// earlier flat (non-categorized) version of this panel.
const MIGRATE_KEYWORDS = [
  { key: 'occupancy', re: /rent|lease|insuranc|property|\bcam\b/i },
  { key: 'labor', re: /payroll|labor|labour|wage|salary/i },
  { key: 'cogs', re: /food|beverage|cogs/i },
  { key: 'controllable', re: /marketing|utilit|repair|maint|supplies/i }
];

function defaultCosts() {
  const o = {};
  COST_CATEGORIES.forEach(c => { o[c.key] = c.defaults.map(label => ({ label, amount: 0 })); });
  return o;
}
function loadCosts() {
  try {
    const raw = localStorage.getItem(COSTS_KEY);
    if (!raw) return defaultCosts();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Old flat-list format from the earlier version of this panel --
      // migrate each row into a category by keyword match, G&A as catch-all,
      // so nothing the user already entered is lost.
      const migrated = defaultCosts();
      COST_CATEGORIES.forEach(c => { migrated[c.key] = []; });
      parsed.forEach(row => {
        const hit = MIGRATE_KEYWORDS.find(m => m.re.test(row.label || ''));
        migrated[hit ? hit.key : 'ga'].push({ label: row.label || '', amount: +row.amount || 0 });
      });
      try { localStorage.setItem(COSTS_KEY, JSON.stringify(migrated)); } catch (_) {}
      return migrated;
    }
    // Already-categorized format -- make sure every category key exists.
    COST_CATEGORIES.forEach(c => { if (!Array.isArray(parsed[c.key])) parsed[c.key] = []; });
    return parsed;
  } catch (_) { return defaultCosts(); }
}
function saveCosts() {
  try { localStorage.setItem(COSTS_KEY, JSON.stringify(manualCosts)); } catch (_) {}
}
// Tracks which date range the currently-saved cost figures were entered
// for, so a stale lump sum left over from a wider range (e.g. a month's
// COGS) can be flagged rather than silently applied as-is to a narrower
// range the user has since filtered down to.
const COSTS_RANGE_KEY = 'fh_ebitda_costs_range';
function loadCostsRange() {
  try {
    const raw = localStorage.getItem(COSTS_RANGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) { return null; }
}
function saveCostsRange() {
  try { localStorage.setItem(COSTS_RANGE_KEY, JSON.stringify(costsRange)); } catch (_) {}
}
function touchCostsRange() {
  costsRange = { from: S.f.from, to: S.f.to };
  saveCostsRange();
}
let manualCosts = loadCosts();
let costsRange = loadCostsRange();

function catSubtotal(key) {
  return sum(manualCosts[key] || [], r => +r.amount || 0);
}

function renderCostsBuilder(commission) {
  const root = $('#costsBuilder');
  if (root) {
    root.innerHTML = COST_CATEGORIES.map(c => {
      const rows = manualCosts[c.key] || [];
      const sub = sum(rows, r => +r.amount || 0);
      const commRow = c.key === 'controllable'
        ? `<tr class="cost-ro"><td>Portal / Aggregator Platform Cost <span class="muted small">(commission, Keeta subsidy, Careem marketing, fixed fees from the signed contracts — see Commission page)</span></td><td class="cost-amt">${money(commission)}</td><td></td></tr>`
        : '';
      return `<div class="cost-cat" data-cat="${c.key}">
        <table>
          <thead><tr><th scope="col">${esc(c.label)}</th><th scope="col">Amount (AED)</th><th scope="col"></th></tr></thead>
          <tbody>
            ${commRow}
            ${rows.map((r, i) => `<tr>
              <td><input type="text" data-cat="${c.key}" data-idx="${i}" data-f="label" value="${esc(r.label)}" placeholder="e.g. ${esc(c.defaults ? c.defaults[0] : 'Item')}"></td>
              <td class="cost-amt"><input type="number" step="0.01" min="0" data-cat="${c.key}" data-idx="${i}" data-f="amount" value="${r.amount}"></td>
              <td class="cost-del"><button type="button" class="btn-del-cost" data-cat="${c.key}" data-idx="${i}" title="Remove this cost row" aria-label="Remove this cost row">✕</button></td>
            </tr>`).join('')}
            <tr class="cost-sub"><td colspan="2">Subtotal — ${esc(c.label)}</td><td class="cost-amt">${money(sub)}</td></tr>
          </tbody>
        </table>
        <button type="button" class="btn-yellow btn-add-cat" data-cat="${c.key}">+ Add to ${esc(c.label)}</button>
      </div>`;
    }).join('');

    root.querySelectorAll('input').forEach(inp => {
      inp.onchange = () => {
        const cat = inp.dataset.cat, idx = +inp.dataset.idx, f = inp.dataset.f;
        manualCosts[cat][idx][f] = f === 'amount' ? (parseFloat(inp.value) || 0) : inp.value;
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
    root.querySelectorAll('.btn-del-cost').forEach(btn => {
      btn.onclick = () => {
        manualCosts[btn.dataset.cat].splice(+btn.dataset.idx, 1);
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
    root.querySelectorAll('.btn-add-cat').forEach(btn => {
      btn.onclick = () => {
        manualCosts[btn.dataset.cat].push({ label: '', amount: 0 });
        saveCosts();
        touchCostsRange();
        renderEbitda();
      };
    });
  }
  const totals = {};
  COST_CATEGORIES.forEach(c => { totals[c.key] = catSubtotal(c.key); });
  totals.total = COST_CATEGORIES.reduce((s, c) => s + totals[c.key], 0);

  // Flag a stale cost range rather than silently applying it to whatever
  // date range is now active -- see Fix 1 in the data-accuracy plan. Never
  // warn on the empty default state, and never false-positive on data saved
  // before this range-tracking existed (silently adopt the current view
  // once instead).
  const hasAnyCost = COST_CATEGORIES.some(c => (manualCosts[c.key] || []).some(r => +r.amount > 0));
  const banner = $('#costsRangeBanner');
  // The costs are one company-wide lump sum. With a channel, brand, branch or
  // other order filter on, Net Sales shrink to that slice but every cost is
  // still taken off, so EBITDA understates (e.g. one channel's 40k net against
  // 120k of company costs reads -80k).
  const f = S.f, set = v => v != null && v !== 'All' && !(Array.isArray(v) && !v.length);
  const slice = [['channel', 'Channel'], ['brand', 'Brand'], ['location', 'Branch'], ['cuisine', 'Cuisine'], ['payment', 'Payment'], ['partner', 'Partner'], ['day', 'Day'], ['slot', 'Time slot'], ['hour', 'Hour']].filter(([k]) => set(f[k])).map(([, l]) => l);
  const sliceMsg = hasAnyCost && slice.length ? `⚠ ${esc(slice.join(', '))} filter on: Net Sales cover only that slice, but the costs entered are for the whole company, so EBITDA and the cost % here are understated. Clear those filters, or enter only that slice's costs.` : '';
  if (banner) {
    let rangeMsg = '';
    if (hasAnyCost && !costsRange) {
      costsRange = { from: S.f.from, to: S.f.to };
      saveCostsRange();
    } else if (hasAnyCost && S.f.from && S.f.to && (costsRange.from !== S.f.from || costsRange.to !== S.f.to)) {
      rangeMsg = `⚠ These costs were last saved for <b>${esc(costsRange.from)} to ${esc(costsRange.to)}</b> — your current filter is <b>${esc(S.f.from)} to ${esc(S.f.to)}</b>. The EBITDA figures below use that older lump sum as-is and may be wrong for this range. Edit/re-save any amount to apply it to the current range.`;
    }
    const msgs = [rangeMsg, sliceMsg].filter(Boolean);
    banner.hidden = !msgs.length;
    banner.innerHTML = msgs.join('<br>');
  }
  return totals;
}

// Holds the most recently rendered P&L waterfall + its context, so the
// "Download P&L" KPI tile can export exactly what's on screen without
// recomputing it.
let lastPL = null;

// Fetches assets/logo.png and re-encodes it as a PNG data URL via canvas, so
// jsPDF (which needs a data URL/ArrayBuffer, not a plain <img> src) can embed
// it. Same-origin, so the canvas is never tainted. Resolves null on any
// failure -- the PDF renders fine without the logo, it's cosmetic only.
function loadLogoDataUrl() {
  return new Promise(resolve => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          // Downscale before encoding -- the PDF only ever shows this at
          // ~32mm wide, so re-encoding the full source resolution (which can
          // be several MB once canvas PNG-encodes it) just bloats the file.
          const MAX_W = 440;
          const scale = Math.min(1, MAX_W / img.naturalWidth);
          const c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale);
          c.height = Math.round(img.naturalHeight * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        } catch (_) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = 'assets/logo.png';
    } catch (_) { resolve(null); }
  });
}

async function downloadPLPdf() {
  if (!lastPL) return;
  if (!window.jspdf || !window.jspdf.jsPDF) { alert('PDF library failed to load (offline?) -- use the CSV download instead.'); return; }
  const { net, primeCost, from, to, channel, brand, location } = lastPL;
  // Cost lines print as positive shares of Net Sales; profit lines keep
  // their sign, so a loss prints as a negative %.
  const pctOf = v => net ? (Math.abs(v) / net * 100).toFixed(1) + '%' : '0.0%';
  const pctSigned = v => net ? (v / net * 100).toFixed(1) + '%' : '0.0%';
  const fmtAmt = v => (v < 0 ? '(' + Math.abs(v).toFixed(2) + ')' : v.toFixed(2));
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const pageW = doc.internal.pageSize.getWidth();
  let y = 16;

  const logo = await loadLogoDataUrl();
  if (logo) { try { doc.addImage(logo, 'PNG', pageW / 2 - 16, y, 32, 16); y += 20; } catch (_) {} }

  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(29, 29, 29);
  doc.text('FOODHIVE PROFIT & LOSS STATEMENT', pageW / 2, y, { align: 'center' });
  y += 4;
  doc.setDrawColor(29, 29, 29); doc.setLineWidth(0.5); doc.line(20, y, pageW - 20, y);
  y += 8;

  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
  doc.text(`Period: ${from} to ${to}`, 20, y);
  const ctx = [];
  if (channel !== 'All') ctx.push(`Channel: ${channel}`);
  if (brand !== 'All') ctx.push(`Brand: ${brand}`);
  if (location !== 'All') ctx.push(`Location: ${location}`);
  if (ctx.length) { y += 6; doc.text(ctx.join(' | '), 20, y); }
  y += 8;

  // The statement on screen (FHPnl lines): bridge to Net Sales, then the
  // contribution layout down to EBITDA (and net result when known).
  const body = [], sectionRows = [], highlightRows = [], subtotalRows = [];
  const SECTION = { net: 'REVENUE', food: 'COST OF GOODS', platform: 'PLATFORM & CARD COSTS', labour: 'OPERATING COSTS', depreciation: 'BELOW EBITDA' };
  lastPL.rows.forEach((r, i) => {
    if (i === 0) { sectionRows.push(body.length); body.push(['SALES', '', '', '']); }
    if (r.k && SECTION[r.k] && r.k !== 'net') { sectionRows.push(body.length); body.push([SECTION[r.k], '', '', '']); }
    const label = r.label.replace(/^(\(−\)|=)\s*/, '');
    if (r.kind === 'total') { highlightRows.push(body.length); body.push([label.toUpperCase(), '', fmtAmt(r.amount), pctSigned(r.amount)]); }
    else if (r.kind === 'sub' || r.k === 'net') { subtotalRows.push(body.length); body.push([label, '', fmtAmt(r.amount), r.k === 'net' ? '100.0%' : pctSigned(r.amount)]); }
    else body.push(['', r.label, i < 3 && i > 0 ? fmtAmt(-Math.abs(r.amount)) : r.kind === 'cost' ? fmtAmt(-Math.abs(r.amount)) : fmtAmt(r.amount), pctOf(r.amount)]);
  });
  doc.autoTable({
    startY: y,
    head: [['Category', 'Description', 'Amount (AED)', 'Percentage']],
    body,
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.4, lineColor: [217, 223, 225], textColor: [29, 29, 29] },
    headStyles: { fillColor: [29, 29, 29], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } },
    didParseCell(data) {
      const i = data.row.index;
      if (sectionRows.includes(i) || highlightRows.includes(i)) {
        data.cell.styles.fillColor = [253, 203, 60]; data.cell.styles.fontStyle = 'bold';
      } else if (subtotalRows.includes(i)) {
        data.cell.styles.fillColor = [250, 240, 210]; data.cell.styles.fontStyle = 'bold';
      }
    }
  });

  let fy = doc.lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(90, 90, 90);
  doc.text(`Memo: Prime cost (food, packaging and labour) ${primeCost.toFixed(2)} AED, ${pctOf(primeCost)} of Net Sales${lastPL.official ? ' · management accounts official for these months' : ''}`, 20, fy);
  fy += 12;
  doc.setDrawColor(217, 223, 225); doc.line(20, fy - 5, pageW - 20, fy - 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(90, 90, 90);
  doc.text(`Prepared by: FoodHive Operations & Sales Dashboard | Date: ${dkey(Date.now())} | FoodHive.com`, pageW / 2, fy, { align: 'center' });

  doc.save(`FoodHive_PL_${from}_to_${to}.pdf`);
}

// Read-only reference: the real Zoho Books account-level breakdown behind
// this month's booked COGS/Operating Expense, shown next to (never feeding
// into) the manual cost entries above -- Zoho has no Labour data and no
// reliable automatic mapping onto these 5 generic buckets, so this is
// informational context for manual reconciliation, not an auto-fill.
function renderZohoCostRef() {
  const el = $('#zohoCostRef');
  if (!el) return;
  const z = S.zoho;
  const b = z && z.currentMonthExpenseBreakdown;
  if (!z || !z.lastSync || !b) {
    el.textContent = 'Zoho Books not connected -- no real expense data to reference.';
    return;
  }
  el.innerHTML = `Per Zoho Books (this month): Cost of Goods Sold ${money(b.cogs.total)} · Operating Expenses ${money(b.operatingExpense.total)} · <span class="zoho-cost-link" id="zohoCostRefLink">view breakdown</span>`;
  const link = $('#zohoCostRefLink');
  if (link) link.onclick = openZohoCostBreakdownModal;
}

function openZohoCostBreakdownModal() {
  renderZohoCostBreakdownBody();
  openKpiModal('Zoho Books — Expense Accounts (This Month)', 'Real booked amounts per account, for reference against your manual cost entries above.');
}
function renderZohoCostBreakdownBody() {
  const body = $('#kpiModalBody');
  const b = S.zoho && S.zoho.currentMonthExpenseBreakdown;
  if (!body || !b) return;
  const section = (title, data) => `
    <div class="a-ratecard" style="margin-bottom:14px">
      <table>
        <thead><tr><th scope="col">${esc(title)}</th><th scope="col" style="text-align:right">Amount</th></tr></thead>
        <tbody>
          ${data.items.length ? data.items.map(i => `<tr><td>${esc(i.name)}</td><td style="text-align:right">${money(i.amount)}</td></tr>`).join('') : '<tr><td colspan="2" class="rc-note">No accounts booked this month.</td></tr>'}
          <tr style="background:#1d1d1d;color:#FCD258;font-weight:700"><td>Total</td><td style="text-align:right">${money(data.total)}</td></tr>
        </tbody>
      </table>
    </div>`;
  body.innerHTML = section('Cost of Goods Sold', b.cogs) + section('Operating Expense', b.operatingExpense);
}

// ---------- Profit & Loss (#pnl; internal page id 'ebitda') ----------
// One statement in the restaurant contribution layout (public/pnl.js,
// FHPnl). Without an order filter it is the dashboard's build-up from
// acctFigures (orders, bank settlements, Zoho bills and expenses, payroll),
// so it equals Operating Profit on Accounts & Sales; for whole months the
// management accounts cover (both kitchens, no brand or channel filter)
// their figures are official and shown beside it. Under a brand, channel or
// other order filter the typed cost panel supplies the costs.
const PL = { view: 'kitchen' };
const plNarrowed = () => ['channel', 'brand', 'cuisine'].some(k => S.f[k] != null && S.f[k] !== 'All' && !(Array.isArray(S.f[k]) && !S.f[k].length));
// The dashboard build-up for one kitchen (or the filter's) and dates.
// The expense categories inside an operating-cost line, and the accounts
// inside each (hover text on the statement; "Other" never stands unnamed).
// Kitchen split of food cost, flagged and not guessed (2 Jan 2027: Jaddaf 11%
// against Motor City 32%, because Zoho books one kitchen's food under the other).
function plFoodSplitNote(cols) {
  const k = cols.filter(c => FHEntries.BRANCHES.includes(c.h) && c.s.lines.net >= FE_MIN_NET).map(c => ({ h: c.h, p: c.s.lines.food / c.s.lines.net }));
  if (k.length < 2) return '';
  k.sort((a, b) => a.p - b.p);
  const lo = k[0], hi = k[k.length - 1];
  if (!(hi.p > 0) || lo.p >= hi.p / 2) return '';
  return ` · Kitchen split not reliable: food cost is ${pc(lo.p, 1)} at ${lo.h} against ${pc(hi.p, 1)} at ${hi.h}, so part of ${lo.h}'s food is probably booked under ${hi.h} in Zoho. The kitchens' Gross Profit, Contribution and EBITDA are as booked; the Total is right. To fix: book the bills at ${lo.h}'s Zoho location or upload the GRPO tracker.`;
}
function plLineParts(st, k) {
  if (!st || !st.pf || !['labour', 'occupancy', 'marketing', 'ga'].includes(k)) return '';
  const parts = expCategoryParts(st.pf);
  const cats = Object.entries(st.pf.byCat || {}).filter(([c, v]) => v > 0.5 && FHPnl.lineOfCategory(c) === k).sort((x, y) => y[1] - x[1]);
  if (!cats.length) return '';
  return '\n\nIn this line (dashboard build-up):\n' + cats.map(([c, v]) => `${c}: ${feAmt(v)}` + ((parts[c] || []).length ? ` (${parts[c].slice(0, 4).map(p => p.name).join(', ')}${parts[c].length > 4 ? ', …' : ''})` : '')).join('\n');
}
// Days from one date to another, both included (the tax threshold is pro-rated by it).
function periodDays(from, to) {
  return Math.max(1, Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1);
}
function pnlStatement(loc, from, to, depreciation) {
  const f = acctFigures(loc, { sel: false, from, to });
  const s = FHPnl.fromDashboard({ net: f.net, orders: f.orders.filter(o => !o.cancelled).length, food: f.cg.foodCogs, packaging: f.cg.packaging, platformTotal: f.platform.total, card: f.platform.card || 0, byCat: f.byCat, depreciation }, { days: periodDays(from, to) });
  s.est = { food: f.cg.estimated || 0, expenses: f.estExp || 0 };
  s.pf = f;
  return s;
}
function renderEbitda() {
  feEnsure(['acct', 'proc']);
  const A = base('ebitda'), O = A.filter(o => !o.cancelled);
  const gross = sum(O, o => o.receiptTotal), disc = sum(O, o => o.discount), net = sum(O, o => o.netSales);
  // receiptTotal/discount include VAT, netSales does not: the gap is VAT,
  // its own line so the bridge from Gross Sales foots.
  const vat = gross - disc - net;
  const pcE = platformCosts(A, ...pcRange());
  const costs = renderCostsBuilder(pcE.total);
  renderZohoCostRef();
  const narrowed = plNarrowed();
  const from = S.f.from, to = S.f.to;
  const wm = fbWholeMonths(from, to);
  const hl = narrowed ? null : fbHeadline(from, to);
  const offE = hl ? hl.m : null;
  const dep = offE ? offE.depreciation : null;
  let st;
  if (!narrowed) st = pnlStatement(S.f.location, from, to, dep);
  else {
    st = FHPnl.compute({ net, food: costs.cogs, packaging: 0, platform: pcE.total - (pcE.card || 0), card: pcE.card || 0, labour: costs.labor, occupancy: costs.occupancy, marketing: 0, ga: costs.controllable + costs.ga, depreciation: null }, { orders: O.length, basis: 'typed' });
    st.source = { net: 'orders', food: 'typed below', packaging: 'typed below', platform: 'bank & contracts', card: 'contract rate', labour: 'typed below', occupancy: 'typed below', marketing: 'typed below', ga: 'typed below' };
  }
  const off = offE ? FHPnl.fromStatements(offE) : null;
  const H = off || st; // headline: official where it applies
  const L = H.lines, R = H.ratios;
  const badge = fbHeadBadge(hl);
  const pcv = v => (v == null ? '–' : pc(v, 1));
  const why = hl && hl.flash ? `${fbFlashWhy(hl)} The dashboard build-up gives ${money(st.lines.ebitda)} EBITDA, reconciled below.${fbTieNote(hl.months)}` : off ? ` Management accounts for ${fbMonthsLabel(offE.months)} (official); the dashboard build-up gives ${money(st.lines.ebitda)} EBITDA, reconciled below.${fbTieNote(offE.months)}` : narrowed ? ' Under a brand, channel or other order filter the costs are the figures typed in the cost panel below.' : '';
  const est = !off && !narrowed && (st.est.food || st.est.expenses) ? ` Includes estimates: ${st.est.food ? `food ${money(st.est.food)} at the ${pc(FE.settings.foodCostTarget, 0)} target` : ''}${st.est.food && st.est.expenses ? ', ' : ''}${st.est.expenses ? `regular costs not yet booked ${money(st.est.expenses)}` : ''}.` : '';
  const tipOf = l => FHMetrics.tip(l) + why;
  const drill = () => openEbitdaDrillModal();
  const toTable = () => { const el = $('#plTable'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  // One sentence with the answer, from the same figures as the tiles below it.
  const plHead = $('#pl-headline');
  if (plHead) {
    const period = from === to ? shortDay(from) : `${shortDay(from)} – ${shortDay(to)}`;
    const flashTxt = hl && hl.flash ? ` Flash estimate for ${esc(feMonthName(hl.flash.months[0]))}.` : '';
    plHead.innerHTML = `<b>${esc(period)}:</b> EBITDA ${money(L.ebitda)} on net sales of ${money(L.net)} (${pcv(R.ebitdaPct)} of net sales).${narrowed ? ' Filtered view.' : ''}${flashTxt}${esc(fbTwoFigures(hl, H, st))}`;
  }
  kpis('kpi-ebitda', [
    ['EBITDA', money(L.ebitda) + badge, false, drill, false, tipOf('EBITDA') + est, 'drill'],
    ['EBITDA Margin %', pcv(R.ebitdaPct) + badge, false, drill, false, tipOf('EBITDA Margin %'), 'drill'],
    ['Net Result', L.netResult == null ? '–' : money(L.netResult) + badge, false, () => fbScrollMgmt(), false, L.netResult == null ? 'Depreciation comes from the management accounts, so the net result shows for whole months they cover.' : tipOf('Net Result'), 'drill'],
    ...(hl && hl.monthEnd ? (() => { const me = FHPnl.fromStatements(hl.monthEnd), mo = feMonthName(hl.monthEnd.months[0]); const t = ` ${mo} as a whole: Net Sales projected by weekday (${money(me.lines.net)}), every cost for the full month on the flash estimate's rules.`; return [
      ['Projected Month-End EBITDA', money(me.lines.ebitda) + ' ' + fbFlashBadge, false, () => fbScrollMgmt(), false, FHMetrics.tip('Projected Month-End EBITDA') + t, 'drill'],
      ['Projected Month-End Net Result', money(me.lines.netResult) + ' ' + fbFlashBadge, false, () => fbScrollMgmt(), false, FHMetrics.tip('Projected Month-End Net Result') + t, 'drill']
    ]; })() : []),
    ['Gross Profit %', pcv(R.gpPct) + badge, false, toTable, false, tipOf('Gross Profit %'), 'nav'],
    ['Contribution %', pcv(R.cmPct) + badge, false, toTable, false, tipOf('Contribution %'), 'nav'],
    ['Prime Cost %', pcv(R.primePct) + badge, false, toTable, false, tipOf('Prime Cost %') + ' Most operators aim for 60–65% or less.', 'nav'],
    ['Food Cost %', pcv(R.foodPct) + badge, false, () => show('procsales'), false, tipOf('Food Cost %') + ` Target ${pc(FE.settings.foodCostTarget, 0)}. Click for Procurement.`, 'nav'],
    ['COGS %', pcv(R.cogsPct) + badge, false, () => show('procsales'), false, tipOf('COGS %'), 'nav'],
    ['Platform Cost %', pcv(R.platformPct) + badge, false, () => show('commission'), false, tipOf('Platform Cost %') + ' Click for Platform Costs.', 'nav'],
    ['Labour %', pcv(R.labourPct) + badge, false, toTable, false, tipOf('Labour %'), 'nav'],
    ['Net Sales', money(L.net) + badge, false, drill, false, tipOf('Net Sales') + why, 'drill'],
    ['Contribution / Order', R.perOrder ? money(R.perOrder.contribution) + badge : '–', false, toTable, false, tipOf('Contribution / Order') + (R.perOrder ? ` Per order: Net Sales ${money(R.perOrder.net)}, variable costs ${money(R.perOrder.variable)}.` : ''), 'nav'],
    ['Break-even Sales', R.breakEven == null ? 'not reachable' : money(R.breakEven) + badge, false, toTable, false, tipOf('Break-even Sales') + (R.breakEven == null ? ' Contribution is negative, so no sales level covers the fixed costs at this margin.' : ` For these dates; ${R.breakEven > L.net ? money(R.breakEven - L.net) + ' more Net Sales needed' : 'already above it'}.`), 'nav'],
    ['Download P&L (PDF)', '⬇ PDF', false, downloadPLPdf, false, 'Download the statement below as a PDF for the current dates and filters', 'download']
  ]);

  // Columns: kitchens (Branch = All, no order filter) or months; then the
  // total, % of Net Sales, and the management accounts where they apply.
  const multiKitchen = !narrowed && pcAll(S.f.location);
  const months = FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const view = narrowed ? 'none' : PL.view === 'month' && months.length > 1 ? 'month' : multiKitchen ? 'kitchen' : 'none';
  let cols = [];
  if (view === 'kitchen') {
    cols = FHEntries.BRANCHES.map(b => ({ h: b, s: pnlStatement(b, from, to, null) }));
    // Costs booked to the group (head office, Branch "Group"), counted only
    // under All: total − kitchens, so the columns add up to the total.
    const ho = {}; let any = false;
    FHPnl.LINES.forEach(l => { if (l.k === 'depreciation' || l.k === 'netResult') return; ho[l.k] = st.lines[l.k] - cols.reduce((a, c) => a + (c.s.lines[l.k] || 0), 0); if (l.kind === 'cost' && Math.abs(ho[l.k]) >= 0.5) any = true; });
    if (any) cols.push({ h: 'Head office', s: { lines: ho }, ho: true });
  }
  if (view === 'month') cols = months.map(m => { const a = from > m + '-01' ? from : m + '-01', e = `${m}-${pad(FHEntries.daysInMonth(m))}`, b = to < e ? to : e; return { h: feMonthName(m) + (a.slice(8) !== '01' || b !== e ? '*' : ''), s: pnlStatement(S.f.location, a, b, null) }; });
  const fmtV = (v, k) => (v == null ? '<span class="muted">–</span>' : `<span class="${v < 0 && (k === 'gp' || k === 'contribution' || k === 'ebitda' || k === 'netResult') ? 'kv-neg' : ''}">${money(v)}</span>`);
  const rowsT = FHPnl.rows(st);
  const offRows = off ? FHPnl.rows(off) : null;
  // Only the headline lines from the management accounts (user, 24 Dec 2026).
  const PL_MGMT_KEY = ['net', 'gp', 'contribution', 'ebitda', 'netResult'];
  const sign = r => (r.kind === 'cost' ? '(−) ' : r.kind === 'sub' || r.kind === 'total' ? '= ' : '');
  const cls = r => (r.kind === 'sub' ? 'pl-sub' : r.kind === 'total' ? 'pl-total' : '');
  const pl = $('#plTable');
  if (pl) {
    pl.innerHTML = `<thead><tr><th scope="col">Line</th>${cols.map(c => `<th scope="col" class="cost-amt">${esc(c.h)}</th>`).join('')}<th scope="col" class="cost-amt">${cols.length ? 'Total' : 'AED'}${off ? ' (dashboard)' : ''}</th><th scope="col" class="cost-amt">% of Net Sales</th>${off ? `<th scope="col" class="cost-amt" title="${hl && hl.flash ? esc(fbFlashWhy(hl).trim()) : 'Official management accounts'}">${hl && hl.flash ? 'Mgmt accounts / flash est.' : 'Mgmt accounts'}</th>` : ''}<th scope="col">Source</th></tr></thead><tbody>
      ${rowsT.map((r, i) => `<tr class="${cls(r)}" title="${esc(r.note + plLineParts(st, r.k))}"><td>${sign(r)}${esc(r.label)}</td>${cols.map(c => `<td class="cost-amt">${fmtV(c.s.lines[r.k], r.k)}</td>`).join('')}<td class="cost-amt">${fmtV(r.value, r.k)}</td><td class="cost-amt">${r.pct == null ? '–' : pc(r.pct, 1)}</td>${off ? `<td class="cost-amt">${PL_MGMT_KEY.includes(r.k) ? fmtV(offRows[i].value, r.k) : ''}</td>` : ''}<td class="muted small">${esc(r.source || '')}</td></tr>`).join('')}
    </tbody>`;
  }
  const memo = $('#plMemo');
  if (memo) {
    const sr = st.ratios;
    memo.innerHTML = `Prime cost ${money(st.lines.food + st.lines.packaging + st.lines.labour)} (${pcv(sr.primePct)}) · contribution margin ${pcv(sr.cmPct)} · fixed costs ${money(sr.fixed)} · break-even ${sr.breakEven == null ? 'not reachable' : money(sr.breakEven)}${view === 'month' && cols.some(c => /\*$/.test(c.h)) ? ' · * part of the month' : ''}${est ? ' · ' + esc(est.trim()) : ''}${esc(plFoodSplitNote(view === 'kitchen' ? cols : []))}`;
  }
  const vt = $('#plView');
  if (vt) {
    vt.hidden = narrowed;
    vt.innerHTML = `<button type="button" class="pl-v${view !== 'month' ? ' on' : ''}" data-v="kitchen">By kitchen</button><button type="button" class="pl-v${view === 'month' ? ' on' : ''}" data-v="month"${months.length > 1 ? '' : ' disabled title="Pick dates across more than one month"'}>By month</button>`;
    $$('.pl-v', vt).forEach(b => { b.onclick = () => { PL.view = b.dataset.v; render(); }; });
  }

  const bridge = [
    { label: 'Gross Sales (incl. VAT)', amount: gross, cls: '' },
    { label: '(−) Discounts', amount: disc, cls: '' },
    { label: '(−) VAT (5%)', amount: vat, cls: '' }
  ];
  lastPL = {
    gross, disc, vat, net: st.lines.net, eb: st.lines.ebitda, statement: st, official: off,
    primeCost: st.lines.food + st.lines.packaging + st.lines.labour,
    from, to, channel: S.f.channel, brand: S.f.brand, location: S.f.location,
    rows: bridge.concat(rowsT.filter(r => r.value != null).map(r => ({ label: sign(r) + r.label, amount: r.value, cls: cls(r), kind: r.kind, k: r.k })))
  };
  const dates = uniq(O.map(o => dkey(o.receivedAt))).sort();
  // Every day takes its share (by Net Sales) of the statement's own figures,
  // so the trend adds up to the tile: the contract-only platform cost it used
  // before left out invoices, bank costs and card fees (29K a month on Talabat).
  const dayNet = {};
  O.forEach(o => { const k = dkey(o.receivedAt); dayNet[k] = (dayNet[k] || 0) + (o.netSales || 0); });
  const netAll = dates.reduce((a, d) => a + (dayNet[d] || 0), 0);
  const w = d => (netAll ? (dayNet[d] || 0) / netAll : (dates.length ? 1 / dates.length : 0));
  // The tile's own statement (management accounts or flash where they apply).
  const platformAll = H.lines.platform + H.lines.card;
  // Operating costs are entered as one lump sum for the whole selected
  // period, so they're spread evenly across the days shown here for the
  // trend line; the KPI tile above uses the exact lump-sum total.
  // Every other cost is what lies between Net Sales less platform and EBITDA, so the days add up to the tile.
  const dailyOtherCosts = dates.length ? (H.lines.net - platformAll - H.lines.ebitda) / dates.length : 0;
  lineChart('c-ebitdatrend', dates, [
    { name: 'Net Sales', color: Y, data: dates.map(d => H.lines.net * w(d)) },
    { name: 'Platform cost', color: '#e53935', data: dates.map(d => platformAll * w(d)) },
    { name: 'EBITDA', color: BLUE, data: dates.map(d => FHCommission.ebitda(H.lines.net * w(d), platformAll * w(d), dailyOtherCosts)) }
  ], { fmt: money });
}

