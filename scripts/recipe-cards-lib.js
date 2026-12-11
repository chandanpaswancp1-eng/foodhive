// Reads the chef recipe cards (ORC workbooks) into recipe-sheet rows.
// A card has a "0n INGREDIENTS" section, an "Ingredient | … | Target quantity"
// header, then one line per ingredient until the next "0n SECTION". Pure: no I/O.
const FHErp = require('../public/erp.js');

const cell = v => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const SECTION = /^\s*0?\d\s+[A-Z][A-Z ]{3,}/;

// "12 gm" → { qty: 12, unit: 'gm' }; "1/2 kg" → 0.5 kg; "1 slice" → 1 pc (noted).
// Ranges, missing numbers and units the dashboard does not know are problems, never guessed.
function parseQty(text) {
  const t = cell(text);
  if (!t) return { problem: 'no quantity' };
  if (/\d\s*[-–]\s*\d/.test(t)) return { problem: `range "${t}"` };
  const m = /^(\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)$/.exec(t.replace(/,/g, ''));
  if (!m) return { problem: `quantity "${t}" has no number` };
  const qty = m[1].includes('/') ? +m[1].split('/')[0] / +m[1].split('/')[1] : +m[1];
  let unit = m[2].replace(/\(.*?\)/g, '').replace(/[.;:]+$/, '').trim().toLowerCase();
  if (!unit) return { problem: `no unit in "${t}"` };
  let note = null;
  if (/^(slices?|pieces?|pcs?\.?)$/.test(unit)) { if (/^slices?$/.test(unit)) note = 'slice counted as 1 piece'; unit = 'pc'; }
  if (!FHErp.unitOf(unit)) return { problem: `unit "${unit}" is not known` };
  return { qty, unit, note };
}

function parseCardSheet(rows) {
  const out = { ingredients: [], problems: [] };
  const all = rows || [];
  const top = all.findIndex(r => /INGREDIENTS/i.test(cell(r && r[0])) && /^\s*0?\d\b/.test(cell(r && r[0])));
  // Some cards have no "01 INGREDIENTS" heading: the header is then searched for near the top.
  const from = top >= 0 ? top + 1 : 0, to = top >= 0 ? top + 4 : 30;
  let head = -1, nameCol = -1, qtyCol = -1, unitCol = -1;
  for (let i = from; i < all.length && i <= to; i++) {
    const r = all[i] || [];
    const n = r.findIndex(c => /^ingredient$/i.test(cell(c)));
    if (n < 0) continue;
    const q = r.findIndex((c, j) => j !== n && /quantity|qty|measure|amount/i.test(cell(c)));
    if (q < 0) continue;
    head = i; nameCol = n; qtyCol = q;
    unitCol = r.findIndex((c, j) => j !== n && j !== q && /^(unit|uom|notes?)$/i.test(cell(c)));
    break;
  }
  if (head < 0) return { ...out, error: top >= 0 ? 'no Ingredient and quantity columns under the section' : 'no ingredients section' };
  for (let i = head + 1; i < all.length; i++) {
    const r = all[i] || [];
    const first = r.map(cell).find(Boolean);
    if (first && SECTION.test(first)) break;
    let name = cell(r[nameCol]), qtyText = cell(r[qtyCol]);
    if (!name && !qtyText) continue;
    if (!name) { out.problems.push({ row: i + 1, why: 'quantity with no ingredient' }); continue; }
    let q;
    if (/^\d+(\.\d+)?$/.test(qtyText)) {
      // Bare number: the unit is in the next column ("gm/2tbsp" reads as gm).
      const unitText = unitCol >= 0 ? cell(r[unitCol]).split('/')[0].trim() : '';
      q = unitText ? parseQty(`${qtyText} ${unitText}`) : { problem: `number "${qtyText}" with no unit` };
    } else if (/portion/i.test(qtyText)) {
      // "1 portion" with the grams in the name ("Grilled Chicken 150 gm").
      const m = /^(.*?)\s+(\d+(?:\.\d+)?)\s*(gm|gms|g|grams?|kg|ml|ltr|l|pcs?)$/i.exec(name);
      if (m) { name = m[1].trim(); q = parseQty(`${m[2]} ${m[3]}`); if (!q.problem) q.note = 'quantity taken from the name'; }
      else q = { problem: `"${qtyText}" with no quantity in the name` };
    } else q = parseQty(qtyText);
    if (q.problem) { out.problems.push({ row: i + 1, ingredient: name, why: q.problem }); continue; }
    out.ingredients.push({ ingredient: name, qty: q.qty, unit: q.unit, note: q.note });
  }
  const seen = new Set();
  out.ingredients.forEach(x => {
    const k = x.ingredient.toLowerCase();
    if (seen.has(k)) out.problems.push({ ingredient: x.ingredient, why: 'listed twice on this card' });
    seen.add(k);
  });
  if (!out.ingredients.length && !out.problems.length) return { ...out, error: 'no ingredient lines' };
  return out;
}

const signature = ings => ings.map(i => `${i.ingredient.toLowerCase()}|${i.qty}|${i.unit}`).sort().join('\n');

// cards: [{ brand, item, ingredients }]. Dishes are keyed by name only (the
// recipe sheet has no brand), so a name that two brands cook differently is a
// conflict: it is left out, never picked at random.
function mergeCards(cards) {
  const groups = new Map();
  cards.forEach(c => {
    const k = c.item.trim().toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  });
  const rows = [], conflicts = [];
  groups.forEach(list => {
    const sigs = new Set(list.map(c => signature(c.ingredients)));
    const item = list[0].item.trim();
    if (sigs.size > 1) { conflicts.push({ item, brands: list.map(c => c.brand) }); return; }
    list[0].ingredients.forEach(i => rows.push({ item, ingredient: i.ingredient, qty: i.qty, unit: i.unit }));
  });
  return { rows, conflicts };
}

module.exports = { parseQty, parseCardSheet, mergeCards };
