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
  const days = feDayCount(from, to);
  const pTo = addDays(from, -1), pFrom = addDays(from, -days);
  const ms = FHEntries.monthsBetween(FHEntries.addMonths(pFrom.slice(0, 7), -1), pTo.slice(0, 7));
  // Request each month once; only a load that really finished redraws (a
  // redraw on every draw while nothing was left to load froze the page).
  const docMissing = ms.filter(m => !(m in FE.docs.proc));
  if (docMissing.some(m => !FE.pending.has('proc' + m)) && Date.now() - FE.failedAt > 30000) feFetch('proc', docMissing).then(() => { if (PROC_PAGES.includes(S.page)) render(); }, () => {});
  const zFresh = ms.filter(m => !(m in FE.zoho.proc) && !feProcPrevAsked.has(m));
  if (zFresh.length) { zFresh.forEach(m => feProcPrevAsked.add(m)); feLoadZoho(zFresh); } // redraws itself when done
  const zReady = ms.every(m => m in FE.zoho.proc || (feProcPrevAsked.has(m) && !FE.zoho.pending.has(m)));
  if (docMissing.length || !zReady) return { from: pFrom, to: pTo, f: null };
  const key = [FE.ver, pFrom, pTo, JSON.stringify(kitchen), JSON.stringify(narrow), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length, S.orders.length].join('|');
  if (feProcPrevCache.key !== key) feProcPrevCache = { key, f: procFigures(kitchen, { sel: Object.keys(narrow).length ? narrow : false, range: [pFrom, pTo] }) };
  return { from: pFrom, to: pTo, f: feProcPrevCache.f };
}
// Distinct bills (supplier + invoice) behind purchase lines.
const feBillCount = rows => new Set(rows.map(p => `${p.supplier}|${p.invoiceNo || p.billId || p.date}`)).size;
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
    T('Purchases % of Gross Sales', f.grossPct != null && cg.total ? P1(f.grossPct) : '–', { sub: `AED ${money(cg.total)} bought on AED ${money(f.gross || 0)} gross sales`, s: sp(x => x.grossPct, P1) }),
  ] });
  groups.push({ t: 'Cost of goods', note: 'food & beverage, ex-VAT', tiles: [
    T('Food Cost %', f.foodPct != null && has ? P1(f.foodPct) + est : '–', { sub: f.foodPct == null ? 'needs purchases and sales' : `${feVsWord(f.foodPct - tgt)} · target ${pc(tgt, 0)}${gapAed != null && f.vsTarget != null ? ` · ${gapAed > 0 ? 'AED ' + money(gapAed) + ' over' : 'AED ' + money(-gapAed) + ' under'}` : ''}`, d: vs(f.foodPct, pf && pf.foodPct, P1, 'down', true), s: sp(x => x.net >= FE_MIN_NET ? x.foodPct : null, P1), tone: fcTone, go: () => feDrillCogs(f) }),
    T('Cost of Goods', has ? M(cg.foodCogs) + est : '–', { sub: cg.basis === 'stock' ? 'opening + purchases − closing' : cg.basis === 'estimate' ? 'estimate at target' : cg.basis === 'mixed' ? 'counts where available, else purchases' : 'purchases basis (no count)', d: vs(cg.foodCogs, pf && pf.cg.foodCogs, M, 'down'), s: sp(x => x.cg.foodCogs, money), go: () => feDrillCogs(f) }),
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
    T('Not Yet Invoiced', FE.zoho.pos ? M(D.live.reduce((a, p) => a + p.unbilled, 0)) : '…', { sub: 'ordered, not billed yet', go: feOpenTab('pos') }),
    T('Late Deliveries', FE.zoho.pos ? cnt(D.late.length) : '…', { sub: D.late.length ? `AED ${money(lateAed)} not received or billed by the expected date` : 'none past expected delivery', tone: D.late.length ? 'bad' : 'ok', go: feOpenTab('pos') }),
    T('Received, Not Invoiced', FE.zoho.pos ? M(rnb) : '…', { sub: rnb > 0.005 ? 'goods received in Zoho, bill not booked yet' : 'nothing received without a bill', tone: rnb > 0.005 ? 'warn' : '', go: feOpenTab('pos') }),
    T('Oldest Open PO', D.oldest ? `${ageDays(D.oldest)} days` : '–', { sub: D.oldest ? `${esc(D.oldest.vendor || '')} · ${hrDate(D.oldest.date)}` : '', tone: D.oldest && ageDays(D.oldest) > 30 ? 'warn' : '', go: feOpenTab('pos') }),
    T('Drafts Not Sent', FE.zoho.pos ? cnt(drafts.length) : '…', { sub: drafts.length ? `AED ${money(drafts.reduce((a, p) => a + p.total, 0))} in drafts` : 'no drafts', tone: drafts.length ? 'warn' : '', go: feOpenTab('pos') })
  ] });
  const pm = D.poMatch;
  groups.push({ t: 'Invoices & PO matching', note: 'Zoho bills dated in the range', tiles: [
    T('PO Match %', pm && pm.pct != null ? pc(pm.pct, 0) : '–', { sub: pm ? `AED ${money(pm.matchedValue)} of AED ${money(pm.value)} billed matched a purchase order${pm.stated ? ` · ${cnt(pm.stated)} bills linked in the team's tracker` : ''}` : 'needs Zoho bills and the PO history', tone: pm && pm.pct != null ? (pm.pct < 0.5 ? 'bad' : pm.pct < 0.8 ? 'warn' : 'ok') : '', go: () => feScroll('poMatchPanel')() }),
    T('Bills in Range', pm ? cnt(pm.bills) : '–', { sub: pm ? `AED ${money(pm.value)} incl. VAT` : '' }),
    T('Bills Without a PO', pm ? cnt(pm.bills - pm.matched) : '–', { sub: pm ? `AED ${money(pm.value - pm.matchedValue)} · bought without a matching order` : '', tone: pm && pm.bills - pm.matched ? 'warn' : '', go: () => feScroll('poMatchPanel')() })
  ] });
  const pay = D.pay, dpoR = Array.isArray(S.zoho && S.zoho.bills) ? FHEntries.daysPayable(feBillsK(), D.today, feKitchens()) : null, dpo = dpoR ? dpoR.days : null;
  const overdueSup = pay ? pay.rows.filter(r => r.overdue > 0).sort((a, b) => b.overdue - a.overdue) : [];
  groups.push({ t: 'Payables', note: 'open Zoho bills · today', tiles: [
    T('Open Payables', pay ? M(pay.open) : '…', { sub: pay ? `${cnt(pay.bills)} bills · ${cnt(pay.rows.length)} suppliers` : 'loading Zoho bills', go: pay ? feOpenPayables : null }),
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
    <div class="pob-legend muted small">${pf ? `▲▼ compare with the previous ${f.days} day${f.days === 1 ? '' : 's'} (${prevLbl}); green is better, red worse.` : 'Loading the previous period for comparison…'}${D.split ? ' MC | JD = Motor City | Jaddaf.' : ''} Click a figure for the detail behind it.</div>
    ${groups.map((g, gi) => (only && !only.includes(g.t) ? '' : `<section class="pob-group"><header class="pob-gh"><h3>${g.t}</h3><span>${g.note}</span></header><div class="pob-tiles">${g.tiles.map((t, ti) => tile(t, gi, ti)).join('')}</div></section>`)).join('')}
  </div>`;
  return { html, wire: el => $$('.pob-go', el).forEach(n => { const [gi, ti] = n.dataset.g.split('.').map(Number); const go = groups[gi].tiles[ti].go; n.onclick = () => go(); n.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; }) };
}

// ---------- Procurement group pages (restructure part 3, Dec 2026) ----------
// Each page shows its groups of the officer board (feProcBoard) above its
// own sections; the sections are the ones the old Procurement & Sales tabs
// held, drawn by the same renderers.
const PROC_BOARD = {
  procsales: ['Cost of goods'],
  procpos: ['Purchase orders', 'Invoices & PO matching'],
  payables: ['Payables'],
  inventory: ['Stock']
};
function renderProcPage(page, title, sub) {
  const ready = feEnsure(['proc']);
  feStatus(page, ['proc'], ready);
  const f = procFigures(null, { sel: false });
  f.kitchenList = feKitchens();
  const [from, to] = feRange();
  const prev = feProcPrev(from, to, S.f.location);
  const groups = page === 'procpos' ? [FE.posView === 'inv' ? 'Invoices & PO matching' : 'Purchase orders'] : PROC_BOARD[page];
  const board = feProcBoard(f, prev, groups);
  const el = $('#proc-dash-' + page);
  if (el) {
    const loc = S.f.location === 'All' ? 'All Branches' : esc(Array.isArray(S.f.location) ? S.f.location.join(', ') : S.f.location);
    el.innerHTML = `<div class="proc-head"><div class="proc-head-left"><h2 class="proc-title">${esc(title)} · ${loc}</h2><p class="proc-sub">${sub}</p></div></div>` + board.html;
    board.wire(el);
  }
  return f;
}
function fePoMatch(from, to) {
  const h = FE.zoho.pos && FE.zoho.pos.history;
  if (!S.zoho || !Array.isArray(S.zoho.bills) || !Array.isArray(h)) return null;
  const ks = feKitchens();
  const g = feGrpo();
  const key = [from, to, ks.join(','), FE.ver, S.zoho.lastSync, FE.zoho.pos.checkedAt, FE.grpo.cacheKey].join('|');
  if (FE.poMatchKey !== key) {
    // Only bills with cost-of-goods or packaging lines (the bills read into
    // purchases); equipment and service bills are not ordered by PO.
    const only = new Set(feRows('proc', 'purchases', { loc: 'All' }).filter(p => p.billId).map(p => String(p.billId)));
    FE.poMatchKey = key; FE.poMatchVal = FHEntries.poMatch(feBillsK(), h, from, to, ks, only.size ? only : null, g.links);
  }
  return FE.poMatchVal;
}
function feDrillInflation(infl) {
  const [a, b] = feRange();
  feModal('Price inflation, like for like', `${shortDay(a)} – ${shortDay(b)} vs the previous period of the same length · ${cnt(infl.items)} items bought in both · basket ${infl.pct > 0 ? '+' : ''}${pc(infl.pct, 1)} at the earlier quantities · AED ${feAmt(infl.cost)} on this period's quantities. Average price paid per period; a price ratio outside 0.5–2× is taken as a pack-size difference and left out.`, feTable([
    { label: 'Item', html: r => `<a href="#" class="fe-ilink" data-item="${esc(r.item)}">${esc(r.item)}</a>` },
    { label: 'Unit', val: r => r.unit || '' },
    { label: 'Earlier price', num: true, val: r => fePrice(r.prevPrice) },
    { label: 'Price now', num: true, val: r => fePrice(r.price) },
    { label: 'Change', num: true, html: r => `<span class="${r.change > 0.005 ? 'fe-bad' : r.change < -0.005 ? 'fe-ok' : ''}">${r.change > 0 ? '+' : ''}${pc(r.change, 1)}</span>` },
    { label: 'Qty now', num: true, val: r => feQty(r.qty) },
    { label: 'Cost of change', num: true, html: r => `<span class="${r.cost > 0.5 ? 'fe-bad' : r.cost < -0.5 ? 'fe-ok' : ''}">${r.cost > 0 ? '+' : ''}${feAmt(r.cost)}</span>` }
  ], infl.rows.slice(0, 500)));
  $('#kpiModal').classList.add('fe-wide');
  $$('#kpiModalBody .fe-ilink').forEach(x => { x.onclick = e => { e.preventDefault(); feDrillItem(x.dataset.item); }; });
}
// POs & Invoices has two views (user, 8 Dec 2026: "make a button for po and
// invoice separately"): Purchase Orders (its board group, the PO report and
// Open POs) or Supplier Invoices (its board group, PO Match by Supplier and
// the invoice report). FE.posView is kept while the page is open.
function renderProcPos() {
  if (FE.posView !== 'inv') FE.posView = 'po';
  const inv = FE.posView === 'inv';
  const mp = $('#poMatchPanel'), op = $('#posOpenPanel');
  if (mp) mp.hidden = !inv;
  if (op) op.hidden = inv;
  renderProcPage('procpos', 'Purchase Orders & Invoices', 'Open purchase orders are as of today, whatever the dates. Bills and PO matching follow the dates and the Branch filter.');
  const [from, to] = feRange();
  const pm = fePoMatch(from, to);
  const t = $('#poMatch');
  if (t) {
    if (!pm) t.innerHTML = `<tbody><tr><td class="fe-empty">${FE.zoho.pos && FE.zoho.pos.error ? esc(String(FE.zoho.pos.error)) : FE.zoho.pos && !FE.zoho.pos.history ? 'The PO history arrives with the next hourly Zoho PO sync.' : 'Loading Zoho bills and purchase orders…'}</td></tr></tbody>`;
    else {
      const rows = pm.bySupplier;
      t.innerHTML = `<thead><tr><th scope="col">Supplier</th><th scope="col" class="num">Bills</th><th scope="col" class="num">Billed (incl. VAT)</th><th scope="col" class="num">Matched to a PO</th><th scope="col" class="num">Match %</th><th scope="col" class="num">Without a PO</th></tr></thead><tbody>${
        rows.length ? rows.map((r, i) => `<tr class="fe-click" data-i="${i}" title="List this supplier's bills"><td>${esc(r.vendor)}</td><td class="num">${cnt(r.bills)}</td><td class="num">${feAmt(r.value)}</td><td class="num">${feAmt(r.matchedValue)}</td><td class="num ${r.pct != null && r.pct < 0.5 ? 'fe-bad' : ''}">${r.pct == null ? '–' : pc(r.pct, 0)}</td><td class="num">${feAmt(r.value - r.matchedValue)}</td></tr>`).join('')
          : '<tr><td colspan="6" class="fe-empty">No Zoho bills dated in the range.</td></tr>'
      }${rows.length ? `<tr class="fe-total"><td>Total</td><td class="num">${cnt(pm.bills)}</td><td class="num">${feAmt(pm.value)}</td><td class="num">${feAmt(pm.matchedValue)}</td><td class="num">${pm.pct == null ? '–' : pc(pm.pct, 0)}</td><td class="num">${feAmt(pm.value - pm.matchedValue)}</td></tr>` : ''}</tbody>`;
      $$('tr.fe-click', t).forEach(tr => { tr.onclick = () => { const r = rows[+tr.dataset.i]; const bills = pm.rows.filter(x => FHEntries.sameParty(x.vendor, r.vendor)); feModal(r.vendor, `${cnt(bills.length)} bills in ${shortDay(from)} – ${shortDay(to)}: matched by the PO the team's PO & invoice tracker names for the invoice, else the PO number in the bill's reference, else a PO from the same supplier up to ${FHEntries.PO_MATCH_DAYS} days earlier within ${pc(FHEntries.PO_MATCH_TOL, 0)} of the amount.`, feTable([
        { label: 'Date', val: x => hrDate(x.date) }, { label: 'Bill', val: x => x.number }, { label: 'Branch', val: x => x.branch }, { label: 'Total', num: true, val: x => feAmt(x.total) },
        { label: 'PO', val: x => x.po || '—' }, { label: 'PO date', val: x => (x.poDate ? hrDate(x.poDate) : '') }, { label: 'PO total', num: true, val: x => (x.poTotal == null ? '' : feAmt(x.poTotal)) }, { label: 'Matched by', val: x => (x.how === 'grpo' ? 'stated in the tracker' : x.how === 'reference' ? 'reference no.' : x.how === 'amount' ? 'supplier + amount' : '') }
      ], bills)); }; });
    }
  }
  const n = feRenderProcConsolidated() || {};
  if (!inv) feRenderPos();
  feRenderGrpo(inv);
  const bar = $('#procposView');
  if (bar) {
    const b = (v, label, count, note) => `<button type="button" class="fe-subtab${FE.posView === v ? ' on' : ''}" role="tab" aria-selected="${FE.posView === v}" data-v="${v}" title="${esc(note)}">${label} <span class="fe-tab-n">${count == null ? '–' : cnt(count)}</span></button>`;
    bar.innerHTML = b('po', 'Purchase Orders', n.pos, 'Open purchase orders in Zoho, as of today') + b('inv', 'Supplier Invoices', n.invs, 'Supplier bills dated in the selected dates');
    bar.onclick = e => { const x = e.target.closest('[data-v]'); if (!x || x.dataset.v === FE.posView) return; FE.posView = x.dataset.v; render(); };
  }
}
function renderPayablesPage() {
  renderProcPage('payables', 'Payables & Terms', 'Open Zoho bills as of today against each supplier\'s credit terms, and the approved price list. Only the Branch filter applies.');
  feRenderPayables();
}
function renderInventoryPage() {
  const f = renderProcPage('inventory', 'Inventory & COGS', 'Cost of goods per branch and category (opening + purchases − closing where counted), month-end stock, the count plan and sheets, saved counts and the Inventory Valuation.');
  const t = $('#invCogs');
  if (t) {
    const rows = (f.cg.detail || []).filter(r => r.category !== 'Cleaning & Disposables' && (r.bought || r.counted || r.basis === 'estimate')).sort((a, b) => a.location.localeCompare(b.location) || String(a.category).localeCompare(String(b.category)));
    const sumK = k => rows.reduce((a, r) => a + (+r[k] || 0), 0);
    const B = { stock: 'counts', purchases: 'purchases', mixed: 'counts + purchases', estimate: 'estimate at target' };
    t.innerHTML = `<thead><tr><th scope="col">Branch</th><th scope="col">Category</th><th scope="col" class="num">Opening</th><th scope="col" class="num">+ Purchases</th><th scope="col" class="num">− Closing</th><th scope="col" class="num">= Cost of goods</th><th scope="col">Basis</th></tr></thead><tbody>${
      rows.length ? rows.map(r => `<tr><td>${esc(r.location)}</td><td>${esc(r.category)}</td><td class="num">${r.counted ? feAmt(r.open) : '–'}</td><td class="num">${feAmt(r.bought)}</td><td class="num">${r.counted ? feAmt(r.close) : '–'}</td><td class="num"><b>${feAmt(r.used)}</b></td><td class="small muted">${esc(B[r.basis] || r.basis || '')}</td></tr>`).join('') + `<tr class="fe-total"><td>Total</td><td></td><td class="num">${feAmt(sumK('open'))}</td><td class="num">${feAmt(sumK('bought'))}</td><td class="num">${feAmt(sumK('close'))}</td><td class="num">${feAmt(sumK('used'))}</td><td></td></tr>`
        : '<tr><td colspan="7" class="fe-empty">No purchases or counts for these dates.</td></tr>'
    }</tbody>`;
  }
  const [from, to] = feRange();
  feSection('proc', 'stock', feRows('proc', 'stock', { from: FHEntries.addMonths(from.slice(0, 7), -1) + '-01', to }), [], {});
  feRenderInventory();
}

function renderProcSales() {
  const ready = feEnsure(['proc']);
  feStatus('procsales', ['proc'], ready);
  feChips('procsales');
  {
    const [a, b] = feRange();
    feTabs('proc', { purchases: feRows('proc', 'purchases', { from: a, to: b }).length, stock: feRows('proc', 'stock', { from: FHEntries.addMonths(a.slice(0, 7), -1) + '-01', to: b }).length , suppliers: feSupplierData().suppliers.length, pos: feOpenPos().length, payables: (fePayables() || { rows: [] }).rows.length, inventory: feInvCountTab() });
  }
  const sel = FE.sel.procsales;
  const f = procFigures();
  const fAll = Object.keys(sel).length ? procFigures(null, { sel: false }) : f;
  const cgAll = fAll.cg;
  f.kitchenList = feKitchens();
  const cg = f.cg, has = cg.purchases.length > 0 || cg.estimated > 0;
  const est = cg.estimated ? ' <small class="kv-note">est.</small>' : '';
  const allocNote = cg.allocated ? ' For part of a month, the range carries its share (by Net Sales) of that whole month\'s cost of goods, since deliveries do not arrive every day.' : '';
  const estNote = allocNote + (cg.estimated ? ` Includes ${money(cg.estimated)} estimated at the ${pc(f.target, 0)} target for branch-months with no food purchases entered.` : '');
  const basisNote = cg.basis === 'estimate' ? `an estimate of ${pc(f.target, 0)} of Net Sales (no food purchases entered)` : cg.basis === 'stock' ? 'opening stock + purchases − closing stock' : cg.basis === 'mixed' ? 'opening + purchases − closing for categories counted at both ends of a full month, purchases for the rest' : 'purchases basis: no category counted at both ends of a full month in the range';
  const top = f.suppliers[0];
  const pay = fePayables(), pcx = fePriceCheck();
  const plNote = FE.ref.prices && !FE.ref.prices.rows.length ? ' Upload the approved price list under Payables & Terms.' : '';

  // ---------- procurement exception detection ----------
  const pos = feOpenPos(), ks = feKitchens(), today = dkey(Date.now());
  const latePos = pos.filter(p => !p.draft && p.deliveryDate && p.deliveryDate < today && p.unbilled > 0);
  const draftPos = pos.filter(p => p.draft);
  const overDueBills = pay ? pay.rows.filter(r => r.overdue > 0) : [];
  const overLimitSup = pay && FE.ref.terms ? pay.overLimit : [];
  const priceVarianceLines = pcx ? pcx.aboveLines : [];
  const offListLines = pcx ? pcx.offLines : [];
  const priceRises = f.rises || [];

  // ---------- page header, officer KPI board, exceptions ----------
  const [from, to] = feRange();
  const locLabel = S.f.location === 'All' ? 'All Branches' : esc(S.f.location);
  const monLabel = `${shortDay(from)} – ${shortDay(to)}`;
  const prev = feProcPrev(from, to, S.f.location, sel);
  const board = feProcBoard(f, prev, PROC_BOARD.procsales);

  const exceptionAlerts = [];
  if (latePos.length > 0) exceptionAlerts.push({ type: 'bad', title: `${latePos.length} purchase order${latePos.length === 1 ? '' : 's'} past expected delivery`, sub: `AED ${feAmt(latePos.reduce((a, p) => a + p.unbilled, 0))} not yet invoiced · ${latePos.map(p => esc(p.vendor)).slice(0, 3).join(', ')}${latePos.length > 3 ? '…' : ''}`, action: 'Review open POs', handler: feOpenTab('pos') });
  if (overDueBills.length > 0) exceptionAlerts.push({ type: 'bad', title: `${overDueBills.length} supplier${overDueBills.length === 1 ? '' : 's'} with overdue bills`, sub: `AED ${feAmt(overDueBills.reduce((a, r) => a + r.overdue, 0))} past due date · ${overDueBills.map(r => esc(r.name)).slice(0, 3).join(', ')}${overDueBills.length > 3 ? '…' : ''}`, action: 'View payables', handler: feOpenPayables });
  if (overLimitSup.length > 0) exceptionAlerts.push({ type: 'warn', title: `${overLimitSup.length} supplier${overLimitSup.length === 1 ? '' : 's'} over credit limit`, sub: overLimitSup.map(r => `${esc(r.name)} ${pc(r.creditUsed, 0)}`).slice(0, 3).join(', ') + (overLimitSup.length > 3 ? '…' : ''), action: 'Review terms', handler: feOpenPayables });
  if (priceVarianceLines.length > 0) exceptionAlerts.push({ type: 'warn', title: `${priceVarianceLines.length} bill line${priceVarianceLines.length === 1 ? '' : 's'} paid above approved price`, sub: `AED ${feAmt(pcx.above)} extra vs approved list · ${priceVarianceLines.map(l => esc(l.p.item)).slice(0, 3).join(', ')}${priceVarianceLines.length > 3 ? '…' : ''}`, action: 'Review price variance', handler: () => feDrillPriceCheck('above') });
  if (priceRises.length > 0) exceptionAlerts.push({ type: 'warn', title: `${priceRises.length} item${priceRises.length === 1 ? '' : 's'} with a price increase`, sub: `Latest unit cost over +${Math.round(FHEntries.PRICE_RISE * 100)}% vs start of range`, action: 'View price changes', handler: () => feDrillPrices(f) });
  if (offListLines.length > 0) exceptionAlerts.push({ type: 'warn', title: `${offListLines.length} line${offListLines.length === 1 ? '' : 's'} bought off the recommended supplier`, sub: `AED ${feAmt(pcx.offList)} spent outside the recommended supplier`, action: 'Review off-list buys', handler: () => feDrillPriceCheck('off') });

  let html = `
    <div class="proc-head">
      <div class="proc-head-left">
        <h2 class="proc-title">Purchasing · ${locLabel}</h2>
        <p class="proc-sub">Cost of goods, spend, suppliers and prices for <b>${monLabel}</b>. Purchase orders, payables and stock have their own pages; the list below links to them.</p>
      </div>
      <div class="proc-head-act">
        <button type="button" class="btn-yellow" id="fe-proc-refresh" title="Reload the page with the latest Zoho data">↻ Refresh</button>
        <label class="btn-yellow fe-inv-up" title="Upload purchases (Excel/CSV)">⤒ Upload Purchases<input type="file" id="fe-proc-purch-file" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow" title="Upload the approved price list">⤒ Price List<input type="file" id="fe-proc-pricelist-file" accept=".xlsx,.xls" hidden></label>
      </div>
    </div>`;
  html += board.html;
  html += exceptionAlerts.length
    ? `<div class="proc-exceptions"><div class="eg-title">Needs your attention</div>${exceptionAlerts.map(ex => `<div class="proc-exception proc-click" role="button" tabindex="0"><div class="ex-icon ${ex.type}">${ex.type === 'bad' ? '⚠' : '⚡'}</div><div class="ex-body"><div class="ex-title">${ex.title}</div><div class="ex-sub">${ex.sub}</div><div class="ex-action">${ex.action} →</div></div></div>`).join('')}</div>`
    : `<div class="proc-empty"><div class="fe-icon">✓</div><h3>No exceptions</h3><p>POs on schedule, bills current, no supplier over its credit limit and no price variances.</p></div>`;

  // The page's own sections (charts, price changes, kitchens, items bought
  // and the tabs incl. Inventory) stay in place below; only #proc-dash is redrawn.
  const dash = $('#proc-dash');
  if (dash) {
    dash.innerHTML = html;
    board.wire(dash);
    $$('.proc-exception.proc-click', dash).forEach((el, i) => { const h = exceptionAlerts[i].handler; el.onclick = () => h(); el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); h(); } }; });
  }

  // Wire up file uploads
  $('#fe-proc-purch-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadPurchases(f); };
  $('#fe-proc-pricelist-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('prices', f); };
  $('#fe-proc-refresh').onclick = () => { location.reload(); };


  // ---------- charts ----------
  const pDay = {}, sDay = {};
  cgAll.purchases.forEach(p => { pDay[p.date] = (pDay[p.date] || 0) + cgAll.lineTotal(p); });
  feOrders().forEach(o => { if (!o.cancelled) { const d = dkey(o.receivedAt); sDay[d] = (sDay[d] || 0) + o.netSales; } });
  const days = [];
  for (let d = from; d <= to && d <= feToday() && days.length < 400; d = addDays(d, 1)) days.push(d);
  if (!cgAll.purchases.length || !days.length) mk('c-fe-pvs', { __empty: true, __emptyText: `No purchases entered for ${shortDay(from)} – ${shortDay(to)}. Use Entries → Purchases: + Add or Upload / paste.${cgAll.estimated ? ` Food cost is estimated at ${pc(f.target, 0)} of sales meanwhile.` : ''}` });
  else mk('c-fe-pvs', {
    type: 'bar',
    data: { labels: days.map(shortDay), datasets: [
      { type: 'bar', label: 'Purchases', data: days.map(d => pDay[d] || 0), backgroundColor: Y, order: 2, datalabels: { display: false } },
      { type: 'line', label: 'Net Sales', data: days.map(d => sDay[d] || 0), borderColor: BLUE, backgroundColor: BLUE, borderWidth: 2, pointRadius: days.length > 40 ? 0 : 2, order: 1, datalabels: { display: false } }
    ] },
    options: baseOpts({
      plugins: { legend: { display: true, position: 'top', align: 'start', labels: { boxWidth: 8, boxHeight: 8, font: { size: 12 } } }, tooltip: Object.assign({}, pbiTooltip, { callbacks: { label: c => `${c.dataset.label}: ${feAmt(c.raw)}`, footer: () => 'Click to show this day only' } }) },
      interaction: { mode: 'index', intersect: false },
      scales: { x: { ...gridless, ticks: { font: { size: 12 }, maxRotation: 0, autoSkip: true } }, y: { beginAtZero: true, ticks: { callback: money, maxTicksLimit: 5 }, grid: { color: '#eee' } } }
    })
  });
  feClickChart('c-fe-pvs', days, 'procsales', 'day');
  const cats = Object.entries(cgAll.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k, v }));
  if (cats.length) donut('c-fe-pcat', cats, { legend: 'right' }); else mk('c-fe-pcat', { __empty: true, __emptyText: 'No purchases entered for this range.' });
  feClickChart('c-fe-pcat', cats.map(c => c.k), 'procsales', 'category');
  feRenderOtherFood(cgAll);
  const sup = fAll.suppliers.slice(0, 10);
  if (sup.length) hbar('c-fe-supp', sup, { name: 'Purchases' }); else mk('c-fe-supp', { __empty: true, __emptyText: 'No purchases entered for this range.' });
  feClickChart('c-fe-supp', sup.map(s => s.k), 'procsales', 'supplier');

  // Price changes table (in-panel already rendered above)
  const pt = $('#fe-prices');
  if (pt) {
    const list = fAll.prices.filter(p => Math.abs(p.change) >= 0.005).slice(0, 60);
    pt.innerHTML = `<thead><tr><th scope="col">Item</th><th scope="col">Supplier</th><th scope="col" class="num">Before</th><th scope="col" class="num">Latest</th><th scope="col" class="num">Change</th></tr></thead><tbody>${
      list.length ? list.map(p => `<tr class="proc-click${sel.item === p.item ? ' fe-on' : ''}" data-k="${esc(p.item)}" title="Open ${esc(p.item)}: every supplier, quantity and price"><td>${esc(p.item)} <span class="muted small">/${esc(p.unit)}</span></td><td>${esc(p.supplier)}</td><td class="num" title="${esc(p.prevDate)}">${feAmt(p.prevCost)}</td><td class="num" title="${esc(p.lastDate)}">${feAmt(p.lastCost)}</td><td class="num ${p.change > 1 ? 'fe-warn' : p.change > FHEntries.PRICE_RISE ? 'fe-bad' : p.change < 0 ? 'fe-ok' : ''}">${(p.change > 0 ? '+' : '') + pc(p.change, 1)}%</td></tr>`).join('')
        : '<tr><td colspan="5" class="fe-empty">No price changes: needs the same item bought at least twice.</td></tr>'
    }</tbody>`;
    $$('tr.proc-click', pt).forEach(tr => { tr.onclick = () => feDrillItem(tr.dataset.k); });
  }

  kitchenCompareTable('kc-procsales', 'procsales');
  feRenderItems();

  // ---------- tabs section ----------
  const pRows = cgAll.purchases.filter(p => (!sel.day || p.date === sel.day) && (!sel.category || p.category === sel.category) && (!sel.supplier || feSameSup(p.supplier, sel.supplier)) && (!sel.item || p.item === sel.item));
  feSection('proc', 'purchases', pRows, [{ label: 'Line total', val: p => feAmt(cgAll.lineTotal(p)), sum: p => cgAll.lineTotal(p) }], { onRow: p => feSelect('procsales', 'supplier', p.supplier), rowTitle: 'Click a row to show only its supplier, or an item name for its full detail', cells: { item: r => `<td><a href="#" class="fe-ilink" data-item="${esc(r.item)}" title="Open ${esc(r.item)}: every supplier, quantity and price">${esc(r.item)}</a></td>` } });
  feRenderSuppliers();
}// ---------- suppliers by location (Procurement & Sales tab) ----------
// Every supplier's purchases in the dates, split by kitchen (Branch filter
// applies), from FHEntries.supplierMatrix over the merged Zoho + typed lines.
FE.supOpen = null;
let feSupCache = { key: '', data: null };
function feSupplierData() {
  const [a, b] = feRange(), ks = feKitchens();
  const key = [FE.ver, a, b, ks.join(','), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length].join('|');
  if (feSupCache.key === key) return feSupCache.data;
  const rows = feRows('proc', 'purchases', { from: a, to: b }).filter(p => ks.includes(p.location));
  const data = Object.assign(FHEntries.supplierMatrix(rows, ks), { rows, from: a, to: b });
  feSupCache = { key, data };
  return data;
}
// Open POs per supplier key and kitchen (once Zoho POs are connected).
function feOpenPos() {
  const d = FE.zoho.pos;
  if (!d || d.error || !Array.isArray(d.pos)) return [];
  const ks = feKitchens();
  return d.pos.filter(p => ks.includes(p.branch)).map(p => Object.assign({}, p, { unbilled: FHEntries.poUnbilled(p), undelivered: FHEntries.poUndelivered(p), recvNotBilled: FHEntries.poReceivedNotBilled(p), draft: FHEntries.poIsDraft(p) }));
}
function feRenderSuppliers() {
  const el = $('#fe-sec-proc-suppliers');
  if (!el) return;
  feLoadPos();
  const m = feSupplierData(), ks = m.kitchens;
  const pos = feOpenPos(), poBy = {};
  pos.filter(p => !p.draft).forEach(p => { const k = FHEntries.supplierKey(p.vendor) + '|' + p.branch; poBy[k] = (poBy[k] || 0) + p.unbilled; });
  const hasPo = pos.length > 0;
  if (!m.suppliers.length) {
    el.innerHTML = `<div class="fe-empty-box"><p><b>No purchases ${S.f.location === 'All' ? '' : 'for ' + esc(S.f.location) + ' '}in these dates.</b> Pick a wider date range, set Branch to All, or add purchases in the Purchases tab. Zoho bills appear here once their lines are read.</p></div>`;
    return;
  }
  const kc = (s, k) => {
    const c = s.cells[k];
    if (!c.spend) return `<td class="num muted">–</td>`;
    const po = poBy[s.key + '|' + k];
    return `<td class="num fe-click-cell" data-cell="${esc(s.key)}" data-k="${esc(k)}" title="Click for the bill lines"><b>${feAmt(c.spend)}</b><div class="small muted">${pc(c.spend / (m.byKitchen[k] || 1), 0)} · ${cnt(c.bills)} bill${c.bills === 1 ? '' : 's'}${po ? ` · <span class="fe-po-n">PO ${feAmt(po)}</span>` : ''}</div></td>`;
  };
  const rowsHtml = m.suppliers.map(s => {
    const open = FE.supOpen === s.key;
    return `<tr class="fe-click fe-sup-row${open ? ' on' : ''}" data-sup="${esc(s.key)}"><td><span class="fe-sup-tw">${open ? '▾' : '▸'}</span> <b>${esc(s.name)}</b>${s.names.length > 1 ? ` <span class="muted small" title="${esc(s.names.join(' · '))}">(${s.names.length} spellings)</span>` : ''}</td>${ks.map(k => kc(s, k)).join('')}${ks.length > 1 ? `<td class="num"><b>${feAmt(s.total)}</b></td>` : ''}<td class="num">${pc(s.share, 1)}</td><td class="num">${cnt(s.itemCount)}</td><td>${hrDate(s.last)}</td></tr>${open ? `<tr class="fe-sup-items"><td colspan="${ks.length + (ks.length > 1 ? 5 : 4)}">${feSupplierItems(s, ks)}</td></tr>` : ''}`;
  }).join('');
  const tot = `<tr class="fe-total"><td>Total · ${cnt(m.suppliers.length)} supplier${m.suppliers.length === 1 ? '' : 's'}</td>${ks.map(k => `<td class="num">${feAmt(m.byKitchen[k])}<div class="small muted">${m.total ? pc(m.byKitchen[k] / m.total, 0) : ''}</div></td>`).join('')}${ks.length > 1 ? `<td class="num">${feAmt(m.total)}</td>` : ''}<td class="num">100%</td><td></td><td></td></tr>`;
  el.innerHTML = `<div class="fe-sec-head"><p class="muted small">Every supplier's purchases ${hrDate(m.from)} – ${hrDate(m.to)} by kitchen, ex-VAT (Zoho bills and typed purchases). Under each figure: its share of that kitchen's purchases and the bills.${hasPo ? ' <span class="fe-po-n">PO</span> = open purchase orders in Zoho.' : ''} <b>Click a supplier</b> for its items by kitchen, or a figure for its bill lines.</p><button type="button" class="fe-btn ghost" id="feSupCsv">⤓ CSV</button></div>
    <div class="tbl-wrap"><table class="fe-table fe-sup" id="feSupT"><thead><tr><th scope="col">Supplier</th>${ks.map(k => `<th scope="col" class="num">${esc(k)}</th>`).join('')}${ks.length > 1 ? '<th scope="col" class="num">Total</th>' : ''}<th scope="col" class="num">% of purchases</th><th scope="col" class="num">Items</th><th scope="col">Last purchase</th></tr></thead><tbody>${rowsHtml}${tot}</tbody></table></div>`;
  $('#feSupCsv').onclick = () => feSuppliersCsv(m);
  $('#feSupT').addEventListener('click', e => {
    const it = e.target.closest('[data-item]');
    if (it) { e.stopPropagation(); feDrillItem(it.dataset.item); return; }
    const gen = e.target.closest('[data-generic]');
    if (gen) { e.stopPropagation(); const s = m.suppliers.find(x => x.key === gen.dataset.generic); feLinesModal(`${s ? s.name : ''} · bill lines with no item name`, 'Zoho bills that give a total without listing items; counted in purchases under the supplier\'s usual food group', m.rows.filter(p => FHEntries.supplierKey(p.supplier) === gen.dataset.generic && FHEntries.isGenericLine(p))); return; }
    const only = e.target.closest('[data-only]');
    if (only) { e.stopPropagation(); const s = m.suppliers.find(x => x.key === only.dataset.only); FE.tab.proc = 'purchases'; feSelect('procsales', 'supplier', s.name); return; }
    const cell = e.target.closest('[data-cell]');
    if (cell) { feSupplierCell(m, cell.dataset.cell, cell.dataset.k); return; }
    const row = e.target.closest('[data-sup]');
    if (row) { FE.supOpen = FE.supOpen === row.dataset.sup ? null : row.dataset.sup; feRenderSuppliers(); }
  });
}
// One supplier's items, a column group per kitchen.
function feSupplierItems(s, ks) {
  const head = `<tr><th scope="col">Item</th><th scope="col">Unit</th>${ks.map(k => `<th scope="col" class="num">${esc(k)} qty</th><th scope="col" class="num">Avg price</th><th scope="col" class="num">Latest</th>`).join('')}<th scope="col" class="num">Spend</th></tr>`;
  const body = s.items.map(it => `<tr><td>${it.generic ? `<button type="button" class="fe-link muted" data-generic="${esc(s.key)}" title="Zoho bills that give a total without listing items. Click for each line, its bill and the food group it was counted under.">${esc(it.name)}</button>` : `<button type="button" class="fe-link" data-item="${esc(it.name)}" title="Every supplier and price for this item">${esc(it.name)}</button>`}</td><td class="small">${esc(it.unit)}</td>${ks.map(k => { const c = it.cells[k]; return c ? `<td class="num">${it.generic ? '' : esc(String(c.qty))}</td><td class="num">${it.generic ? '' : fePrice(c.avg)}</td><td class="num" title="${esc(hrDate(c.latestDate))}">${it.generic ? '' : fePrice(c.latest)}</td>` : '<td class="num muted">–</td><td></td><td></td>'; }).join('')}<td class="num">${feAmt(it.total)}</td></tr>`).join('');
  return `<div class="fe-sup-box"><div class="fe-sup-bar"><span class="small muted">${cnt(s.itemCount)} items from ${esc(s.name)}; prices ex-VAT per unit.</span><button type="button" class="fe-btn ghost hx-mini" data-only="${esc(s.key)}">Show only this supplier</button></div><div class="tbl-wrap"><table class="fe-table">${head}${body}</table></div></div>`;
}
// The bill lines behind one supplier × kitchen figure.
function feSupplierCell(m, key, k) {
  const s = m.suppliers.find(x => x.key === key);
  if (!s) return;
  const rows = m.rows.filter(p => p.location === k && FHEntries.supplierKey(p.supplier) === key).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const tot = rows.reduce((a, p) => a + (p.qty || 0) * (p.unitCost || 0), 0);
  feModal(`${s.name} · ${k}`, `${rows.length} lines · ${hrDate(m.from)} – ${hrDate(m.to)} · AED ${feAmt(tot)}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Invoice</th><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Unit price</th><th scope="col" class="num">Total</th><th scope="col"></th></tr></thead><tbody>${
    rows.map(p => `<tr><td>${hrDate(p.date)}</td><td>${esc(p.invoiceNo || '')}</td><td>${esc(p.item)}</td><td class="num">${esc(String(p.qty))}</td><td>${esc(p.unit || '')}</td><td class="num">${fePrice(p.unitCost)}</td><td class="num">${feAmt((p.qty || 0) * (p.unitCost || 0))}</td><td>${p.source === 'zoho' ? '<span class="fe-ro fe-ro-z">Zoho</span>' : p.source === 'grpo' ? '<span class="fe-ro fe-ro-z" title="From the team\u2019s PO &amp; invoice tracker">GRPO</span>' : '<span class="fe-ro">Typed</span>'}</td></tr>`).join('')
  }<tr class="fe-total"><td colspan="6">Total</td><td class="num">${feAmt(tot)}</td><td></td></tr></tbody></table></div>`);
  $('#kpiModal').classList.add('fe-wide');
}
function feSuppliersCsv(m) {
  const q = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['Supplier', 'Kitchen', 'Item', 'Unit', 'Qty', 'Avg price ex-VAT', 'Latest price ex-VAT', 'Latest price date', 'Spend ex-VAT', 'Supplier spend at kitchen', 'Bills at kitchen', 'Last purchase at kitchen'];
  const rows = [];
  m.suppliers.forEach(s => m.kitchens.forEach(k => {
    const c = s.cells[k];
    if (!c.spend) return;
    s.items.forEach(it => { const ic = it.cells[k]; if (ic) rows.push([s.name, k, it.name, it.unit, it.generic ? '' : ic.qty, it.generic ? '' : ic.avg, it.generic ? '' : ic.latest, ic.latestDate, ic.spend, c.spend, c.bills, c.last]); });
  }));
  const csv = [head].concat(rows).map(r => r.map(v => q(v == null ? '' : v)).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `FoodHive-Suppliers-by-Location-${m.from}-to-${m.to}.csv`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// ---------- open purchase orders (Zoho, read-only) ----------
const FE_PO_SCOPES = 'ZohoBooks.bills.READ,ZohoBooks.invoices.READ,ZohoBooks.reports.READ,ZohoBooks.banking.READ,ZohoBooks.purchaseorders.READ';
FE.poOpen = null;
function feRenderPos() {
  const el = $('#fe-sec-proc-pos');
  if (!el) return;
  feLoadPos();
  const d = FE.zoho.pos;
  if (!d) { el.innerHTML = '<p class="muted small">Loading open purchase orders…</p>'; return; }
  if (d.error === 'not-authorised' || !d.checkedAt) {
    el.innerHTML = `<div class="fe-empty-box"><p><b>${d.error === 'not-authorised' ? 'Zoho Books has not allowed the dashboard to read purchase orders yet.' : 'Open purchase orders appear after the next Zoho sync.'}</b></p>${d.error === 'not-authorised' ? `<p class="small">The dashboard's Zoho connection was set up for bills, invoices, reports and bank accounts only. To add purchase orders (read-only):</p>
      <ol class="small"><li>Open <b>api-console.zoho.com</b> → your Self Client → <b>Generate Code</b>.</li>
      <li>Scope: <code>${FE_PO_SCOPES}</code>, time 10 minutes, then <b>Create</b> and copy the code.</li>
      <li>Exchange it for a refresh token (POST to <code>accounts.zoho.com/oauth/v2/token</code> with grant_type=authorization_code, your client id and secret, and the code).</li>
      <li>Put the new refresh token in Vercel → Project → Settings → Environment Variables as <b>ZOHO_REFRESH_TOKEN</b> and redeploy. POs appear after the next Zoho sync (within an hour).</li></ol>
      <p class="muted small">Last tried ${new Date(d.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}.</p>` : ''}</div>`;
    return;
  }
  const all = feOpenPos(), ks = feKitchens(), today = dkey(Date.now());
  const pos = all.filter(p => !p.draft), drafts = all.filter(p => p.draft);
  const late = p => !p.draft && p.deliveryDate && p.deliveryDate < today && p.undelivered > 0;
  const amt = L => L.reduce((a, p) => a + p.unbilled, 0);
  const byK = Object.fromEntries(ks.map(k => [k, pos.filter(p => p.branch === k)]));
  const oldest = pos.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  const lateN = pos.filter(late);
  const tile = (label, val, sub) => `<div class="fe-po-tile"><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const head = `<div class="fe-po-tiles">${ks.map(k => tile(`Open POs · ${esc(k)}`, `${cnt(byK[k].length)} · AED ${feAmt(amt(byK[k]))}`, 'not yet invoiced')).join('')}${tile('Oldest open PO', oldest ? hrDate(oldest.date) : '–', oldest ? `${esc(oldest.vendor)} · ${esc(oldest.number)}` : '')}${tile('Past expected delivery', cnt(lateN.length), lateN.length ? 'AED ' + feAmt(lateN.reduce((a, p) => a + p.undelivered, 0)) + ' not received or billed' : '')}${tile('Draft POs', cnt(drafts.length), drafts.length ? 'AED ' + feAmt(drafts.reduce((a, p) => a + p.total, 0)) + ' · not sent' : '')}</div>`;
  const st = p => `${esc(p.draft ? 'Draft · not sent' : p.status.replace(/_/g, ' '))}${p.received ? ` <span class="muted small">· ${esc(p.received.replace(/_/g, ' '))}</span>` : ''}`;
  const rowsOf = list => list.map(p => `<tr class="fe-click" data-po="${esc(p.id)}"><td><b>${esc(p.vendor)}</b></td><td>${esc(p.number)}</td><td>${hrDate(p.date)}</td><td class="${late(p) ? 'fe-bad' : ''}">${p.deliveryDate ? hrDate(p.deliveryDate) : '–'}${late(p) ? ' · late' : ''}</td><td>${st(p)}</td><td class="num">${feAmt(p.total)}</td><td class="num">${p.draft ? '–' : feAmt(p.unbilled)}</td></tr>${FE.poOpen === p.id ? `<tr class="fe-sup-items"><td colspan="7">${p.lines ? `<table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Total</th><th scope="col" class="num">Received</th><th scope="col" class="num">Invoiced</th></tr></thead><tbody>${p.lines.map(l => `<tr><td>${esc(l.item)}</td><td class="num">${esc(String(l.qty))}</td><td>${esc(l.unit)}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td><td class="num">${l.received == null ? '' : esc(String(l.received))}</td><td class="num">${l.billed == null ? '' : esc(String(l.billed))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Lines are read on the next Zoho sync.</p>'}</td></tr>` : ''}`).join('');
  const thead = '<thead><tr><th scope="col">Supplier</th><th scope="col">PO</th><th scope="col">Date</th><th scope="col">Expected</th><th scope="col">Status</th><th scope="col" class="num">PO value</th><th scope="col" class="num">Not yet invoiced</th></tr></thead>';
  const sort = L => L.slice().sort((a, b) => a.vendor.localeCompare(b.vendor) || String(a.date).localeCompare(String(b.date)));
  const table = ks.map(k => {
    const list = sort(byK[k]);
    if (!list.length) return `<div class="hr-h">${esc(k)}</div><p class="muted small">No open purchase orders.</p>`;
    return `<div class="hr-h">${esc(k)} · ${cnt(list.length)} open · AED ${feAmt(list.reduce((a, p) => a + p.total, 0))} ordered · AED ${feAmt(amt(list))} not yet invoiced</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(list)}</tbody></table></div>`;
  }).join('') + (drafts.length ? `<div class="hr-h">Draft POs · ${cnt(drafts.length)} · not sent to the supplier, not counted above</div><div class="tbl-wrap"><table class="fe-table fe-pos">${thead}<tbody>${rowsOf(sort(drafts))}</tbody></table></div>` : '');
  el.innerHTML = `<p class="muted small">Every purchase order still open in Zoho Books (not billed, closed or cancelled), whatever the date filter; the Branch filter applies. Read-only, refreshed hourly (last ${new Date(d.checkedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}).${d.error ? ` <span class="fe-bad">Last read failed: ${esc(d.error)}</span>` : ''}</p><p class="muted small"><b>Purchase orders are commitments; invoices (Zoho bills) are what count as purchases.</b> POs never add to Total Purchases, food cost or payables. "Not yet invoiced" leaves out the part of a PO already billed, so nothing is counted twice.</p>${head}${all.length || ks.length ? table : ''}`;
  $$('[data-po]', el).forEach(tr => { tr.onclick = () => { FE.poOpen = FE.poOpen === tr.dataset.po ? null : tr.dataset.po; feRenderPos(); }; });
}

// ---------- items bought: one item across suppliers, all time ----------
// Rules in FHEntries.itemCatalog: strict name matching, units never mixed,
// price changes per supplier and unit. "All time" needs every month from the
// first Zoho bill, loaded only on this page and never read twice.
function feAllProcMonths() {
  const st = FE.zoho.state || {};
  const known = [st.firstMonth].concat(Object.keys(st.monthStamps || {}), Object.keys((FE.index && FE.index.proc && FE.index.proc.months) || {}));
  const first = known.filter(m => FHEntries.isMonth(m) && m <= feMonthNow()).sort()[0] || feMonthNow();
  return FHEntries.monthsBetween(first, feMonthNow());
}
// ---------- supplier terms, payables and the approved price list ----------
// Two sheets from the procurement team, uploaded here (FHEntries
// parseSupplierTerms / parsePriceList): supplier terms and credit limits set
// against Zoho's open bills (Payables & Terms tab, "Payables · today"
// tiles), and the approved price list set against what was paid (Items
// Bought, item detail, "Price list" tiles). Loaded once; feRefresh drops a
// copy when its save time (settings refsAt) moves.
FE.ref = { terms: null, prices: null, items: null };
const feRefReq = {};
function feLoadRef(kind) {
  if (FE.ref[kind] || feRefReq[kind]) return;
  feRefReq[kind] = pinFetch(`/api/entries?ref=${kind}`, { cache: 'no-store' }).then(r => r.json())
    .then(j => { FE.ref[kind] = j && Array.isArray(j.rows) ? j : { rows: [], savedAt: 0 }; })
    .catch(e => { FE.ref[kind] = { rows: [], savedAt: 0, error: e.message }; })
    .finally(() => { feRefReq[kind] = null; FE.priceIx = null; FE.ver++; if (PROC_PAGES.includes(S.page)) render(); });
}
// Open Zoho bills per supplier (Branch filter applies), or null until Zoho loads.
function fePayables(locs) {
  feLoadRef('terms');
  if (!S.zoho || !Array.isArray(S.zoho.bills)) return null;
  return FHEntries.payables(feBillsK(), FE.ref.terms, feToday(), locs || feKitchens());
}
function fePriceIx() {
  feLoadRef('prices');
  const pl = FE.ref.prices;
  if (!pl || !pl.rows.length) return null;
  if (!FE.priceIx) FE.priceIx = FHEntries.priceIndex(pl);
  return FE.priceIx;
}
// Purchases in the dates against the approved list (null without a list).
let fePcKey = '', fePc = null;
// sel: a Purchasing selection (day, category, supplier, item), so the
// price-list tiles narrow with the tiles around them.
function fePriceCheck(locs, sel) {
  const ix = fePriceIx();
  if (!ix) return null;
  let [a, b] = feRange();
  const ks = locs || feKitchens(), s = sel || {};
  if (s.day) a = b = s.day;
  const key = [FE.ver, a, b, ks.join(','), JSON.stringify(s), Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length].join('|');
  if (!locs && key === fePcKey) return fePc;
  const rows = feRows('proc', 'purchases', { from: a, to: b }).filter(p => ks.includes(p.location) &&
    (!s.category || p.category === s.category) && (!s.supplier || feSameSup(p.supplier, s.supplier)) && (!s.item || p.item === s.item));
  const out = FHEntries.priceCheck(rows, ix);
  if (!locs) { fePcKey = key; fePc = out; }
  return out;
}
const feTermsText = t => (t ? [t.terms || (t.creditDays ? t.creditDays + ' days' : ''), t.pdc ? 'PDC' : ''].filter(Boolean).join(' · ') : '');
function feOpenPayables() { feOpenTab('payables')(); }
function feRenderPayables() {
  const el = $('#fe-sec-proc-payables');
  if (!el) return;
  const pay = fePayables(), terms = FE.ref.terms, prices = FE.ref.prices;
  const saved = d => (d && d.savedAt ? `${esc(d.fileName || 'sheet')}, saved ${hrDate(dkey(d.savedAt))}` : 'none uploaded');
  const head = `<div class="fe-sec-head"><p class="muted small">Open Zoho bills per supplier as of today (drafts and void left out; Branch filter applies), with each supplier's terms and credit limit from the procurement team's terms sheet. <b>Overdue</b> = past Zoho's due date. <b>Credit used</b> = open balance ÷ credit limit (amber from 80%, red over 100%). Click a supplier for its open bills.<br>Terms sheet: ${saved(terms)}${terms && terms.rows ? ` (${cnt(terms.rows.length)} suppliers)` : ''}. Approved price list: ${saved(prices)}${prices && prices.rows ? ` (${cnt(prices.rows.length)} items, ${cnt(prices.rows.filter(r => r.lowest > 0).length)} with a price)` : ''}.</p>
    <span class="fe-tools"><label class="fe-btn ghost" title="The Supplier Payment Tracker .xlsx: its Supplier Terms Master sheet">⤒ Terms sheet<input type="file" accept=".xlsx,.xls" hidden data-ref="terms"></label><label class="fe-btn ghost" title="The Master Price List .xlsx: its Price List sheet">⤒ Price list<input type="file" accept=".xlsx,.xls" hidden data-ref="prices"></label></span></div><p class="small" id="fe-ref-msg"></p>`;
  if (!pay) { el.innerHTML = head + '<p class="muted">Loading Zoho bills…</p>'; feWireRefUpload(el); return; }
  const used = r => (r.creditUsed == null ? '<span class="muted">–</span>' : `<span class="${r.creditUsed > 1 ? 'fe-bad' : r.creditUsed >= 0.8 ? 'fe-warn' : ''}">${pc(r.creditUsed, 0)}</span>`);
  const body = pay.rows.map((r, i) => `<tr class="fe-click" data-i="${i}" title="Open bills from ${esc(r.name)}"><td><b>${esc(r.name)}</b>${r.term && r.term.supplier !== r.name ? `<div class="small muted">Terms sheet: ${esc(r.term.supplier)}</div>` : ''}</td><td>${r.term ? esc(feTermsText(r.term)) : '<span class="muted">not on the sheet</span>'}</td><td class="num">${r.term && r.term.creditLimit ? feAmt(r.term.creditLimit) : '–'}</td><td class="num"><b>${feAmt(r.open)}</b><div class="small muted">${cnt(r.bills.length)} bill${r.bills.length === 1 ? '' : 's'}</div></td><td class="num${r.overdue ? ' fe-bad' : ''}">${r.overdue ? feAmt(r.overdue) : '–'}</td><td class="num">${r.dueSoon ? feAmt(r.dueSoon) : '–'}</td><td class="num">${used(r)}</td><td>${r.oldestDue ? hrDate(r.oldestDue) : ''}</td><td class="num">${r.term && r.term.security ? feAmt(r.term.security) : ''}</td></tr>`).join('');
  const tot = `<tr class="fe-total"><td>Total · ${cnt(pay.rows.length)} supplier${pay.rows.length === 1 ? '' : 's'}</td><td></td><td></td><td class="num">${feAmt(pay.open)}</td><td class="num">${feAmt(pay.overdue)}</td><td class="num">${feAmt(pay.dueSoon)}</td><td></td><td></td><td></td></tr>`;
  const unused = pay.unused.length ? `<p class="muted small">On the terms sheet with nothing open: ${pay.unused.map(t => `${esc(t.supplier)}${t.creditLimit ? ` (limit ${feAmt(t.creditLimit)})` : ''}`).join(' · ')}.</p>` : '';
  el.innerHTML = head + `<div class="tbl-wrap"><table class="fe-table fe-pay" id="fePayT"><thead><tr><th scope="col">Supplier</th><th scope="col">Terms</th><th scope="col" class="num">Credit limit</th><th scope="col" class="num">Open balance</th><th scope="col" class="num">Overdue</th><th scope="col" class="num">Due ≤ 7 days</th><th scope="col" class="num">Credit used</th><th scope="col">Oldest due</th><th scope="col" class="num">Security cheque</th></tr></thead><tbody>${pay.rows.length ? body + tot : '<tr><td colspan="9" class="fe-empty">No open bills in Zoho for this Branch.</td></tr>'}</tbody></table></div>${unused}`;
  $$('#fePayT tr.fe-click').forEach(tr => { tr.onclick = () => feDrillSupplierBills(pay.rows[+tr.dataset.i]); });
  feWireRefUpload(el);
}
function feDrillSupplierBills(r) {
  const t = r.term;
  feModal(`${r.name} · open bills`, `${cnt(r.bills.length)} open · AED ${feAmt(r.open)}${r.overdue ? ` · ${feAmt(r.overdue)} overdue` : ''}${t ? ` · Terms: ${feTermsText(t)}${t.creditLimit ? `, limit ${feAmt(t.creditLimit)} (${pc(r.creditUsed, 0)} used)` : ''}` : ''}`,
    feTable([
      { label: 'Bill', val: b => b.number },
      { label: 'Date', val: b => hrDate(b.date) },
      { label: 'Due', val: b => hrDate(b.due) },
      { label: 'Branch', val: b => b.branch },
      { label: 'Total', num: true, val: b => feAmt(b.total) },
      { label: 'Balance', num: true, val: b => feAmt(b.balance) },
      { label: 'Days late', num: true, html: b => (b.late ? `<span class="fe-bad">${b.daysLate}</span>` : '<span class="muted">–</span>') }
    ], r.bills));
}
function feWireRefUpload(el) {
  $$('input[data-ref]', el).forEach(inp => { inp.onchange = () => { const f = inp.files && inp.files[0]; inp.value = ''; if (f) feUploadRef(inp.dataset.ref, f); }; });
}
// Reads the workbook here and sends only the parsed rows (no cheque numbers).
async function feUploadRef(kind, file) {
  const msg = t => { if (kind === 'items' || kind === 'recipes') { feInvMsg(t); return; } const m = $('#fe-ref-msg'); if (m) m.innerHTML = t; };
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
    msg(`Reading ${esc(file.name)}…`);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    let best = null, lastErr = '';
    // The terms sheet is named "Supplier Terms Master"; otherwise the sheet
    // with the most rows. The inventory master is read from any sheet with an
    // Item, SKU and Count unit header row.
    const names = wb.SheetNames.slice().sort((a, b) => (kind === 'terms' ? (/terms master/i.test(b) - /terms master/i.test(a)) : 0));
    for (const n of names) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' });
      let r;
      if (kind === 'terms') r = FHEntries.parseSupplierTerms(rows);
      else if (kind === 'items') r = FHEntries.parseInventoryMaster(rows);
      else if (kind === 'recipes') r = FHErp.parseRecipes(rows);
      else r = FHEntries.parsePriceList(rows);
      if (r.error) { lastErr = r.error; continue; }
      if (kind === 'terms' && /terms master/i.test(n)) { best = r; break; }
      if (!best || r.rows.length > best.rows.length) best = r;
    }
    if (!best) throw new Error(lastErr || 'No usable sheet');
    const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: kind, rows: best.rows, fileName: file.name }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
    FE.ref[kind] = null;
    FE.priceIx = null;
    feLoadRef(kind);
    msg(`<span class="fe-ok">✓ Saved ${cnt(j.rows)} ${kind === 'terms' ? 'suppliers' : kind === 'items' ? 'inventory items' : kind === 'recipes' ? 'recipe rows' : 'items'} from ${esc(file.name)}.</span>`);
  } catch (e) {
    msg(`<span class="fe-bad">${esc(e.message)}</span>`);
  }
}
// Purchase lines behind a price-list tile: paid above the approved price, or
// bought from someone other than the recommended supplier.
function feDrillPriceCheck(kind) {
  const pcx = fePriceCheck();
  if (!pcx) return;
  const [a, b] = feRange();
  const lines = (kind === 'above' ? pcx.aboveLines.slice().sort((x, y) => y.extra - x.extra) : pcx.offLines.slice().sort((x, y) => y.spend - x.spend));
  const title = kind === 'above' ? 'Paid above the approved price' : 'Bought from a supplier other than the recommended one';
  const sub = `${shortDay(a)} – ${shortDay(b)} · ${cnt(lines.length)} bill lines · ${kind === 'above' ? `AED ${feAmt(pcx.above)} more than the approved price` : `AED ${feAmt(pcx.offList)} spent`} · ${cnt(pcx.lines.length)} of the range's lines matched to the price list (AED ${feAmt(pcx.checked)}). Prices ex-VAT per unit; a price under half or over twice the approved one is a different pack size and is left out.`;
  const head = [
    { label: 'Date', val: l => hrDate(l.p.date) },
    { label: 'Supplier', val: l => l.p.supplier },
    { label: 'Item on bill', html: l => `<a href="#" class="fe-ilink" data-item="${esc(l.p.item)}">${esc(l.p.item)}</a>` },
    { label: 'Price list item', val: l => l.approved.item + (l.approved.pack ? ` (${l.approved.pack})` : '') },
    { label: 'Qty', num: true, val: l => feQty(l.p.qty) },
    { label: 'Paid', num: true, val: l => fePrice(l.p.unitCost) },
    { label: 'Approved', num: true, html: l => fePrice(l.ref != null ? l.ref : l.approved.lowest) + (l.refFrom === 'supplier' ? ' <span class="muted small">its quote</span>' : '') },
    { label: 'Recommended', val: l => l.approved.recommended },
    { label: kind === 'above' ? 'Extra' : 'Spend', num: true, html: l => (kind === 'above' ? `<span class="fe-bad">${feAmt(l.extra)}</span>` : feAmt(l.spend)) }
  ];
  const total = kind === 'above' ? sum(lines, l => l.extra) : sum(lines, l => l.spend);
  const totalRow = `<tr class="fe-total"><td colspan="${head.length - 1}">Total, ${cnt(lines.length)} lines</td><td class="num">${kind === 'above' ? `<span class="fe-bad">${feAmt(total)}</span>` : feAmt(total)}</td></tr>`;
  feModal(title, sub, feTable(head, lines.slice(0, 500)).replace('</tbody></table>', totalRow + '</tbody></table>'));
  $('#kpiModal').classList.add('fe-wide');
  $$('#kpiModalBody .fe-ilink').forEach(x => { x.onclick = e => { e.preventDefault(); feDrillItem(x.dataset.item); }; });
}
// The approved price for an item of Items Bought (any of its names).
function feApprovedOf(it, ix) {
  if (!ix) return null;
  return FHEntries.approvedFor(it.name, ix) || it.names.map(n => FHEntries.approvedFor(n.name, ix)).find(Boolean) || null;
}
// "+12%" against the approved price, or "check pack size" outside 0.5–2×.
function feVsApproved(price, a) {
  if (!a || !(price > 0)) return '';
  const r = price / a.lowest;
  if (r < 0.5 || r > 2) return '<span class="fe-warn small" title="Under half or over twice the approved price: probably a different pack size">check pack size</span>';
  const d = r - 1;
  return Math.abs(d) <= FHEntries.ABOVE_TOL ? '<span class="fe-ok small">at list</span>' : `<span class="${d > 0 ? 'fe-bad' : 'fe-ok'} small">${d > 0 ? '+' : ''}${pc(d, 0)}</span>`;
}
// ---------- Purchase Orders and Supplier Invoices: two separate reports ----------
// Purchase orders (Zoho POs) and supplier invoices (Zoho bills) are different
// records (the user, 7 Dec 2026: "make the Invoice and Po separate"), so each
// has its own report: tiles, table, line-item detail and CSV. POs are as of
// today (open, not draft); invoices are those dated in the selected range,
// with outstanding and overdue as of today across all dates. Both follow the
// Branch filter.
function feCsvDownload(name, labels, rows) {
  const csv = [labels].concat(rows).map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function feDocTiles(tiles) {
  return `<div class="fe-consolidated-kpis">${tiles.map(t => `
    <div class="fe-consolidated-kpi">
      <div class="ck-label">${t.k}</div>
      <div class="ck-value">${t.v}</div>
      <div class="ck-sub">${t.sub || ''}</div>
      ${t.badge ? `<div class="ck-badge ${t.tone || 'neutral'}">${t.badge}</div>` : ''}
    </div>`).join('')}</div>`;
}
function feDocSection(o) {
  return `<div class="fe-consolidated-wrap" id="${o.id}">
    <div class="fe-consolidated-head">
      <div class="fe-consolidated-head-left">
        <h2 class="fe-consolidated-title">${o.title}</h2>
        <p class="fe-consolidated-sub">${o.sub}</p>
      </div>
      <div class="fe-consolidated-head-act"><button type="button" class="btn-yellow" data-csv="${o.id}">⤓ Export CSV</button></div>
    </div>
    ${o.tiles}
    <div class="fe-consolidated-panel">
      <div class="fe-consolidated-panel-head"><div class="fe-consolidated-panel-title">${o.panel}</div><div class="fe-consolidated-panel-actions"></div></div>
      <div class="fe-consolidated-panel-body">${o.table}</div>
    </div>
  </div>`;
}
function feRenderProcConsolidated() {
  const el = $('#fe-consolidated-placeholder');
  if (!el) return;
  feLoadPos();
  const ks = feKitchens();
  const today = dkey(Date.now());
  const [from, to] = feRange();
  const plural = (n, w) => `${cnt(n)} ${w}${n === 1 ? '' : 's'}`;
  // Net Sales of the kitchens in view for the same dates (ex-VAT, after discounts).
  // PO and invoice values are VAT-inclusive, so they are divided by 1.05 before the ratio.
  const soldNet = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from, to, FHEntries.BRANCHES);
  const netSel = sum(ks, k => (soldNet.byBranch[k] ? soldNet.byBranch[k].net : 0));
  const ofNet = v => (netSel > 0 ? pc(v / 1.05 / netSel, 1) : '–');
  // Open POs are not tied to dates (they are commitments from any day), so they are
  // set against the last 30 days of Net Sales, not the range above.
  const from30 = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
  const net30 = FHEntries.salesByBranch(S.orders, o => dkey(o.receivedAt), from30, today, FHEntries.BRANCHES);
  const net30Sel = sum(ks, k => (net30.byBranch[k] ? net30.byBranch[k].net : 0));
  const poOfNet30 = () => (net30Sel > 0 ? pc(poTotal / 1.05 / net30Sel, 1) : '–');

  // ---- Purchase orders (today) ----
  const pos = feOpenPos().filter(p => !p.draft).map(p => ({
    id: `po-${p.id}`, ref: p.number, supplier: p.vendor, date: p.date, due: p.deliveryDate, branch: p.branch,
    total: +p.total || 0, unbilled: +p.unbilled || 0, status: (p.status || 'open').replace(/_/g, ' '),
    late: !!(p.deliveryDate && p.deliveryDate < today && p.unbilled > 0),
    lines: (p.lines || []).map(l => ({ name: l.item, qty: l.qty, unit: l.unit, rate: l.rate, total: l.total, received: l.received, billed: l.billed }))
  })).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const drafts = feOpenPos().filter(p => p.draft);
  const poTotal = sum(pos, p => p.total), poUnbilled = sum(pos, p => p.unbilled);
  const poLate = pos.filter(p => p.late), poLateAmt = sum(poLate, p => p.unbilled);
  const poErr = FE.zoho.pos && FE.zoho.pos.error;

  // ---- Supplier invoices (Zoho bills) ----
  const linesOf = b => { const d = FE.zoho.proc[String(b.date || '').slice(0, 7)]; const x = d && d.bills && d.bills[String(b.bill_id)]; return x ? x.lines || [] : null; };
  const allInv = feBillsK().filter(b => FHEntries.liveBill(b) && ks.includes(FHEntries.billBranch(b))).map(b => ({
    id: `inv-${b.bill_id}`, bill: b, ref: b.bill_number || '', supplier: b.vendor_name || '', date: b.date, due: b.due_date || b.date,
    branch: FHEntries.billBranch(b), total: +b.total || 0, balance: +b.balance || 0,
    status: b.status || 'open', late: FHEntries.billLate(b, today)
  }));
  const invs = allInv.filter(i => i.date >= from && i.date <= to).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const open = allInv.filter(i => i.balance > 0), overdue = open.filter(i => i.late);
  const invTotal = sum(invs, i => i.total), invBal = sum(invs, i => i.balance);

  const status = (late, s) => late ? '<span class="fe-cons-status overdue">Overdue</span>'
    : /paid|closed|billed/i.test(s) ? `<span class="fe-cons-status closed">${esc(s)}</span>` : `<span class="fe-cons-status open">${esc(s)}</span>`;

  const poTable = poErr === 'not-authorised' ? '<div class="fe-cons-empty"><p>Zoho has not authorised reading purchase orders (scope <code>ZohoBooks.purchaseorders.READ</code>).</p></div>'
    : pos.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th scope="col">PO Number</th><th scope="col">Supplier</th><th scope="col">PO Date</th><th scope="col">Expected Delivery</th><th scope="col">Branch</th><th scope="col" class="num">PO Value (AED)</th><th scope="col" class="num">Not Yet Invoiced (AED)</th><th scope="col">Status</th></tr></thead>
      <tbody>${pos.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the PO's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">late</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.unbilled > 0 ? feAmt(d.unbilled) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(pos.length, 'PO')}</td><td class="num">${money(poTotal)}</td><td class="num">${money(poUnbilled)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No open purchase orders for this branch.</p></div>';

  const invTable = invs.length ? `<div class="tbl-wrap"><table class="fe-cons-table">
      <thead><tr><th scope="col">Invoice Number</th><th scope="col">Supplier</th><th scope="col">Invoice Date</th><th scope="col">Due Date</th><th scope="col">Branch</th><th scope="col" class="num">Amount (AED)</th><th scope="col" class="num">Balance Due (AED)</th><th scope="col">Status</th></tr></thead>
      <tbody>${invs.map(d => `<tr class="fe-click" tabindex="0" data-id="${esc(d.id)}" title="View the invoice's lines">
        <td><b>${esc(d.ref || '(no number)')}</b></td><td>${esc(d.supplier)}</td><td>${hrDate(d.date)}</td>
        <td>${d.due ? hrDate(d.due) : '–'}${d.late ? ' <span class="fe-bad">overdue</span>' : ''}</td><td>${esc(d.branch)}</td>
        <td class="num">${feAmt(d.total)}</td><td class="num">${d.balance > 0 ? feAmt(d.balance) : '–'}</td><td>${status(d.late, d.status)}</td></tr>`).join('')}</tbody>
      <tr class="fe-total"><td colspan="5">Total · ${plural(invs.length, 'invoice')}</td><td class="num">${money(invTotal)}</td><td class="num">${money(invBal)}</td><td></td></tr>
    </table></div>` : '<div class="fe-cons-empty"><p>No supplier invoices dated in the selected range for this branch.</p></div>';

  const inv = FE.posView === 'inv';
  const poHtml = () => feDocSection({
    id: 'fe-po-report', title: 'Purchase Orders', panel: 'Open purchase orders',
    sub: 'Orders placed with suppliers and still open in Zoho, as of today (drafts left out). A PO is a commitment, not a purchase: it counts only once its invoice arrives.',
    tiles: feDocTiles([
      { k: 'Open POs', v: cnt(pos.length), sub: `AED ${money(poTotal)} ordered` },
      { k: 'Not Yet Invoiced', v: 'AED ' + money(poUnbilled), sub: 'ordered, no invoice yet' },
      { k: 'Open POs ÷ Net Sales', v: poOfNet30(), sub: `open POs AED ${money(poTotal / 1.05)} ex-VAT on AED ${money(net30Sel)} Net Sales, last 30 days` },
      { k: 'Late Deliveries', v: cnt(poLate.length), sub: `AED ${money(poLateAmt)} past expected delivery`, badge: poLate.length ? 'Follow up' : 'On schedule', tone: poLate.length ? 'bad' : 'ok' },
      { k: 'Drafts Not Sent', v: cnt(drafts.length), sub: `AED ${money(sum(drafts, p => +p.total || 0))} in drafts` }
    ]),
    table: poTable
  });
  const invHtml = () => feDocSection({
    id: 'fe-inv-report', title: 'Supplier Invoices', panel: `Invoices dated ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)}`,
    sub: 'Supplier bills booked in Zoho. The table and the first two figures follow the dates; Outstanding and Overdue are every unpaid invoice as of today.',
    tiles: feDocTiles([
      { k: 'Invoices in Range', v: cnt(invs.length), sub: `from ${cnt(new Set(invs.map(i => FHEntries.supplierKey(i.supplier))).size)} suppliers` },
      { k: 'Invoiced Amount', v: 'AED ' + money(invTotal), sub: `AED ${money(invBal)} of it still unpaid` },
      { k: 'Invoices ÷ Net Sales', v: ofNet(invTotal), sub: `of AED ${money(netSel)} Net Sales in the dates, ex-VAT` },
      { k: 'Outstanding · today', v: 'AED ' + money(sum(open, i => i.balance)), sub: plural(open.length, 'unpaid invoice') },
      { k: 'Overdue · today', v: 'AED ' + money(sum(overdue, i => i.balance)), sub: plural(overdue.length, 'invoice') + ' past due', badge: overdue.length ? 'Action needed' : 'Current', tone: overdue.length ? 'bad' : 'ok' }
    ]),
    table: invTable
  });
  el.innerHTML = inv ? invHtml() : poHtml();

  const lineTable = (lines, po) => `<div class="tbl-wrap"><table class="fe-cons-detail-table">
    <thead><tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col">Unit</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Line total (AED, ex-VAT)</th>${po ? '<th scope="col" class="num">Received</th><th scope="col" class="num">Invoiced</th>' : ''}</tr></thead>
    <tbody>${lines.map(l => `<tr><td>${esc(l.name || '')}</td><td class="num">${esc(String(l.qty ?? ''))}</td><td>${esc(l.unit || '')}</td><td class="num">${fePrice(l.rate)}</td><td class="num">${feAmt(l.total)}</td>${po ? `<td class="num">${esc(String(l.received ?? ''))}</td><td class="num">${esc(String(l.billed ?? ''))}</td>` : ''}</tr>`).join('')}</tbody>
    <tr class="fe-total"><td colspan="4">Total of lines (ex-VAT; the document total includes VAT)</td><td class="num">${feAmt(sum(lines, l => +l.total || 0))}</td>${po ? '<td></td><td></td>' : ''}</tr>
  </table></div>`;
  const openPo = d => { feModal(`PO ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${plural(d.lines.length, 'line')} · ordered ${hrDate(d.date)}${d.due ? ' · expected ' + hrDate(d.due) : ''} · AED ${feAmt(d.total)} · not yet invoiced AED ${feAmt(d.unbilled)}`, d.lines.length ? lineTable(d.lines, true) : '<p class="fe-muted">No lines on this PO.</p>'); $('#kpiModal').classList.add('fe-wide'); };
  const openInv = d => {
    const lines = linesOf(d.bill);
    if (lines == null) feLoadZoho([String(d.date || '').slice(0, 7)]);
    feModal(`Invoice ${esc(d.ref || '(no number)')} · ${esc(d.supplier)}`, `${hrDate(d.date)} · due ${hrDate(d.due)} · AED ${feAmt(d.total)} · balance AED ${feAmt(d.balance)}`,
      lines == null ? '<p class="fe-muted">This invoice\'s lines have not been read from Zoho yet (bill lines are read in the background); try again in a moment.</p>'
        : lines.length ? lineTable(lines, false) : '<p class="fe-muted">No lines on this invoice.</p>');
    $('#kpiModal').classList.add('fe-wide');
  };
  const wire = (secId, list, open) => {
    const sec = el.querySelector('#' + secId);
    sec.querySelectorAll('tr.fe-click').forEach(tr => {
      tr.onclick = () => { const d = list.find(x => x.id === tr.dataset.id); if (d) open(d); };
      tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.onclick(); } };
    });
  };
  const counts = { pos: poErr === 'not-authorised' ? null : pos.length, invs: invs.length };
  if (inv) {
    wire('fe-inv-report', invs, openInv);
    el.querySelector('[data-csv="fe-inv-report"]').onclick = () => feCsvDownload(`FoodHive-Supplier-Invoices-${from}-to-${to}.csv`,
      ['Invoice Number', 'Supplier', 'Invoice Date', 'Due Date', 'Branch', 'Amount (AED)', 'Balance Due (AED)', 'Status', 'Overdue'],
      invs.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.balance, d.status, d.late ? 'yes' : '']));
    return counts;
  }
  wire('fe-po-report', pos, openPo);
  el.querySelector('[data-csv="fe-po-report"]').onclick = () => feCsvDownload(`FoodHive-Purchase-Orders-${today}.csv`,
    ['PO Number', 'Supplier', 'PO Date', 'Expected Delivery', 'Branch', 'PO Value (AED)', 'Not Yet Invoiced (AED)', 'Status', 'Late'],
    pos.map(d => [d.ref || '', d.supplier, d.date || '', d.due || '', d.branch, d.total, d.unbilled, d.status, d.late ? 'yes' : '']));
  return counts;
}

// ---------- PO & invoice trackers (GRPO workbooks; rules in public/grpo.js) ----------
// The procurement team's item-wise workbooks (user, 9 Dec 2026). Kept whole
// per month; which invoices Zoho already has is decided here against Zoho's
// bill list (FHGrpo.dedupe), so only invoices Zoho lacks become purchases
// (badge GRPO), and an invoice booked in Zoho later drops out by itself.
// Nothing is added until Zoho's bill list has loaded: without it every
// invoice would read as new and Purchasing would count them twice.
FE.grpo = { index: null, months: {}, ver: 0, loading: false, failedAt: 0, cache: null, cacheKey: '' };
function feGrpoReset() { FE.grpo.index = null; FE.grpo.months = {}; FE.grpo.ver++; FE.grpo.cacheKey = ''; feMergedKey = ''; }
function feLoadGrpo() {
  const G = FE.grpo;
  if (G.loading || G.failedAt > Date.now() - 30000) return;
  if (!G.index) {
    G.loading = true;
    pinFetch('/api/entries?grpo=index', { cache: 'no-store' }).then(r => r.json()).then(j => { G.index = j && j.months ? j : { months: {} }; })
      .catch(() => { G.failedAt = Date.now(); })
      .finally(() => { G.loading = false; G.ver++; feMergedKey = ''; if (G.index) feLoadGrpo(); if (FE_PAGES.includes(S.page)) render(); });
    return;
  }
  const need = Object.keys(G.index.months).filter(m => !G.months[m]);
  if (!need.length) return;
  G.loading = true;
  Promise.all(need.map(m => pinFetch(`/api/entries?grpo=${m}`, { cache: 'no-store' }).then(r => r.json()).then(j => { G.months[m] = j && Array.isArray(j.lines) ? j : { month: m, lines: [] }; })))
    .catch(() => { G.failedAt = Date.now(); })
    .finally(() => { G.loading = false; G.ver++; feMergedKey = ''; if (FE_PAGES.includes(S.page)) render(); });
}
// Every saved line, the invoices across all months matched to Zoho bills,
// purchase rows for the ones Zoho lacks (by month) and the bill → PO links.
function feGrpo() {
  feLoadGrpo();
  const G = FE.grpo;
  const bills = S.zoho && Array.isArray(S.zoho.bills) && S.zoho.bills.length ? S.zoho.bills : null;
  const key = [G.ver, bills ? bills.length : 0, S.zoho && S.zoho.lastSync].join('|');
  if (G.cacheKey === key && G.cache) return G.cache;
  const months = Object.keys(G.months).sort();
  const lines = [];
  months.forEach(m => (G.months[m].lines || []).forEach(l => lines.push(Object.assign({ month: m }, l))));
  const out = { lines, months, ready: !!bills, dedupe: null, purchases: {}, links: new Map(), kitchens: new Map(), newCount: 0, newNet: 0 };
  if (bills && lines.length) {
    const d = FHGrpo.dedupe(FHGrpo.invoices(lines), bills);
    out.dedupe = d;
    out.links = FHGrpo.billLinks(d);
    out.kitchens = FHGrpo.billKitchens(d);
    FHGrpo.purchases(lines, d, 'x').forEach((r, i) => { const m = String(r.date || '').slice(0, 7); r.id = `g-${i}`; (out.purchases[m] = out.purchases[m] || []).push(r); });
    out.newCount = d.notInZoho.length; out.newNet = d.notInZoho.reduce((n, x) => n + x.net, 0);
  }
  G.cacheKey = key; G.cache = out;
  return out;
}
// Zoho's bills with the kitchen the tracker gives them where it matches one
// (copies; the stored bills are not changed). Every page that counts bills by
// kitchen reads these, so purchases, payables and PO match agree.
function feBillsK() {
  const bills = S.zoho && Array.isArray(S.zoho.bills) ? S.zoho.bills : null;
  if (!bills) return [];
  const g = feGrpo();
  if (FE.billsK && FE.billsK.src === bills && FE.billsK.g === g) return FE.billsK.out;
  const out = bills.map(b => { const k = g.kitchens.get(String(b.bill_id)); return k ? Object.assign({}, b, { kitchen: k }) : b; });
  FE.billsK = { src: bills, g, out };
  return out;
}
const feGrpoIn = (date, from, to) => (date || '') >= from && (date || '') <= to;
// Upload: read the workbook in the browser, preview, then save the month.
async function feUploadGrpo(file) {
  let p;
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheets = {};
    wb.SheetNames.forEach(n => { sheets[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); });
    p = FHGrpo.parse(sheets, file.name);
  } catch (e) { p = { error: 'Could not read the file: ' + (e && e.message || e) }; }
  if (p.error) { feModal('Upload PO & invoice tracker', esc(file.name), `<p class="fe-bad">${esc(p.error)}</p>`); return; }
  const bills = S.zoho && Array.isArray(S.zoho.bills) ? S.zoho.bills : [];
  const d = FHGrpo.dedupe(FHGrpo.invoices(p.lines), bills);
  const pos = FHGrpo.purchaseOrders(p.lines, (FE.zoho.pos && FE.zoho.pos.history) || []);
  const v = FHGrpo.variance(p.lines);
  const had = FE.grpo.index && FE.grpo.index.months && p.month ? FE.grpo.index.months[p.month] : null;
  const html = `<div class="grpo-prev">
    <p><label>Month <input type="month" id="grpoMonth" value="${esc(p.month || '')}"></label> <span class="muted small">read from the ${esc(p.monthFrom || '—')}${had ? ` · <b>replaces</b> the saved ${esc(had.fileName || 'copy')} (${cnt(had.lines)} lines)` : ''}</span></p>
    <ul class="grpo-facts">
      <li><b>${cnt(p.lines.length)}</b> line${p.lines.length === 1 ? '' : 's'} from sheet ${esc(p.sheets.join(', '))}${p.skipped ? ` · ${cnt(p.skipped)} total/blank rows skipped` : ''}</li>
      <li><b>${cnt(d.invoices.length)}</b> invoice${d.invoices.length === 1 ? '' : 's'}: <b>${cnt(d.inZoho.length)}</b> already in Zoho (left out), <b>${cnt(d.notInZoho.length)}</b> not in Zoho (AED ${feAmt(d.notInZoho.reduce((n, x) => n + x.net, 0))} ex-VAT, added to purchases)${d.drafts.length ? `, ${cnt(d.drafts.length)} draft (never counted)` : ''}${bills.length ? '' : ' <span class="fe-bad">· Zoho bills are not loaded yet, so every invoice reads as new here; the page checks again once they load</span>'}</li>
      <li><b>${cnt(pos.length)}</b> purchase order${pos.length === 1 ? '' : 's'} (${cnt(pos.filter(x => x.inZoho).length)} also in Zoho's PO history)</li>
      <li>PO vs invoice: ${cnt(v.compared)} line${v.compared === 1 ? ' carries' : 's carry'} both · AED ${feAmt(v.above)} invoiced above the PO price · ${cnt(v.short)} short, ${cnt(v.over)} over</li>
      ${p.fixedDates.map(f => `<li class="fe-warn">Date corrected: ${esc(f.supplier)} ${esc(f.no || '')} ${esc(f.from)} → ${esc(f.to)} (a year off from the workbook's month)</li>`).join('')}
    </ul>
    ${d.notInZoho.length ? feTable([{ label: 'Date', val: x => hrDate(x.date) }, { label: 'Supplier', val: x => x.supplier }, { label: 'Invoice', val: x => x.invNo }, { label: 'Lines', num: true, val: x => cnt(x.lines.length) }, { label: 'Net (AED)', num: true, val: x => feAmt(x.net) }], d.notInZoho) : '<p class="muted small">Every invoice in this workbook is already a Zoho bill.</p>'}
    <p><button type="button" class="btn-yellow" id="grpoSave">Save ${esc(p.month || 'month')}</button> <span class="small muted" id="grpoMsg"></span></p>
  </div>`;
  feModal('Upload PO & invoice tracker', esc(file.name), html);
  $('#kpiModal').classList.add('fe-wide');
  $('#grpoSave').onclick = async () => {
    const month = $('#grpoMonth').value, msg = $('#grpoMsg');
    const body = { grpo: { month, fileName: file.name, lines: p.lines } };
    const err = FHGrpo.validate(body);
    if (err) { msg.textContent = err; msg.className = 'small fe-bad'; return; }
    $('#grpoSave').disabled = true; msg.textContent = 'Saving…'; msg.className = 'small muted';
    try {
      const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j && j.error || r.status);
      msg.textContent = `Saved ${month}: ${cnt(j.summary.lines)} lines.`; msg.className = 'small fe-ok';
      feGrpoReset(); FE.ver++; render();
    } catch (e) { msg.textContent = 'Not saved: ' + (e && e.message || e); msg.className = 'small fe-bad'; $('#grpoSave').disabled = false; }
  };
}
async function feDeleteGrpo(month) {
  const r = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grpo: { month, delete: true } }) });
  if (r.ok) { feGrpoReset(); FE.ver++; render(); }
}
// The GRPO section on POs & Invoices: PO vs Invoice on the invoice view, PO
// history on the PO view; both follow the dates and the Branch filter.
function feRenderGrpo(inv) {
  const el = $('#grpoPanel');
  if (!el) return;
  const g = feGrpo();
  const [from, to] = feRange();
  const ks = feKitchens();
  const inK = b => ks.includes(FHGrpo.branchOf(b));
  const ix = (FE.grpo.index && FE.grpo.index.months) || {};
  const saved = Object.keys(ix).sort();
  const savedList = saved.length ? saved.map(m => `<span class="grpo-chip" title="${esc(ix[m].fileName || '')} · ${cnt(ix[m].lines)} lines · saved ${ix[m].savedAt ? new Date(ix[m].savedAt).toLocaleString() : ''}">${esc(FHPnlReport.monLabel(m))} <button type="button" class="fe-ico" data-gdel="${m}" title="Delete this month's tracker" aria-label="Delete ${esc(m)}">✕</button></span>`).join(' ') : '<span class="muted small">none saved yet</span>';
  const head = `<div class="grpo-bar"><b>PO & invoice trackers (GRPO)</b> <span class="small muted">months saved:</span> ${savedList}
    <label class="btn-yellow grpo-up" title="The procurement team's item-wise PO & invoice workbook for a month (.xlsx); uploading a month again replaces it">⤒ Upload GRPO<input type="file" accept=".xlsx,.xls" id="grpoFile" hidden></label>
    ${g.ready && g.newCount ? `<span class="small muted">· ${cnt(g.newCount)} invoices not in Zoho (AED ${feAmt(g.newNet)}) are in Purchasing with the badge GRPO</span>` : ''}</div>`;
  let body = '';
  const lines = g.lines.filter(l => inK(l.branch));
  if (!saved.length) body = '<p class="fe-empty">Upload the team\'s monthly PO & invoice workbook to compare PO and invoice prices and quantities, see every PO\'s lines, and link invoices to their POs for PO Match %.</p>';
  else if (inv) {
    const v = FHGrpo.variance(lines.filter(l => feGrpoIn(l.invDate || l.poDate, from, to)));
    const sup = v.bySupplier;
    body = feDocSection({
      id: 'fe-grpo-var', title: 'PO vs Invoice', panel: `Lines with both a PO and an invoice, invoiced ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)}`,
      sub: 'From the team\'s PO & invoice trackers: the invoice price against the PO price, and the quantity invoiced against the quantity ordered. A price over twice or under half the PO price is taken as a different pack size and left out.',
      tiles: feDocTiles([
        { k: 'PO Lines Compared', v: cnt(v.compared), sub: v.pack ? `${cnt(v.pack)} pack-size differences left out` : 'lines with PO and invoice' },
        { k: 'Invoiced above PO Price', v: 'AED ' + money(v.above), sub: `${cnt(v.aboveLines)} lines · AED ${money(-v.below)} below on ${cnt(v.belowLines)}`, badge: v.above > 0 ? 'Recover or approve' : 'At PO price', tone: v.above > 0 ? 'bad' : 'ok' },
        { k: 'Qty Short / Over', v: `${cnt(v.short)} / ${cnt(v.over)}`, sub: `AED ${money(v.shortValue)} ordered and not invoiced`, badge: v.short ? 'Check deliveries' : '', tone: v.short ? 'warn' : 'ok' }
      ]),
      table: sup.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Supplier</th><th scope="col" class="num">Lines</th><th scope="col" class="num">Above PO (AED)</th><th scope="col" class="num">Below PO (AED)</th><th scope="col" class="num">Short</th><th scope="col" class="num">Over</th><th scope="col" class="num">Short value (AED)</th></tr></thead><tbody>${sup.map((r, i) => `<tr class="fe-click" data-gi="${i}" title="List this supplier's lines"><td>${esc(r.supplier)}</td><td class="num">${cnt(r.lines)}</td><td class="num ${r.above > 0 ? 'fe-bad' : ''}">${feAmt(r.above)}</td><td class="num">${feAmt(r.below)}</td><td class="num">${cnt(r.short)}</td><td class="num">${cnt(r.over)}</td><td class="num">${feAmt(r.shortValue)}</td></tr>`).join('')}</tbody><tr class="fe-total"><td>Total</td><td class="num">${cnt(v.compared)}</td><td class="num">${feAmt(v.above)}</td><td class="num">${feAmt(v.below)}</td><td class="num">${cnt(v.short)}</td><td class="num">${cnt(v.over)}</td><td class="num">${feAmt(v.shortValue)}</td></tr></table></div>`
        : '<div class="fe-cons-empty"><p>No tracker lines with both a PO and an invoice in these dates.</p></div>'
    });
    el.innerHTML = head + body;
    const rowsOf = s => v.rows.filter(r => FHEntries.sameParty(r.supplier, s.supplier) || r.supplier === s.supplier);
    $$('tr[data-gi]', el).forEach(tr => { tr.onclick = () => { const s = sup[+tr.dataset.gi]; feModal(`${esc(s.supplier)} · PO vs invoice`, `${cnt(s.lines)} lines · AED ${feAmt(s.above)} above the PO price`, feTable([
      { label: 'Invoiced', val: r => hrDate(r.date) }, { label: 'PO', val: r => r.poNo }, { label: 'Invoice', val: r => r.invNo }, { label: 'Item', val: r => r.item }, { label: 'UOM', val: r => r.uom || '' },
      { label: 'PO qty', num: true, val: r => (r.poQty == null ? '' : r.poQty) }, { label: 'Inv. qty', num: true, val: r => r.invQty }, { label: 'PO price', num: true, val: r => fePrice(r.poPrice) }, { label: 'Inv. price', num: true, val: r => fePrice(r.invPrice) },
      { label: 'Price diff (AED)', num: true, html: r => (r.pack ? '<span class="muted">pack size</span>' : feVar(r.price)) }
    ], rowsOf(s))); $('#kpiModal').classList.add('fe-wide'); }; });
    const csv = el.querySelector('[data-csv="fe-grpo-var"]');
    if (csv) csv.onclick = () => feCsvDownload(`FoodHive-PO-vs-Invoice-${from}-to-${to}.csv`, ['Invoice date', 'Supplier', 'Branch', 'PO', 'Invoice', 'Item', 'UOM', 'PO qty', 'Invoice qty', 'PO unit price', 'Invoice unit price', 'Price difference (AED)', 'Qty difference', 'Pack size difference'],
      v.rows.map(r => [r.date || '', r.supplier, r.branch, r.poNo, r.invNo, r.item, r.uom || '', r.poQty == null ? '' : r.poQty, r.invQty, r.poPrice, r.invPrice, r.price, r.qty == null ? '' : r.qty, r.pack ? 'yes' : '']));
  } else {
    const hist = ((FE.zoho.pos && FE.zoho.pos.history) || []).concat(Object.values((FE.zoho.pos && FE.zoho.pos.pos) || {}));
    const pos = FHGrpo.purchaseOrders(lines, hist).filter(p => feGrpoIn(p.date, from, to));
    const sumOf = f => pos.reduce((n, p) => n + f(p), 0);
    body = feDocSection({
      id: 'fe-grpo-pos', title: 'PO History', panel: `Purchase orders dated ${shortDay(from)}${from === to ? '' : ' – ' + shortDay(to)} in the trackers`,
      sub: 'Every PO in the team\'s PO & invoice trackers with its lines, including POs Zoho has closed or billed (Zoho\'s own list keeps only open POs and headers). Invoiced = the invoice lines written against the PO.',
      tiles: feDocTiles([
        { k: 'POs in Trackers', v: cnt(pos.length), sub: `${cnt(pos.filter(p => p.inZoho).length)} also in Zoho` },
        { k: 'PO Value', v: 'AED ' + money(sumOf(p => p.poNet)), sub: 'ex-VAT' },
        { k: 'Invoiced against POs', v: 'AED ' + money(sumOf(p => p.invNet)), sub: `AED ${money(sumOf(p => p.open))} ordered, not invoiced` }
      ]),
      table: pos.length ? `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">PO</th><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Branch</th><th scope="col">Status</th><th scope="col" class="num">Lines</th><th scope="col" class="num">PO value (AED)</th><th scope="col" class="num">Invoiced (AED)</th><th scope="col" class="num">Not invoiced (AED)</th><th scope="col">Invoices</th></tr></thead><tbody>${pos.slice(0, 1000).map((p, i) => `<tr class="fe-click" data-pi="${i}" title="Show this PO's lines"><td>${esc(p.number)}${p.inZoho ? ' <span class="fe-ro fe-ro-z" title="Also in Zoho">Zoho</span>' : ''}</td><td>${p.date ? hrDate(p.date) : '–'}</td><td>${esc(p.supplier)}</td><td>${esc(p.branch)}</td><td>${esc(p.status || (p.zoho && p.zoho.status) || '')}</td><td class="num">${cnt(p.lines.length)}</td><td class="num">${feAmt(p.poNet)}</td><td class="num">${feAmt(p.invNet)}</td><td class="num">${p.open > 0.5 ? feAmt(p.open) : '–'}</td><td>${esc(p.invoices.slice(0, 3).join(', '))}${p.invoices.length > 3 ? '…' : ''}</td></tr>`).join('')}</tbody><tr class="fe-total"><td colspan="6">Total · ${cnt(pos.length)} POs</td><td class="num">${feAmt(sumOf(p => p.poNet))}</td><td class="num">${feAmt(sumOf(p => p.invNet))}</td><td class="num">${feAmt(sumOf(p => p.open))}</td><td></td></tr></table></div>`
        : '<div class="fe-cons-empty"><p>No tracker POs dated in these dates for this branch.</p></div>'
    });
    el.innerHTML = head + body;
    $$('tr[data-pi]', el).forEach(tr => { tr.onclick = () => { const p = pos[+tr.dataset.pi]; feModal(`PO ${esc(p.number)} · ${esc(p.supplier)}`, `${p.date ? hrDate(p.date) : ''} · ${esc(p.branch)} · AED ${feAmt(p.poNet)} ordered, AED ${feAmt(p.invNet)} invoiced`, feTable([
      { label: 'Item', val: l => l.item }, { label: 'UOM', val: l => l.uom || '' }, { label: 'PO qty', num: true, val: l => (l.poQty == null ? '' : l.poQty) }, { label: 'PO price', num: true, val: l => (l.poPrice == null ? '' : fePrice(l.poPrice)) }, { label: 'PO net', num: true, val: l => (l.poNet == null ? '' : feAmt(l.poNet)) },
      { label: 'Invoice', val: l => l.invNo || '' }, { label: 'Inv. qty', num: true, val: l => (l.invQty == null ? '' : l.invQty) }, { label: 'Inv. price', num: true, val: l => (l.invPrice == null ? '' : fePrice(l.invPrice)) }, { label: 'Inv. net', num: true, val: l => (l.invNet == null ? '' : feAmt(l.invNet)) }
    ], p.lines)); $('#kpiModal').classList.add('fe-wide'); }; });
    const csv = el.querySelector('[data-csv="fe-grpo-pos"]');
    if (csv) csv.onclick = () => feCsvDownload(`FoodHive-PO-History-${from}-to-${to}.csv`, ['PO', 'PO date', 'Supplier', 'Branch', 'Status', 'Item', 'UOM', 'PO qty', 'PO unit price', 'PO net (AED)', 'Invoice', 'Invoice qty', 'Invoice unit price', 'Invoice net (AED)'],
      [].concat(...pos.map(p => p.lines.map(l => [p.number, p.date || '', p.supplier, p.branch, p.status || '', l.item, l.uom || '', l.poQty == null ? '' : l.poQty, l.poPrice == null ? '' : l.poPrice, l.poNet == null ? '' : l.poNet, l.invNo || '', l.invQty == null ? '' : l.invQty, l.invPrice == null ? '' : l.invPrice, l.invNet == null ? '' : l.invNet]))));
  }
  if (!saved.length) el.innerHTML = head + body;
  const f = $('#grpoFile');
  if (f) f.onchange = () => { const x = f.files && f.files[0]; f.value = ''; if (x) feUploadGrpo(x); };
  $$('[data-gdel]', el).forEach(b => { b.onclick = e => { e.stopPropagation(); const m = b.dataset.gdel; if (b.dataset.arm) feDeleteGrpo(m); else { b.dataset.arm = '1'; b.textContent = 'Delete?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.arm; b.textContent = '✕'; } }, 4000); } }; });
}

// Wire consolidated report into renderProcSales dashboard grid
// Rules in FHEntries (parseInventory, valueInventory, inventoryStock). The
// team's Excel count is read in the browser, its location and month are read
// from the file and confirmed, every item is valued at the dashboard's prices
// (last price paid up to the count date, else the approved list, else the
// sheet's own Unit cost), and the saved count becomes that month's closing
// stock per category, so Cost of Goods uses it. Uploading again replaces it.
FE.inv = { index: null, months: {}, ver: 0, loading: false, loc: null, month: null, view: 'all', open: null };
function feInvReset() { FE.inv.index = null; FE.inv.months = {}; FE.inv.ver++; feMergedKey = ''; }
function feLoadInv() {
  const I = FE.inv;
  if (I.loading || I.failedAt > Date.now() - 30000) return;
  if (!I.index) {
    I.loading = true;
    pinFetch('/api/entries?inv=index', { cache: 'no-store' }).then(r => r.json()).then(j => { I.index = j && j.months ? j : { months: {} }; })
      .catch(() => { I.failedAt = Date.now(); })
      .finally(() => { I.loading = false; I.ver++; if (I.index) feLoadInv(); if (FE_PAGES.includes(S.page)) render(); });
    return;
  }
  const need = Object.keys(I.index.months).filter(m => !I.months[m]);
  if (!need.length) return;
  I.loading = true;
  Promise.all(need.map(m => pinFetch(`/api/entries?inv=${m}`, { cache: 'no-store' }).then(r => r.json()).then(j => { I.months[m] = j && j.counts ? j : { month: m, counts: {} }; })))
    .catch(() => { I.failedAt = Date.now(); })
    .finally(() => { I.loading = false; I.ver++; if (FE_PAGES.includes(S.page)) render(); });
}
// A typed stock row for the same location and category wins over the count.
function feStockWithInventory(m, typed) {
  const inv = FHEntries.inventoryStock(FE.inv.months[m]);
  const have = new Set(typed.map(r => r.location + '|' + r.category));
  return typed.concat(inv.filter(r => !have.has(r.location + '|' + r.category)));
}
function feInvCountTab() {
  const I = FE.inv;
  if (!I.index) return null;
  return Object.values(I.index.months).reduce((a, m) => a + Object.keys(m).length, 0);
}
// Every purchase line for one location, all months (Items Bought's source).
function feInvCatalog(loc) {
  const rows = Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location === loc);
  return FHEntries.itemCatalog(rows);
}
const feMonthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
// Count plan: how the branch will count in the inventory sheet this month.
// Built from the catalog (items bought) plus the last saved count (opening)
// and this month's purchases (received). Synchronous once purchases load.
function feInvCountPlan(loc, month) {
  const start = month + '-01';
  const end = feMonthEnd(month);
  const items = (feInvCatalog(loc) && feInvCatalog(loc).items || []).filter(it => (it.history || []).some(x => x.date <= end));
  const prevM = Object.keys(FE.inv.months).filter(m => m < month && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).sort().pop();
  const prev = prevM ? FE.inv.months[prevM].counts[loc].rows : [];
  const prevBy = new Map(prev.map(r => [FHEntries.itemKey(r.matched || r.item), r]));
  const catOrder = ['Meat & Poultry','Seafood','Dairy','Vegetables & Fruit','Dry Goods','Beverages','Other Food','Packaging','Cleaning & Disposables'];
  const byCat = {};
  let totalReceived = 0;
  items.forEach(it => {
    const u = it.mainUnit;
    const [unit] = String(u || 'unit').split(' · ');
    const received = (it.history || []).filter(h => h.location === loc && h.date >= start && h.date <= end && h.unit === u).reduce((a, h) => a + h.qty, 0);
    const p = prevBy.get(FHEntries.itemKey(it.name));
    let opening = null;
    if (p) opening = p.basis === 'sheet' || p.qtyInUnit == null ? p.qty : p.qtyInUnit;
    const cat = it.category || 'Other Food';
    if (!byCat[cat]) byCat[cat] = [];
    byCat[cat].push({ item: it.name, uom: unit, pack: FHEntries.packOf(it.name) || '', opening: opening == null ? null : Math.round(opening * 1000) / 1000, received: received ? Math.round(received * 1000) / 1000 : null });
    totalReceived += received;
  });
  const categories = Object.entries(byCat).map(([cat, rows]) => ({ cat, rows }))
    .sort((a, b) => catOrder.indexOf(a.cat) - catOrder.indexOf(b.cat) || a.cat.localeCompare(b.cat));
  return { categories, totalItems: items.length, totalReceived: Math.round(totalReceived * 1000) / 1000 };
}
const feInvBasis = r => r.basis === 'last' ? `last paid ${r.priceDate ? shortDay(r.priceDate) : ''}${r.supplier ? ' · ' + esc(r.supplier) : ''}` : r.basis === 'approved' ? 'approved price list' : r.basis === 'sheet' ? 'unit cost in the sheet' : '';
const feInvStatus = r => r.status === 'valued' ? '' : r.status === 'unit' ? `<span class="fe-warn" title="Bought as ${esc(r.unitsBought || '')}">unit differs</span>` : '<span class="fe-warn">no price</span>';
// The tab's status line survives the redraws that loading POs or counts cause.
function feInvMsg(t) { FE.inv.msg = t; const m = $('#fe-inv-msg'); if (m) m.innerHTML = t; }
// Inventory Valuation built from the dashboard's own data (FHEntries.inventoryValuation):
// every item bought, both kitchens, with the team's uploaded master on top. null until
// every month's purchases are loaded. Cached until an input changes.
let feIvKey = '', feIvVal = null;
function feInvValuation() {
  if (!feAllProcReady()) return null;
  feLoadPos(); feLoadRef('prices'); feLoadRef('items');
  const purchases = Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location !== 'Group');
  const counts = {};
  FHEntries.BRANCHES.forEach(b => {
    const m = Object.keys(FE.inv.months).filter(k => FE.inv.months[k].counts && FE.inv.months[k].counts[b]).sort().pop();
    if (m) counts[b] = { month: m, rows: FE.inv.months[m].counts[b].rows || [] };
  });
  const pos = (FE.zoho.pos && FE.zoho.pos.pos) || [];
  const key = [purchases.length, FE.ver, pos.length, FE.ref.prices && FE.ref.prices.savedAt, FE.ref.items && FE.ref.items.savedAt, FE.inv.ver, dkey(Date.now())].join('|');
  if (key === feIvKey && feIvVal) return feIvVal;
  feIvVal = FHEntries.inventoryValuation({
    purchases, poLines: pos.flatMap(p => p.lines || []), priceList: (FE.ref.prices && FE.ref.prices.rows) || [],
    counts, uploaded: (FE.ref.items && FE.ref.items.rows) || [], today: dkey(Date.now())
  });
  feIvVal.counts = counts;
  feIvKey = key;
  return feIvVal;
}
// The master the count sheet and count valuation use: the dashboard's valuation, else the upload.
const feInvMaster = () => { const v = feInvValuation(); return v ? v.rows : ((FE.ref.items && FE.ref.items.rows) || []); };
const IV = { q: '', cat: 'All', view: 'all', limit: 200 };
// A saved-at stamp (ms or ISO) as "7 Dec 2026".
const fbDate = t => { const d = new Date(typeof t === 'number' || /^\d+$/.test(String(t)) ? +t : t); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' }); };
function feRenderInvValuation(host) {
  if (!host) return;
  const v = feInvValuation();
  if (!v) { host.innerHTML = '<div class="hr-h">Inventory Valuation</div><p class="muted small">Loading every month\'s purchases…</p>'; return; }
  const S2 = v.summary;
  const ks = feKitchens();
  const brs = Object.keys(v.stockValue).filter(b => ks.includes(b));
  const stockSel = brs.reduce((a, b) => a + (v.stockValue[b] || 0), 0);
  const cats = [...new Set(v.rows.map(r => r.cat))];
  const q = IV.q.trim().toLowerCase();
  const list = v.rows.filter(r => (IV.cat === 'All' || r.cat === IV.cat) && (IV.view === 'all' || (IV.view === 'review' ? r.review : IV.view === 'team' ? (r.overrides.length || r.source === 'team') : r.aboveApproved)) && (!q || (r.item + ' ' + r.sku + ' ' + r.supplier).toLowerCase().includes(q)));
  const im = FE.ref.items;
  const up = im && im.rows && im.rows.length ? `item master uploaded${im.savedAt ? ' ' + fbDate(im.savedAt) : ''} (${cnt(im.rows.length)} rows): ${cnt(S2.team)} item${S2.team === 1 ? '' : 's'} corrected by the team` : 'no corrections uploaded yet';
  const cnt1 = (r, b) => (r.count && r.count[b] ? `${feQty(r.count[b].qty)} · ${feAmt(r.count[b].value)}` : '–');
  host.innerHTML = `<div class="iv-head"><div><div class="hr-h" style="margin:0">Inventory Valuation</div>
      <p class="small muted" style="margin:2px 0 0">Item master built from every bill line, both kitchens: count unit, pack and cost per count unit at the last price paid (ex-VAT). ${esc(up)}.</p></div>
      <div class="iv-act"><button type="button" class="btn-yellow" id="iv-dl" title="Download the Inventory Valuation workbook: item master, stock valuation, summary, items to review">⤓ Inventory Valuation</button></div></div>
    <div class="fe-inv-kpis">
      <div class="fe-inv-kpi"><span>Items in the valuation</span><b>${cnt(S2.items)}</b><small>${cats.length} categories</small></div>
      <div class="fe-inv-kpi"><span>Pack verified</span><b>${cnt(S2.verified)}</b><small>${pc(S2.verified / (S2.items || 1), 0)} · count unit from a real size</small></div>
      <div class="fe-inv-kpi iv-warn"><span>Needs review</span><b>${cnt(S2.review)}</b><small>pack unknown or doubtful</small></div>
      <div class="fe-inv-kpi"><span>Stock at last count</span><b>${stockSel ? 'AED ' + feAmt(stockSel) : '–'}</b><small>${brs.length ? brs.map(b => `${b === 'Motor City' ? 'MC' : 'JD'} ${feAmt(v.stockValue[b])} (${esc(feMonthName(v.counts[b].month))})`).join(' | ') : 'no count saved'}</small></div>
      <div class="fe-inv-kpi"><span>Last bought above approved</span><b>${cnt(S2.aboveApproved)}</b><small>items vs the price list</small></div>
    </div>
    <div class="fe-inv-bar">
      <label><span class="fe-inv-bar-label">Category</span><select id="iv-cat"><option>All</option>${cats.map(c => `<option${c === IV.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label><span class="fe-inv-bar-label">Search</span><input type="search" id="iv-q" value="${esc(IV.q)}" placeholder="Item, SKU or supplier"></label>
      <div class="fe-subtabs" style="margin:0">${[['all', 'All', S2.items], ['review', 'Needs review', S2.review], ['team', 'Corrected by team', S2.team], ['above', 'Above approved', S2.aboveApproved]].map(([k, l, n]) => `<button type="button" class="fe-subtab${IV.view === k ? ' on' : ''}" data-iv="${k}">${l} <span class="fe-tab-n">${cnt(n)}</span></button>`).join('')}</div>
    </div>
    <div class="tbl-wrap iv-tbl"><table class="fe-table"><thead><tr><th scope="col">SKU</th><th scope="col">Item</th><th scope="col">Category</th><th scope="col">Bought as</th><th scope="col">Count unit</th><th scope="col" class="num">Qty / pack</th><th scope="col" class="num">Last price / pack</th><th scope="col" class="num">Cost / count unit</th><th scope="col">Last bought</th><th scope="col">Supplier</th>${brs.map(b => `<th scope="col" class="num">${esc(b)} last count</th>`).join('')}<th scope="col">Flags</th></tr></thead><tbody>${
      list.slice(0, IV.limit).map((r, i) => `<tr class="fe-click${r.review ? ' iv-review' : ''}" data-ivi="${i}"><td class="small">${esc(r.sku)}</td><td><b>${esc(r.item)}</b></td><td class="small">${esc(r.cat)}</td><td class="small">${esc(r.purchaseUom || '')}${r.purchasePack ? ' · ' + esc(r.purchasePack) : ''}</td><td><b>${esc(r.countUnit)}</b></td><td class="num">${r.qtyPerPack != null ? feQty(r.qtyPerPack) : '–'}</td><td class="num">${r.pricePerPack != null ? fePrice(r.pricePerPack) : '–'}</td><td class="num">${r.pricePerCount != null ? fePrice(r.pricePerCount) : '–'}</td><td class="small">${r.lastPurchase ? hrDate(r.lastPurchase) : ''}</td><td class="small">${esc(r.supplier || '')}</td>${brs.map(b => `<td class="num small">${cnt1(r, b)}</td>`).join('')}<td class="small iv-flags" title="${esc(r.flags)}">${r.overrides.length ? '<span class="fe-ok">team</span> ' : ''}${esc(r.flags)}</td></tr>`).join('') || `<tr><td colspan="${11 + brs.length}" class="fe-empty-cell">No items match.</td></tr>`
    }</tbody></table></div>
    ${list.length > IV.limit ? `<p class="small muted">Showing ${cnt(IV.limit)} of ${cnt(list.length)}. <a href="#" id="iv-more">Show all</a> · the download has every item.</p>` : ''}
    <p class="small muted">To correct a pack: download the Inventory Valuation, change Count unit / Qty per pack in the yellow cells and upload it with ⤒ Item master above. Your values win from then on; new items keep being added.</p>`;
  $('#iv-cat', host).onchange = e => { IV.cat = e.target.value; feRenderInvValuation(host); };
  const qi = $('#iv-q', host);
  qi.oninput = () => { clearTimeout(IV.t); IV.t = setTimeout(() => { IV.q = qi.value; feRenderInvValuation(host); const n = $('#iv-q', host); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
  $$('[data-iv]', host).forEach(b => { b.onclick = () => { IV.view = b.dataset.iv; feRenderInvValuation(host); }; });
  const more = $('#iv-more', host); if (more) more.onclick = e => { e.preventDefault(); IV.limit = 5000; feRenderInvValuation(host); };
  $$('tr[data-ivi]', host).forEach(tr => { tr.onclick = () => { const r = list[+tr.dataset.ivi]; if (r && r.source !== 'team') feDrillItem(r.key); }; });
  $('#iv-dl', host).onclick = () => feInvValSheet();
}
async function feInvValSheet() {
  const msg = feInvMsg;
  try {
    msg('Loading purchase history…');
    await feInvReady();
    for (let i = 0; i < 40 && (!FE.zoho.pos || !FE.ref.prices); i++) await new Promise(r => setTimeout(r, 250));
    const v = feInvValuation();
    if (!v) throw new Error('Purchases are still loading; try again');
    const ExcelJS = await feLoadExcelJS();
    const labels = {};
    Object.entries(v.counts).forEach(([b, c]) => { labels[b] = `count of ${feMonthName(c.month)}`; });
    const wb = FHInvVal.build(ExcelJS, Object.assign({}, v, { labels }));
    const buf = await wb.xlsx.writeBuffer();
    const name = `FoodHive-Inventory-Valuation-${v.today}.xlsx`;
    if (FE.invCapture) { FE.invCapture({ buf, model: v, name }); FE.invCapture = null; }
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    msg(`<span class="fe-ok">✓ Inventory Valuation: ${cnt(v.summary.items)} items, ${cnt(v.summary.review)} to review, stock AED ${feAmt(v.summary.stockTotal)}.</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// Live stock estimate per kitchen (FHErp): the last count, less what the sales
// since have used through the recipes; at the last count, the variance is the
// counted quantity less what the count before, plus its sales, had left.
function feLiveStockHtml() {
  const head = '<div class="panel fe-live" id="fe-live-stock" style="margin-top:14px"><div class="panel-head"><b>Live stock estimate</b> <span class="small muted">last count less what the sales since have used (recipes); variance = what the last count found against the estimate before it</span></div>';
  const rec = FE.ref.recipes;
  if (!rec || !Array.isArray(rec.rows)) return head + '<p class="muted small">Loading the recipes…</p></div>';
  if (!rec.rows.length) return head + '<p class="muted small">No recipe sheet yet. Upload one with ⤒ Recipes (menu item, ingredient, qty, unit). Until then no stock is estimated.</p></div>';
  const index = FHErp.recipeIndex(rec.rows);
  const okOrders = new Set((S.orders || []).filter(o => !o.cancelled).map(o => o.id));
  const lines = (S.lineItems || []).filter(x => x.type === 'Menu Item' && okOrders.has(x.orderId));
  const months = Object.keys(FE.inv.months || {}).sort().reverse();
  const f = n => (n == null || !isFinite(n) ? '–' : (+n).toLocaleString('en', { maximumFractionDigits: 2 }));
  let out = head;
  ['Motor City', 'Jaddaf'].forEach(loc => {
    const counts = months.map(m => FE.inv.months[m] && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).filter(c => c && c.countedOn && c.rows);
    if (!counts.length) { out += `<p class="small"><b>${esc(loc)}</b> · no count saved yet</p>`; return; }
    const last = counts[0], prev = counts[1] || null;
    const ll = lines.filter(x => x.location === loc).map(x => ({ item: x.item, qty: x.qty, location: loc, day: dkey(x.at) }));
    const { use, unmatched } = FHErp.usage(ll.filter(l => l.day > last.countedOn), index, { location: loc });
    const stock = FHErp.stockAt(last.rows.map(r => ({ location: loc, item: r.item, qty: r.qty, uom: r.uom })), use);
    // Variance at the last count: what the count before, plus the sales in between, should have left.
    const prevEst = new Map();
    if (prev) {
      const { use: u2 } = FHErp.usage(ll.filter(l => l.day > prev.countedOn && l.day <= last.countedOn), index, { location: loc });
      FHErp.stockAt(prev.rows.map(r => ({ location: loc, item: r.item, qty: r.qty, uom: r.uom })), u2).forEach(x => { if (x.status === 'ok') prevEst.set(FHErp.ingKey(x.item) + '|' + x.dim, x.estimate); });
    }
    const rows = stock.map(x => {
      const u = FHErp.unitOf(last.rows.find(r => r.item === x.item).uom);
      const cu = u ? u.f : 1;
      const pe = x.status === 'ok' && prev ? prevEst.get(FHErp.ingKey(x.item) + '|' + x.dim) : null;
      const varBase = pe != null ? x.counted_base - pe : null;
      return { item: x.item, status: x.status, counted: x.counted, used: x.status === 'ok' ? x.used / cu : null, estimate: x.status === 'ok' ? x.estimate / cu : null, variance: varBase != null ? varBase / cu : null };
    }).sort((a, b) => String(a.item).localeCompare(String(b.item)));
    const sizeless = rows.filter(r => r.status !== 'ok').length;
    const un = [...unmatched.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    out += `<p class="small" style="margin:8px 0 4px"><b>${esc(loc)}</b> · last count ${esc(hrDate(last.countedOn))}${prev ? ` · variance against the count before (${esc(hrDate(prev.countedOn))})` : ' · first count, no variance yet'}${sizeless ? ` · ${cnt(sizeless)} counted in box, pack or unknown units (not depleted)` : ''}</p>`;
    out += `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Counted</th><th scope="col" class="num">Used since</th><th scope="col" class="num">Estimate now</th><th scope="col" class="num">Variance at last count</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.item)}</td><td class="num">${f(r.counted)}</td><td class="num">${f(r.used)}</td><td class="num">${f(r.estimate)}</td><td class="num${r.variance < 0 ? ' fe-bad' : ''}">${f(r.variance)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No counted items.</td></tr>'}</tbody></table></div>`;
    if (un.length) out += `<p class="small muted">Sold with no recipe, not depleted: ${un.map(([k, q]) => `${esc(k)} (${f(q)})`).join(', ')}</p>`;
  });
  return out + '</div>';
}
function feRenderInventory() {
  const el = $('#fe-sec-proc-inventory');
  if (!el) return;
  feLoadInv();
  feLoadRef('items');
  feLoadRef('recipes');
  const I = FE.inv;
  const ks = feKitchens();
  const im = FE.ref.items;
  const savedState = im && im.rows && im.rows.length ? ` · uploaded: ${cnt(im.rows.length)} rows${im.savedAt ? ` (${esc(fbDate(im.savedAt))})` : ''}` : ` · built from the bills (no corrections uploaded)`;
  if (!I.loc || !ks.includes(I.loc)) I.loc = ks[0] || 'Motor City';
  if (!I.monthPicked) I.month = feRange()[1].slice(0, 7);
  const months = I.index ? Object.keys(I.index.months).sort().reverse() : [];
  const saved = months.flatMap(m => Object.entries(I.index.months[m]).filter(([loc]) => ks.includes(loc)).map(([loc, x]) => Object.assign({ month: m, loc }, x)));
  const cur = I.months[I.month] && I.months[I.month].counts && I.months[I.month].counts[I.loc];
  const sm = cur ? FHEntries.inventorySummary(cur) : null;
  const rows = cur ? cur.rows.filter(r => I.view === 'all' || (I.view === 'valued' ? r.status === 'valued' : r.status !== 'valued')) : [];
  const byCat = {};
  if (cur) cur.rows.forEach(r => { if (r.value > 0) byCat[r.stockCategory] = (byCat[r.stockCategory] || 0) + r.value; });
  const locOpts = FHEntries.BRANCHES.map(l => `<option${l === I.loc ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const plan = feInvCountPlan(I.loc, I.month);
  const countedOn = feMonthEnd(I.month);
  const locLabel = esc(I.loc);
  const monLabel = esc(feMonthName(I.month));
  el.innerHTML = `<div class="fe-inv-wrap">
    <!-- Header: branch, month, count date -->
    <div class="fe-inv-head">
      <div class="fe-inv-head-left">
        <h2 class="fe-inv-title" style="margin:0 0 2px 0; font-size:16px;">Inventory Count · <span class="fe-inv-branch">${locLabel}</span></h2>
        <p class="fe-inv-sub" style="margin:0; color:#6b7280; font-size:12px;">Counting period <b>${monLabel}</b> · count on <b>${hrDate(countedOn)}</b> (month end) · count in the UOM shown on each row</p>
      </div>
      <div class="fe-inv-head-act">
        <button type="button" class="btn-yellow" id="fe-inv-dl" title="Download the Excel count sheet for ${locLabel} · ${monLabel}">⤓ Inventory sheet</button>
        <label class="btn-yellow fe-inv-up" title="Upload a filled count file (Excel/CSV)">⤒ Upload count<input type="file" id="fe-inv-file" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow fe-inv-up" style="margin-left:6px" title="Upload the recipe sheet: menu item, ingredient, qty and unit (drives the live stock estimate and recipe cost)">⤒ Recipes<input type="file" id="fe-inv-recipes" accept=".xlsx,.xls,.csv" hidden></label>
        <label class="btn-yellow fe-inv-up" style="margin-left:6px" title="Upload corrections: the Inventory Valuation sheet (or the team's item master) with Count unit / Qty per pack fixed">⤒ Item master<input type="file" id="fe-inv-master" accept=".xlsx,.xls" hidden></label>
      </div>
    </div>

    <div class="fe-inv-bar">
      <label><span class="fe-inv-bar-label">Location</span><select id="fe-inv-loc">${locOpts}</select></label>
      <label><span class="fe-inv-bar-label">Month</span><input type="month" id="fe-inv-month" value="${esc(I.month)}"></label>
      <span id="fe-inv-msg" class="small">${FE.inv.msg || ''}</span>
      <span id="fe-inv-master-msg" class="small muted">Item master${savedState}</span>
    </div>

    <!-- KPI tiles: what the count looks like -->
    <div class="fe-inv-kpis">
      <div class="fe-inv-kpi"><span>Items to count</span><b>${plan.totalItems}</b><small>in ${plan.categories.length} categories</small></div>
      <div class="fe-inv-kpi"><span>Received this month</span><b>${plan.totalReceived ? feQty(plan.totalReceived) : '–'}</b><small>purchases in ${monLabel}</small></div>
      <div class="fe-inv-kpi"><span>Valued items</span><b>${sm ? sm.valued : 0}</b><small>${sm ? sm.items : 0} total · with a price</small></div>
      <div class="fe-inv-kpi"><span>Needs a price</span><b>${sm ? sm.items - sm.valued : 0}</b><small>fill Unit cost on the sheet</small></div>
      ${cur ? `<div class="fe-inv-kpi"><span>Closing stock value</span><b>AED ${feAmt(sm.value)}</b><small>${cnt(sm.valued)} of ${cnt(sm.items)} valued</small></div>` : ''}
    </div>

    <!-- Count plan: how the branch will count in the inventory sheet -->
    <div class="fe-inv-plan">
      <div class="fe-inv-plan-head">
        <h3 class="fe-inv-plan-title" style="margin:0 0 2px 0; font-size:13px;">How ${locLabel} will count · ${monLabel}</h3>
        <p class="fe-inv-plan-note" style="margin:0; color:#6b7280; font-size:11px;">Preview of the count sheet: every item bought, grouped by category, with opening (last count) and received this month. Type the Physical Count in the sheet.</p>
      </div>
      <div class="tbl-wrap">
        <table class="fe-table">
          <thead>
            <tr><th scope="col">Category</th><th scope="col">Item</th><th scope="col" class="num">Opening</th><th scope="col" class="num">Received</th><th scope="col">UOM</th><th scope="col">Pack</th></tr>
          </thead>
          <tbody>
            ${plan.categories.map(cat => {
              const subtotalOpen = cat.rows.reduce((a, r) => a + (r.opening || 0), 0);
              const subtotalRec = cat.rows.reduce((a, r) => a + (r.received || 0), 0);
              return `<tr class="fe-inv-cat"><td colspan="6">${esc(cat.cat)} &nbsp;·&nbsp; <b>${cat.rows.length}</b> item${cat.rows.length === 1 ? '' : 's'}</td></tr>` +
                cat.rows.map(r => `<tr><td>${esc(cat.cat)}</td><td><b>${esc(r.item)}</b></td><td class="num">${r.opening == null ? '–' : feQty(r.opening)}</td><td class="num">${r.received == null || r.received === 0 ? '–' : feQty(r.received)}</td><td>${esc(r.uom)}</td><td class="muted small">${esc(r.pack)}</td></tr>`).join('') +
                `<tr class="fe-inv-subtotal"><td></td><td><b>Subtotal · ${esc(cat.cat)}</b></td><td class="num"><b>${subtotalOpen ? feQty(subtotalOpen) : '–'}</b></td><td class="num"><b>${subtotalRec ? feQty(subtotalRec) : '–'}</b></td><td></td><td></td></tr>`;
            }).join('') || `<tr><td colspan="6" class="fe-empty-cell">No items to count for ${locLabel} in ${monLabel}. Download the sheet once purchases exist for this branch.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Inventory Valuation (item master from the dashboard's data) -->
    <div class="iv-wrap" id="fe-iv"></div>

    <!-- Saved counts -->
    ${saved.length ? `<div class="hr-h">Saved counts</div><div class="tbl-wrap"><table class="fe-table" id="fe-inv-saved"><thead><tr><th scope="col">Month</th><th scope="col">Location</th><th scope="col">Counted on</th><th scope="col" class="num">Items</th><th scope="col" class="num">Closing value (AED)</th><th scope="col">Saved</th><th scope="col"></th></tr></thead><tbody>${saved.map((x, i) => `<tr class="fe-click${x.month === I.month && x.loc === I.loc ? ' fe-on' : ''}" data-i="${i}"><td>${esc(feMonthName(x.month))}</td><td>${esc(x.loc)}</td><td>${x.countedOn ? hrDate(x.countedOn) : ''}</td><td class="num">${cnt(x.items || 0)}</td><td class="num">${feAmt(x.value || 0)}</td><td>${x.savedAt ? new Date(x.savedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</td><td class="fe-act"><button type="button" class="fe-ico" data-del="${i}" title="Delete this count">🗑</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="fe-empty-box"><p><b>No inventory count uploaded yet${I.index ? '' : ' (loading…)'}.</b> Download the inventory sheet for a location, count it, and upload it here.</p></div>`}

    <!-- Current count detail -->
    ${cur ? `<div class="hr-h">${locLabel} · ${monLabel} · counted ${hrDate(cur.countedOn)} · ${esc(cur.fileName || '')}</div>
      <div class="fe-po-tiles">
        <div class="fe-po-tile"><span>Closing stock value</span><b>AED ${feAmt(sm.value)}</b><small>${cnt(sm.valued)} of ${cnt(sm.items)} items valued</small></div>
        <div class="fe-po-tile"><span>Needs a price</span><b>${cnt(sm.noMatch + sm.unit)}</b><small>${cnt(sm.noMatch)} not bought · ${cnt(sm.unit)} another unit</small></div>
        ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([c, v]) => `<div class="fe-po-tile"><span>${esc(c)}</span><b>AED ${feAmt(v)}</b></div>`).join('')}
      </div>
      <div class="fe-subtabs">${[['all', 'All', sm.items], ['valued', 'Valued', sm.valued], ['need', 'Needs a price', sm.items - sm.valued]].map(([k, l, n]) => `<button type="button" class="fe-subtab${I.view === k ? ' on' : ''}" data-v="${k}">${l} <span class="fe-tab-n">${cnt(n)}</span></button>`).join('')}</div>
      ${sm.items - sm.valued ? `<p class="muted small">To price the rest: download the inventory sheet (it carries this count), fill <b>Unit cost (AED)</b> per counted unit, and upload it again.</p>` : ''}
      <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col">Sheet</th><th scope="col">Stock category</th><th scope="col" class="num">Count</th><th scope="col">Unit</th><th scope="col">Matched purchase</th><th scope="col" class="num">Price</th><th scope="col">Price per</th><th scope="col">Priced from</th><th scope="col" class="num">Value (AED)</th></tr></thead><tbody>${rows.slice(0, 1500).map(r => `<tr><td><b>${esc(r.item)}</b></td><td class="muted small">${esc(r.sheet || '')}</td><td>${esc(r.stockCategory)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="small">${feInvBasis(r)}${feInvStatus(r)}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : (I.index ? `<p class="muted small">No count saved for ${locLabel} in ${monLabel}.</p>` : '')}
  </div>`;
  $('#fe-inv-loc', el).onchange = e => { I.loc = e.target.value; feRenderInventory(); };
  $('#fe-inv-month', el).onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { I.month = e.target.value; I.monthPicked = true; feRenderInventory(); } };
  $('#fe-inv-dl', el).onclick = () => feInvSheet(I.loc, I.month);
  $('#fe-inv-file', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feInvUpload(f); };
  $('#fe-inv-master', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('items', f); };
  $('#fe-inv-recipes', el).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) feUploadRef('recipes', f); };
  el.insertAdjacentHTML('beforeend', feLiveStockHtml());
  feRenderInvValuation($('#fe-iv', el));
  $$('#fe-inv-saved tr[data-i]', el).forEach(tr => { tr.onclick = e => { if (e.target.closest('[data-del]')) return; const x = saved[+tr.dataset.i]; I.month = x.month; I.monthPicked = true; I.loc = x.loc; feRenderInventory(); }; });
  $$('[data-del]', el).forEach(b => { b.onclick = () => feInvDelete(saved[+b.dataset.del], b); });
  $$('.fe-subtab[data-v]', el).forEach(b => { b.onclick = () => { I.view = b.dataset.v; feRenderInventory(); }; });
}
// Waits for every month's purchases (prices) before valuing.
function feInvReady() {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => { if (feAllProcReady()) resolve(); else if (Date.now() - t0 > 45000) reject(new Error('Purchase history did not load; try again')); else setTimeout(tick, 400); };
    tick();
  });
}
async function feInvUpload(file) {
  const msg = feInvMsg;
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet reader has not loaded; reload the page');
    msg(`Reading ${esc(file.name)}…`);
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const parsed = FHEntries.parseInventory(wb.SheetNames.map(n => ({ name: n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, blankrows: false, defval: '' }) })), file.name);
    if (parsed.error) throw new Error(parsed.error);
    msg('Loading purchase prices…');
    await feInvReady();
    if (!FE.ref.prices) feLoadRef('prices');
    msg('');
    feInvPreview(parsed, file.name);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// Preview: location and month as read from the file, to confirm or change.
function feInvPreview(parsed, fileName) {
  const I = FE.inv;
  const st = { loc: parsed.location || '', month: parsed.month || I.month };
  const draw = () => {
    const countedOn = feMonthEnd(st.month);
    const valued = st.loc ? FHEntries.valueInventory(parsed.rows, feInvCatalog(st.loc).items, countedOn, FE.ref.prices, feInvMaster()) : [];
    const v = valued.filter(r => r.status === 'valued');
    const by = {}; v.forEach(r => { by[r.stockCategory] = (by[r.stockCategory] || 0) + r.value; });
    const exists = st.loc && I.index && I.index.months[st.month] && I.index.months[st.month][st.loc];
    const body = $('#kpiModalBody');
    body.innerHTML = `<div class="fe-inv-prev">
      <p class="small">Read <b>${cnt(parsed.rows.length)}</b> counted items from ${parsed.sheets.map(n => `"${esc(n)}"`).join(', ')}${parsed.skipped.length ? ` · skipped ${parsed.skipped.map(esc).join(', ')}` : ''}.</p>
      <div class="fe-inv-bar">
        <label>Location ${parsed.location ? '<span class="fe-ok small">read from the file</span>' : '<span class="fe-warn small">not in the file: pick one</span>'}<select id="fe-invp-loc"><option value="">Choose…</option>${FHEntries.BRANCHES.map(l => `<option${l === st.loc ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Month ${parsed.month ? '<span class="fe-ok small">read from the file</span>' : '<span class="fe-warn small">not in the file</span>'}<input type="month" id="fe-invp-month" value="${esc(st.month)}"></label>
        <span class="small muted">Counted on ${hrDate(countedOn)} (month end)</span>
      </div>
      ${st.loc ? `<div class="fe-po-tiles"><div class="fe-po-tile"><span>Closing stock value</span><b>AED ${feAmt(v.reduce((a, r) => a + r.value, 0))}</b><small>${cnt(v.length)} of ${cnt(valued.length)} items valued</small></div>${Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, x]) => `<div class="fe-po-tile"><span>${esc(c)}</span><b>AED ${feAmt(x)}</b></div>`).join('')}</div>
        <p class="small muted">${cnt(valued.filter(r => r.basis === 'last').length)} at the last price paid · ${cnt(valued.filter(r => r.basis === 'approved').length)} at the approved list price · ${cnt(valued.filter(r => r.basis === 'sheet').length)} at the sheet's unit cost · ${cnt(valued.filter(r => r.status === 'unit').length)} counted in another unit than bought · ${cnt(valued.filter(r => r.status === 'no-match').length)} not bought on the dashboard (no value until priced).</p>
        <div class="tbl-wrap" style="max-height:300px"><table class="fe-table"><thead><tr><th scope="col">Item</th><th scope="col" class="num">Count</th><th scope="col">Unit</th><th scope="col">Matched purchase</th><th scope="col" class="num">Price</th><th scope="col">Price per</th><th scope="col" class="num">Value</th></tr></thead><tbody>${valued.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 60).map(r => `<tr><td>${esc(r.item)}</td><td class="num">${feQty(r.qty)}</td><td>${esc(r.uom || '')}</td><td>${esc(r.matched || '')}${feInvStatus(r) ? ' ' + feInvStatus(r) : ''}</td><td class="num">${r.price != null ? fePrice(r.price) : ''}</td><td>${esc(r.priceUnit || '')}</td><td class="num">${r.value != null ? feAmt(r.value) : '–'}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${exists ? `<p class="fe-warn small">A count for ${esc(st.loc)} · ${esc(feMonthName(st.month))} is already saved: saving replaces it.</p>` : ''}
      <div class="fe-inv-bar"><button type="button" class="btn-yellow" id="fe-invp-save"${st.loc ? '' : ' disabled'}>Save count for ${esc(st.loc || '…')} · ${esc(feMonthName(st.month))}</button><span id="fe-invp-msg" class="small"></span></div>
    </div>`;
    $('#fe-invp-loc').onchange = e => { st.loc = e.target.value; draw(); };
    $('#fe-invp-month').onchange = e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { st.month = e.target.value; draw(); } };
    $('#fe-invp-save').onclick = async () => {
      const b = $('#fe-invp-save'); b.disabled = true; $('#fe-invp-msg').textContent = 'Saving…';
      try {
        const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inv: { month: st.month, location: st.loc, countedOn, fileName, rows: valued } }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || 'HTTP ' + res.status);
        I.loc = st.loc; I.month = st.month; I.monthPicked = true; I.view = 'all';
        feInvReset();
        $('#kpiModal').hidden = true;
        render();
        feInvMsg(`<span class="fe-ok">✓ Saved ${cnt(j.summary.items)} items for ${esc(st.loc)} · ${esc(feMonthName(st.month))}: AED ${feAmt(j.summary.value)}.</span>`);
      } catch (e) { b.disabled = false; $('#fe-invp-msg').innerHTML = `<span class="fe-bad">${esc(e.message)}</span>`; }
    };
  };
  openKpiModal(`Inventory count · ${fileName}`, 'Check the location and month, then save. Nothing is saved until you press Save.');
  draw();
}
async function feInvDelete(x, btn) {
  if (btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Delete?'; btn.title = 'Click again to delete this count'; setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ''; btn.textContent = '🗑'; } }, 4000); return; }
  try {
    const res = await pinFetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inv: { month: x.month, location: x.loc, delete: true } }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    feInvReset(); render();
  } catch (e) { feInvMsg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
// The inventory sheet for one location and month: every item bought there
// (unit and last price paid), plus anything in its latest earlier count. The
// title names the location and month, so the upload reads them back.
// Professional count sheet (public/inventory-sheet.js): ExcelJS loads on the first click only.
function feLoadExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (!FE.excelLib) FE.excelLib = new Promise((ok, fail) => {
    const el = document.createElement('script');
    el.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    el.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'; el.crossOrigin = 'anonymous';
    el.onload = () => (window.ExcelJS ? ok(window.ExcelJS) : fail(new Error('Excel library did not load')));
    el.onerror = () => { FE.excelLib = null; fail(new Error('Could not load the Excel library')); };
    document.head.appendChild(el);
  });
  return FE.excelLib;
}
async function feInvSheet(loc, month) {
  const msg = feInvMsg;
  let ExcelJS = null;
  try { ExcelJS = typeof FHInvSheet !== 'undefined' ? await feLoadExcelJS() : null; } catch (_) { ExcelJS = null; }
  if (!ExcelJS) return feInvSheetPlain(loc, month);
  try {
    msg('Loading purchase history…');
    await feInvReady();
    // One item list for both branches (the user's choice): every purchase of either kitchen.
    const items = FHEntries.itemCatalog(Object.values(feProcDocs()).flatMap(d => d.purchases || []).filter(r => r.location !== 'Group')).items;
    // Each branch's latest saved count before this month gives the opening quantities.
    const counts = {};
    FHEntries.BRANCHES.forEach(b => {
      const pm = Object.keys(FE.inv.months).filter(m => m < month && FE.inv.months[m].counts && FE.inv.months[m].counts[b]).sort().pop();
      if (pm) counts[b] = FE.inv.months[pm].counts[b].rows;
    });
    // UOM and pack sizes: purchase orders and the approved price list fill what Zoho bills leave blank.
    feLoadPos(); if (!FE.ref.prices) feLoadRef('prices'); feLoadRef('items');
    for (let i = 0; i < 40 && (!FE.zoho.pos || !FE.ref.prices); i++) await new Promise(r => setTimeout(r, 250));
    const poLines = ((FE.zoho.pos && FE.zoho.pos.pos) || []).flatMap(p => p.lines || []);
    const priceList = (FE.ref.prices && FE.ref.prices.rows) || [];
    const master = feInvMaster();
    const model = FHInvSheet.model({ items, counts, branch: loc, month, today: dkey(Date.now()), poLines, priceList, master });
    const wb = FHInvSheet.build(ExcelJS, model);
    const buf = await wb.xlsx.writeBuffer();
    if (FE.invCapture) { FE.invCapture({ buf, model }); FE.invCapture = null; }
    else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = model.fileName; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    msg(`<span class="fe-ok">✓ ${cnt(model.items)} items in ${model.sections.length} categories (${cnt(model.priced)} with a last price, ${cnt(model.withUom)} with a UOM, ${cnt(model.withPack)} with a pack size).</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}
async function feInvSheetPlain(loc, month) {
  const msg = feInvMsg;
  try {
    if (typeof XLSX === 'undefined') throw new Error('The spreadsheet writer has not loaded; reload the page');
    msg('Loading purchase history…');
    await feInvReady();
    const end = feMonthEnd(month);
    const cat = feInvCatalog(loc).items.filter(it => (it.history || []).some(h => h.date <= end));
    // Latest count of this location up to this month.
    const prevM = Object.keys(FE.inv.months).filter(m => m <= month && FE.inv.months[m].counts && FE.inv.months[m].counts[loc]).sort().pop();
    const prev = prevM ? FE.inv.months[prevM].counts[loc].rows : [];
    // Each earlier counted row sits on the purchase it was matched to (else its own name).
    const prevBy = new Map(prev.map(r => [FHEntries.itemKey(r.matched || r.item), r]));
    const rows = cat.map(it => {
      const u = it.mainUnit;
      const last = (it.history || []).find(h => h.unit === u && h.date <= end);
      // An earlier count joins this row only when it was counted (or converted) in this unit.
      let p = prevBy.get(it.key);
      const unit = String(u || 'unit').split(' · ')[0];
      if (p && !(p.priceUnit === u || (p.basis === 'sheet' && p.priceUnit === unit))) p = null;
      if (p) prevBy.delete(it.key);
      const lastQty = p ? (p.basis === 'sheet' || p.qtyInUnit == null ? p.qty : p.qtyInUnit) : '';
      return [p && p.sku || '', it.name, FHEntries.invCategory('', it.category, it.name), unit, last ? last.price : '', u || '', last ? last.date : '', last ? last.supplier : '', lastQty, p && p.basis === 'sheet' ? p.price : (last ? last.price : ''), '', ''];
    }).sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[1]).localeCompare(String(b[1])));
    // Counted before but never bought on the dashboard: kept with their own unit and cost.
    prevBy.forEach(p => rows.push([p.sku || '', p.item, p.stockCategory || '', p.uom || '', '', '', '', '', p.qty, p.basis === 'sheet' ? p.price : '', '', 'Not bought on the dashboard: fill Unit cost']));
    const head = ['SKU', 'Item Name', 'Category', 'UOM', 'Last price (AED ex-VAT)', 'Price per', 'Last bought', 'Supplier', `Last count${prevM ? ' (' + feMonthName(prevM) + ')' : ''}`, 'Unit cost (AED)', 'Physical Count', 'Note'];
    const ws = {};
    const put = (r, c, cell) => { ws[XLSX.utils.encode_cell({ r, c })] = cell; };
    put(0, 0, { t: 's', v: `FoodHive | ${loc} | ${feMonthName(month)} Inventory`, s: { font: { bold: true, sz: 13 }, fill: { fgColor: { rgb: 'FDCB3C' } } } });
    put(1, 0, { t: 's', v: `Count in the UOM shown. Unit cost is per UOM (ex-VAT), prefilled with the last price paid; change it if the unit or price differs. Leave Physical Count blank for items not counted. Upload on Procurement & Sales → Inventory.`, s: { font: { italic: true, sz: 9 } } });
    head.forEach((h, c) => put(2, c, { t: 's', v: h, s: XLS_HEADER_STYLE }));
    rows.forEach((row, i) => row.forEach((v, c) => {
      if (v === '' || v == null) return;
      const num = typeof v === 'number';
      put(3 + i, c, num ? { t: 'n', v, z: c === 4 || c === 9 ? '#,##0.00##' : '#,##0.###' } : { t: 's', v: String(v) });
    }));
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 2 + Math.max(rows.length, 1), c: head.length - 1 } });
    ws['!cols'] = [10, 46, 20, 8, 12, 16, 12, 28, 12, 12, 13, 30].map(w => ({ wch: w }));
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: head.length - 1 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: head.length - 1 } }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${loc} ${month}`.slice(0, 31));
    XLSX.writeFile(wb, `FoodHive-Inventory-${loc.replace(/\s+/g, '')}-${month}.xlsx`);
    msg(`<span class="fe-ok">✓ ${cnt(rows.length)} items in the sheet.</span>`);
  } catch (e) { msg(`<span class="fe-bad">${esc(e.message)}</span>`); }
}

function feAllProcReady() {
  feLoadIndex();
  if (!FE.zoho.state || !FE.index) return false; // both arrive with the page's first loads
  const ms = feAllProcMonths();
  feLoadZoho(ms);
  const need = ms.filter(m => !(m in FE.docs.proc) && !FE.pending.has('proc' + m));
  if (need.length && Date.now() - FE.failedAt > 30000) feFetch('proc', need).then(() => { if (PROC_PAGES.includes(S.page) || S.page === 'itemcost') render(); }, () => {});
  return ms.every(m => m in FE.docs.proc && m in FE.zoho.proc);
}
let feItemsKey = '', feItemsCat = null;
function feItemCatalog() {
  const [from, to] = feRange();
  const kitchen = S.f.location;
  const key = [FE.ver, Object.keys(FE.docs.proc).length, Object.keys(FE.zoho.proc).length, from, to, JSON.stringify(kitchen)].join('|');
  if (key === feItemsKey && feItemsCat) return feItemsCat;
  const rows = Object.values(feProcDocs()).flatMap(d => d.purchases || [])
    .filter(r => (r.location === 'Group' ? kitchen === 'All' : eq(r.location, kitchen)));
  feItemsKey = key;
  feItemsCat = FHEntries.itemCatalog(rows, from, to);
  feItemsCat.months = feAllProcMonths();
  return feItemsCat;
}
const feQty = n => (n == null ? '' : Number(n).toLocaleString(LOCALE, { maximumFractionDigits: 3 }));
// Unit prices under AED 1 (cups, lids) keep 3 decimals so small changes show.
const fePrice = n => (n == null || !isFinite(n) ? '–' : n < 1 ? n.toFixed(3) : feAmt(n));
const feQtyUnits = (units, k) => units.filter(u => u[k] > 0).map(u => `${feQty(u[k])} ${esc(u.unit)}`).join(' · ') || '–';
// A price change: up is red, down green; over +100% is usually a different
// pack size under the same name (same rule as the Price Changes table).
function feChg(c, { plain } = {}) {
  if (c == null || !isFinite(c)) return '<span class="muted">–</span>';
  if (Math.abs(c) < 0.0005) return '<span class="muted">no change</span>';
  const txt = `${c > 0 ? '▲ +' : '▼ '}${pc(c, 1)}`;
  if (plain) return txt;
  return c > 1 ? `<span class="fe-warn" title="Over +100%: probably a different pack size under the same name. Check the unit on the bill.">${txt} · check pack size</span>`
    : `<span class="${c > FHEntries.PRICE_RISE ? 'fe-bad' : c < 0 ? 'fe-ok' : ''}">${txt}</span>`;
}
FE.itemSort = { k: 'spendAll', dir: -1 };
document.addEventListener('input', e => { if (e.target && e.target.id === 'fe-item-q') feRenderItems(); });
// Bill lines in a modal: date, supplier, invoice, Zoho description, amount
// and the category each was given (with why, for Other Food and lines that
// name no item). Used by "What's in Other Food" and the no-item-name rows.
function feLinesModal(title, sub, rows) {
  const lt = p => (p.qty || 0) * (p.unitCost || 0);
  const list = rows.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || lt(b) - lt(a));
  const tot = list.reduce((a, p) => a + lt(p), 0);
  const how = p => (p.category === 'Other Food' ? `Other Food · ${FHEntries.otherFoodReason(p)}` : `${p.category}${p.catBy === 'supplier' ? ' (by supplier)' : ''}`);
  feModal(title, `${cnt(list.length)} lines · AED ${feAmt(tot)} ex-VAT${sub ? ' · ' + sub : ''}`, `<div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Invoice</th><th scope="col">Kitchen</th><th scope="col">Line on the bill</th><th scope="col" class="num">Amount</th><th scope="col">Counted as</th></tr></thead><tbody>${
    list.map(p => `<tr><td>${hrDate(p.date)}</td><td>${esc(p.supplier || '')}</td><td>${esc(p.invoiceNo || '')}</td><td>${esc(p.location || '')}</td><td>${esc(p.item || '')}</td><td class="num">${feAmt(lt(p))}</td><td class="small">${esc(how(p))}</td></tr>`).join('')
  }<tr class="fe-total"><td colspan="5">Total</td><td class="num">${feAmt(tot)}</td><td></td></tr></tbody></table></div>`);
  $('#kpiModal').classList.add('fe-wide');
}
// What's in Other Food (8 Dec 2026, the user asked that "Other" say what is
// in it): each line still there, by reason (FHEntries.otherFoodReason), with
// its amount, lines and biggest suppliers; a row opens its bill lines.
function feRenderOtherFood(cg) {
  const panel = $('#fe-otherfood-panel'), tb = $('#fe-otherfood');
  if (!panel || !tb) return;
  const rows = (cg.purchases || []).filter(p => p.category === 'Other Food');
  panel.hidden = !rows.length;
  if (!rows.length) return;
  const lt = p => (p.qty || 0) * (p.unitCost || 0);
  const all = rows.reduce((a, p) => a + lt(p), 0);
  const WHY = {
    'No item names on the bill': 'A lump sum ("COGS", "Foodstuff supply, see invoice"): the supplier has no itemised bills to take a food group from. Ask for item lines in Zoho.',
    'Freight & invoice adjustments': 'Delivery charges and rounding or adjustment lines on food bills.',
    'Not food, booked to cost of goods': 'Services, equipment or uniforms booked to a cost-of-goods account in Zoho; they belong in expenses.',
    'Item name not recognised': 'A food item whose name matches no food group yet.'
  };
  const groups = FHEntries.OTHER_FOOD_REASONS.map(r => {
    const rs = rows.filter(p => FHEntries.otherFoodReason(p) === r);
    const sup = {}; rs.forEach(p => { sup[p.supplier || '(no supplier)'] = (sup[p.supplier || '(no supplier)'] || 0) + lt(p); });
    return { r, rs, amt: rs.reduce((a, p) => a + lt(p), 0), top: Object.entries(sup).sort((a, b) => b[1] - a[1]).slice(0, 3) };
  }).filter(g => g.rs.length);
  tb.innerHTML = `<thead><tr><th scope="col">Why it is in Other Food</th><th scope="col" class="num">Amount</th><th scope="col" class="num">Share</th><th scope="col" class="num">Lines</th><th scope="col">Biggest suppliers</th><th scope="col">What it means</th></tr></thead><tbody>${
    groups.map((g, i) => `<tr data-key="${i}" class="fe-click" title="Click for its bill lines"><td>${esc(g.r)}</td><td class="num">${feAmt(g.amt)}</td><td class="num">${pc(g.amt / all, 1)}</td><td class="num">${cnt(g.rs.length)}</td><td class="small">${g.top.map(([k, v]) => `${esc(k)} ${feAmt(v)}`).join(' · ')}</td><td class="small muted">${esc(WHY[g.r] || '')}</td></tr>`).join('')
  }<tr class="fe-total"><td>Other Food</td><td class="num">${feAmt(all)}</td><td class="num">${pc(1, 0)}</td><td class="num">${cnt(rows.length)}</td><td colspan="2"></td></tr></tbody>`;
  tb.onclick = e => { const tr = e.target.closest('tr[data-key]'); if (!tr) return; const g = groups[+tr.dataset.key]; feLinesModal(`Other Food · ${g.r}`, WHY[g.r], g.rs); };
}
function feRenderItems() {
  const tb = $('#fe-items'), note = $('#fe-items-note');
  if (!tb) return;
  const ready = feAllProcReady();
  if (!ready) {
    note.textContent = 'Loading every purchase since the first Zoho bill…';
    tb.innerHTML = '';
    return;
  }
  const cat = feItemCatalog();
  const [from, to] = feRange();
  const q = (($('#fe-item-q') || {}).value || '').trim().toLowerCase();
  let list = cat.items;
  if (q) list = list.filter(it => it.name.toLowerCase().includes(q) || it.names.some(n => n.name.toLowerCase().includes(q)) || it.suppliers.some(s => s.supplier.toLowerCase().includes(q)) || String(it.category).toLowerCase().includes(q));
  const main = it => it.units[0];
  const sorters = {
    name: it => it.name.toLowerCase(), category: it => String(it.category), supplierCount: it => it.supplierCount,
    qtyRange: it => main(it).qtyRange, qtyAll: it => main(it).qtyAll, spendRange: it => it.spendRange, spendAll: it => it.spendAll,
    latest: it => main(it).latest.price, change: it => (main(it).change == null ? -Infinity : main(it).change)
  };
  const { k, dir } = FE.itemSort;
  const val = sorters[k] || sorters.spendAll;
  list = list.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.spendAll - a.spendAll; });
  const m0 = cat.months[0];
  note.innerHTML = `${cnt(cat.items.length)} items bought since ${feMonthLabel(m0)}${q ? `, ${cnt(list.length)} matching` : ''}. <b>Click an item</b> for every supplier, the quantity bought and each price change. "Selected dates" is ${shortDay(from)} – ${shortDay(to)}; "all time" is every purchase since ${feMonthLabel(m0)}. The same item from different suppliers is matched by name (pack sizes, case and plurals ignored); quantities and prices are kept per unit and never mixed. Prices are per unit, ex-VAT.${cat.generic.lines ? ` ${cnt(cat.generic.lines)} bill lines with no item name ("COGS", "Foodstuff supply, see invoice"), ${money(cat.generic.spendAll)} all time, are in the totals but not listed: <button type="button" class="fe-link" id="fe-items-generic">show them for the selected dates</button>.` : ''}`;
  const gb = $('#fe-items-generic');
  if (gb) gb.onclick = () => feLinesModal('Bill lines with no item name', `${shortDay(from)} – ${shortDay(to)} · Zoho bills that give a total without listing items; each is counted under the supplier's usual food group, or Other Food when the supplier has no itemised bills`, feRows('proc', 'purchases', { from, to, loc: S.f.location }).filter(p => FHEntries.isGenericLine(p)));
  const th = (key, label, num) => `<th scope="col" class="fe-sort${num ? ' num' : ''}${k === key ? ' fe-sorted' : ''}" data-s="${key}" title="Sort">${label}${k === key ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`;
  const shown = list.slice(0, 1000);
  const pix = fePriceIx();
  tb.innerHTML = `<thead><tr>${th('name', 'Item')}${th('category', 'Category')}${th('supplierCount', 'Suppliers', 1)}${th('qtyRange', 'Qty · selected dates', 1)}${th('qtyAll', 'Qty · all time', 1)}${th('spendAll', 'Spend · all time', 1)}${th('latest', 'Latest price', 1)}${th('change', 'First → latest', 1)}<th scope="col">Cheapest now</th>${pix ? '<th scope="col" class="num" title="Lowest price on the approved price list, and its recommended supplier">Approved price</th>' : ''}</tr></thead><tbody>${
    shown.length ? shown.map(it => {
      const u = main(it);
      const multiUnit = it.units.length > 1 ? ` <span class="muted small" title="Bought in ${it.units.length} units or pack sizes, priced separately; this column shows ${esc(u.unit)}. Click for all of them.">+${it.units.length - 1} more</span>` : '';
      const cheap = u.cheapest && u.suppliersNow > 1 ? `${esc(u.cheapest.supplier)} · ${fePrice(u.cheapest.price)}` : '<span class="muted">one supplier</span>';
      return `<tr class="fe-click" data-key="${esc(it.key)}" title="Open ${esc(it.name)}"><td>${esc(it.name)}${it.names.length > 1 ? ` <span class="muted small" title="${esc(it.names.map(n => n.name).join(' / '))}">(${it.names.length} names)</span>` : ''}</td><td>${esc(it.category || '')}</td><td class="num">${it.supplierCount}</td><td class="num">${feQtyUnits(it.units, 'qtyRange')}</td><td class="num">${feQtyUnits(it.units, 'qtyAll')}</td><td class="num">${feAmt(it.spendAll)}</td><td class="num">${fePrice(u.latest.price)} <span class="muted small">/${esc(u.unit)}</span>${multiUnit}</td><td class="num">${feChg(u.change)}</td><td>${cheap}</td>${pix ? (() => { const ap = feApprovedOf(it, pix); return ap ? `<td class="num" title="${esc('Price list: ' + ap.item + (ap.pack ? ' (' + ap.pack + ')' : ''))}">${fePrice(ap.lowest)} ${feVsApproved(u.latest.price, ap)}<div class="small muted">${esc(ap.recommended)}</div></td>` : '<td class="num muted">–</td>'; })() : ''}</tr>`;
    }).join('') : `<tr><td colspan="${pix ? 10 : 9}" class="fe-empty">${q ? 'No item or supplier matches the search.' : 'No purchases with an item name yet.'}</td></tr>`
  }</tbody>`;
  if (list.length > shown.length) note.innerHTML += ` Showing the first ${shown.length}; search to find the rest.`;
  $$('th.fe-sort', tb).forEach(h => { h.onclick = () => { const s = h.dataset.s; FE.itemSort = { k: s, dir: FE.itemSort.k === s ? -FE.itemSort.dir : (s === 'name' || s === 'category' ? 1 : -1) }; feRenderItems(); }; });
  $$('tbody tr.fe-click', tb).forEach(tr => { tr.onclick = () => feDrillItem(tr.dataset.key); });
}
const feMonthLabel = m => { const d = new Date(m + '-01T00:00:00Z'); return d.toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }); };
// The item's full detail, in one click.
function feDrillItem(keyOrName) {
  if (!feAllProcReady()) {
    feModal('Loading item…', '', '<p class="muted">Loading every purchase since the first Zoho bill. This opens by itself in a moment.</p>');
    const t0 = Date.now();
    const wait = () => { if (feAllProcReady()) feDrillItem(keyOrName); else if (Date.now() - t0 < 30000 && !$('#kpiModal').hidden) setTimeout(wait, 400); };
    setTimeout(wait, 400);
    return;
  }
  const cat = feItemCatalog();
  const key = FHEntries.itemKey(keyOrName);
  const it = cat.items.find(x => x.key === keyOrName) || cat.items.find(x => x.key === key);
  if (!it) { feModal('Item', '', `<p class="muted">No purchases of "${esc(keyOrName)}" with an item name${S.f.location !== 'All' ? ' for this Branch' : ''}.</p>`); return; }
  const [from, to] = feRange();
  const m0 = feMonthLabel(cat.months[0]);
  const card = (label, value, sub) => `<div class="fe-it-card"><div class="kh">${label}</div><div class="fe-it-v">${value}</div>${sub ? `<div class="muted small">${sub}</div>` : ''}</div>`;
  const unitBlocks = it.units.map(u => {
    const gap = u.cheapest && u.dearest && u.suppliersNow > 1 ? u.dearest.price - u.cheapest.price : null;
    return `<div class="fe-it-unit">${it.units.length > 1 ? `<div class="fe-it-uh">Per ${esc(u.unit)}</div>` : ''}<div class="fe-it-cards">
      ${card('Qty · selected dates', `${feQty(u.qtyRange)} ${esc(u.unit)}`, `${money(u.spendRange)} spent, ${shortDay(from)} – ${shortDay(to)}`)}
      ${card('Qty · all time', `${feQty(u.qtyAll)} ${esc(u.unit)}`, `${money(u.spendAll)} spent since ${m0}`)}
      ${card('First price', `${fePrice(u.first.price)}`, `${shortDay(u.first.date)} · ${esc(u.first.supplier)}`)}
      ${card('Latest price', `${fePrice(u.latest.price)}`, `${shortDay(u.latest.date)} · ${esc(u.latest.supplier)}`)}
      ${card('First → latest', feChg(u.change), u.change != null && Math.abs(u.change) >= 0.0005 ? `${u.latest.price >= u.first.price ? '+' : ''}${fePrice(u.latest.price - u.first.price)} per ${esc(u.unit)}` : '')}
      ${card('Cheapest vs dearest now', gap != null ? `${esc(u.cheapest.supplier)} · ${fePrice(u.cheapest.price)}` : '<span class="muted">one supplier</span>', gap != null ? `${esc(u.dearest.supplier)} ${fePrice(u.dearest.price)}: ${fePrice(gap)} more per ${esc(u.unit)} (${pc(gap / u.cheapest.price, 1)})` : (u.cheapest ? `${esc(u.cheapest.supplier)} only` : ''))}
    </div></div>`;
  }).join('');
  // The cheapest supplier now in each unit is tinted green (only with a choice of suppliers).
  const isBest = s => { const u = it.units.find(x => x.unit === s.unit); return !!(u && u.suppliersNow > 1 && u.cheapest && u.cheapest.supplier === s.supplier); };
  const supRows = it.suppliers.map(s => `<tr${isBest(s) ? ' class="fe-it-best" title="Cheapest now for this unit"' : ''}><td>${esc(s.supplier)}</td><td>${esc(s.unit)}</td><td class="num">${s.buys}</td><td class="num">${feQty(s.qtyRange)}</td><td class="num">${feQty(s.qtyAll)}</td><td class="num">${feAmt(s.spendAll)}</td><td class="num">${fePrice(s.avg)}</td><td class="num">${fePrice(s.min)}</td><td class="num">${fePrice(s.max)}</td><td class="num">${fePrice(s.first.price)} <span class="muted small">${shortDay(s.first.date)}</span></td><td class="num">${fePrice(s.latest.price)} <span class="muted small">${shortDay(s.latest.date)}</span></td><td class="num">${feChg(s.change)}</td></tr>`).join('');
  const histRows = it.history.map(h => `<tr${h.inRange ? '' : ' class="fe-it-out"'}><td>${shortDay(h.date)}</td><td>${esc(h.supplier)}</td><td>${esc(h.invoiceNo)}</td><td>${esc(h.item)}</td><td class="num">${feQty(h.qty)} ${esc(h.unit)}</td><td class="num">${fePrice(h.price)}</td><td class="num">${feAmt(h.spend)}</td><td class="num">${h.prevPrice == null ? '<span class="muted">first buy</span>' : `${fePrice(h.prevPrice)} → ${fePrice(h.price)}`}</td><td class="num">${h.prevPrice == null ? '' : feChg(h.change)}</td><td>${h.location ? esc(h.location) : ''}</td></tr>`).join('');
  const names = it.names.map(n => `<li><b>${esc(n.name)}</b> <span class="muted">— ${n.suppliers.map(esc).join(', ')}</span></li>`).join('');
  const html = `<div class="fe-item">
    <p class="muted small">${esc(it.category || '')} · ${it.supplierCount} supplier${it.supplierCount === 1 ? '' : 's'} · ${cnt(it.buys)} purchase${it.buys === 1 ? '' : 's'} since ${m0} (${cnt(it.buysRange)} in the selected dates)${S.f.location !== 'All' ? ` · Branch: ${esc([].concat(S.f.location).join(', '))}` : ''}. Prices per unit, ex-VAT (line total ÷ qty).${it.units.length > 1 ? ' Bought in more than one unit, so each unit is shown on its own; they are never added together.' : ''}</p>
    ${unitBlocks}
    ${(() => { const ap = feApprovedOf(it, fePriceIx()); if (!ap) return ''; const lu = it.units[0].latest; return `<h4 class="fe-it-h">Approved price list</h4><p class="small"><b>${esc(ap.item)}</b>${ap.pack ? ` · ${esc(ap.pack)}` : ''}${ap.code ? ` · <span class="muted">${esc(ap.code)}</span>` : ''}: lowest <b>${fePrice(ap.lowest)}</b> from ${esc(ap.recommended)} (recommended)${ap.quotes.length > 1 ? `; quotes ${ap.quotes.map(q => `${esc(q.supplier)} ${fePrice(q.price)}`).join(' · ')}` : ''}${ap.status && !/^ok$/i.test(ap.status) ? ` · <span class="fe-warn">${esc(ap.status)}</span>` : ''}. Latest paid ${fePrice(lu.price)} (${esc(lu.supplier)}) ${feVsApproved(lu.price, ap)}. <span class="muted">Matched by name; check the pack size on the list.</span></p>`; })()}
    <h4 class="fe-it-h">Suppliers</h4>
    <div class="tbl-wrap"><table class="fe-table"><thead><tr><th scope="col">Supplier</th><th scope="col">Unit</th><th scope="col" class="num">Buys</th><th scope="col" class="num">Qty · dates</th><th scope="col" class="num">Qty · all time</th><th scope="col" class="num">Spend · all time</th><th scope="col" class="num">Avg price</th><th scope="col" class="num">Lowest</th><th scope="col" class="num">Highest</th><th scope="col" class="num">First price</th><th scope="col" class="num">Latest price</th><th scope="col" class="num">Change</th></tr></thead><tbody>${supRows}</tbody></table></div>
    <h4 class="fe-it-h">Price history <span class="muted small">(newest first; each change is against the same supplier's previous buy in the same unit; greyed rows are outside the selected dates)</span></h4>
    <div class="tbl-wrap fe-it-hist"><table class="fe-table"><thead><tr><th scope="col">Date</th><th scope="col">Supplier</th><th scope="col">Invoice</th><th scope="col">Name on bill</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Unit price</th><th scope="col" class="num">Line total</th><th scope="col" class="num">Before → after</th><th scope="col" class="num">Change</th><th scope="col">Branch</th></tr></thead><tbody>${histRows}</tbody></table></div>
    <h4 class="fe-it-h">Names matched as this item</h4>
    <ul class="fe-it-names">${names}</ul>
  </div>`;
  feModal(it.name, 'Item detail: every supplier, quantity and price', html);
  $('#kpiModal').classList.add('fe-wide');
  const body = $('#kpiModalBody');
  if (body) body.scrollTop = 0;
}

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

