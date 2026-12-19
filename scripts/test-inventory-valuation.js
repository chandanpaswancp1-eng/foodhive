/* Tests for the Inventory Valuation built from the dashboard's own data
   (FHEntries.inventoryValuation) and its sheet (public/inventory-valuation.js).
   Synthetic purchases only. Run: node scripts/test-inventory-valuation.js */
const assert = require('assert');
const E = require('../public/finance-entries.js');
const V = require('../public/inventory-valuation.js');
let pass = 0, fail = 0;
function t(name, fn) { try { fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } }
const close = (a, b, m) => assert.ok(Math.abs(a - b) < 0.001, `${m || ''} expected ${b}, got ${a}`);
let id = 0;
const P = (date, item, unit, qty, unitCost, extra = {}) => Object.assign({ id: 'p' + (++id), date, item, unit, qty, unitCost, supplier: 'Supplier A', category: 'Dairy', location: 'Motor City', source: 'zoho' }, extra);
const base = [
  P('2026-09-01', 'COOKING CREAM 6/1 KGS', 'box', 2, 100),
  P('2026-11-20', 'COOKING CREAM 6/1 KGS', 'box', 1, 108),
  P('2026-10-01', 'EGG MEDIUM 360 PCS', 'box', 3, 200, { category: 'Dairy' }),
  P('2026-10-05', 'BEEF TOPSIDE', 'kg', 20, 36, { category: 'Meat & Poultry' }),
  P('2026-10-06', 'BEEF CHUCK', 'unit', 4, 90, { category: 'Meat & Poultry' }),
  P('2026-10-07', 'PET BOTTLE 330 ML', 'box', 2, 120, { category: 'Packaging' }),
  P('2026-10-08', 'HEINZ KETCHUP SACHET 9G', 'box', 1, 85, { category: 'Dry Goods', location: 'Jaddaf' })
];
const run = (extra = {}) => E.inventoryValuation(Object.assign({ purchases: base, today: '2026-12-07' }, extra));
const row = (v, name) => v.rows.find(r => r.item.startsWith(name));

t('pack from the bills -> count unit, qty per pack and cost per count unit', () => {
  const v = run();
  const c = row(v, 'COOKING CREAM');
  assert.strictEqual(c.countUnit, 'KG'); close(c.qtyPerPack, 6);
  close(c.pricePerPack, 108, 'last price paid, not the average'); close(c.pricePerCount, 18);
  close(c.avgPackPrice, 102.67, 'weighted average for reference (2 decimals)'); assert.ok(c.verified && !c.review);
  const e = row(v, 'EGG MEDIUM'); assert.strictEqual(e.countUnit, 'PCS'); close(e.qtyPerPack, 360); close(e.pricePerCount, 200 / 360);
  const b = row(v, 'BEEF TOPSIDE'); assert.strictEqual(b.countUnit, 'KG'); close(b.qtyPerPack, 1); assert.ok(b.verified, 'bought by the kg');
});
t('unknown pack: counted per purchase pack and flagged; a container capacity or one piece\'s size is never the pack', () => {
  const v = run();
  const ch = row(v, 'BEEF CHUCK'); assert.strictEqual(ch.countUnit, 'PCS'); close(ch.qtyPerPack, 1); assert.ok(ch.review && /check/.test(ch.flags));
  const pet = row(v, 'PET BOTTLE'); assert.ok(pet.countUnit !== 'LTR', '330 ML is one bottle'); assert.ok(pet.review);
  const k = row(v, 'HEINZ KETCHUP'); assert.strictEqual(k.countUnit, 'BOX'); assert.ok(k.review && /one piece/.test(k.flags));
});
t('SKUs: <category code>-<n> by first purchase, stable when a new item arrives', () => {
  const v1 = run();
  assert.strictEqual(row(v1, 'COOKING CREAM').sku, '5030-001'); assert.strictEqual(row(v1, 'EGG MEDIUM').sku, '5030-002');
  const v2 = E.inventoryValuation({ purchases: base.concat([P('2026-12-01', 'BUTTER UNSALTED 10KG', 'box', 1, 300)]), today: '2026-12-07' });
  assert.strictEqual(row(v2, 'COOKING CREAM').sku, '5030-001'); assert.strictEqual(row(v2, 'EGG MEDIUM').sku, '5030-002');
  assert.strictEqual(row(v2, 'BUTTER').sku, '5030-003');
  // A SKU on a saved count is kept.
  const v3 = run({ counts: { 'Motor City': { month: '2026-11', rows: [{ item: 'Cooking cream', matched: 'COOKING CREAM 6/1 KGS', sku: 'CRM-9', qty: 2, value: 36 }] } } });
  assert.strictEqual(row(v3, 'COOKING CREAM').sku, 'CRM-9');
});
t('team corrections win field by field; prices stay the last paid; team-only items kept', () => {
  const uploaded = [{ item: 'BEEF CHUCK', sku: 'B-1', skuStatus: 'Confirmed', countUnit: 'KG', qtyPerPack: 5, cat: 'Meat' }, { item: 'SAFFRON', sku: 'S-1', countUnit: 'KG', qtyPerPack: 0.1, pricePerPack: 50, cat: 'Dry goods' }];
  const v = run({ uploaded });
  const ch = row(v, 'BEEF CHUCK');
  assert.deepStrictEqual([ch.sku, ch.countUnit, ch.qtyPerPack, ch.skuStatus], ['B-1', 'KG', 5, 'Confirmed']);
  close(ch.pricePerCount, 18, '90 per 5 kg'); assert.ok(!ch.review && ch.overrides.includes('qtyPerPack'));
  const sf = row(v, 'SAFFRON'); assert.ok(sf && sf.source === 'team' && /not bought/.test(sf.flags)); close(sf.pricePerCount, 500);
});
t('latest count per branch: qty and value per item; totals per branch', () => {
  const v = run({ counts: { 'Motor City': { month: '2026-11', rows: [{ item: 'Cooking cream', matched: 'COOKING CREAM 6/1 KGS', qty: 2, uom: 'box', value: 216, basis: 'last' }, { item: 'Mystery jar', qty: 3, value: null }] }, Jaddaf: { month: '2026-11', rows: [{ item: 'Heinz ketchup sachet 9g', qty: 1, uom: 'box', value: 85, basis: 'last' }] } } });
  assert.deepStrictEqual(v.stockValue, { 'Motor City': 216, Jaddaf: 85 }); close(v.summary.stockTotal, 301);
  assert.deepStrictEqual(row(v, 'COOKING CREAM').count['Motor City'], { month: '2026-11', qty: 2, value: 216, uom: 'box' });
  assert.strictEqual(v.stock.length, 3, 'unmatched counted items are listed too');
});
t('sheet round trip: the Item Purchase Master reads back unchanged', () => {
  const v = run();
  const back = E.parseInventoryMaster(V.masterTable(v));
  assert.strictEqual(back.error, undefined, back.error);
  assert.strictEqual(back.rows.length, v.rows.length);
  v.rows.forEach((r, i) => {
    const b = back.rows[i];
    ['item', 'sku', 'code', 'purchaseUom', 'purchasePack', 'countUnit', 'firstPurchase', 'lastPurchase'].forEach(f => assert.strictEqual(String(b[f] || ''), String(r[f] || ''), `${r.item}: ${f}`));
    close(b.qtyPerPack, r.qtyPerPack, `${r.item}: qty per pack`); close(b.pricePerPack, r.pricePerPack, `${r.item}: price`);
  });
  // Uploading it back changes nothing, and no row counts as corrected.
  assert.strictEqual(run({ uploaded: back.rows }).summary.team, 0, 'no corrections after a plain round trip');
  // A dashboard row the team left at one per pack does not hide a pack found later.
  const stale = back.rows.map(r => (/COOKING CREAM/.test(r.item) ? Object.assign({}, r, { countUnit: 'BOX', qtyPerPack: 1 }) : r));
  const c2 = row(run({ uploaded: stale }), 'COOKING CREAM'); assert.deepStrictEqual([c2.countUnit, c2.qtyPerPack], ['KG', 6]);
  // A real fix on a dashboard row is applied.
  const fixed = back.rows.map(r => (/BEEF CHUCK/.test(r.item) ? Object.assign({}, r, { countUnit: 'KG', qtyPerPack: 4.5 }) : r));
  const b2 = row(run({ uploaded: fixed }), 'BEEF CHUCK'); assert.deepStrictEqual([b2.countUnit, b2.qtyPerPack, b2.review, b2.skuStatus], ['KG', 4.5, false, 'team']);
  const again = run({ uploaded: back.rows });
  v.rows.forEach(r => { const a = row(again, r.item); assert.deepStrictEqual([a.sku, a.countUnit, a.qtyPerPack, a.pricePerCount], [r.sku, r.countUnit, r.qtyPerPack, r.pricePerCount], r.item); });
});
t('a count in kg of an item bought by the box is valued through the valuation', () => {
  const v = run();
  const items = E.itemCatalog(base).items;
  const [plain] = E.valueInventory([{ item: 'COOKING CREAM 6/1 KGS', qty: 3, uom: 'kg' }], items, '2026-11-30', null);
  assert.strictEqual(plain.status, 'unit', 'without the valuation the box size is unknown');
  const [r] = E.valueInventory([{ item: 'COOKING CREAM 6/1 KGS', qty: 3, uom: 'kg' }], items, '2026-11-30', null, v.rows);
  assert.strictEqual(r.basis, 'master'); close(r.value, 54, '3 kg x 108/6');
});
t('summary by category', () => {
  const v = run({ counts: { 'Motor City': { month: '2026-11', rows: [{ item: 'BEEF TOPSIDE', qty: 2, uom: 'kg', value: 72 }] } } });
  const s = V.summary(v);
  assert.deepStrictEqual(s.branches, ['Motor City']);
  const meat = s.rows.find(x => x.cat === 'Meat & Poultry'); assert.strictEqual(meat.items, 2); close(meat.stock['Motor City'], 72);
});
console.log(`\n${pass} passed${fail ? `, ${fail} FAILED` : ''}`);
process.exit(fail ? 1 : 0);
// A count's unit with no price on or before the count must not hide a priced purchase unit.
t('a count is priced from the first purchase unit that has a price, not the first that converts', () => {
  const items = [{ name: 'MIXED PACK', category: 'Test', units: [{ unit: 'kg' }, { unit: 'bag 5kg' }], history: [{ unit: 'bag 5kg', date: '2026-11-01', price: 10, supplier: 'S' }] }];
  const [r] = E.valueInventory([{ item: 'MIXED PACK', qty: 2, uom: 'kg' }], items, '2026-11-30', null);
  assert.strictEqual(r.status, 'valued', JSON.stringify(r));
  assert.strictEqual(r.priceUnit, 'bag 5kg');
});
