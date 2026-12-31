// ---------- upload purchases to Procurement & Sales ----------
async function feUploadPurchases(file) {
  const msg = t => { const m = $('#fe-status-procsales'); if (m) m.innerHTML = t; };
  try {
    msg(`Reading ${esc(file.name)}…`);
    // Read like the entry form's uploader: Excel day numbers as numbers and
    // CSV text through FHEntries.parseTable, so dd/mm/yyyy stays day first.
    // (With cellDates every Excel date arrived as a Date that parseDate
    // refused, a CSV "05/12/2026" became 12 May, and the post had no month,
    // so this button never saved a row.)
    let sheets;
    if (/\.xlsx?$/i.test(file.name)) {
      if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      sheets = wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, blankrows: false, defval: '' }) }));
    } else {
      sheets = [{ name: file.name, rows: FHEntries.parseTable(await file.text()) }];
    }
    // Find the sheet with a Date, Supplier, Item, Qty, Unit, Unit cost header row
    let best = null, lastErr = '';
    for (const s of sheets) {
      const r = FHEntries.rowsFromTable('proc', 'purchases', s.rows);
      if (r.error) { lastErr = r.error; continue; }
      if (!best || r.items.length > best.items.length) best = r;
    }
    if (!best) throw new Error(lastErr || 'No sheet with Date, Supplier, Item, Qty, Unit, Unit cost columns');
    const valid = best.items.filter(x => x.row && !x.error);
    const invalid = best.items.filter(x => x.error);
    if (!valid.length) throw new Error('No valid purchase rows found' + (invalid[0] ? `: ${invalid[0].error}` : ''));
    // One post per month (a row belongs to the month of its date), at most
    // MAX_POST_ROWS each, as the API takes one section of one month.
    const byMonth = {};
    valid.forEach(x => { const m = FHEntries.monthOf('proc', 'purchases', x.row); (byMonth[m] = byMonth[m] || []).push(x.row); });
    let done = 0;
    for (const [m, list] of Object.entries(byMonth).sort()) {
      for (let i = 0; i < list.length; i += FHEntries.MAX_POST_ROWS) {
        const part = list.slice(i, i + FHEntries.MAX_POST_ROWS);
        msg(`Saving ${cnt(done + part.length)} of ${cnt(valid.length)}…`);
        await fePost({ book: 'proc', section: 'purchases', month: m, op: 'upsert', rows: part });
        done += part.length;
      }
    }
    msg(`<span class="fe-ok">✓ Uploaded ${cnt(done)} purchase rows from ${esc(file.name)} into ${Object.keys(byMonth).length} month${Object.keys(byMonth).length === 1 ? '' : 's'}${invalid.length ? ` · ${cnt(invalid.length)} skipped` : ''}</span>`);
    setTimeout(() => { render(); }, 800);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}

// ---------- Procurement officer's KPI board (#procsales) ----------
// Seven groups an officer works through: cost of goods, spend, suppliers,
// prices & compliance, purchase orders (today), payables (today), stock.
// Range figures compare with the previous period of the same length
// (feProcPrev, computed once its months are loaded); each figure shows the
// Motor City | Jaddaf split under Branch = All. A tile with a `go` opens
// the drill-down or tab behind it.
function feOpenTab(s) {
  if (FE_SEC_PAGE[s]) return () => { if (s === 'pos') FE.posView = 'po'; if (S.page !== FE_SEC_PAGE[s]) show(FE_SEC_PAGE[s]); else if (s === 'pos') render(); setTimeout(feScroll('fe-sec-proc-' + s), 350); };
  return () => { if (S.page !== 'procsales') show('procsales'); FE.tab.proc = s; feShowTab('proc'); setTimeout(feScroll('fe-entries-proc'), 350); };
}
let feProcPrevCache = { key: '', f: null };
const feProcPrevAsked = new Set();
// The period before, of the same length, under the same selection: a clicked
// day compares with the day before, a supplier with that supplier (the board
// used to set a narrowed period against the whole previous range).
function feProcPrev(from, to, kitchen, sel) {
  const { day, ...narrow } = sel || {};
  if (day) from = to = day;
  // Whole months against the months before, month to date against the same
  // days last month; a clicked day against the day before (FHEntries.prevPeriod).
  const pp = day ? { from: addDays(day, -1), to: addDays(day, -1), kind: 'days' } : FHEntries.prevPeriod(from, to);
  const pTo = pp.to, pFrom = pp.from;
  const ms = FHEntries.monthsBetween(FHEntries.addMonths(pFrom.slice(0, 7), -1), pTo.slice(0, 7));
  // Request each month once; only a load that really finished redraws (a
  // redraw on every draw while nothing was left to load froze the page).
  const docMissing = ms.filter(m => !(m in FE.docs.proc));
  if (docMissing.some(m => !FE.pending.has('proc' + m)) && Date.now() - FE.failedAt > 30000) feFetch('proc', docMissing).then(() => { if (PROC_PAGES.includes(S.page)) render(); }, () => {});
  const zFresh = ms.filter(m => !(m in FE.zoho.proc) && !feProcPrevAsked.has(m));
  if (zFresh.length) { zFresh.forEach(m => feProcPrevAsked.add(m)); feLoadZoho(zFresh); } // redraws itself when done
  const zReady = ms.every(m => m in FE.zoho.proc || (feProcPrevAsked.has(m) && !FE.zoho.pending.has(m)));
  if (docMissing.length || !zReady) return { from: pFrom, to: pTo, kind: pp.kind, f: null };
  const key = [FE.ver, pFrom, pTo, JSON.stringify(kitchen), JSON.stringify(narrow), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length, S.dataVer].join('|');
  if (feProcPrevCache.key !== key) feProcPrevCache = { key, f: procFigures(kitchen, { sel: Object.keys(narrow).length ? narrow : false, range: [pFrom, pTo] }) };
  // A period before the kitchen traded (orders start 17 Aug 2026) holds only
  // pre-opening buys: comparing with it read +60,105% (406K vs AED 675).
  const pfx = feProcPrevCache.f;
  if (pfx && !(pfx.net >= FE_MIN_NET)) return { from: pFrom, to: pTo, kind: pp.kind, f: null, noSales: true };
  return { from: pFrom, to: pTo, kind: pp.kind, f: pfx };
}
// Distinct bills (supplier + invoice) behind purchase lines.
const feBillCount = rows => new Set(rows.map(p => `${p.supplier}|${p.invoiceNo || p.billId || p.date}`)).size;
// Bill-side figures for the Supplier Invoices view, from the GRPO trackers and
// Zoho bills in the range (Branch filter applies). Null parts mean not loaded.
function feBillKpis(from, to) {
  const g = feGrpo(), ks = feKitchens();
  const out = { variance: null, untracked: null, notInZoho: null };
  if (!g.lines.length) return out;
  const kOf = l => ks.includes(FHGrpo.branchOf(l.branch));
  out.variance = FHGrpo.variance(g.lines.filter(l => kOf(l) && feGrpoIn(l.invDate || l.poDate, from, to)));
  if (!g.dedupe) return out;
  const invs = g.dedupe.notInZoho.filter(x => feGrpoIn(x.date, from, to) && Object.keys(x.branches).some(k => ks.includes(k)));
  out.notInZoho = { n: invs.length, aed: invs.reduce((a, x) => a + x.net + (x.vat || 0), 0) };
  const matched = new Set(g.dedupe.invoices.filter(x => x.bill).map(x => String(x.bill.id)));
  const trackedMonths = new Set(g.lines.map(l => l.month));
  const bills = feBillsK().map(b => Object.assign(FHGrpo.billOf(b), { kitchen: b.kitchen }))
    .filter(b => feGrpoIn(b.date, from, to) && trackedMonths.has(String(b.date).slice(0, 7)) && !/void|draft|reject/i.test(b.status) && ks.includes(b.kitchen || FHEntries.zohoBranch('', b.location_name || b.location || '')) && !matched.has(b.id));
  out.untracked = { n: bills.length, aed: bills.reduce((a, b) => a + (b.gross || 0), 0) };
  return out;
}

function feProcBoardData(f, prev) {
  const cg = f.cg, [from, to] = [f.from, f.to], today = dkey(Date.now());
  const ks = feKitchens();
  const split = S.f.location === 'All' ? ks.map(k => ({ k, f: procFigures(k) })) : null;
  const pf = prev.f;
  const bills = feBillCount(cg.purchases);
  // Suppliers: concentration, new suppliers, single-source items (need every month loaded).
  // Active = net spend above zero (a supplier with only a credit in the
  // dates is not active); shares over that same positive spend.
  const sup = f.suppliers.filter(s => s.v > 0.005), supTotal = sup.reduce((a, s) => a + s.v, 0);
  const top = sup[0] || null, top5 = sup.slice(0, 5).reduce((a, s) => a + s.v, 0);
  const allReady = feAllProcReady();
  let newSup = null, single = null;
  if (allReady) {
    const first = {};
    feRows('proc', 'purchases', { loc: S.f.location }).forEach(p => { const k = FHEntries.supplierKey(p.supplier || '') || p.supplier; if (!first[k] || p.date < first[k]) first[k] = p.date; });
    newSup = sup.filter(s => first[FHEntries.supplierKey(s.k || '') || s.k] >= from).map(s => s.k);
    const cat = feItemCatalog();
    const inRange = cat.items.filter(it => it.units.some(u => u.qtyRange > 0) && !it.generic);
    const one = inRange.filter(it => it.supplierCount === 1);
    const spendOf = it => it.units.reduce((a, u) => a + (u.spendRange || 0), 0);
    single = { n: one.length, of: inRange.length, spend: one.reduce((a, it) => a + spendOf(it), 0), all: inRange.reduce((a, it) => a + spendOf(it), 0) };
  }
  // Prices: rises in the range and what they cost (lines bought above the earlier price).
  const nk = s => String(s == null ? '' : s).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); // FHEntries' priceChanges key
  const riseBy = new Map(f.rises.map(r => [`${nk(r.supplier)}|${nk(r.item)}|${nk(r.unit)}`, r]));
  let inflation = 0;
  cg.purchases.forEach(p => { const r = riseBy.get(`${nk(p.supplier)}|${nk(p.item)}|${nk(p.unit)}`); if (r && p.unitCost > r.prevCost) inflation += (p.unitCost - r.prevCost) * p.qty; });
  const biggest = f.rises.slice().sort((a, b) => b.change - a.change)[0] || null;
  const pcx = fePriceCheck(null, f.sel);
  // Coverage base: food and packaging lines actually bought (no credits, no
  // cleaning), like the lines the price list can check.
  const pcBase = sum(cg.purchases.filter(p => p.unitCost > 0 && p.qty > 0 && !p.credit && !/clean/i.test(p.category || '')), p => cg.lineTotal(p));
  // Purchase orders and payables are as of today, whatever the dates.
  const pos = feOpenPos(), live = pos.filter(p => !p.draft);
  // Late: past its delivery date with lines neither received nor billed.
  const late = live.filter(p => p.deliveryDate && p.deliveryDate < today && p.undelivered > 0);
  const oldest = live.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] || null;
  const pay = fePayables();
  const perDayInclVat = cg.total * 1.05 / f.days;
  // Stock counts: latest per branch.
  feLoadInv();
  const invIx = (FE.inv.index && FE.inv.index.months) || {};
  const lastCount = ks.map(k => { const m = Object.keys(invIx).filter(x => invIx[x][k]).sort().pop(); return { k, m, c: m ? invIx[m][k] : null }; });
  // Like-for-like price inflation against the previous period of the same length.
  const infl = pf ? FHEntries.priceInflation(cg.purchases.concat(pf.cg.purchases), [from, to], [prev.from, prev.to]) : null;
  const poMatch = fePoMatch(from, to);
  // Turnover: cost of goods of the kitchens counted at both month-ends only.
  const turns = FHEntries.stockTurns(cg.foodCogsOf && cg.matchedLocs && cg.matchedLocs.length ? cg.foodCogsOf(cg.matchedLocs) : cg.foodCogs, cg.opening, cg.closingMatched != null ? cg.closingMatched : cg.closing, f.days);
  // Count coverage: share of the latest counts' items that carry a price.
  const sums = lastCount.map(x => { const d = x.m && FE.inv.months[x.m]; return d && d.counts && d.counts[x.k] ? FHEntries.inventorySummary(d.counts[x.k]) : null; }).filter(Boolean);
  const cItems = sums.reduce((a, x) => a + x.items, 0), cValued = sums.reduce((a, x) => a + x.valued, 0);
  const coverage = cItems ? { items: cItems, valued: cValued, pct: cValued / cItems } : null;
  return { cg, pf, split, bills, sup, top, top5, supTotal, pcBase, allReady, newSup, single, inflation, biggest, pcx, pos, live, late, oldest, pay, perDayInclVat, lastCount, today, prev, infl, poMatch, turns, coverage };
}
function feProcBoard(f, prev, only) {
  const D = feProcBoardData(f, prev), cg = D.cg, pf = D.pf;
  const sp = (fn, fmt) => (D.split ? D.split.map(x => { const v = fn(x.f); return `<span>${x.k === 'Motor City' ? 'MC' : 'JD'} ${v == null || !isFinite(v) ? '–' : fmt(v)}</span>`; }).join('<i>|</i>') : '');
  // Change vs the previous period, stating the earlier value. good: 'down' | 'up' | null (neutral).
  const vs = (now, was, fmt, good, isRate) => {
    if (!pf || was == null || now == null || !isFinite(was) || !isFinite(now)) return '';
    if (!isRate && was === 0) return '';
    const d = isRate ? now - was : (now - was) / Math.abs(was);
    if (Math.abs(d) < (isRate ? 0.0005 : 0.005)) return `<div class="pob-d flat">= ${fmt(was)} last period</div>`;
    const up = d > 0, cls = good == null ? 'neu' : (up === (good === 'up') ? 'ok' : 'bad');
    return `<div class="pob-d ${cls}">${up ? '▲' : '▼'} ${isRate ? '' : pc(Math.abs(d), 0) + ' · '}was ${fmt(was)}</div>`;
  };
  const M = v => (v == null || !isFinite(v) ? '–' : 'AED ' + money(v));
  const P1 = v => pc(v, 1);
  const est = cg.estimated ? ' <small class="pob-est">est.</small>' : '';
  const T = (k, v, o = {}) => ({ k, v, sub: o.sub || '', d: o.d || '', s: o.s || '', tone: o.tone || '', go: o.go || null, wide: o.wide });
  const has = cg.foodCogs > 0 || cg.purchases.length > 0;
  const tgt = f.target, gapAed = f.gapAed;
  const fcTone = f.vsTarget == null ? '' : feTargetKind(f.vsTarget);
  const groups = [];
  groups.push({ t: 'Sales by branch', note: 'gross and net sales in the dates, both kitchens', tiles: [
    T('Gross Sales', M(f.gross), { sub: `discounts AED ${money(f.discount || 0)} · incl. VAT, before discounts`, s: sp(x => x.gross, money) }),
    T('Net Sales', M(f.net), { sub: 'ex-VAT, after discounts', s: sp(x => x.net, money) }),
    T('Purchases % of Gross Sales', f.grossPct != null && cg.total ? P1(f.grossPct) : '–', { sub: `AED ${money(cg.total)} bought on AED ${money((f.gross || 0) / 1.05)} gross sales ex-VAT`, s: sp(x => x.grossPct, P1) }),
  ] });
  // Other Food by reason (FHEntries.otherFoodReason), for its tile.
  const ofRows = (cg.purchases || []).filter(p => p.category === 'Other Food'), ofAmt = cg.byCat['Other Food'] || 0;
  const ofWhy = {}; ofRows.forEach(p => { const r = FHEntries.otherFoodReason(p); ofWhy[r] = (ofWhy[r] || 0) + cg.lineTotal(p); });
  const ofTop = Object.entries(ofWhy).sort((a, b) => b[1] - a[1])[0];
  const nonFood = cg.byCat[FHEntries.NONFOOD_CAT] || 0, other = (cg.cleaning || 0) + nonFood;
  groups.push({ t: 'Cost of goods', note: 'amounts and food & beverage cost, ex-VAT', tiles: [
    T('Net Sales', M(f.net), { sub: `${cnt(f.orders)} orders · ex-VAT, after discounts`, d: vs(f.net, pf && pf.net, M, 'up'), s: sp(x => x.net, money) }),
    T('Total Purchases', M(cg.total), { sub: `food AED ${money(cg.food)} · packaging AED ${money(cg.byCat.Packaging || 0)}${other ? ` · cleaning & non-food AED ${money(other)}` : ''}`, d: vs(cg.total, pf && pf.cg.total, M, null), s: sp(x => x.cg.total, money), go: feOpenTab('purchases') }),
    T('Packaging Purchases', M(cg.byCat.Packaging || 0), { sub: `${cg.total ? pc((cg.byCat.Packaging || 0) / cg.total, 1) + ' of total purchases' : 'no purchases in these dates'}${Math.abs((cg.packaging || 0) - (cg.byCat.Packaging || 0)) >= 0.5 ? ` · AED ${money(cg.packaging || 0)} used` : ''}`, d: vs(cg.byCat.Packaging || 0, pf && (pf.cg.byCat.Packaging || 0), M, 'down'), s: sp(x => x.cg.byCat.Packaging || 0, money), go: () => feSelect('procsales', 'category', 'Packaging') }),
    T('Other Food', ofAmt ? M(ofAmt) : 'AED 0.00', { sub: ofAmt ? `${pc(cg.food ? ofAmt / cg.food : 0, 1)} of food bought · mostly ${esc(String(ofTop[0]).toLowerCase())}` : 'every food line has a food group', tone: cg.food && ofAmt / cg.food > 0.05 ? 'warn' : '', s: sp(x => x.cg.byCat['Other Food'] || 0, money), go: () => { const el = $('#fe-otherfood-panel'); if (el && !el.hidden) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }),
    T('Food Cost %', f.foodPct != null && has ? P1(f.foodPct) + est : '–', { sub: f.underBooked ? 'not shown: its bills are booked under the other kitchen in Zoho' : f.foodPct == null ? 'needs purchases and sales' : `${feVsWord(f.foodPct - tgt)} · target ${pc(tgt, 0)}${gapAed != null && f.vsTarget != null ? ` · ${gapAed > 0 ? 'AED ' + money(gapAed) + ' over' : 'AED ' + money(-gapAed) + ' under'}` : ''}`, d: vs(f.foodPct, pf && pf.foodPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.foodPct : null, P1), tone: fcTone, go: () => feDrillCogs(f) }),
    T('Cost of Goods', has ? M(cg.foodCogs) + est : '–', { sub: (cg.basis === 'stock' ? 'opening + purchases − closing' : cg.basis === 'estimate' ? 'estimate at target' : cg.basis === 'mixed' ? 'counts where available, else purchases' : 'purchases basis (no count)'), d: vs(cg.foodCogs, pf && pf.cg.foodCogs, M, 'down'), s: sp(x => x.cg.foodCogs, money), go: () => feDrillCogs(f) }),
    T('Packaging % of Sales', f.packPct != null && cg.packaging ? P1(f.packPct) : '–', { sub: `AED ${money(cg.packaging || 0)} packaging used`, d: vs(f.packPct, pf && pf.packPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.packPct : null, P1) }),
    T('Purchases % of Sales', f.purchPct != null && cg.total ? P1(f.purchPct) : '–', { sub: `AED ${money(cg.total)} bought on AED ${money(f.net)} net sales`, d: vs(f.purchPct, pf && pf.purchPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.purchPct : null, P1) }),
    T('Purchases per Order', f.perOrder != null && cg.total ? 'AED ' + f.perOrder.toFixed(2) : '–', { sub: `${cnt(f.orders)} orders`, d: vs(f.perOrder, pf && pf.perOrder, v => 'AED ' + v.toFixed(2), 'down'), s: sp(x => x.perOrder, v => v.toFixed(2)) })
  ] });
  const cats = Object.entries(cg.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  groups.push({ t: 'Spend', note: 'purchases in the dates, ex-VAT', tiles: [
    T('Total Purchases', M(cg.total), { sub: `${cnt(D.bills)} bills · ${cnt(cg.purchases.length)} lines`, d: vs(cg.total, pf && pf.cg.total, M, null), s: sp(x => x.cg.total, money), go: feOpenTab('purchases') }),
    T('Average per Day', M(cg.total / f.days), { sub: `over ${f.days} day${f.days === 1 ? '' : 's'}`, d: vs(cg.total / f.days, pf && pf.cg.total / pf.days, M, null), s: sp(x => x.cg.total / x.days, money) }),
    T('Average Bill', D.bills ? M(cg.total / D.bills) : '–', { sub: `${cnt(D.bills)} supplier bills`, s: sp(x => { const b = feBillCount(x.cg.purchases); return b ? x.cg.total / b : null; }, money) }),
    T('Food & Beverage Share', cg.total ? P1(cg.food / cg.total) : '–', { sub: `AED ${money(cg.food)} of AED ${money(cg.total)}`, d: vs(cg.total ? cg.food / cg.total : null, pf && pf.cg.total ? pf.cg.food / pf.cg.total : null, P1, null, true) }),
    T('Largest Category', cats.length ? esc(cats[0][0]) : '–', { sub: cats.length ? `AED ${money(cats[0][1])} · ${pc(cats[0][1] / cg.total, 0)} of spend${cats[1] ? ` · next ${esc(cats[1][0])} ${pc(cats[1][1] / cg.total, 0)}` : ''}` : '', go: cats.length ? () => feSelect('procsales', 'category', cats[0][0]) : null })
  ] });
  const topShare = D.top && D.supTotal ? D.top.v / D.supTotal : null, top5Share = D.supTotal ? D.top5 / D.supTotal : null;
  groups.push({ t: 'Suppliers', note: 'in the dates', tiles: [
    T('Active Suppliers', cnt(D.sup.length), { sub: D.newSup == null ? 'checking new suppliers…' : D.newSup.length ? `${D.newSup.length} new: ${esc(D.newSup.slice(0, 3).join(', '))}${D.newSup.length > 3 ? '…' : ''}` : 'no new suppliers', d: vs(D.sup.length, pf && pf.suppliers.length, cnt, null), s: sp(x => x.suppliers.length, cnt), go: feOpenTab('suppliers') }),
    T('Top Supplier', D.top ? esc(D.top.k) : '–', { sub: D.top ? `AED ${money(D.top.v)} · ${pc(topShare, 0)} of spend` : '', tone: topShare > 0.4 ? 'warn' : '', go: D.top ? () => feSelect('procsales', 'supplier', D.top.k) : null, wide: true }),
    T('Top-5 Concentration', top5Share != null ? pc(top5Share, 0) : '–', { sub: 'share of spend with the 5 largest suppliers', tone: top5Share > 0.8 ? 'warn' : '' }),
    T('Single-Source Items', D.single ? `${cnt(D.single.n)} of ${cnt(D.single.of)}` : '…', { sub: D.single ? `${D.single.all ? pc(D.single.spend / D.single.all, 0) : '–'} of item spend has only one supplier on record` : 'loading purchase history', tone: D.single && D.single.all && D.single.spend / D.single.all > 0.6 ? 'warn' : '' })
  ] });
  const pcx = D.pcx, noList = !pcx;
  groups.push({ t: 'Prices & compliance', note: 'vs earlier prices and the approved list', tiles: [
    T('Price Increases', cnt(f.rises.length), { sub: D.biggest ? `largest ${esc(D.biggest.item)} +${pc(D.biggest.change, 0)}` : `none over +${Math.round(FHEntries.PRICE_RISE * 100)}% vs start of range`, tone: f.rises.length ? 'warn' : 'ok', go: () => feDrillPrices(f), d: vs(f.rises.length, pf && pf.rises.length, cnt, 'down') }),
    T('Cost of Price Rises', D.inflation ? M(D.inflation) : 'AED 0.00', { sub: 'paid in the dates above each item\'s earlier price', tone: D.inflation > 0 ? 'warn' : 'ok', go: () => feDrillPrices(f) }),
    T('Paid Above Approved', noList ? '–' : M(pcx.above), { sub: noList ? 'upload the approved price list (Payables & Terms)' : `${cnt(pcx.aboveLines.length)} bill lines over the list price`, tone: noList ? '' : pcx.above > 0 ? 'bad' : 'ok', go: noList ? feOpenTab('payables') : () => feDrillPriceCheck('above') }),
    T('Off-list Supplier Spend', noList ? '–' : M(pcx.offList), { sub: noList ? '' : `${pcx.checked ? pc(pcx.offList / pcx.checked, 0) : '–'} of listed-item spend not with the recommended supplier`, tone: noList ? '' : pcx.offList > 0 ? 'warn' : 'ok', go: noList ? null : () => feDrillPriceCheck('off') }),
    T('Price Inflation (like-for-like)', D.infl && D.infl.pct != null ? (D.infl.pct > 0 ? '+' : '') + pc(D.infl.pct, 1) : '–', { sub: D.infl && D.infl.items ? `${cnt(D.infl.items)} items bought in both periods · AED ${money(D.infl.cost)} on this period's quantities` : pf ? 'no item bought in both periods' : 'loading the previous period', tone: D.infl && D.infl.pct != null ? (D.infl.pct > 0.02 ? 'bad' : D.infl.pct > 0 ? 'warn' : 'ok') : '', go: D.infl && D.infl.items ? () => feDrillInflation(D.infl) : null }),
    T('Purchase Price Variance', noList ? '–' : (pcx.ppv > 0 ? '+' : '') + M(pcx.ppv), { sub: noList ? 'needs the approved price list' : 'Σ (paid − approved) × qty, net of lines bought below the list', tone: noList ? '' : pcx.ppv > 0 ? 'bad' : 'ok', go: noList ? null : () => feDrillPriceCheck('above') }),
    T('Bought from Recommended Supplier', noList || pcx.recPct == null ? '–' : pc(pcx.recPct, 0), { sub: noList ? '' : `of AED ${money(pcx.withRec)} spent on items with a recommended supplier`, tone: noList || pcx.recPct == null ? '' : pcx.recPct < 0.7 ? 'warn' : 'ok', go: noList ? null : () => feDrillPriceCheck('off') }),
    T('Price-list Coverage', noList || !D.pcBase ? '–' : pc(pcx.covered / D.pcBase, 0), { sub: noList ? '' : `AED ${money(pcx.covered)} of AED ${money(D.pcBase)} food & packaging spend is on approved-list items`, tone: noList ? '' : pcx.covered / (D.pcBase || 1) < 0.5 ? 'warn' : '' })
  ] });
  const lateAed = D.late.reduce((a, p) => a + p.undelivered, 0), drafts = D.pos.filter(p => p.draft);
  const rnb = D.live.reduce((a, p) => a + (p.recvNotBilled || 0), 0);
  const ageDays = p => Math.max(0, Math.round((Date.parse(D.today) - Date.parse(p.date)) / 86400000));
  const poErr = FE.zoho.pos && FE.zoho.pos.error;
  groups.push({ t: 'Purchase orders', note: 'open in Zoho · today', tiles: [
    T('Open POs', FE.zoho.pos ? `${cnt(D.live.length)}` : '…', { sub: poErr ? esc(poErr) : `AED ${money(D.live.reduce((a, p) => a + p.total, 0))} ordered`, go: feOpenTab('pos') }),
    T('Late Deliveries', FE.zoho.pos ? cnt(D.late.length) : '…', { sub: D.late.length ? `AED ${money(lateAed)} not received or billed by the expected date` : 'none past expected delivery', tone: D.late.length ? 'bad' : 'ok', go: feOpenTab('pos') }),
    T('Oldest Open PO', D.oldest ? `${ageDays(D.oldest)} days` : '–', { sub: D.oldest ? `${esc(D.oldest.vendor || '')} · ${hrDate(D.oldest.date)}` : '', tone: D.oldest && ageDays(D.oldest) > 30 ? 'warn' : '', go: feOpenTab('pos') }),
    T('Drafts Not Sent', FE.zoho.pos ? cnt(drafts.length) : '…', { sub: drafts.length ? `AED ${money(drafts.reduce((a, p) => a + p.total, 0))} in drafts` : 'no drafts', tone: drafts.length ? 'warn' : '', go: feOpenTab('pos') })
  ] });
  const pm = D.poMatch;
  const bk = feBillKpis(f.from, f.to);
  groups.push({ t: 'Invoices & PO matching', note: 'bills in the range · Not Yet Invoiced and Received as of today', tiles: [
    T('PO Match %', pm && pm.pct != null ? pc(pm.pct, 0) : '–', { sub: pm ? `AED ${money(pm.matchedValue)} of AED ${money(pm.value)} billed matched a purchase order${pm.stated ? ` · ${cnt(pm.stated)} bills linked in the team's tracker` : ''}` : 'needs Zoho bills and the PO history', tone: pm && pm.pct != null ? (pm.pct < 0.5 ? 'bad' : pm.pct < 0.8 ? 'warn' : 'ok') : '', go: () => feScroll('poMatchPanel')() }),
    T('Food & Packaging Bills', pm ? cnt(pm.bills) : '–', { sub: pm ? `AED ${money(pm.value)} incl. VAT · the bills PO match is measured on` : '' }),
    T('Bills Without a PO', pm ? cnt(pm.bills - pm.matched) : '–', { sub: pm ? `AED ${money(pm.value - pm.matchedValue)} · bought without a matching order` : '', tone: pm && pm.bills - pm.matched ? 'warn' : '', go: () => feScroll('poMatchPanel')() }),
    T('Not Yet Invoiced', FE.zoho.pos ? M(D.live.reduce((a, p) => a + p.unbilled, 0)) : '…', { sub: 'ordered, not billed yet', go: feOpenTab('pos') }),
    T('Received, Not Invoiced', FE.zoho.pos ? M(rnb) : '…', { sub: rnb > 0.005 ? 'goods received in Zoho, bill not booked yet' : 'nothing received without a bill', tone: rnb > 0.005 ? 'warn' : '', go: feOpenTab('pos') })
  ] });
  groups.push({ t: 'Bills & payables', note: 'invoiced in the range · open balances today', tiles: [
    T('Invoiced (Food & Packaging)', pm ? M(pm.value) : '–', { sub: pm ? `${cnt(pm.bills)} food & packaging bills, incl. VAT` : 'needs Zoho bills' }),
    T('Open Payables', D.pay ? M(D.pay.open) : '…', { sub: D.pay ? `${cnt(D.pay.rows.length)} suppliers` : 'loading Zoho bills', go: feOpenPayables }),
    T('Overdue', D.pay ? M(D.pay.overdue) : '…', { sub: D.pay && D.pay.open ? `${pc(D.pay.overdue / D.pay.open, 0)} of open` : '', tone: D.pay && D.pay.overdue > 0 ? 'bad' : '', go: feOpenPayables }),
    T('Due in 7 Days', D.pay ? M(D.pay.dueSoon) : '…', { sub: 'cash to plan this week', go: feOpenPayables })
  ] });
  groups.push({ t: 'Price check (trackers)', note: 'PO vs invoice lines in the range', tiles: [
    T('PO Lines Compared', bk.variance ? cnt(bk.variance.compared) : '–', { sub: bk.variance ? (bk.variance.pack ? `${cnt(bk.variance.pack)} pack-size differences left out` : 'lines with a PO and an invoice') : 'upload the GRPO tracker', go: feScroll('fe-grpo-var') }),
    T('Invoiced above PO Price', bk.variance ? M(bk.variance.above) : '–', { sub: bk.variance ? `${cnt(bk.variance.aboveLines)} lines · AED ${money(-bk.variance.below)} below PO on ${cnt(bk.variance.belowLines)}` : '', tone: bk.variance && bk.variance.above > 0 ? 'warn' : '', go: feScroll('fe-grpo-var') }),
    T('Qty Short / Over', bk.variance ? `${cnt(bk.variance.short)} / ${cnt(bk.variance.over)}` : '–', { sub: bk.variance ? `AED ${money(bk.variance.shortValue)} ordered, not invoiced` : '', tone: bk.variance && bk.variance.short ? 'warn' : '', go: feScroll('fe-grpo-var') })
  ] });
  groups.push({ t: 'Tracker vs Zoho', note: 'bills and tracker invoices in the range', tiles: [
    T('Bills Not in Tracker', bk.untracked ? cnt(bk.untracked.n) : '–', { sub: bk.untracked ? `AED ${money(bk.untracked.aed)} booked in Zoho, no tracker invoice` : 'needs the GRPO tracker and Zoho bills', tone: bk.untracked && bk.untracked.n ? 'warn' : '' }),
    T('Tracker Invoices Not in Zoho', bk.notInZoho ? cnt(bk.notInZoho.n) : '–', { sub: bk.notInZoho ? `AED ${money(bk.notInZoho.aed)} in the trackers, not booked in Zoho` : 'needs the GRPO tracker and Zoho bills', tone: bk.notInZoho && bk.notInZoho.n ? 'warn' : '' })
  ] });
  const pay = D.pay, dpoR = Array.isArray(S.zoho && S.zoho.bills) ? FHEntries.daysPayable(feBillsK(), D.today, feKitchens()) : null, dpo = dpoR ? dpoR.days : null;
  const overdueSup = pay ? pay.rows.filter(r => r.overdue > 0).sort((a, b) => b.overdue - a.overdue) : [];
  groups.push({ t: 'Payables', note: 'open Zoho bills · today', tiles: [
    T('Open Payables', pay ? M(pay.open) : '…', { sub: pay ? `${cnt(pay.bills)} bills · ${cnt(pay.rows.length)} suppliers${pay.credits ? ` · less ${M(pay.credits)} supplier credits` : ''}` : 'loading Zoho bills', go: pay ? feOpenPayables : null }),
    T('Overdue', pay ? M(pay.overdue) : '…', { sub: pay ? `${pay.open ? pc(pay.overdue / pay.open, 0) : '–'} of open${overdueSup[0] ? ` · largest ${esc(overdueSup[0].name)} AED ${money(overdueSup[0].overdue)}` : ''}` : '', tone: pay && pay.overdue > 0 ? 'bad' : 'ok', go: pay ? feOpenPayables : null }),
    T('Due in 7 Days', pay ? M(pay.dueSoon) : '…', { sub: 'cash to plan this week', go: pay ? feOpenPayables : null }),
    T('Days Payable', dpo != null ? `${Math.round(dpo)} days` : '–', { sub: 'open payables ÷ bills a day, last 30 days (incl. VAT)' }),
    T('Over Credit Limit', pay && FE.ref.terms ? cnt(pay.overLimit.length) : '–', { sub: !FE.ref.terms ? 'upload the supplier terms sheet' : pay && pay.overLimit.length ? esc(pay.overLimit.slice(0, 2).map(r => `${r.name} ${pc(r.creditUsed, 0)}`).join(', ')) : 'all suppliers within limit', tone: pay && pay.overLimit.length ? 'bad' : '', go: feOpenPayables })
  ] });
  const doh = f.daysOnHand;
  groups.push({ t: 'Stock', note: 'from saved counts and month-end stock', tiles: [
    T('Closing Stock', cg.closing != null ? M(cg.closing) : '–', { sub: cg.closing != null ? `counted ${cg.closingMonth ? feMonthName(cg.closingMonth) : ''}` : 'no count for the range\'s last month', s: sp(x => x.cg.closing, money), go: cg.closing != null ? () => feDrillStock(f) : feOpenTab('inventory') }),
    T('Opening Stock', cg.opening != null ? M(cg.opening) : '–', { sub: cg.opening != null ? `counted ${feMonthName(FHEntries.addMonths(cg.closingMonth, -1))}${cg.stockPartial ? ' · partial: kitchens counted at both month-ends only' : ''}` : 'no count for the month before', tone: cg.stockPartial ? 'warn' : '', s: sp(x => x.cg.opening, money) }),
    T('Stock Turnover', D.turns ? `${D.turns.turns.toFixed(1)}×` : '–', { sub: D.turns ? `cost of goods ÷ ${D.turns.basis === 'average' ? 'average' : 'closing'} stock · ${D.turns.annual.toFixed(0)}× a year` : 'needs a closing count and cost of goods', tone: D.turns ? (D.turns.annual < 12 ? 'warn' : 'ok') : '' }),
    T('Count Coverage', D.coverage ? pc(D.coverage.pct, 0) : '–', { sub: D.coverage ? `${cnt(D.coverage.valued)} of ${cnt(D.coverage.items)} counted items priced (latest counts)` : 'no saved count', tone: D.coverage ? (D.coverage.pct < 0.8 ? 'warn' : 'ok') : '', go: feOpenTab('inventory') }),
    T('Stock Days on Hand', doh != null ? doh.toFixed(1) : '–', { sub: 'closing stock ÷ cost of goods per day', tone: doh == null ? '' : doh < 3 ? 'bad' : doh > 14 ? 'warn' : 'ok', s: sp(x => x.daysOnHand, v => v.toFixed(1)) }),
    T('Last Count', D.lastCount.map(x => `<span class="pob-cnt">${x.k === 'Motor City' ? 'MC' : 'JD'} ${x.m ? `${feMonthName(x.m)} · AED ${money(x.c.value || 0)} · ${cnt(x.c.items || 0)} items` : '<b class="fe-warn">not counted</b>'}</span>`).join(''), { sub: 'latest saved count per branch (Inventory tab)', wide: true, go: feOpenTab('inventory') })
  ] });
  const prevLbl = pf ? `${shortDay(prev.from)} – ${shortDay(prev.to)}` : '';
  const tile = (t, gi, ti) => `<div class="pob-tile${t.tone ? ' pob-' + t.tone : ''}${t.go ? ' pob-go' : ''}${t.wide ? ' pob-wide' : ''}"${t.go ? ` data-g="${gi}.${ti}" role="button" tabindex="0"` : ''}${FHMetrics.tip(t.k) ? ` title="${esc(FHMetrics.tip(t.k))}"` : ''}>
      <div class="pob-k">${t.k}</div><div class="pob-v">${t.v}</div>${t.d}${t.sub ? `<div class="pob-sub">${t.sub}</div>` : ''}${t.s ? `<div class="pob-s">${t.s}</div>` : ''}</div>`;
  const html = `<div class="pob-board">
    <div class="pob-legend muted small">${pf ? `▲▼ compare with ${prev.kind === 'months' ? (prev.from.slice(0, 7) === prev.to.slice(0, 7) ? 'the previous month' : 'the same number of months before') : prev.kind === 'mtd' ? 'the same days last month' : `the previous ${f.days} day${f.days === 1 ? '' : 's'}`} (${prevLbl}); green is better, red worse.` : prev.noSales ? `No comparison: the kitchen had no sales in the period before (${shortDay(prev.from)} – ${shortDay(prev.to)}).` : 'Loading the previous period for comparison…'}${D.split ? ' MC | JD = Motor City | Jaddaf.' : ''} Click a figure for the detail behind it.${(D.split || []).filter(x => x.f.underBooked).map(x => ` <b>${x.k === 'Motor City' ? 'MC' : 'JD'}:</b> AED ${money(x.f.cg.total)} of purchases on AED ${money(x.f.net)} of sales, so its bills are booked under the other kitchen in Zoho and its food cost and other ratios are not shown. Upload the GRPO tracker (POs &amp; Invoices) or set the "- J" / "- MC" location on its Zoho bills.`).join('')}</div>
    ${groups.map((g, gi) => (only && !only.includes(g.t) ? '' : `<section class="pob-group"><header class="pob-gh"><h3>${g.t}</h3><span>${g.note}</span></header><div class="pob-tiles">${g.tiles.map((t, ti) => tile(t, gi, ti)).join('')}</div></section>`)).join('')}
  </div>`;
  return { html, wire: el => $$('.pob-go', el).forEach(n => { const [gi, ti] = n.dataset.g.split('.').map(Number); const go = groups[gi].tiles[ti].go; n.onclick = () => go(); n.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; }) };
}

