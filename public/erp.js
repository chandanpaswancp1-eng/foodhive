/* FoodHive ERP rules (FHErp): recipes, ingredient usage from sales, live stock
   between counts, variance at each count, and recipe cost. Pure functions,
   shared by the browser, api/entries.js and scripts/test-erp.js, like
   finance-entries.js.

   Recipe sheet (uploaded, ref 'recipes'): one row per menu item and ingredient:
     Menu item | Ingredient | Qty | Unit
   Quantities are converted to a base unit per dimension: mass in kg, volume in
   litres, and count in pieces. A unit this module does not know is refused
   when the sheet is read, never guessed.

   Stock: a count (per kitchen, per ingredient) is the starting point. Each
   non-cancelled sale after it uses its menu item's recipe, so the estimate of
   stock on hand is count − usage. At the next count the difference between
   the counted quantity and that estimate is the variance (shrinkage, waste or
   a recipe that is wrong). An ingredient whose count is in BOX or PACK has no
   known size, so it is not depleted. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHErp = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // unit name -> [dimension, factor to the base unit (kg, litre, piece)]
  const UNITS = {
    g: ['mass', 0.001], gm: ['mass', 0.001], gms: ['mass', 0.001], grm: ['mass', 0.001], gr: ['mass', 0.001], gram: ['mass', 0.001], grams: ['mass', 0.001],
    kg: ['mass', 1], kgs: ['mass', 1], kilo: ['mass', 1], kilos: ['mass', 1], kilogram: ['mass', 1], kilograms: ['mass', 1],
    ml: ['vol', 0.001], millilitre: ['vol', 0.001], milliliter: ['vol', 0.001],
    l: ['vol', 1], lt: ['vol', 1], ltr: ['vol', 1], ltrs: ['vol', 1], litre: ['vol', 1], litres: ['vol', 1], liter: ['vol', 1], liters: ['vol', 1],
    pc: ['each', 1], pcs: ['each', 1], piece: ['each', 1], pieces: ['each', 1], each: ['each', 1], ea: ['each', 1], unit: ['each', 1], units: ['each', 1], nos: ['each', 1], no: ['each', 1]
  };
  // Count units with no known size: a count in these cannot be depleted.
  const SIZELESS = new Set(['box', 'boxes', 'pack', 'packs', 'pkt', 'bag', 'bags', 'ctn', 'carton', 'cartons', 'case', 'cases']);
  const clean = s => String(s == null ? '' : s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  // Names match on words with a plural "s" dropped, so "Tomatoes" = "Tomato".
  // Plural forms (tomatoes, potatoes, olives, cloves) and a final e are dropped on both sides,
  // so "Olive", "Olives" and "Olive oil" can still be told apart by their other words.
  const singular = w => { if (w.length <= 3) return w; let x = w.replace(/(o|ch|sh|x)es$/, '$1').replace(/([^s])s$/, '$1'); return x.length > 3 ? x.replace(/e$/, '') : x; };
  const ingKey = s => clean(s).split(/\s+/).filter(Boolean).map(singular).join(' ');
  function unitOf(u) {
    const k = clean(u).replace(/\s+/g, '');
    if (!k) return null;
    const hit = UNITS[k];
    return hit ? { dim: hit[0], f: hit[1] } : null;
  }
  const num = v => { if (typeof v === 'number') return isFinite(v) ? v : null; const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isFinite(n) ? n : null; };
  const cellText = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

  // Rows (array of arrays) of the recipe sheet -> { rows, problems }.
  // Finds the header by its words; a row with no qty or an unknown unit is a problem, not a row.
  function parseRecipes(rows) {
    const at = (rows || []).findIndex(r => Array.isArray(r) && r.some(c => /menu item|^item$|recipe|dish/i.test(cellText(c))) && r.some(c => /ingredient/i.test(cellText(c))));
    if (at < 0) return { error: 'No header row with Menu item and Ingredient' };
    const h = rows[at].map(cellText);
    const col = re => h.findIndex(c => re.test(c));
    const c = { item: col(/menu item|^item$|recipe|dish/i), ing: col(/ingredient/i), qty: col(/^qty|quantity|amount/i), unit: col(/^unit|uom/i) };
    if (c.qty < 0 || c.unit < 0) return { error: 'No Qty and Unit columns under the header' };
    const out = [], problems = [];
    rows.slice(at + 1).forEach((r, i) => {
      const item = cellText(r[c.item]), ingredient = cellText(r[c.ing]);
      if (!item && !ingredient) return;
      const qty = num(r[c.qty]), unit = cellText(r[c.unit]);
      if (!item || !ingredient) return problems.push({ row: at + 2 + i, why: 'no menu item or ingredient' });
      if (!(qty > 0)) return problems.push({ row: at + 2 + i, why: 'qty is not above zero' });
      if (!unitOf(unit)) return problems.push({ row: at + 2 + i, why: `unit "${unit}" is not known` });
      out.push({ item: item.slice(0, 160), ingredient: ingredient.slice(0, 160), qty, unit: unit.slice(0, 20) });
    });
    return out.length ? { rows: out, problems } : { error: 'No recipe rows under the header', problems };
  }
  // Whitelisted fields only.
  const cleanRecipe = r => ({ item: cellText(r.item).slice(0, 160), ingredient: cellText(r.ingredient).slice(0, 160), qty: num(r.qty), unit: cellText(r.unit).slice(0, 20) });
  const validRecipeRow = r => !!(r && cellText(r.item) && cellText(r.ingredient) && num(r.qty) > 0 && unitOf(r.unit));

  // menu item key -> [{ ing, ingredient, dim, qty }] with qty in the base unit.
  function recipeIndex(recipes) {
    const m = new Map();
    (recipes || []).forEach(r => {
      const u = unitOf(r.unit);
      if (!u || !(num(r.qty) > 0)) return;
      const k = ingKey(r.item);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push({ ing: ingKey(r.ingredient), ingredient: r.ingredient, dim: u.dim, qty: num(r.qty) * u.f });
    });
    return m;
  }

  // Lines of sales (item, qty, location, day) -> ingredient usage per kitchen,
  // for days in [from, to] (inclusive; ISO days). Lines whose menu item has no
  // recipe are counted in `unmatched`, not guessed.
  function usage(lines, index, opts) {
    const o = opts || {};
    const use = new Map();
    const unmatched = new Map();
    (lines || []).forEach(l => {
      if (o.from && l.day < o.from) return;
      if (o.to && l.day > o.to) return;
      if (o.location && l.location !== o.location) return;
      const q = num(l.qty) || 0;
      if (!(q > 0)) return;
      const k = ingKey(l.item);
      const rec = index.get(k);
      if (!rec) { unmatched.set(k, (unmatched.get(k) || 0) + q); return; }
      rec.forEach(r => {
        const key = `${l.location}|${r.ing}|${r.dim}`;
        const cur = use.get(key) || { location: l.location, ing: r.ing, ingredient: r.ingredient, dim: r.dim, qty: 0 };
        cur.qty += r.qty * q;
        use.set(key, cur);
      });
    });
    return { use, unmatched };
  }

  // Counted rows ({ location, item, qty, uom }) and the usage since each count
  // -> the estimate and the variance. `usage` must hold only the sales after
  // the count (the caller filters by day). A count in a unit with no known
  // size is listed as not depletable.
  function stockAt(counts, use) {
    const out = [];
    (counts || []).forEach(c => {
      const u = unitOf(c.uom);
      const key = `${c.location}|${ingKey(c.item)}|${u ? u.dim : ''}`;
      if (!u) return out.push({ location: c.location, item: c.item, counted: num(c.qty), estimate: null, used: null, variance: null, status: SIZELESS.has(clean(c.uom).replace(/\s+/g, '')) ? 'sizeless' : 'unit' });
      const counted = num(c.qty) * u.f;
      const used = use.get(key) ? use.get(key).qty : 0;
      const estimate = counted - used;
      out.push({ location: c.location, item: c.item, dim: u.dim, counted: num(c.qty), counted_base: counted, used, estimate, status: 'ok' });
    });
    return out;
  }

  // Recipe cost per menu item at the prices given (priceOf(ing, dim) -> price
  // per base unit, or null). An ingredient without a price is listed as missing
  // and the cost is then not complete (complete: false).
  function recipeCost(index, priceOf) {
    const out = [];
    index.forEach((rows, key) => {
      let cost = 0; const missing = [];
      rows.forEach(r => {
        const p = priceOf(r.ing, r.dim);
        if (p == null || !isFinite(p)) missing.push(r.ingredient);
        else cost += r.qty * p;
      });
      out.push({ item: key, cost: Math.round(cost * 100) / 100, missing, complete: missing.length === 0 });
    });
    return out;
  }

  // Ingredient price per base unit (kg, litre, piece) from the inventory valuation
  // rows: the last price paid per count unit (ex-VAT). Only rows whose pack size is
  // verified are priced, so an unknown size is never guessed. Returns priceOf(ing, dim).
  const COUNT_DIM = { KG: 'mass', LTR: 'vol', PCS: 'each' };
  function priceOfFromValuation(rows) {
    const byIng = new Map();
    (rows || []).forEach(r => {
      const dim = COUNT_DIM[String(r.countUnit || '').toUpperCase()];
      if (!dim || !r.verified || !(num(r.pricePerCount) > 0)) return;
      const k = ingKey(r.item);
      if (!byIng.has(k)) byIng.set(k, { dim, price: num(r.pricePerCount) });
    });
    return (ing, dim) => { const p = byIng.get(ing); return p && p.dim === dim ? p.price : null; };
  }

  // Ingredients used by the menu items sold. lines: { item, qty, location } per
  // sale; the recipe quantity of each ingredient (base unit: kg, litre or each)
  // times the quantity sold, per kitchen. The cost is the quantity used times the
  // price per base unit (priceOf), or blank when no price is known (never zero).
  // Lines whose dish has no recipe are counted in unmatchedUnits, not costed.
  // Dishes sold, costed from their recipe: cost per unit = sum of recipe quantity
  // x price per base unit. Sales are ex-VAT (lines carry the net revenue). A dish
  // with no recipe, or an ingredient with no price, is not costed: its cost is
  // left blank, never guessed. Rows: costed dishes first, worst food cost % first.
  function dishCosts(lines, recipes, priceOf, target) {
    const index = recipeIndex(recipes);
    const acc = new Map();
    let compUnits = 0;
    (lines || []).forEach(l => {
      const q = num(l.qty) || 0;
      if (!(q > 0) || !l.item) return;
      // Free units (no revenue) are not a sale: their food cost would inflate the
      // food cost %. They are counted apart so the page can say so.
      if (!((num(l.revenue) || 0) > 0)) { compUnits += q; return; }
      const k = `${l.location || ''}|${l.brand || ''}|${ingKey(l.item)}`;
      const row = acc.get(k) || { item: l.item, brand: l.brand || '', kitchen: l.location || '', units: 0, sales: 0 };
      row.units += q; row.sales += num(l.revenue) || 0;
      acc.set(k, row);
    });
    const rows = [...acc.values()].map(row => {
      const out = { ...row, status: 'no recipe', missing: [], costPerUnit: null, cost: null, salePerUnit: row.units > 0 ? row.sales / row.units : null, foodPct: null, marginPerUnit: null, overTarget: false };
      const rec = index.get(ingKey(row.item));
      if (!rec) return out;
      let cpu = 0;
      rec.forEach(r => {
        const pr = priceOf(r.ing, r.dim);
        if (pr == null || !isFinite(pr)) out.missing.push(r.ingredient); else cpu += r.qty * pr;
      });
      if (out.missing.length) { out.status = 'missing price'; return out; }
      out.status = 'ok';
      out.costPerUnit = cpu; out.cost = cpu * row.units;
      if (out.salePerUnit > 0) {
        out.foodPct = cpu / out.salePerUnit;
        out.marginPerUnit = out.salePerUnit - cpu;
        out.overTarget = target != null && out.foodPct > target;
      }
      return out;
    });
    const order = { ok: 0, 'missing price': 1, 'no recipe': 2 };
    rows.sort((a, b) => (order[a.status] - order[b.status]) || (a.status === 'ok' ? (b.foodPct || 0) - (a.foodPct || 0) : b.sales - a.sales));
    const costed = rows.filter(r => r.status === 'ok');
    const salesAll = rows.reduce((t, r) => t + r.sales, 0);
    const salesCosted = costed.reduce((t, r) => t + r.sales, 0);
    const costCosted = costed.reduce((t, r) => t + r.cost, 0);
    return { rows, salesAll, salesCosted, costCosted, compUnits,
      foodPct: salesCosted > 0 ? costCosted / salesCosted : null,
      coverage: salesAll > 0 ? salesCosted / salesAll : null };
  }

  // Label for one dish's action. target null = no food-cost target set.
  function dishAction(r, target, fmtList) {
    if (r.status === 'ok') return target == null ? 'Costed (no target set)' : r.overTarget ? 'Above target: reprice or cut cost' : 'On target';
    if (r.status === 'missing price') return `Missing price: ${fmtList(r.missing.slice(0, 3))}`;
    return 'No recipe';
  }

  // Headline for the Cost of Item page. o: { hasRecipes, dishCount, costedCount,
  // foodPct, coverage, over, target, compUnits, modifierUnits, unmatchedUnits };
  // f: { pc, cnt, money } formatters. Returns HTML.
  function costItemHeadline(o, f) {
    if (!o.hasRecipes) return 'No recipe sheet is saved yet, so no dish or ingredient has a cost. Upload it under Inventory &amp; COGS → ⤒ Recipes.';
    const notes = [];
    if (o.unmatchedUnits > 0) notes.push(`${f.cnt(o.unmatchedUnits)} units sold have no recipe and are not costed.`);
    if (o.compUnits > 0) notes.push(`${f.cnt(o.compUnits)} free (comped) units are left out of the food cost.`);
    if (o.modifierUnits > 0) notes.push(`${f.cnt(o.modifierUnits)} modifier units are not costed.`);
    const tail = notes.length ? ' ' + notes.join(' ') : '';
    if (!o.dishCount) return `No menu items sold in these dates.${tail}`;
    const target = o.target == null ? 'no food-cost target set' : `target ${f.pc(o.target, 0)}`;
    if (!o.costedCount) return `<b>${f.cnt(o.dishCount)} dishes sold</b>, but none has a full recipe costed yet, so no food cost % can be shown.${tail}`;
    return `<b>${f.cnt(o.dishCount)} dishes sold.</b> Food cost ${f.pc(o.foodPct)} of sales on the ${f.cnt(o.costedCount)} costed dishes (${target}); ${f.pc(o.coverage, 0)} of sales is costed and ${f.cnt(o.over)} dishes are above target.${tail}`;
  }

  // Retry while the purchase prices load: keep trying until the tries run out,
  // then report an error rather than re-rendering forever.
  const IC_MAX_TRIES = 8;
  function icRetryPlan(tries, loaded) {
    if (loaded) return { retry: false, error: false };
    if (tries >= IC_MAX_TRIES) return { retry: false, error: true };
    return { retry: true, error: false };
  }

  const BASE_LABEL = { mass: 'kg', vol: 'L', each: 'each' };
  function ingredientCosts(lines, recipes, priceOf) {
    const index = recipeIndex(recipes);
    const acc = new Map();
    let unmatchedUnits = 0;
    (lines || []).forEach(l => {
      const q = num(l.qty) || 0;
      if (!(q > 0) || !l.item) return;
      // Free units are left out here too, as in dishCosts, so the ingredient
      // total and Menu Food Cost % share one base. Lines without a revenue field
      // (older callers) are costed as before.
      if (l.revenue != null && !((num(l.revenue) || 0) > 0)) return;
      const rec = index.get(ingKey(l.item));
      if (!rec) { unmatchedUnits += q; return; }
      rec.forEach(r => {
        const k = `${l.location || ''}|${r.ing}|${r.dim}`;
        const row = acc.get(k) || { kitchen: l.location || '', ing: r.ing, ingredient: r.ingredient, dim: r.dim, qtyUsed: 0, dishes: new Set() };
        row.qtyUsed += r.qty * q;
        row.dishes.add(ingKey(l.item));
        acc.set(k, row);
      });
    });
    const rows = [...acc.values()].map(row => {
      const price = priceOf(row.ing, row.dim);
      const priced = price != null && isFinite(price);
      const cost = priced ? row.qtyUsed * price : null;
      return {
        ingredient: row.ingredient, ing: row.ing, kitchen: row.kitchen, unit: BASE_LABEL[row.dim], dim: row.dim,
        price: priced ? price : null, qtyUsed: row.qtyUsed, cost, dishes: row.dishes.size,
        status: priced ? 'priced' : 'missing price'
      };
    });
    const total = rows.reduce((a, r) => a + (r.cost || 0), 0);
    rows.forEach(r => { r.share = r.cost != null && total > 0 ? r.cost / total : null; });
    rows.sort((a, b) => (a.status === b.status ? (b.cost || 0) - (a.cost || 0) : a.status === 'priced' ? -1 : 1));
    return { rows, total, unmatchedUnits };
  }

  return { UNITS, SIZELESS, ingKey, unitOf, parseRecipes, cleanRecipe, validRecipeRow, recipeIndex, usage, stockAt, recipeCost, priceOfFromValuation, ingredientCosts, dishCosts, dishAction, costItemHeadline, icRetryPlan, IC_MAX_TRIES };
});
