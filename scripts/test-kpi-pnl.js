// KPI audit, Profit & Loss: each ratio worked out by hand on one made-up
// month and compared with FHPnl (the shared statement). Run: node scripts/test-kpi-pnl.js
const P = require('../public/pnl.js');
let pass = 0, fail = 0;
const near = (a, b, m) => { if (a == null || Math.abs(a - b) > 0.005) { fail++; console.log('FAIL', m, a, 'expected', b); } else pass++; };
// Made-up month, AED: Net Sales 1,000; food 250; packaging 50; platform 200 of which card 20;
// labour 150 (Salaries & Staff), occupancy 100 (Rent), marketing 30, G&A 40 (Other); depreciation 10; 50 orders.
const s = P.fromDashboard({ net: 1000, orders: 50, food: 250, packaging: 50, platformTotal: 200, card: 20, depreciation: 10,
  byCat: { 'Salaries & Staff': 150, Rent: 100, Marketing: 30, Other: 40 } });
const L = s.lines, R = s.ratios;
near(L.gp, 700, 'Gross Profit = Net − food − packaging');
near(L.contribution, 500, 'Contribution = Gross Profit − platform − card');
near(L.ebitda, 180, 'EBITDA = Contribution − labour − occupancy − marketing − G&A');
near(L.netResult, 170, 'Net Result = EBITDA − depreciation − tax (tax 0 below AED 375,000)');
near(R.gpPct, 0.70, 'Gross Profit % = GP ÷ Net Sales');
near(R.cmPct, 0.50, 'Contribution % = Contribution ÷ Net Sales');
near(R.foodPct, 0.25, 'Food Cost % = food ÷ Net Sales (no packaging)');
near(R.cogsPct, 0.30, 'COGS % = (food + packaging) ÷ Net Sales');
near(R.primePct, 0.45, 'Prime Cost % = (food + packaging + labour) ÷ Net Sales');
near(R.labourPct, 0.15, 'Labour % = labour ÷ Net Sales');
near(R.platformPct, 0.20, 'Platform Cost % = (platform + card) ÷ Net Sales');
near(R.ebitdaPct, 0.18, 'EBITDA Margin % = EBITDA ÷ Net Sales');
near(R.perOrder.contribution, 10, 'Contribution / Order = Contribution ÷ orders');
near(R.fixed, 320, 'fixed costs = labour + occupancy + marketing + G&A');
near(R.breakEven, 640, 'Break-even Sales = fixed ÷ contribution margin');
// Corporate tax estimate: 9% of profit above AED 375,000 a year (full year here).
const big = P.fromDashboard({ net: 2000000, orders: 1000, food: 0, packaging: 0, platformTotal: 0, card: 0, depreciation: 0, byCat: { Other: 1500000 } });
near(big.lines.tax, 11250, 'tax = 9% of profit above AED 375,000 (500,000 profit → 11,250)');
console.log(`${pass} passed${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
