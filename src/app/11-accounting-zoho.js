// ================= PAGE: ACCOUNTING (Zoho Books) =================
function openAccountingTrendDrillModal() {
  renderAccountingTrendDrillBody();
  openKpiModal('Income, Expenses & Net Profit — Full History', 'Every month since this org\'s first Zoho Books bill/invoice.');
}
function renderAccountingTrendDrillBody() {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const { byMonth, coverageStart, partialMonth, firstDay } = grubCenterNetSalesByMonth();
  const rows = (z.trend || []).slice().reverse();
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th scope="col">Month</th><th scope="col" style="text-align:right">Income</th><th scope="col" style="text-align:right">Expenses</th><th scope="col" style="text-align:right">Net Profit</th><th scope="col" style="text-align:right">Net Margin</th></tr></thead>
        <tbody>
          ${rows.map(r => {
            const noData = !coverageStart || r.key < coverageStart;
            const partial = r.key === partialMonth;
            const income = noData ? null : (byMonth[r.key] || 0);
            const netProfit = noData ? null : income - r.expenses;
            return `<tr${noData || partial ? ' style="color:#999;font-style:italic"' : ''}>
            <td style="font-weight:600">${esc(r.label)}${partial ? ` <span class="muted small">(sales from ${esc(firstDay.slice(8))} only)</span>` : ''}</td>
            <td style="text-align:right">${income == null ? 'no GrubCENTER data' : money(income)}</td>
            <td style="text-align:right">${money(r.expenses)}</td>
            <td style="text-align:right;font-weight:600">${netProfit == null ? 'no GrubCENTER data' : money(netProfit)}</td>
            <td style="text-align:right">${income ? pc(netProfit / income, 1) : '–'}</td>
          </tr>`; }).join('')}
        </tbody>
      </table>
      <div class="pl-memo">Income is GrubCENTER Net Sales for that month; Net Profit is Income − Expenses, before Portal Commission. Neither uses Zoho's own income: Zoho holds some aggregator sales invoices, and using both would count sales twice. Expenses are Zoho's own booked figures. A month marked "sales from DD only" has orders for part of the month against a full month of expenses, so its profit is understated. Months marked "no GrubCENTER data" are outside this dashboard's cached order history (a rolling ~45-day window) -- not zero revenue.</div>
    </div>`;
}

function openAccountingCashDrillModal(kind) {
  renderAccountingCashDrillBody(kind);
  const label = kind === 'bank' ? 'Bank' : kind === 'cash' ? 'Cash' : 'Cash & Bank';
  openKpiModal(`${label} Balance — By Account`, `Active ${kind === 'bank' ? 'bank' : kind === 'cash' ? 'cash' : 'bank and cash'} accounts in Zoho Books.`);
}
function renderAccountingCashDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const rows = (z.bankAccounts || []).filter(a => !kind || a.type === kind);
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th scope="col">Account</th><th scope="col">Type</th><th scope="col" style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${rows.length ? rows.map(a => `<tr>
            <td style="font-weight:600">${esc(a.name)}</td>
            <td>${esc(a.type)}</td>
            <td style="text-align:right">${money(a.balance)} ${esc(a.currency || '')}</td>
          </tr>`).join('') : `<tr><td colspan="3" class="rc-note">No active ${kind || 'bank/cash'} accounts found.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function openAccountingAgingDrillModal(kind) {
  renderAccountingAgingDrillBody(kind);
  openKpiModal(kind === 'ar' ? 'Accounts Receivable — Ageing & Outstanding Invoices' : 'Accounts Payable — Ageing & Outstanding Bills', 'Bucketed by days outstanding, plus every record with a nonzero balance.');
}
function renderAccountingAgingDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  const buckets = (kind === 'ar' ? z.arAging : z.apAging) || [];
  const records = (kind === 'ar' ? z.invoices : z.bills) || [];
  const outstanding = records.filter(x => (+x.balance || 0) > 0).sort((a, b) => (+b.balance || 0) - (+a.balance || 0));
  const who = kind === 'ar' ? 'Customer' : 'Vendor';
  const numberLabel = kind === 'ar' ? 'Invoice #' : 'Bill #';
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th scope="col">Ageing Bucket</th><th scope="col" style="text-align:right">Amount</th></tr></thead>
        <tbody>
          ${buckets.length ? buckets.map(b => `<tr><td>${esc(b.label)}</td><td style="text-align:right">${money(b.amount)}</td></tr>`).join('') : '<tr><td colspan="2" class="rc-note">No ageing data.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="a-ratecard" style="margin-top:14px">
      <table>
        <thead><tr><th scope="col">${numberLabel}</th><th scope="col">${who}</th><th scope="col">Due Date</th><th scope="col" style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${outstanding.length ? outstanding.map(x => `<tr>
            <td>${esc(kind === 'ar' ? x.invoice_number : x.bill_number)}</td>
            <td>${esc(kind === 'ar' ? x.customer_name : x.vendor_name)}</td>
            <td>${esc(x.due_date || '')}</td>
            <td style="text-align:right;font-weight:600">${money(x.balance)}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="rc-note">No outstanding ${kind === 'ar' ? 'invoices' : 'bills'}.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function openAccountingOverdueDrillModal(kind) {
  renderAccountingOverdueDrillBody(kind);
  openKpiModal(kind === 'invoices' ? 'Overdue Invoices' : 'Overdue Bills', 'Past their due date, per Zoho Books.');
}
function renderAccountingOverdueDrillBody(kind) {
  const body = $('#kpiModalBody');
  const z = S.zoho;
  if (!body || !z) return;
  // Balance + due-date based, not status-based: Zoho relabels an invoice/bill
  // 'partially_paid' once any payment lands, even if it's still outstanding
  // and past due, so a status==='overdue' filter alone silently drops those
  // records. This mirrors the ageing drill-down's own balance-based
  // "outstanding" filter just above.
  const todayKey = dkey(Date.now());
  const records = ((kind === 'invoices' ? z.invoices : z.bills) || [])
    .filter(x => (+x.balance || 0) > 0 && (x.due_date || x.date) && (x.due_date || x.date) < todayKey && x.status !== 'draft' && x.status !== 'void' && !/rejected/i.test(x.status || ''))
    .sort((a, b) => (a.due_date || a.date || '').localeCompare(b.due_date || b.date || ''));
  const who = kind === 'invoices' ? 'Customer' : 'Vendor';
  const numberLabel = kind === 'invoices' ? 'Invoice #' : 'Bill #';
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <thead><tr><th scope="col">${numberLabel}</th><th scope="col">${who}</th><th scope="col">Due Date</th><th scope="col" style="text-align:right">Balance</th></tr></thead>
        <tbody>
          ${records.length ? records.map(x => `<tr>
            <td>${esc(kind === 'invoices' ? x.invoice_number : x.bill_number)}</td>
            <td>${esc(kind === 'invoices' ? x.customer_name : x.vendor_name)}</td>
            <td>${esc(x.due_date || '')}</td>
            <td style="text-align:right;font-weight:600">${money(x.balance)}</td>
          </tr>`).join('') : `<tr><td colspan="4" class="rc-note">No overdue ${kind}.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

// Sums outstanding balance per vendor across all their bills and returns the
// single largest, as "Vendor Name · AED amount" (or a friendly fallback if
// nothing is owed).
function topVendorOwedLabel(z) {
  const byVendor = new Map();
  (z.bills || []).forEach(b => {
    const bal = +b.balance || 0;
    if (bal <= 0 || !b.vendor_name) return;
    byVendor.set(b.vendor_name, (byVendor.get(b.vendor_name) || 0) + bal);
  });
  if (!byVendor.size) return 'None owed';
  const [vendor, amount] = [...byVendor.entries()].sort((a, b) => b[1] - a[1])[0];
  return `${esc(vendor)} · ${money(amount)}`;
}

// Generic single-record detail popup, reused for both a Bill row and an
// Invoice row -- shows every field relevant to that record, not just the
// handful of columns visible in the table.
function openRecordDetailModal(kind, record) {
  renderRecordDetailBody(kind, record);
  const title = kind === 'bill' ? `Bill ${record.bill_number || ''}` : `Invoice ${record.invoice_number || ''}`;
  openKpiModal(title, kind === 'bill' ? (record.vendor_name || '') : (record.customer_name || ''));
}
function renderRecordDetailBody(kind, record) {
  const body = $('#kpiModalBody');
  if (!body) return;
  const fields = kind === 'bill'
    ? [['Bill Number', 'bill_number'], ['Vendor', 'vendor_name'], ['Bill Date', 'date'], ['Due Date', 'due_date'], ['Status', 'status'], ['Reference #', 'reference_number'], ['Total', 'total', 'money'], ['Balance Due', 'balance', 'money'], ['Currency', 'currency_code']]
    : [['Invoice Number', 'invoice_number'], ['Customer', 'customer_name'], ['Invoice Date', 'date'], ['Due Date', 'due_date'], ['Status', 'status'], ['Reference #', 'reference_number'], ['Total', 'total', 'money'], ['Balance Due', 'balance', 'money'], ['Currency', 'currency_code']];
  body.innerHTML = `
    <div class="a-ratecard">
      <table>
        <tbody>
          ${fields.map(([label, key, fmt]) => `<tr><td style="font-weight:700;width:160px">${esc(label)}</td><td>${fmt === 'money' ? money(record[key]) : esc(record[key] == null || record[key] === '' ? '–' : record[key])}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

// Zoho invoices or bills open today, one row each, so the table adds up to the
// tiles above it (FHEntries.zohoOpenItems). The date range does not filter it.
function renderZohoOpenTable(el, all, kind, today, zohoTotal, zohoBuckets) {
  if (!el) return;
  const bill = kind === 'bill';
  const open = FHEntries.zohoOpenItems(all, today);
  const name = bill ? 'Bill' : 'Invoice';
  const party = bill ? 'Vendor' : 'Customer';
  const numKey = bill ? 'bill_number' : 'invoice_number';
  const partyKey = bill ? 'vendor_name' : 'customer_name';
  el.className = 'fe-table';
  if (!open.length) {
    const pendAll = FHEntries.zohoPendingItems(all);
    const aged = zohoTotal > 0.005 ? ` Zoho's ageing summary still shows ${feAmt(zohoTotal)} owed, which this list does not include. Check it in Zoho Books.` : '';
    el.innerHTML = `<tbody><tr><td class="rc-note">No open ${bill ? 'supplier bills' : 'customer invoices'} in Zoho Books today.${aged}${pendAll.length ? ` ${pendAll.length} pending approval (${feAmt(pendAll.reduce((s, x) => s + (+x.balance || 0), 0))}) are not in the tiles.` : ''}</td></tr></tbody>`;
    return;
  }
  const sumTotal = open.reduce((s, x) => s + (+x.total || 0), 0);
  const sumBal = open.reduce((s, x) => s + (+x.balance || 0), 0);
  const buckets = (zohoBuckets && zohoBuckets.length ? zohoBuckets : FHEntries.zohoAgingBuckets(open)).filter(b => Math.abs(b.amount) > 0.005);
  const agree = zohoTotal == null || !isFinite(zohoTotal) ? '' : (Math.abs(zohoTotal - sumBal) < 0.5
    ? ' · agrees with the Zoho ageing summary'
    : ` · Zoho ageing summary ${feAmt(zohoTotal)}, difference ${feAmt(sumBal - zohoTotal)} (items Zoho ages differently)`);
  const pend = FHEntries.zohoPendingItems(all);
  const pendNote = pend.length ? ` · ${pend.length} pending approval, not in the tiles: ${feAmt(pend.reduce((s, x) => s + (+x.balance || 0), 0))}` : '';
  const caption = `<caption class="fe-cap small muted">${open.length} open as of ${shortDay(today)} · ${buckets.map(b => `${esc(b.label)} ${feAmt(b.amount)}`).join(' · ')}${agree}${pendNote}</caption>`;
  el.innerHTML = `${caption}
    <thead><tr><th scope="col">${name} #</th><th scope="col">${party}</th><th scope="col">${name} date</th><th scope="col">Due date</th><th scope="col" class="num">Days overdue</th><th scope="col">Ageing</th><th scope="col">Status</th><th scope="col" class="num">Total</th><th scope="col" class="num">Balance</th></tr></thead>
    <tbody>
      ${open.map((x, i) => `<tr data-idx="${i}">
        <td>${esc(x[numKey] || '')}</td>
        <td>${esc(x[partyKey] || '')}</td>
        <td>${shortDay(x.date || '')}</td>
        <td>${shortDay(x._due)}</td>
        <td class="num${x._days > 0 ? ' fe-bad' : ''}">${x._days > 0 ? x._days : '–'}</td>
        <td>${esc(FHEntries.AGE_BUCKETS[x._bucket])}</td>
        <td>${esc(FHEntries.zohoStatusLabel(x.status))}</td>
        <td class="num">${feAmt(x.total)}</td>
        <td class="num">${feAmt(x.balance)}</td>
      </tr>`).join('')}
    </tbody>
    <tfoot><tr class="fe-total"><td colspan="7"><b>Total open</b></td><td class="num">${feAmt(sumTotal)}</td><td class="num"><b>${feAmt(sumBal)}</b></td></tr></tfoot>`;
  el.querySelectorAll('tbody tr').forEach(tr => {
    const r = open[+tr.dataset.idx];
    tr.onclick = () => openRecordDetailModal(kind, r);
  });
  pageRows(el);
}
function liveCurrentMonthKey() {
  const now = dubaiDate(Date.now());
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
}

// GrubCENTER Net Sales summed per calendar month ('YYYY-MM', Dubai-local,
// same key format as z.trend's monthRange().key), across the order history
// held in S.orders -- used to stand in for Zoho's own "Income", which is
// always ~0 for this org (no sales invoices booked in Zoho).
//
// S.orders only holds a rolling window of GrubCENTER history (45 days by
// default -- see server.js's daysAgo(45)), while Zoho's own expense trend
// can reach back to the org's book-opening month. So this also returns
// coverageStart: the earliest month S.orders actually has order data for.
// A trend month before that isn't "zero revenue" -- it's simply outside
// what this dashboard has cached, and callers should show that distinctly
// (e.g. "–") rather than a misleading hard 0.
function grubCenterNetSalesByMonth() {
  const byMonth = {};
  let minKey = null, firstDay = null;
  S.orders.forEach(o => {
    const d = dkey(o.receivedAt), k = d.slice(0, 7);
    if (minKey === null || k < minKey) minKey = k;
    if (firstDay === null || d < firstDay) firstDay = d;
    if (o.cancelled) return;
    byMonth[k] = (byMonth[k] || 0) + (o.netSales || 0);
  });
  // The first loaded month is only partly covered when the order history
  // starts after its 1st: its income is part-month against a full month of
  // Zoho expenses, so its profit must not be read as that month's result.
  const partialMonth = minKey && firstDay > minKey + '-01' ? minKey : null;
  return { byMonth, coverageStart: minKey, partialMonth, firstDay };
}

// GrubCENTER's own Net Sales and portal commission for the current month --
// the revenue side Zoho Books never records (this org books vendor bills but
// no sales invoices), computed straight from order data like every other
// page already does.
// Accounting follows the date filter by whole calendar months: Zoho reports
// profit and loss by month, so the P&L tiles cover every month the range
// touches (order sales for the same months, so the two sides match).
function acctMonths() {
  const [from, to] = feRange();
  return FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7)).slice(-24);
}
const acctMonthsLabel = ms => (ms.length === 1 ? feMonthName(ms[0]) : `${feMonthName(ms[0])} – ${feMonthName(ms[ms.length - 1])}`);
const feMonthName = m => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' });
// Zoho expenses for the months, from its monthly trend; months it has no
// figure for are listed in `missing`.
function zohoExpensesFor(z, months) {
  const t = (z && z.trend) || [];
  const have = t.filter(x => months.includes(x.key));
  return { value: have.reduce((s, x) => s + (+x.expenses || 0), 0), missing: months.filter(m => !t.some(x => x.key === m)) };
}
function grubCenterMonthFigures(loc, months) {
  const set = new Set(months || acctMonths());
  const A = S.orders.filter(o => set.has(dkey(o.receivedAt).slice(0, 7)) && (!loc || loc === 'All' || o.location === loc)), O = A.filter(o => !o.cancelled);
  const ms = [...set].sort();
  return {
    netSales: sum(O, o => o.netSales),
    commission: ms.length ? platformCosts(A, ms[0] + '-01', monthEndKey(ms[ms.length - 1]), { locs: !loc || loc === 'All' ? null : [loc], channels: null, brand: 'All' }).total : 0
  };
}



// Recursively renders a Zoho report tree (Balance Sheet, same shape as P&L)
// as an indented table -- unlike flattenPL()'s name->total lookup, the
// Balance Sheet drill shows the FULL hierarchy, not just a couple of totals,
// so depth/indentation needs to be visible to the reader.
function renderReportTreeRows(rows, depth) {
  depth = depth || 0;
  return (rows || []).map(r => {
    const label = r.total_label || r.name;
    const isTotal = !!r.total_label;
    const row = `<tr${isTotal ? ' style="font-weight:700;background:#f7f3e4"' : ''}>
      <td style="padding-left:${10 + depth * 16}px">${esc(label)}</td>
      <td style="text-align:right">${money(r.total)}</td>
    </tr>`;
    const children = (r.account_transactions && r.account_transactions.length) ? renderReportTreeRows(r.account_transactions, depth + 1) : '';
    return row + children;
  }).join('');
}

function openBalanceSheetDrillModal() {
  renderBalanceSheetDrillBody();
  openKpiModal('Balance Sheet (As of Today)', 'Assets, Liabilities & Equity, per Zoho Books.');
}
function renderBalanceSheetDrillBody() {
  const body = $('#kpiModalBody');
  const bs = S.zoho && S.zoho.balanceSheet;
  if (!body || !bs) return;
  body.innerHTML = `
    ${bs.balanced === false ? `<div class="costs-range-banner">⚠ Zoho's reported Total Assets (${money(bs.totalAssets)}) don't equal Total Liabilities + Total Equity (${money(bs.totalLiabilities + bs.totalEquity)}). Check the source report in Zoho Books.</div>` : ''}
    <div class="a-ratecard">
      <table>
        <thead><tr><th scope="col">Account</th><th scope="col" style="text-align:right">Amount</th></tr></thead>
        <tbody>${renderReportTreeRows(bs.tree)}</tbody>
      </table>
    </div>`;
}

let acctProfitParts = null;
// What Zoho has not booked for the months (payroll and rent), for tooltips.
function acctMissingNote(months) {
  const t = ((S.zoho && S.zoho.trend) || []).filter(x => months.includes(x.key) && x.accounts);
  if (!t.length) return '';
  const names = t.flatMap(x => (x.accounts.opex || []).concat(x.accounts.nonop || [])).map(a => FHEntries.zohoAccountCategory(a.name));
  const miss = ['Salaries & Staff', 'Rent'].filter(c => !names.includes(c));
  return miss.length ? ` Zoho has no ${miss.join(' or ').toLowerCase()} booked for these months.` : '';
}
// A month whose booked costs are under half the 3 months before it.
function acctLowBooking(z, months) {
  const tr = (z && z.trend) || [];
  const notes = months.map(m => {
    const i = tr.findIndex(t => t.key === m);
    const prev = tr.slice(Math.max(0, i - 3), i).filter(t => t.expenses > 0);
    if (i < 0 || prev.length < 2) return null;
    const avg = prev.reduce((a, t) => a + t.expenses, 0) / prev.length;
    return tr[i].expenses < avg / 2 ? `${feMonthName(m)} has ${money(tr[i].expenses)} of costs booked in Zoho against ${money(avg)} a month before it: bills may not be booked yet.` : null;
  }).filter(Boolean);
  return notes.length ? ' ' + notes.join(' ') : '';
}
// Zoho balances that need attention (accounts in the red, aggregator
// accounts not booked lately).
function acctDataChecks(z) {
  const out = [];
  const neg = (z.bankAccounts || []).filter(a => a.balance < -0.5);
  if (neg.length) out.push(`${neg.map(a => `${a.name.trim()} ${money(a.balance)}`).join(', ')} ${neg.length === 1 ? 'is' : 'are'} below zero in Zoho: payments recorded without the money coming in.`);
  const act = FE.zoho.payouts && FE.zoho.payouts.lastActivity;
  if (act) {
    const old = Object.entries(act).filter(([, d]) => d < addDays(feToday(), -14));
    if (old.length) out.push(`Sales accounts not booked in Zoho since ${old.map(([c, d]) => `${c === 'Cash' ? 'Cash A/c' : c} ${shortDay(d)}`).join(', ')}: their daily sales and payouts are missing after that.`);
  }
  const st = FE.zoho.state;
  if (st && st.pending) out.push(`Reading bill lines from Zoho: ${cnt(st.total - st.pending)} of ${cnt(st.total)} bills so far; purchases fill in over the next syncs.`);
  // An expense account below zero in a recent month (a reversal or a credit
  // booked to the wrong side) lowers that month's costs and raises profit.
  const negAcc = [];
  (z.trend || []).slice(-3).forEach(t => ['cogs', 'opex', 'nonop'].forEach(k => ((t.accounts || {})[k] || []).forEach(a => { if (a.amount < -0.5) negAcc.push(`${a.name} ${money(a.amount)} (${t.label || t.key})`); })));
  if (negAcc.length) out.push(`${negAcc.join(', ')} ${negAcc.length === 1 ? 'is' : 'are'} below zero in Zoho's P&L: a reversal or credit booked against an expense, which lowers costs and raises profit until corrected.`);
  const nk = FHEntries.zohoNoKitchen(z.bills);
  if (nk.count) out.push(`${cnt(nk.count)} bill${nk.count === 1 ? '' : 's'} (AED ${feAmt(nk.amount)}) sit at a Zoho location that names no kitchen (${nk.locations.join(', ')}): counted as Motor City. Set the location to "- MC" or "- J" in Zoho so each lands in the right kitchen.`);
  if (FE.dupTyped.length) out.push(`${FE.dupTyped.length} typed purchase${FE.dupTyped.length === 1 ? '' : 's'} match a Zoho bill (same supplier and invoice) and ${FE.dupTyped.length === 1 ? 'is' : 'are'} left out to avoid counting twice.`);
  return out;
}
// Management accounts (Finance workbooks) as the official figures for the
// months they cover (the user chose this, 7 Dec 2026). Group-level: only with
// both kitchens and no brand or channel filter. null = use the dashboard's own
// build-up. The dashboard's profit has no depreciation, so it maps to EBITDA.
function fbGroupOk(opts = {}) {
  if (opts.group) return true;
  if (!pcAll(S.f.location) && !(Array.isArray(S.f.location) && FHEntries.BRANCHES.every(b => S.f.location.includes(b)))) return false;
  return pcAll(S.f.brand) && pcAll(S.f.channel);
}
// The statements as the official figures see them: each month with the HR
// estimate of gratuity and leave earned added (FHBooks.withProvision). Asks for
// the HR roster once when the PIN is in memory; the page redraws when it lands.
function fbStatements() {
  const d = fbDoc('statements');
  if (!d || !d.months) return d;
  if (!HR.roster && !HR.loading && hrAllowed() && !FIN.hrTried) (FIN.hrTried = true, hrLoad()).then(() => render());
  const months = {};
  Object.keys(d.months).forEach(m => { months[m] = FHBooks.withProvision(d.months[m], prProvision(m)); });
  return Object.assign({}, d, { months });
}
function fbOfficial(months, opts = {}) {
  if (!fbGroupOk(opts)) return null;
  return FHBooks.monthsSum(fbStatements(), months);
}
// Whole calendar months exactly covered by from..to, or null.
function fbWholeMonths(from, to) {
  if (!from || !to || from.slice(8) !== '01') return null;
  const last = to.slice(0, 7);
  if (to !== `${last}-${pad(FHEntries.daysInMonth(last))}`) return null;
  return FHEntries.monthsBetween(from.slice(0, 7), last);
}
const fbMonthsLabel = ms => (ms.length === 1 ? feMonthName(ms[0]) : `${feMonthName(ms[0])} – ${feMonthName(ms[ms.length - 1])}`);
const fbBadge = '<small class="kv-note">mgmt accounts</small>';
const fbFlashBadge = '<small class="kv-note kv-flash">flash est.</small>';
// The headline statement for the dates (the user chose it, 8 Dec 2026):
// the management accounts where they cover every month; for a range that
// ends in the month after them (starting on a month's first day and running
// to that month's end, or to today), those months plus a flash estimate of
// the last one (FHBooks.flashMonth); else null (the dashboard's build-up).
// Returns { m (monthsSum shape), months, flash, monthEnd } or null.
function fbHeadline(from, to, opts = {}) {
  if (!from || !to) return null;
  const wm = fbWholeMonths(from, to);
  const off = wm ? fbOfficial(wm, opts) : null;
  if (off) return { m: off, months: wm, flash: null, monthEnd: null };
  if (from.slice(8) !== '01' || !fbGroupOk(opts)) return null;
  const stm = fbStatements();
  if (!stm || !stm.months) return null;
  const today = feToday();
  const months = FHEntries.monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const last = months[months.length - 1];
  const end = `${last}-${pad(FHEntries.daysInMonth(last))}`;
  const through = to < today ? to : today;
  if (stm.months[last] || months.slice(0, -1).some(m => !stm.months[m]) || through < last + '-01') return null;
  // opts.completeDays: a month to date that stops at yesterday (Break-even).
  if (to !== end && to !== today && !(opts.completeDays && to === addDays(today, -1))) return null;
  const inp = fbFlashInput(last, through);
  const flash = FHBooks.flashMonth(stm, last, inp);
  if (!flash) return null;
  const monthEnd = flash.partial ? FHBooks.flashMonth(stm, last, inp, { monthEnd: true }) : null;
  return { m: FHBooks.monthsSum(FHBooks.withFlash(stm, flash), months), months, flash, monthEnd };
}
// What the flash estimate takes from the dashboard for month m up to
// `through`: Net Sales by statements revenue line, orders, cost of goods
// from bills and counts (not the food-cost target), platform costs, the HR
// sheet's pay, and the weekday projection to month end. Both kitchens.
const FLASH_REV = { Talabat: 'talabat', 'Keeta 2.0': 'keeta', Deliveroo: 'deliveroo', Careem: 'careem', Noon: 'noon' };
function fbFlashInput(m, through) {
  const key = ['flash', m, through, FE.ver, S.orders.length, (FB.docs.statements && FB.docs.statements.savedAt) || 0, JSON.stringify(prProvision(m))].join('|');
  if (FIN.cache[key]) return FIN.cache[key];
  const from = m + '-01';
  const O = S.orders.filter(o => { if (o.cancelled) return false; const d = dkey(o.receivedAt); return d >= from && d <= through; });
  const revenue = { talabat: 0, keeta: 0, deliveroo: 0, careem: 0, noon: 0, direct: 0 };
  O.forEach(o => { revenue[FLASH_REV[o.channel] || 'direct'] += o.netSales || 0; });
  const pf = acctFigures('All', { sel: false, from, to: through });
  const live = through === feToday();
  const all = S.orders.filter(o => !o.cancelled);
  const proj = live ? weekdayProjection(all, through) : null;
  const projO = live ? weekdayProjection(all, through, () => 1) : null;
  const act = FE.settings && FE.settings.payrollActual;
  const inp = {
    through, revenue, orders: O.length,
    food: Math.max(0, (pf.cg.foodCogs || 0) - (pf.cg.estimated || 0)), packaging: pf.cg.packaging || 0,
    // Card fees stay out of platform: the statements carry them in bank charges,
    // so flashMonth takes them from card (below), not twice.
    platform: pf.platform ? pf.platform.total - (pf.platform.card || 0) : null,
    card: pf.platform ? pf.platform.card || 0 : null,
    payroll: act && act[m] != null && isFinite(act[m]) ? +act[m] : null,
    provision: prProvision(m),
    // Net Sales of the months the flash takes its cost shares from.
    histNet: Object.fromEntries(FHBooks.flashHistory(fbStatements(), m).map(h => [h, S.orders.reduce((a, o) => a + (!o.cancelled && dkey(o.receivedAt).slice(0, 7) === h ? o.netSales || 0 : 0), 0)])),
    projectedNet: proj ? proj.value : null, projectedOrders: projO ? projO.value : null
  };
  FIN.cache[key] = inp;
  return inp;
}
const fbHeadBadge = hl => (hl ? ' ' + (hl.flash ? fbFlashBadge : fbBadge) : '');
// One line on where a flash estimate's figures come from (tooltips).
// The last month in the saved statements, against the orders for that month.
function fbRevenueTieOut() {
  const stm = fbStatements();
  const m = stm && (stm.lastMonth || Object.keys(stm.months || {}).sort().pop());
  if (!m || !stm.months[m]) return null;
  const orders = acctFigures('All', { sel: false, from: m + '-01', to: `${m}-${pad(FHEntries.daysInMonth(m))}` }).net;
  return FHBooks.revenueTieOut(stm.months[m].revenue.total, orders, m);
}
// A note when official months shown include one whose revenue does not tie to
// the orders (fbRevenueTieOut: Nov 2026, about 24 days of revenue booked).
function fbTieNote(months) {
  const t = fbRevenueTieOut();
  if (!t || t.ok || !(months || []).includes(t.month)) return '';
  return ` Check: the ${feMonthName(t.month)} management accounts book ${money(t.statement)} of revenue against ${money(t.orders)} of orders (${pc(Math.abs(t.pct), 1)} ${t.gap > 0 ? 'lower' : 'higher'}), so their figures for that month look incomplete.`;
}
function fbFlashWhy(hl) {
  if (!hl || !hl.flash) return '';
  const f = hl.flash, b = f.basis, mo = feMonthName(f.months[0]);
  return ` Flash estimate for ${mo}${f.partial ? ` (${f.elapsed} of ${f.dim} days)` : ''}, built like the management accounts until they cover it: revenue from orders; food ${b.food}; packaging ${b.packaging}; platform ${b.aggregator}; salaries ${b.payroll}; other costs ${b.rent.replace(/,.*/, '')}; depreciation ${b.depreciation}.${hl.months.length > 1 ? ` ${fbMonthsLabel(hl.months.slice(0, -1))} are the management accounts.` : ''}`;
}
// Management accounts panel (P&L by month, reconciliation, break-even, balance sheet, cash flow) on Profit & Loss.
// Management accounts live on Profit & Loss (#pnl).
const fbScrollMgmt = () => { const go = () => { const el = $('#page-ebitda'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; if (S.page !== 'ebitda') { show('ebitda'); setTimeout(go, 500); } else go(); };
// ---------- Zoho Books pieces (Accounting was retired, Dec 2026) ----------
// Cash, owed and balance-sheet tiles as of today, and the ageing charts and
// bill / invoice tables, now on Cash & Receivables; the sync line on
// Finance Overview. Profit lives on Profit & Loss (one statement, FHPnl).
function zohoCashTiles() {
  const z = S.zoho;
  const has = z && z.lastSync;
  const drill = fn => (has ? fn : null);
  const bankOnly = has ? (z.bankAccounts || []).filter(a => a.type === 'bank').reduce((s2, a) => s2 + (+a.balance || 0), 0) : 0;
  const cashOnly = has ? (z.bankAccounts || []).filter(a => a.type === 'cash').reduce((s2, a) => s2 + (+a.balance || 0), 0) : 0;
  const bs = has && z.balanceSheet;
  return [
    ['Bank Balance', has ? money(bankOnly) + (bankOnly < 0 ? '<div class="kv-sub">Negative: check in Zoho Books</div>' : '') : '–', false, drill(() => openAccountingCashDrillModal('bank')), false, 'Sum of all active bank account balances in Zoho Books, today. Click for each account.', 'drill'],
    ['Cash', has ? money(cashOnly) + (cashOnly < 0 ? '<div class="kv-sub">Negative: check in Zoho Books</div>' : '') : '–', false, drill(() => openAccountingCashDrillModal('cash')), false, 'Sum of all active cash account balances in Zoho Books, today. Click for each account.', 'drill'],
    ['A/R Outstanding', has ? money(z.ar) : '–', false, drill(() => openAccountingAgingDrillModal('ar')), false, 'Unpaid customer invoices in Zoho Books today (ageing summary). Aggregator payouts are tracked separately under Aggregator Outstanding. Click for the ageing and the invoices.', 'drill'],
    ['A/P Outstanding', has ? money(z.ap) : '–', false, drill(() => openAccountingAgingDrillModal('ap')), false, 'Unpaid supplier bills in Zoho Books today (ageing summary). Click for the ageing and the bills.', 'drill'],
    ['Overdue Invoices', has ? (z.overdueInvoices.count ? `${z.overdueInvoices.count} · ${money(z.overdueInvoices.amount)}` : 'None') : '–', false, drill(() => openAccountingOverdueDrillModal('invoices')), false, 'Invoices past their due date: count and balance. Click to list them.', 'drill'],
    ['Overdue Bills', has ? money(z.overdueBills.amount) : '–', false, drill(() => openAccountingOverdueDrillModal('bills')), false, `Balance of ${has ? z.overdueBills.count : 0} supplier bill(s) past their due date. Click to list them.`, 'drill'],
    ['Top Vendor Owed', has ? topVendorOwedLabel(z) : '–', true, drill(() => openAccountingAgingDrillModal('ap')), false, 'The supplier with the largest unpaid balance. Click for the A/P breakdown.', 'drill'],
    ['Total Assets', bs ? money(z.balanceSheet.totalAssets) : '–', false, bs ? openBalanceSheetDrillModal : null, false, 'Total assets on the Zoho balance sheet, today. Click for the breakdown.', 'drill'],
    ['Total Liabilities', bs ? money(z.balanceSheet.totalLiabilities) : '–', false, bs ? openBalanceSheetDrillModal : null, false, 'Total liabilities on the Zoho balance sheet, today. Click for the breakdown.', 'drill'],
    ['Total Equity', bs ? money(z.balanceSheet.totalEquity) : '–', false, bs ? openBalanceSheetDrillModal : null, false, "Total equity on the Zoho balance sheet, today (Zoho's own figure, checked against assets − liabilities). Click for the breakdown.", 'drill']
  ];
}
function renderZohoOwedPanels() {
  const z = S.zoho;
  if (!z || !z.lastSync) {
    ['c-araging', 'c-apaging'].forEach(id => mk(id, { __empty: true, __emptyText: z && z.configured === false ? 'Zoho Books is not configured on this server.' : 'Waiting for the first Zoho Books sync…' }));
    return;
  }
  const aging = (id, list, color, name, none) => ((list || []).some(b => +b.amount)
    ? hbar(id, list.map(b => ({ k: b.label, v: b.amount })), { fmt: money, color, name })
    : mk(id, { __empty: true, __emptyText: none }));
  aging('c-araging', z.arAging, Y, 'A/R', 'Nothing owed to FoodHive on Zoho invoices today.');
  aging('c-apaging', z.apAging, '#e53935', 'A/P', 'Nothing owed to suppliers today.');
  const today = feToday();
  renderZohoOpenTable($('#acctBillsTable'), z.bills, 'bill', today, z.ap, z.apAging);
  renderZohoOpenTable($('#acctInvoicesTable'), z.invoices, 'invoice', today, z.ar, z.arAging);
}
function zohoSyncLine() {
  const z = S.zoho, el = $('#acctLastSync');
  if (!el) return;
  if (!z || !z.lastSync) { el.textContent = z && z.configured === false ? 'Zoho Books is not configured on this server.' : 'Waiting for the first Zoho Books sync…'; return; }
  const mins = Math.max(0, Math.round((Date.now() - z.lastSync) / 60000));
  el.textContent = `Zoho Books synced ${mins < 1 ? 'just now' : mins + 'm ago'} · ${z.currency || 'AED'} · cash, owed and balance sheet are as of today`;
}

