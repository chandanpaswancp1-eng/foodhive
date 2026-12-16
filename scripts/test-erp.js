// Tests for public/erp.js (recipes, ingredient usage, live stock and variance).
// Run: node scripts/test-erp.js
const assert = require('assert');
const F = require('../public/erp.js');

let passed = 0;
const t = (name, fn) => {
  try { fn(); passed++; console.log('ok  ', name); } catch (e) { console.error('FAIL', name, '\n    ', e.message); process.exitCode = 1; }
};
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);

t('units convert to kg, litres and pieces; unknown units are refused', () => {
  assert.deepStrictEqual(F.unitOf('g'), { dim: 'mass', f: 0.001 });
  assert.deepStrictEqual(F.unitOf('KGS'), { dim: 'mass', f: 1 });
  assert.deepStrictEqual(F.unitOf('ml'), { dim: 'vol', f: 0.001 });
  assert.deepStrictEqual(F.unitOf('Litres'), { dim: 'vol', f: 1 });
  assert.deepStrictEqual(F.unitOf('pcs'), { dim: 'each', f: 1 });
  assert.strictEqual(F.unitOf('tin'), null);
  assert.strictEqual(F.unitOf('box'), null, 'a box has no known size');
});

t('ingredient names match on words, plurals ignored', () => {
  assert.strictEqual(F.ingKey('Tomatoes'), F.ingKey('tomato'));
  assert.strictEqual(F.ingKey('Chicken & Rice'), F.ingKey('chicken and rice'));
  assert.notStrictEqual(F.ingKey('Chicken'), F.ingKey('Chicken Breast'));
});

const sheet = [
  ['Recipe sheet'],
  ['Menu item', 'Ingredient', 'Qty', 'Unit', 'Notes'],
  ['Chicken Shawarma Wrap', 'Chicken thigh', 250, 'g', ''],
  ['Chicken Shawarma Wrap', 'Flatbread', 1, 'pcs', ''],
  ['Chicken Shawarma Wrap', 'Garlic sauce', 30, 'ml', ''],
  ['Fattoush', 'Tomatoes', 0.2, 'kg', ''],
  ['Fattoush', 'Olive oil', 15, 'ml', ''],
  ['Fattoush', 'Sumac', 2, 'tin', ''],
  ['Mint Lemonade', 'Lemon', '', 'pcs', ''],
  ['', '', '', '', '']
];

t('recipe sheet: rows read; unknown unit and empty qty are problems, not rows', () => {
  const r = F.parseRecipes(sheet);
  assert.strictEqual(r.rows.length, 5, 'five good rows');
  assert.deepStrictEqual(r.problems.map(p => p.why).sort(), ['qty is not above zero', 'unit "tin" is not known'].sort());
  assert.strictEqual(r.rows[0].qty, 250);
});

t('recipe sheet without the header is refused with a message', () => {
  assert.ok(F.parseRecipes([['Foo', 'Bar']]).error);
});

const recipes = F.parseRecipes(sheet).rows;
const index = F.recipeIndex(recipes);

t('usage: each sale uses the recipe, per kitchen and in the right unit', () => {
  const lines = [
    { item: 'Chicken Shawarma Wrap', qty: 2, location: 'Motor City', day: '2026-12-02' },
    { item: 'Chicken Shawarma Wrap', qty: 1, location: 'Jaddaf', day: '2026-12-02' },
    { item: 'Fattoush', qty: 3, location: 'Motor City', day: '2026-12-03' },
  ];
  const { use, unmatched } = F.usage(lines, index, {});
  close(use.get('Motor City|chicken thigh|mass').qty, 0.5, 1e-12, ); // 2 × 250 g = 0.5 kg
  close(use.get('Motor City|flatbread|each').qty, 2);
  close(use.get('Jaddaf|chicken thigh|mass').qty, 0.25);
  close(use.get('Motor City|tomato|mass').qty, 0.6); // 3 × 0.2 kg
  assert.strictEqual(unmatched.size, 0);
});

t('usage: days outside the range and other kitchens are left out', () => {
  const lines = [{ item: 'Fattoush', qty: 1, location: 'Motor City', day: '2026-11-30' }, { item: 'Fattoush', qty: 1, location: 'Motor City', day: '2026-12-05' }];
  const { use } = F.usage(lines, index, { from: '2026-12-01', to: '2026-12-09', location: 'Jaddaf' });
  assert.strictEqual(use.size, 0);
});

t('a menu item with no recipe is counted as unmatched, never guessed', () => {
  const { use, unmatched } = F.usage([{ item: 'Mystery Dish', qty: 4, location: 'Motor City', day: '2026-12-02' }], index, {});
  assert.strictEqual(use.size, 0);
  close(unmatched.get(F.ingKey('Mystery Dish')), 4);
});

t('stock: estimate = count − usage since the count; variance at the next count', () => {
  const { use } = F.usage([{ item: 'Fattoush', qty: 3, location: 'Motor City', day: '2026-12-03' }], index, {});
  // counted 2 kg of tomatoes on 1 Dec; 0.6 kg used since → expected 1.4 kg
  const rows = F.stockAt([{ location: 'Motor City', item: 'Tomatoes', qty: 2, uom: 'KG' }], use);
  close(rows[0].estimate, 1.4);
  // next count finds 1.1 kg: variance −0.3 kg (shrinkage)
  close(1.1 - rows[0].estimate, -0.3, 1e-9);
});

t('stock: a count in a sizeless unit (box) is not depleted', () => {
  const rows = F.stockAt([{ location: 'Motor City', item: 'Tomatoes', qty: 4, uom: 'BOX' }], new Map());
  assert.strictEqual(rows[0].status, 'sizeless');
  assert.strictEqual(rows[0].estimate, null);
});

t('stock: a count in an unknown unit is flagged, not converted', () => {
  const rows = F.stockAt([{ location: 'Motor City', item: 'Sumac', qty: 1, uom: 'tin' }], new Map());
  assert.strictEqual(rows[0].status, 'unit');
});

t('recipe cost: per menu item from the last price per ingredient; a missing price is listed', () => {
  const prices = { 'chicken thigh': { mass: 20 }, flatbread: { each: 1.5 }, 'garlic sauce': null };
  const costs = F.recipeCost(index, (ing, dim) => (prices[ing] && prices[ing][dim]) || null);
  const wrap = costs.find(c => c.item === F.ingKey('Chicken Shawarma Wrap'));
  close(wrap.cost, 250 * 0.001 * 20 + 1.5 * 1, 1e-6); // 0.25 kg × AED 20/kg + 1 pc × AED 1.5 = 6.5
  assert.strictEqual(wrap.complete, false, 'garlic sauce has no price');
  assert.deepStrictEqual(wrap.missing, ['Garlic sauce']);
});

t('cost of item: price per base unit from the verified valuation rows only', () => {
  const priceOf = F.priceOfFromValuation([
    { item: 'Chicken Thigh', countUnit: 'KG', verified: true, pricePerCount: 20 },
    { item: 'Flatbread', countUnit: 'PCS', verified: true, pricePerCount: 1.5 },
    { item: 'Olive oil', countUnit: 'LTR', verified: false, pricePerCount: 30 }
  ]);
  assert.strictEqual(priceOf(F.ingKey('Chicken Thigh'), 'mass'), 20);
  assert.strictEqual(priceOf(F.ingKey('Flatbread'), 'each'), 1.5);
  assert.strictEqual(priceOf(F.ingKey('Olive oil'), 'vol'), null, 'unverified pack size is not priced');
  assert.strictEqual(priceOf(F.ingKey('Chicken Thigh'), 'vol'), null, 'a different dimension is not converted');
});

t('ingredient cost: quantity used per kitchen, missing price and no-recipe lines', () => {
  const recipes = [
    { item: 'Chicken Wrap', ingredient: 'Chicken thigh', qty: 250, unit: 'g' },
    { item: 'Chicken Wrap', ingredient: 'Flatbread', qty: 1, unit: 'pc' },
    { item: 'Garlic Dip', ingredient: 'Garlic sauce', qty: 30, unit: 'ml' }
  ];
  const priceOf = (ing, dim) => ({ 'chicken thigh': { mass: 20 }, flatbread: { each: 1.5 } }[ing] || {})[dim] || null;
  const lines = [
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Motor City', qty: 2 },
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Motor City', qty: 1 },
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Jaddaf', qty: 1 },
    { item: 'Garlic Dip', brand: 'Bagel Bloom', location: 'Motor City', qty: 4 },
    { item: 'Salad', brand: 'Bagel Bloom', location: 'Motor City', qty: 1 },
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Motor City', qty: 0 }
  ];
  const { rows, total, unmatchedUnits } = F.ingredientCosts(lines, recipes, priceOf);
  const mc = rows.find(r => r.ingredient === 'Chicken thigh' && r.kitchen === 'Motor City');
  close(mc.qtyUsed, 0.75, 1e-9); // 3 wraps x 250 g, converted to kg
  close(mc.cost, 15, 1e-9);
  assert.strictEqual(mc.unit, 'kg');
  assert.strictEqual(mc.dishes, 1);
  const jd = rows.find(r => r.ingredient === 'Chicken thigh' && r.kitchen === 'Jaddaf');
  close(jd.cost, 5, 1e-9);
  const flat = rows.find(r => r.ingredient === 'Flatbread' && r.kitchen === 'Motor City');
  close(flat.qtyUsed, 3, 1e-9);
  close(flat.cost, 4.5, 1e-9);
  const garlic = rows.find(r => r.ingredient === 'Garlic sauce');
  close(garlic.qtyUsed, 0.12, 1e-9); // 4 dips x 30 ml, in litres
  assert.strictEqual(garlic.status, 'missing price');

  // Free units (revenue 0) are not costed, so they match Menu Food Cost %.
  const comped = F.ingredientCosts([
    { item: 'Chicken Wrap', location: 'Motor City', qty: 2, revenue: 30 },
    { item: 'Chicken Wrap', location: 'Motor City', qty: 1, revenue: 0 }
  ], recipes, priceOf);
  const cmc = comped.rows.find(r => r.ingredient === 'Chicken thigh');
  close(cmc.qtyUsed, 0.5, 1e-9); // only the 2 paid wraps x 250 g
  assert.strictEqual(garlic.cost, null, 'a missing price is not counted as zero');
  assert.strictEqual(rows[rows.length - 1].ingredient, 'Garlic sauce', 'unpriced ingredients sort last');
  close(total, 15 + 5 + 4.5 + 1.5, 1e-9, );
  close(unmatchedUnits, 1, 1e-9); // the salad has no recipe; the zero-quantity line is not a sale
  close(mc.share, 15 / 26, 1e-9);
});

t('dish cost: food cost % against sales, coverage, and flags', () => {
  const recipes = [
    { item: 'Chicken Wrap', ingredient: 'Chicken thigh', qty: 250, unit: 'g' },
    { item: 'Chicken Wrap', ingredient: 'Flatbread', qty: 1, unit: 'pc' },
    { item: 'Garlic Dip', ingredient: 'Garlic sauce', qty: 30, unit: 'ml' }
  ];
  const priceOf = (ing, dim) => ({ 'chicken thigh': { mass: 20 }, flatbread: { each: 1.5 } }[ing] || {})[dim] || null;
  const lines = [
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Motor City', qty: 3, revenue: 75 },
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Jaddaf', qty: 1, revenue: 25 },
    { item: 'Garlic Dip', brand: 'Bagel Bloom', location: 'Motor City', qty: 4, revenue: 20 },
    { item: 'Salad', brand: 'Bagel Bloom', location: 'Motor City', qty: 1, revenue: 15 },
    { item: 'Chicken Wrap', brand: 'Bagel Bloom', location: 'Motor City', qty: 0, revenue: 99 }
  ];
  const d = F.dishCosts(lines, recipes, priceOf, 0.25);
  assert.strictEqual(d.rows.length, 4, 'a zero-quantity line is not a sale');
  const mc = d.rows.find(r => r.item === 'Chicken Wrap' && r.kitchen === 'Motor City');
  close(mc.costPerUnit, 0.25 * 20 + 1.5, 1e-9); // 6.5 per wrap
  close(mc.salePerUnit, 25, 1e-9);
  close(mc.foodPct, 0.26, 1e-9);
  close(mc.marginPerUnit, 18.5, 1e-9);
  assert.strictEqual(mc.overTarget, true, '26% is above the 25% target');
  const dip = d.rows.find(r => r.item === 'Garlic Dip');
  assert.strictEqual(dip.status, 'missing price');
  assert.strictEqual(dip.cost, null, 'a missing price is not counted as zero');
  assert.strictEqual(d.rows[d.rows.length - 1].item, 'Salad', 'dishes without a recipe sort last');
  assert.strictEqual(d.rows[d.rows.length - 1].status, 'no recipe');
  close(d.salesCosted, 100, 1e-9);
  close(d.salesAll, 135, 1e-9);
  close(d.costCosted, 6.5 * 3 + 6.5, 1e-9);
  close(d.foodPct, 26 / 100, 1e-9);
  close(d.coverage, 100 / 135, 1e-9);
});

t('free (comped) units are left out of the food cost and counted apart', () => {
  const recipes = [{ item: 'Wrap', ingredient: 'Chicken', qty: 250, unit: 'g' }];
  const priceOf = (ing, dim) => (ing === 'chicken' && dim === 'mass' ? 20 : null);
  const lines = [
    { item: 'Wrap', brand: 'B', location: 'MC', qty: 4, revenue: 100 },
    { item: 'Wrap', brand: 'B', location: 'MC', qty: 2, revenue: 0 }
  ];
  const d = F.dishCosts(lines, recipes, priceOf, 0.25);
  const w = d.rows[0];
  assert.strictEqual(w.units, 4, 'only paid units are costed');
  close(w.costPerUnit, 5, 1e-9);
  close(d.foodPct, 0.2, 1e-9); // 5 / 25 per paid wrap, not 5 / (100 / 6)
  assert.strictEqual(d.compUnits, 2);
});

t('dish action labels: target set, no target, missing price, no recipe', () => {
  const fmt = xs => xs.join(', ');
  assert.strictEqual(F.dishAction({ status: 'ok', overTarget: true }, 0.25, fmt), 'Above target: reprice or cut cost');
  assert.strictEqual(F.dishAction({ status: 'ok', overTarget: false }, 0.25, fmt), 'On target');
  assert.strictEqual(F.dishAction({ status: 'ok', overTarget: false }, null, fmt), 'Costed (no target set)');
  assert.strictEqual(F.dishAction({ status: 'missing price', missing: ['Dough', 'Sauce'] }, 0.25, fmt), 'Missing price: Dough, Sauce');
  assert.strictEqual(F.dishAction({ status: 'no recipe' }, 0.25, fmt), 'No recipe');
});

t('page headline: no sheet, nothing sold, and the notes for comped, modifier and unmatched units', () => {
  const f = { pc: (n, d = 1) => (n == null ? '–' : (n * 100).toFixed(d) + '%'), cnt: n => String(Math.round(n)), money: n => n.toFixed(2) };
  const none = F.costItemHeadline({ hasRecipes: false }, f);
  assert.match(none, /No recipe sheet is saved yet/);
  const empty = F.costItemHeadline({ hasRecipes: true, dishCount: 0, modifierUnits: 3 }, f);
  assert.match(empty, /No menu items sold/);
  assert.match(empty, /3 modifier units are not costed/);
  const full = F.costItemHeadline({ hasRecipes: true, dishCount: 10, costedCount: 4, foodPct: 0.3, coverage: 0.5, over: 2, target: 0.25,
    compUnits: 5, modifierUnits: 7, unmatchedUnits: 9 }, f);
  assert.match(full, /10 dishes sold/);
  assert.match(full, /target 25%/);
  assert.match(full, /5 free \(comped\) units are left out of the food cost/);
  assert.match(full, /7 modifier units are not costed/);
  assert.match(full, /9 units sold have no recipe/);
  const none2 = F.costItemHeadline({ hasRecipes: true, dishCount: 5, costedCount: 0, foodPct: null, coverage: 0, over: 0, target: 0.25 }, f);
  assert.match(none2, /none has a full recipe costed yet/);
  assert.doesNotMatch(none2, /on the 0 costed/);
  const noTarget = F.costItemHeadline({ hasRecipes: true, dishCount: 1, costedCount: 1, foodPct: 0.1, coverage: 1, over: 0, target: null }, f);
  assert.match(noTarget, /no food-cost target set/);
});

t('the retry while prices load stops after the tries run out, and reports an error', () => {
  assert.deepStrictEqual(F.icRetryPlan(0, false), { retry: true, error: false });
  assert.deepStrictEqual(F.icRetryPlan(F.IC_MAX_TRIES - 1, false), { retry: true, error: false });
  assert.deepStrictEqual(F.icRetryPlan(F.IC_MAX_TRIES, false), { retry: false, error: true });
  assert.deepStrictEqual(F.icRetryPlan(3, true), { retry: false, error: false });
});

console.log(`\n${passed} passed`);
