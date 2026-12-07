# FoodHive Inventory Count Sheet — Plan & Implementation

**Date:** Mon Dec 07 2026  
**Branch:** Motor City / Jaddaf / All Branches  
**Purpose:** Month-end stock count sheet that calculates closing stock value and usage from opening + received − physical count.

---

## 1. OBJECTIVE

Generate a professional, branch-level Excel inventory count sheet that:
- Lists every item purchased in the last 6 months, grouped by category
- Shows opening qty (last saved count), received qty (purchases this month), and a blank Physical Count column for the team to fill
- Calculates **Closing Value = Physical Count × Unit Cost** (ex-VAT)
- Calculates **Usage Qty = Opening + Received − Physical Count**
- Calculates **Usage Value = Usage Qty × Unit Cost**
- Provides category subtotals and a grand total
- Includes New Items sheet (for stock not on the list), Summary sheet (KPIs + sign-off), and Instructions sheet
- Integrates the Inventory Valuation item master (SKU, UOM, pack, cost) as defaults, with team overrides preserved
- Converts opening/received quantities to the count unit (KG/LTR/PCS) when the master's pack quantity is verifiable

---

## 2. DATA FLOW & CALCULATION LOGIC

### 2.1 Source Data
| Source | Provides |
|--------|----------|
| `itemCatalog()` | Every item bought in the last 6 months, with unit, last price, purchase history |
| `FE.inv.months[month].counts[branch]` | Last saved count (opening quantities) |
| Zoho purchases (this month) | Received quantities per branch |
| Inventory Valuation master (`inventory_master.json`) | SKU, category, count unit, pack size, qty per pack, unit price |
| Purchase orders / approved price list | Fallback UOM and pack when bills leave them blank |

### 2.2 Per-Row Calculation (in `model()`)

| Field | Source | Formula |
|-------|--------|---------|
| **UOM** | Master count unit > team override > PO > bill unit > "unit" | Verified against item/bill pack names |
| **Pack size** | Master verified pack > team override > PO > price list > item name | Container capacities never adopted as pack totals |
| **Unit cost** | Team sheet cost > master `pricePerCount` > last bill price | Ex-VAT per UOM |
| **Opening qty** | Last saved count for this branch/item | Converted to count unit via `qtyPerPack` when master's purchaseUom matches bill unit |
| **Received qty** | Purchases this month (branch-specific) in bill unit | Converted to count unit via `qtyPerPack` |
| **Physical Count** | **User-entered** in Excel (yellow column) | Blank = not counted; 0 = checked and none |
| **Closing Value** | `Physical Count × Unit Cost` | Excel formula: `=J*G` |
| **Usage Qty** | `Opening + Received − Physical Count` | Excel formula: `=H+I−J` |
| **Usage Value** | `Usage Qty × Unit Cost` | Excel formula: `=L*G` |

### 2.3 Master Integration (Inventory Valuation)
- Master row matched by exact name, then compact/noise-word matching (e.g. "CHILLED BEEF TOPSIDE" → "BEEF TOPSIDE")
- `inventoryMasterPack()` verifies pack size against item/bill names:
  - Corrects provably wrong master packs (e.g. CLING FILM 1.3KG → 7.8KG via `1X6`; THERMAL ROLL 65g → 3.25KG via `50 rolls`)
  - Rejects container-capacity-only packs (e.g. "7UP CASE 300ML" keeps master value, flagged "not verified")
  - Per-piece purchases (UOM=PC) not inflated to carton count
- Team overrides (UOM/pack/cost typed on earlier sheets) win over master defaults

---

## 3. EXCEL WORKBOOK STRUCTURE

### 3.1 Count Sheet (main)
| Section | Contents |
|---------|----------|
| Row 1 | Title: "FoodHive · <Branch> · <Month> Inventory Count" |
| Rows 4–6 | Header block: Branch, Period, Count date, Counted by, Verified by, Start/end time, Signature |
| Row 7 | Prepared note: item count, priced count, UOM/pack stats, data sources |
| Row 9 | Column headers (#, SKU, Item Name, Category, UOM, Pack size, Unit cost, Opening, Received, Physical Count, Closing value, Usage qty, Usage value, Remarks) |
| Rows 10+ | Item rows grouped by category, with category band + subtotal |
| Last row | TOTAL STOCK (grand total) |

**Formulas per item row:**
- Closing Value (K) = `IF(J="","",J*G)` — Physical Count × Unit Cost
- Usage Qty (L) = `IF(J="","",N(H)+N(I)-J)` — Opening + Received − Count
- Usage Value (M) = `IF(L="","",L*G)` — Usage Qty × Unit Cost

**Conditional formatting:** Usage Qty below zero = red fill (more counted than opening + received)

**Protected cells:** Only Physical Count, Unit cost, Remarks, and header inputs are editable. Everything else is locked.

### 3.2 New Items Sheet
- 40 blank rows for stock not on the count sheet
- Columns: Item Name, Category (dropdown), UOM, Pack size, Unit cost, Physical Count, Closing value (formula), Remarks

### 3.3 Summary Sheet
- Per category: Items listed, Items counted, Opening value, Received value, Closing value, Usage value, Share of closing
- Grand total row
- KPIs: % counted, Stock days, Usage value per day
- Sign-off block: Counted by, Verified by, Approved (finance)

### 3.4 Instructions Sheet
- 11-step counting procedure
- Upload instructions: branch and month are read from the file on re-upload

---

## 4. IMPLEMENTATION STATUS

| Component | File | Status |
|-----------|------|--------|
| `FHInvSheet.model()` | `public/inventory-sheet.js:71` | ✅ Complete, tested |
| `FHInvSheet.build()` | `public/inventory-sheet.js:189` | ✅ Complete, tested |
| Master parser (`parseInventoryMaster`) | `public/finance-entries.js` | ✅ Complete, tested |
| Master index/matching (`inventoryMasterIndex/For`) | `public/finance-entries.js` | ✅ Complete, tested |
| Pack verification (`inventoryMasterPack`) | `public/finance-entries.js` | ✅ Complete, tested |
| Pack math (`invPackMath`) | `public/finance-entries.js` | ✅ Complete, tested |
| Master reference storage (`REF_KEYS.items`) | `public/finance-entries.js` | ✅ Complete |
| Master upload UI (⤒ Item master button) | `public/app.js` | ✅ Complete |
| Inventory sheet download (`feInvSheet`) | `public/app.js` | ✅ Complete, passes master to model |
| Inventory page (`feRenderInventory`) | `public/app.js` | ✅ Complete with count plan KPIs |
| Tests | `scripts/test-entries.js` | ✅ **60/60 passing** |
| Production deploy | Vercel | ✅ Live (commit `6b81fbf`) |

---

## 5. HOW TO USE (BRANCH COUNT WORKFLOW)

### Step 1: Download the Sheet
1. Go to **Procurement & Sales → Inventory**
2. Select **Location** (Motor City or Jaddaf) and **Month**
3. Click **⤓ Inventory sheet** to download the Excel file

### Step 2: Count Stock
- Open the Excel file
- Work category by category, shelf by shelf
- Type only in the **yellow Physical Count** column
- Use decimals for open packs (half a 1 kg bag = 0.5)
- Leave blank for items not in stock; type 0 only if you checked and there is none
- Write expired/damaged/returned stock in Remarks (not part of closing stock)

### Step 3: Upload
1. Return to **Procurement & Sales → Inventory**
2. Click **⤒ Upload count** and select the filled file
3. Confirm location and month in the preview
4. Click **Save**
5. The saved count becomes that month's closing stock per category (used by Cost of Goods)

### Step 4: Review
- Check the **Summary** tab for closing value, usage value, stock days
- Red Usage Qty = counted more than opening + received (recount or check for missing delivery)
- Items with no price show as "Needs a price" — fill Unit cost on the sheet and re-upload

---

## 6. TEST RESULTS

```
node scripts/test-entries.js
60 passed
```

All inventory-related tests pass:
- Inventory count file read, location/month found, waste skipped
- Valued at last price paid with unit conversion, packs never mistaken
- Saved through API, becomes closing stock, replaced and deleted
- Inventory sheet model: one list by category, opening and received per branch
- Inventory sheet UOM and pack: bills → POs → price list → team override
- Inventory sheet model with master: SKU, category, UOM, pack, cost, conversion
- Inventory sheet model with master: team override wins over master
- Pack math: leading/trailing multipliers, containers and dimensions
- Master parsing: header detection, totals skipped, fields parsed
- Master index and matching: exact, compact and noise words
- Master pack verification: verifies pack qty, rejects container capacities, per-piece UOM

---

## 7. PRODUCTION STATUS

- **Branch:** `main` (commit `6b81fbf`)
- **Production URL:** `https://foodhive-ops-dashboard-hgkwp85mx-chandanpaswancp1-engs-projects.vercel.app`
- **Status:** Deployed and Ready

---

## 8. PENDING — MASTER FILE UPLOAD

The Inventory Valuation item master must be uploaded **once** via the Inventory tab (⤒ Item master). Production `DATABASE_URL`/`HR_PIN` cannot be retrieved from Vercel (`[SENSITIVE]`), so seeding requires the UI upload. Until seeded, every item keeps existing bill→PO→price-list fallback behavior.

**Master file:** `/Users/chandanpaswan/Library/Containers/net.whatsapp.WhatsApp/Data/tmp/documents/6D343860-5B83-4ECD-9B6D-7A5278A2AD1B/Inventory Valuation.xlsx` (360 items)

---

## 9. FILES INVOLVED

| File | Role |
|------|------|
| `public/inventory-sheet.js` | `FHInvSheet.model()` + `FHInvSheet.build()` — pure logic + Excel generation |
| `public/finance-entries.js` | Master parser, matching, pack verification, UOM/pack/cost helpers |
| `public/app.js` | `feInvSheet()`, `feRenderInventory()`, `feUploadRef()` — UI wiring |
| `public/index.html` | Cache-busting versions (`finance-entries.js?v=2.8`, `inventory-sheet.js?v=1.2`, `app.js?v=4.57`) |
| `public/style.css` | Professional inventory components (KPIs, cards, exceptions, tables) |
| `scripts/test-entries.js` | 60 tests including inventory sheet model, UOM/pack, master integration |
| `CLAUDE.md` | Architecture and inventory documentation |

---

**End of plan.** The inventory sheet is implemented, tested, and deployed. The only remaining step is uploading the master file once via the UI.