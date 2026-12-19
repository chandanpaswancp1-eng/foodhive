// Zoho Live (#zoho): what Zoho Books holds right now, drawn from the stored
// sync (/api/accounting). The page makes no Zoho calls of its own.
let zlTimer = null;
// Re-read the stored document every minute while the page is open, and redraw
// only when a sync has landed (lastSync moved). Zoho itself syncs every 10 min.
function zlStart() {
  if (zlTimer) return;
  zlTimer = setInterval(() => {
    if (S.page !== 'zoholive') return;
    pinFetch('/api/accounting').then(r => r.json()).then(z => {
      if (z && z.lastSync && (!S.zoho || S.zoho.lastSync !== z.lastSync)) { S.zoho = z; FE.ver++; render(); }
    }).catch(() => {});
  }, 60 * 1000);
}

function zlStrip(z) {
  const el = $('#zl-strip');
  if (!el) return;
  if (!z || !z.lastSync) { el.textContent = z && z.configured === false ? 'Zoho Books is not configured on this server.' : 'Waiting for the first Zoho Books sync…'; return; }
  const mins = Math.max(0, Math.round((Date.now() - z.lastSync) / 60000));
  const stale = FHEntries.zohoStale(z.lastSync, Date.now());
  el.innerHTML = `Zoho Books synced ${mins < 1 ? 'just now' : mins + 'm ago'} · ${esc(z.currency || 'AED')} · balances as of today${stale ? ' <span class="fe-warn">· Stale: the last sync is over 30 minutes old. Press Sync Now.</span>' : ''}`;
}

// Expense accounts of this month, largest first (COGS and operating expenses from the stored breakdown).
function zlExpenses(z) {
  const el = $('#zl-expenses');
  if (!el) return;
  const b = z && z.lastSync && z.currentMonthExpenseBreakdown;
  if (!b) { el.innerHTML = '<p class="muted small">No expense accounts yet.</p>'; return; }
  const rows = [['Cost of goods sold', b.cogs], ['Operating expenses', b.operatingExpense]].map(([name, sec]) =>
    `<tr class="fe-total"><td><b>${esc(name)}</b></td><td class="num"><b>${money(sec.total)}</b></td></tr>` +
    sec.items.filter(i => Math.abs(i.amount) > 0.005).sort((a, c) => c.amount - a.amount)
      .map(i => `<tr><td>${esc(i.name)}</td><td class="num">${money(i.amount)}</td></tr>`).join('')).join('');
  el.innerHTML = `<div class="tbl-wrap"><table class="fe-table"><tbody>${rows}</tbody></table></div>`;
}

function renderZohoLive() {
  zlStart();
  const z = S.zoho, has = !!(z && z.lastSync);
  zlStrip(z);
  const bank = has ? (z.bankAccounts || []).filter(a => a.type === 'bank').reduce((s, a) => s + (+a.balance || 0), 0) : 0;
  const cash = has ? (z.bankAccounts || []).filter(a => a.type === 'cash').reduce((s, a) => s + (+a.balance || 0), 0) : 0;
  const v = (f) => (has ? f() : '–');
  kpis('kpi-zoholive', [
    ['Bank Balance', v(() => money(bank)), false, null, false, 'Sum of all active bank account balances in Zoho Books, today.'],
    ['Cash', v(() => money(cash)), false, null, false, 'Sum of all active cash account balances in Zoho Books, today.'],
    ['A/R Outstanding', v(() => money(z.ar)), false, null, false, 'Unpaid customer invoices in Zoho Books today (ageing summary).'],
    ['Overdue Invoices', v(() => (z.overdueInvoices.count ? `${z.overdueInvoices.count} · ${money(z.overdueInvoices.amount)}` : 'None')), false, null, false, 'Invoices past their due date: count and balance.'],
    ['A/P Outstanding', v(() => money(z.ap)), false, null, false, 'Unpaid supplier bills in Zoho Books today (ageing summary).'],
    ['Overdue Bills', v(() => money(z.overdueBills.amount)), false, null, false, `Balance of ${has ? z.overdueBills.count : 0} supplier bill(s) past their due date.`],
    ['Income (this month)', v(() => money(z.income)), false, null, false, 'Zoho Books income for the current calendar month so far.'],
    ['Expenses (this month)', v(() => money(z.expenses)), false, null, false, 'Zoho Books expenses for the current calendar month so far.'],
    ['Net Profit (this month)', v(() => money(z.netProfit)), false, null, false, 'Zoho Books net profit for the current calendar month, as Zoho books it.'],
    ['Net Margin', v(() => pc(z.netMargin)), false, null, false, 'Net profit ÷ income for the current calendar month.']
  ]);

  // Ageing charts: the same Zoho ageing summary the tiles use.
  const aging = (id, list, color, name, none) => ((list || []).some(b => +b.amount)
    ? hbar(id, list.map(b => ({ k: b.label, v: b.amount })), { fmt: money, color, name })
    : mk(id, { __empty: true, __emptyText: has ? none : 'Waiting for the first Zoho Books sync.' }));
  aging('c-zl-ar', has ? z.arAging : [], Y, 'A/R', 'Nothing owed to FoodHive on Zoho invoices today.');
  aging('c-zl-ap', has ? z.apAging : [], '#e53935', 'A/P', 'Nothing owed to suppliers today.');

  // Income, expenses and profit by month, from the stored trend.
  const trend = has ? (z.trend || []) : [];
  if (!trend.length) mk('c-zl-trend', { __empty: true, __emptyText: has ? 'No monthly figures yet.' : 'Waiting for the first Zoho Books sync.' });
  else lineChart('c-zl-trend', trend.map(t => t.label || t.key), [
    { name: 'Income', color: Y, data: trend.map(t => +t.income || 0) },
    { name: 'Expenses', color: '#e53935', data: trend.map(t => +t.expenses || 0) },
    { name: 'Net profit', color: BLUE, data: trend.map(t => +t.netProfit || 0) }
  ], { fmt: money });

  zlExpenses(z);
  const today = feToday();
  renderZohoOpenTable($('#zl-invoices'), has ? z.invoices : [], 'invoice', today, has ? z.ar : 0, has ? z.arAging : []);
  renderZohoOpenTable($('#zl-bills'), has ? z.bills : [], 'bill', today, has ? z.ap : 0, has ? z.apAging : []);
}
