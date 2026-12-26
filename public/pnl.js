/* FoodHive · one profit and loss statement for every page, deck and export.
 * Restaurant contribution layout (the user chose it, 7 Dec 2026):
 *   Net Sales − food & beverage − packaging = Gross Profit
 *   − platform commission & fees − card fees = Contribution
 *   − labour − occupancy − marketing − G&A = EBITDA − depreciation = Net Result
 * Two sources, one shape: the dashboard's own build-up (orders, bank
 * settlements, Zoho bills and expenses, payroll) and the management accounts
 * (Finance workbooks), which are official for the whole months they cover.
 * Pure: no DOM, no fetch. Shared by the browser and the tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHPnl = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const r2 = v => Math.round((v || 0) * 100) / 100;

  // Lines in order. kind: rev (revenue), cost (subtracted), sub (subtotal),
  // total (EBITDA / net result). group: which subtotal the cost sits above.
  const LINES = [
    { k: 'net', label: 'Net Sales', kind: 'rev', note: 'Orders after discounts, ex-VAT; cancelled orders left out' },
    { k: 'food', label: 'Food & beverage', kind: 'cost', group: 'cogs', note: 'Opening + purchases − closing stock per branch-month when counted, else purchases, else the food-cost target (estimate)' },
    { k: 'packaging', label: 'Packaging & consumables', kind: 'cost', group: 'cogs', note: 'Packaging bought (or counted) for the period' },
    { k: 'gp', label: 'Gross Profit', kind: 'sub' },
    { k: 'platform', label: 'Platform commission & fees', kind: 'cost', group: 'platform', note: 'Contract commission, Keeta subsidy, Careem marketing, above-contract deductions from bank settlements, one-off deductions and monthly platform fees' },
    { k: 'card', label: 'Card acquiring fees', kind: 'cost', group: 'platform', note: '1.62% of own-channel card sales' },
    { k: 'contribution', label: 'Contribution', kind: 'sub' },
    { k: 'labour', label: 'Labour', kind: 'cost', group: 'opex', note: 'Payroll (HR salary sheet, else salary booked in Zoho, else the payroll setting), visa and labour costs' },
    { k: 'occupancy', label: 'Occupancy', kind: 'cost', group: 'opex', note: 'Rent (contract or Zoho) and utilities' },
    { k: 'marketing', label: 'Marketing', kind: 'cost', group: 'opex', note: 'Own marketing; platform marketing is in platform fees' },
    { k: 'ga', label: 'General & administrative', kind: 'cost', group: 'opex', note: 'Repairs, cleaning, uniforms, IT, professional, licences, bank charges, petty cash, other' },
    { k: 'ebitda', label: 'EBITDA', kind: 'total' },
    { k: 'depreciation', label: 'Depreciation', kind: 'cost', group: 'below', note: 'From the management accounts' },
    { k: 'tax', label: 'Corporate income tax (est.)', kind: 'cost', group: 'below', note: 'UAE corporate tax: 9% of profit before tax above AED 375,000 a year, pro-rated to the period. No loss carry-forward is modelled, so a loss month shows no tax' },
    { k: 'netResult', label: 'Net Result after tax', kind: 'total' }
  ];
  const COSTS = LINES.filter(l => l.kind === 'cost').map(l => l.k);

  // UAE corporate tax (Federal Decree-Law 47/2022): 0% on the first AED 375,000
  // of taxable income a year, 9% above it. A period gets its share of the
  // threshold. Losses are not carried forward (not modelled).
  const CT_THRESHOLD = 375000, CT_RATE = 0.09;
  function corporateTax(profitBeforeTax, days) {
    if (profitBeforeTax == null || !isFinite(profitBeforeTax)) return null;
    const threshold = CT_THRESHOLD * (days || 365) / 365;
    return profitBeforeTax > threshold ? r2((profitBeforeTax - threshold) * CT_RATE) : 0;
  }
  // Days the figures cover: given, else the months listed, else a year.
  function daysOf(meta) {
    if (meta && meta.days) return meta.days;
    if (meta && meta.months && meta.months.length) return meta.months.length * 365 / 12;
    return 365;
  }

  // Dashboard expense category → P&L line (one table; replaces EBITDA_LINE).
  const CATEGORY_LINE = {
    'Salaries & Staff': 'labour', 'Visa & Staff Costs': 'labour',
    Rent: 'occupancy', Utilities: 'occupancy',
    Marketing: 'marketing',
    'Repairs & Maintenance': 'ga', 'IT & Software': 'ga', 'Professional & Legal': 'ga', Insurance: 'ga', 'Office & Supplies': 'ga', Vehicle: 'ga',
    'Petty Cash': 'ga', 'Licences & Fees': 'ga', Other: 'ga'
  };
  const lineOfCategory = c => CATEGORY_LINE[c] || 'ga';
  // Management accounts operating-expense line → P&L line.
  const STATEMENT_LINE = {
    payroll: 'labour', visa: 'labour', provision: 'labour', leave: 'labour',
    aggregator: 'platform',
    rent: 'occupancy', utilities: 'occupancy',
    marketing: 'marketing',
    repairs: 'ga', uniforms: 'ga', software: 'ga', professional: 'ga', govFees: 'ga', bank: 'ga', other: 'ga'
  };

  // Subtotals, ratios and break-even from the base lines (any missing cost = 0;
  // depreciation null = not known, so no net result).
  function compute(v, meta) {
    const x = {};
    LINES.forEach(l => { if (l.kind === 'rev' || l.kind === 'cost') x[l.k] = r2(v[l.k]); });
    x.depreciation = v.depreciation == null ? null : r2(v.depreciation);
    x.gp = r2(x.net - x.food - x.packaging);
    x.contribution = r2(x.gp - x.platform - x.card);
    x.ebitda = r2(x.contribution - x.labour - x.occupancy - x.marketing - x.ga);
    const pbt = x.depreciation == null ? null : r2(x.ebitda - x.depreciation);
    x.tax = corporateTax(pbt, daysOf(meta));
    x.netResult = pbt == null ? null : r2(pbt - x.tax);
    const net = x.net, orders = (meta && meta.orders) || 0;
    const pct = a => (net ? a / net : null);
    const fixed = x.labour + x.occupancy + x.marketing + x.ga;
    const cmRate = pct(x.contribution);
    const ratios = {
      foodPct: pct(x.food), cogsPct: pct(x.food + x.packaging), gpPct: pct(x.gp),
      platformPct: pct(x.platform + x.card), cmPct: cmRate,
      labourPct: pct(x.labour), primePct: pct(x.food + x.packaging + x.labour),
      occupancyPct: pct(x.occupancy), ebitdaPct: pct(x.ebitda), netPct: x.netResult == null ? null : pct(x.netResult),
      perOrder: orders ? { net: r2(net / orders), contribution: r2(x.contribution / orders), variable: r2((net - x.contribution) / orders) } : null,
      fixed: r2(fixed),
      breakEven: cmRate != null && cmRate > 0 ? r2(fixed / cmRate) : null
    };
    return Object.assign({ lines: x, ratios, orders, source: {} }, meta || {});
  }

  // From the dashboard's build-up. d: { net, orders, food, packaging,
  // platformTotal (every platform cost incl. card), card, byCat, depreciation? }.
  // EBITDA here equals acctFigures' Operating Profit for the same dates:
  // net − goods − platform total − every expense.
  function fromDashboard(d, meta) {
    const v = { net: d.net, food: d.food, packaging: d.packaging, card: d.card || 0, platform: (d.platformTotal || 0) - (d.card || 0), labour: 0, occupancy: 0, marketing: 0, ga: 0, depreciation: d.depreciation == null ? null : d.depreciation };
    Object.entries(d.byCat || {}).forEach(([c, a]) => { v[lineOfCategory(c)] += a || 0; });
    const s = compute(v, Object.assign({ orders: d.orders || 0, basis: 'dashboard' }, meta || {}));
    s.source.tax = 'estimate (UAE 9% rule)';
    s.source = Object.assign({ net: 'orders', food: 'bills & counts', packaging: 'bills & counts', platform: 'bank & contracts', card: 'contract rate', labour: 'payroll', occupancy: 'Zoho & contracts', marketing: 'Zoho & entries', ga: 'Zoho & entries', depreciation: d.depreciation == null ? null : 'mgmt accounts' }, (meta && meta.source) || {});
    return s;
  }

  // From the management accounts for whole months (FHBooks.monthsSum).
  // Card fees sit inside bank charges there, so the card line is 0.
  function fromStatements(m, meta) {
    if (!m) return null;
    const pack = (m.cogs && m.cogs.packaging) || 0;
    const v = { net: m.revenue.total, food: ((m.cogs && m.cogs.total) || 0) - pack, packaging: pack, card: 0, platform: 0, labour: 0, occupancy: 0, marketing: 0, ga: 0, depreciation: m.depreciation || 0 };
    Object.entries(m.opex || {}).forEach(([k, a]) => { if (k === 'total') return; v[STATEMENT_LINE[k] || 'ga'] += a || 0; });
    // A flash month's card fees are known from the dashboard: move them out of bank charges.
    const card = Math.min(m.cardFee || 0, v.ga); v.card = card; v.ga -= card;
    const s = compute(v, Object.assign({ orders: m.orders || 0, basis: 'statements', months: m.months }, meta || {}));
    s.source = {}; const src = m.estimate ? "flash estimate" : "mgmt accounts"; LINES.forEach(l => { s.source[l.k] = src; });
    s.source.card = card ? 'card sales to date (flash)' : 'in bank charges (G&A)';
    s.source.tax = 'estimate (UAE 9% rule)';
    // Tax is worked out per calendar month and summed (the management table and
    // the P&L Report do the same), not once on the summed profit.
    if (Array.isArray(m.monthly) && m.monthly.length && s.lines.depreciation != null) {
      const tax = r2(m.monthly.reduce((a, x) => {
        const [y, mo] = x.m.split('-').map(Number);
        const days = x.elapsed || new Date(Date.UTC(y, mo, 0)).getUTCDate();
        return a + (corporateTax(r2(x.ebitda - (x.depreciation || 0)), days) || 0);
      }, 0));
      s.lines.tax = tax;
      s.lines.netResult = r2(s.lines.ebitda - s.lines.depreciation - tax);
      s.ratios.netPct = s.lines.net ? s.lines.netResult / s.lines.net : null;
    }
    // The statements' own EBITDA, to show any line not mapped.
    s.check = { ebitda: r2(m.ebitda), net: r2(m.net), gap: r2(m.ebitda - s.lines.ebitda) };
    return s;
  }

  // Rows for a table: [{ k, label, kind, value, pct, note, source }].
  function rows(s) {
    return LINES.map(l => {
      const v = s.lines[l.k];
      return { k: l.k, label: l.label, kind: l.kind, value: v, pct: v == null || !s.lines.net ? null : v / s.lines.net, note: l.note || '', source: s.source[l.k] || '' };
    });
  }
  // Sum statements (for a range made of several months or both kitchens).
  function add(list) {
    const ok = list.filter(Boolean);
    if (!ok.length) return null;
    const v = {}; let orders = 0, dep = 0, depKnown = true;
    COSTS.concat(['net']).forEach(k => { v[k] = ok.reduce((a, s) => a + (s.lines[k] || 0), 0); });
    ok.forEach(s => { orders += s.orders || 0; if (s.lines.depreciation == null) depKnown = false; else dep += s.lines.depreciation; });
    v.depreciation = depKnown ? dep : null;
    const out = compute(v, { orders, basis: uniqBasis(ok) });
    // Tax is worked out per month (fromStatements) and summed, not once on the total.
    if (ok.every(s => s.lines.tax != null) && out.lines.depreciation != null) {
      out.lines.tax = r2(ok.reduce((a, s) => a + s.lines.tax, 0));
      out.lines.netResult = r2(out.lines.ebitda - out.lines.depreciation - out.lines.tax);
      out.ratios.netPct = out.lines.net ? out.lines.netResult / out.lines.net : null;
    }
    out.source = ok[0].source;
    return out;
  }
  const uniqBasis = ok => { const b = Array.from(new Set(ok.map(s => s.basis))); return b.length === 1 ? b[0] : 'mixed'; };

  // What it takes to break even (Break-even page). st: a statement from
  // compute(); o: { days, orders, foodTarget }. Each lever closes the whole
  // gap alone at today's other figures; the mixed plan takes food cost to its
  // target first, then the Net Sales still needed at the better margin.
  // Volume levers keep today's order value and cost ratios.
  function breakEvenPlan(st, o) {
    o = o || {};
    const x = st.lines, net = x.net || 0;
    if (!(net > 0)) return null;
    const days = o.days > 0 ? o.days : null, orders = o.orders > 0 ? o.orders : null;
    const fixed = r2(x.labour + x.occupancy + x.marketing + x.ga);
    const contribution = x.contribution, cm = contribution / net;
    // No fixed costs and no loss per sale: already at break-even with no sales.
    const reach = cm > 0 || (fixed <= 0 && cm >= 0);
    const be = !reach ? null : cm > 0 ? r2(fixed / cm) : 0;
    const deficit = r2(Math.max(0, -x.ebitda));
    const above = x.ebitda >= 0;
    const perDay = v => (v == null || !days ? null : r2(v / days));
    const cpo = orders ? contribution / orders : null;
    const beOrders = reach && cpo > 0 ? fixed / cpo : null;
    const variable = x.food + x.packaging + x.platform + x.card;
    const saving = o.foodTarget > 0 ? r2(Math.max(0, x.food - o.foodTarget * net)) : null;
    const cm2 = saving == null ? null : (contribution + saving) / net;
    const rest = saving == null ? null : r2(Math.max(0, deficit - saving));
    const mixSales = rest == null ? null : rest === 0 ? 0 : cm2 > 0 ? r2(rest / cm2) : null;
    return {
      net, fixed, contribution, cm, ebitda: x.ebitda, above, deficit, reach,
      breakEven: be,
      gap: be == null ? null : r2(be - net),
      safety: above && be != null ? (net - be) / net : null,
      netPerDay: perDay(net), bePerDay: perDay(be),
      salesUpPct: be == null ? null : Math.max(0, (be - net) / net),
      ordersPerDay: orders && days ? orders / days : null,
      beOrdersPerDay: beOrders == null || !days ? null : beOrders / days,
      extraOrdersPerDay: beOrders == null || !days ? null : Math.max(0, (beOrders - orders) / days),
      aov: orders ? r2(net / orders) : null,
      aovNeeded: orders && be != null ? r2(Math.max(be, net) / orders) : null,
      fixedCut: deficit, fixedCutPct: fixed > 0 ? deficit / fixed : null,
      cmNeeded: fixed / net, cmGapPts: Math.max(0, fixed / net - cm),
      variablePct: variable / net,
      variableNeededPct: (variable - deficit) / net,
      platformPct: (x.platform + x.card) / net,
      platformNeededPct: (x.platform + x.card - deficit) / net,
      foodPct: x.food / net, foodTarget: o.foodTarget || null,
      foodSaving: saving, foodAlone: saving == null ? null : saving >= deficit,
      mix: saving == null ? null : { saving, rest, sales: mixSales, salesUpPct: mixSales == null ? null : mixSales / net }
    };
  }

  return { LINES, COSTS, CT_THRESHOLD, CT_RATE, corporateTax, CATEGORY_LINE, STATEMENT_LINE, lineOfCategory, compute, fromDashboard, fromStatements, rows, add, breakEvenPlan };
});
