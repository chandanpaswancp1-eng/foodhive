/* FoodHive · every KPI the dashboard shows, defined once: what it measures,
 * the formula in words, its unit, whether higher is better, and where the
 * figures come from. The Definitions page (Data → Definitions) lists them;
 * scripts/test-metrics.js checks every tile in KPI_CLUSTERS has an entry.
 * Words used the same way everywhere:
 *   Net Sales     orders after discounts, ex-VAT ((receipt − discount) ÷ 1.05), cancelled left out
 *   Gross Sales   receipt total incl. VAT, before discounts
 *   Food cost     food & beverage only;  COGS = food & beverage + packaging
 *   Platform costs  everything the aggregators take (commission is only the contract %)
 *   Income (Zoho) Zoho's own booked income, only where Zoho's figure is meant */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FHMetrics = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const AREAS = ['Finance overview', 'Sales', 'Operations', 'Menu', 'Profit & Loss', 'Platform costs', 'Cash & receivables', 'Expenses & budget', 'Procurement', 'Targets', 'HR'];
  // [label, area, formula, unit, better (+1 higher, -1 lower, 0 neutral), source, pages]
  const M = [
    // ---- Finance overview ----
    ['Net Sales vs Target', 'Finance overview', 'Net Sales ÷ the company target for the dates (monthly target × days ÷ days in month, Targets & Growth)', '%', 1, 'Orders, targets', 'finance'],
    ['Break-even Gap', 'Finance overview', 'Break-even sales − Net Sales for the dates (negative = above break-even)', 'AED', -1, 'As EBITDA', 'finance'],
    ['Cash at Bank', 'Finance overview', 'Σ bank and cash account balances in Zoho Books today', 'AED', 1, 'Zoho Books', 'finance'],
    ['Aggregator Receivable', 'Finance overview', 'Aggregator payouts still to come for the dates: outstanding + due, not recorded + not yet due', 'AED', 0, 'Orders, settlements, contracts', 'finance'],
    ['Days Sales Outstanding', 'Cash & receivables', 'Aggregator receivable ÷ expected aggregator payouts per day over the dates', 'days', -1, 'Orders, settlements, contracts', 'finance acctsales'],
    ['Stock on Hand', 'Finance overview', 'Closing stock from the latest month-end count in the dates', 'AED', 0, 'Inventory counts', 'finance'],
    // ---- Expenses & budget ----
    ['Expenses vs Budget', 'Expenses & budget', 'Actual expenses ÷ budget for the dates (monthly budget per category × days ÷ days in month; baseline = median of the last 3 whole months where no budget is set)', '%', -1, 'Settings, Zoho, entries, payroll', 'expenses'],
    ['Budget Variance', 'Expenses & budget', 'Actual − budget for the dates (positive = over)', 'AED', -1, 'As Expenses vs Budget', 'expenses'],
    ['Categories Over Budget', 'Expenses & budget', 'Categories whose actual exceeds their budget or baseline', 'count', -1, 'As Expenses vs Budget', 'expenses'],
    ['Estimated Costs', 'Expenses & budget', 'Regular monthly costs Zoho has not booked for a month, at the median of their last 3 bookings (or the contract, for rent)', 'AED', 0, 'Zoho, contracts', 'expenses'],
    // ---- Sales ----
    ['Gross Sales', 'Sales', 'Σ receipt total (incl. VAT, before discounts) of orders not cancelled', 'AED', 1, 'GrubCENTER, UrbanPiper', 'sales'],
    ['Net Sales', 'Sales', 'Σ (receipt − discount) ÷ 1.05 of orders not cancelled', 'AED', 1, 'GrubCENTER, UrbanPiper', 'sales ebitda finance acctsales'],
    ['AOV', 'Sales', 'Net Sales ÷ orders not cancelled', 'AED', 1, 'Orders', 'sales'],
    ['Total Orders', 'Sales', 'Orders not cancelled in the filter', 'count', 1, 'Orders', 'sales delayed'],
    ['Avg Orders / Day', 'Sales', 'Orders ÷ days the kitchen traded (only date, Branch and Day Name narrow the days)', 'count', 1, 'Orders', 'sales'],
    ['Projected Month-End', 'Sales', 'Complete days\' Net Sales ÷ Σ their weekday indexes (trailing 8 weeks) × the indexes of today\'s remainder and the days left', 'AED', 1, 'Orders', 'sales targets'],
    ['Month-End Total', 'Sales', 'Net Sales of the month, once it has ended', 'AED', 1, 'Orders', 'sales'],
    ['Top Performing Brand', 'Sales', 'Brand with the highest Net Sales', 'name', 0, 'Orders', 'sales'],
    ['Discount %', 'Sales', 'Discount ÷ Gross Sales', '%', -1, 'Orders', 'sales'],
    ['Total Discount', 'Sales', 'Σ discount (incl. VAT)', 'AED', -1, 'Orders', 'sales'],
    ['Net Sales Today', 'Sales', 'Net Sales today so far', 'AED', 1, 'Orders', 'comparison'],
    ['Net Sales Yesterday', 'Sales', 'Net Sales yesterday', 'AED', 1, 'Orders', 'comparison'],
    ['Day-over-Day', 'Sales', '(today − yesterday to the same hour) ÷ yesterday to the same hour', '%', 1, 'Orders', 'comparison'],
    ['Week-over-Week', 'Sales', '(today − same weekday last week to the same hour) ÷ that', '%', 1, 'Orders', 'comparison'],
    ['Top Gaining Brand', 'Sales', 'Brand with the largest Net Sales increase between the two compared dates', 'name', 0, 'Orders', 'comparison'],
    ['Top Declining Brand', 'Sales', 'Brand with the largest Net Sales decrease between the two compared dates', 'name', 0, 'Orders', 'comparison'],
    // ---- Operations ----
    ['Cancel Rate %', 'Operations', 'Cancellations (duplicates left out unless the Reason filter picks them) ÷ all orders for the same date, brand, branch and channel', '%', -1, 'Orders', 'cancel'],
    ['Total Cancelled Orders', 'Operations', 'Cancelled orders in the filter (duplicates left out)', 'count', -1, 'Orders', 'cancel'],
    ['Cancelled Orders Amount', 'Operations', 'Σ receipt total of cancelled orders (incl. VAT)', 'AED', -1, 'Orders', 'cancel'],
    ['Cancelled AOV', 'Operations', 'Cancelled amount ÷ cancelled orders', 'AED', 0, 'Orders', 'cancel'],
    ['Refund Amount', 'Operations', 'Σ refunds on cancelled orders (incl. VAT)', 'AED', -1, 'Orders', 'cancel'],
    ['Reverted by Aggregator', 'Operations', 'Net Sales of cancellations the aggregator reverted', 'AED', -1, 'Orders', 'cancel'],
    ['Receiving → Dispatched', 'Operations', 'Average minutes from received to dispatched', 'min', -1, 'Orders', 'prep'],
    ['Received → Delivered', 'Operations', 'Average minutes from received to delivered (orders that report delivery)', 'min', -1, 'Orders', 'prep'],
    ['Acc → Started', 'Operations', 'Average minutes from accepted to started', 'min', -1, 'GrubCENTER', 'prep'],
    ['Started → Prepared', 'Operations', 'Average minutes from started to prepared', 'min', -1, 'GrubCENTER', 'prep'],
    ['Prepared → STD', 'Operations', 'Average minutes from prepared to ready to dispatch', 'min', -1, 'GrubCENTER', 'prep'],
    ['STD → Dispatched', 'Operations', 'Average minutes from ready to dispatch to dispatched', 'min', -1, 'GrubCENTER', 'prep'],
    ['Best vs Worst Brand Location', 'Operations', 'Fastest and slowest brand-location by average prep', 'name', 0, 'Orders', 'prep'],
    ['Delayed %', 'Operations', 'Orders whose prep ran more than 10 min past the estimate (15 min when none) ÷ orders', '%', -1, 'Orders', 'delayed'],
    ['Avg Delay (min)', 'Operations', 'Average minutes past the allowance, delayed orders only', 'min', -1, 'Orders', 'delayed'],
    ['Delayed Orders', 'Operations', 'Orders past the allowance', 'count', -1, 'Orders', 'delayed'],
    ['Lowest Aggregator Rating', 'Operations', 'Lowest count-weighted store rating across aggregators', '★', 1, 'Partner portals (captured)', 'ratings'],
    ['Listings Below 4.0★', 'Operations', 'Brand × aggregator listings rated under 4.0', 'count', -1, 'Partner portals (captured)', 'ratings'],
    ['Negative Ratings %', 'Operations', 'Negative ÷ total (ops estimate from prep time)', '%', -1, 'Orders (estimate)', 'ratings'],
    ['Polarity rate', 'Operations', '(positive − negative) ÷ total (ops estimate)', '%', 1, 'Orders (estimate)', 'ratings'],
    ['Total Ratings', 'Operations', 'Orders with an estimated rating', 'count', 0, 'Orders (estimate)', 'ratings'],
    ['Negative Ratings', 'Operations', 'Estimated ratings of 3★ or less', 'count', -1, 'Orders (estimate)', 'ratings'],
    ['Positive Ratings', 'Operations', 'Estimated ratings above 3★', 'count', 1, 'Orders (estimate)', 'ratings'],
    // ---- Menu ----
    ["Currently 86'd", 'Menu', 'Items switched off right now (last GrubCENTER snapshot and Atlas catalogue), whatever the dates', 'count', -1, 'GrubCENTER, Atlas', 'items'],
    ['86 per 100 Orders', 'Menu', '86 events ÷ orders × 100', 'rate', -1, 'GrubCENTER, Atlas', 'items'],
    ['86 Items', 'Menu', 'Switch-off events dated in the range', 'count', -1, 'GrubCENTER, Atlas', 'items'],
    ['Brand with Most 86 Items', 'Menu', 'Brand with the most switch-off events', 'name', 0, 'GrubCENTER, Atlas', 'items'],
    ['Location with Most 86 Items', 'Menu', 'Location with the most switch-off events', 'name', 0, 'GrubCENTER, Atlas', 'items'],
    // ---- Profit & Loss ----
    ['EBITDA', 'Profit & Loss', 'Contribution − labour − occupancy − marketing − G&A (management accounts for whole months they cover)', 'AED', 1, 'Orders, bank, Zoho, payroll; mgmt accounts', 'ebitda finance'],
    ['EBITDA Margin %', 'Profit & Loss', 'EBITDA ÷ Net Sales', '%', 1, 'As EBITDA', 'ebitda finance'],
    ['Net Result', 'Profit & Loss', 'EBITDA − depreciation (depreciation from the management accounts)', 'AED', 1, 'Mgmt accounts', 'ebitda'],
    ['Gross Profit %', 'Profit & Loss', '(Net Sales − food & beverage − packaging) ÷ Net Sales', '%', 1, 'Orders, Zoho bills, stock counts', 'ebitda finance'],
    ['Contribution %', 'Profit & Loss', '(Gross Profit − platform costs − card fees) ÷ Net Sales: what each dirham of sales leaves for fixed costs', '%', 1, 'Orders, bills, bank settlements', 'ebitda finance'],
    ['Prime Cost %', 'Profit & Loss', '(food & beverage + packaging + labour) ÷ Net Sales', '%', -1, 'Bills, counts, payroll', 'ebitda finance'],
    ['Food Cost %', 'Profit & Loss', 'Food & beverage cost ÷ Net Sales (no packaging)', '%', -1, 'Zoho bills, stock counts', 'ebitda'],
    ['COGS %', 'Profit & Loss', '(food & beverage + packaging) ÷ Net Sales', '%', -1, 'Zoho bills, stock counts', 'ebitda'],
    ['Platform Cost %', 'Profit & Loss', '(platform commission & fees + card fees) ÷ Net Sales', '%', -1, 'Bank settlements, contracts', 'ebitda'],
    ['Labour %', 'Profit & Loss', 'Labour ÷ Net Sales', '%', -1, 'HR salary sheet, Zoho, payroll setting', 'ebitda'],
    ['Contribution / Order', 'Profit & Loss', 'Contribution ÷ orders not cancelled', 'AED', 1, 'As Contribution', 'ebitda'],
    ['Break-even Sales', 'Profit & Loss', 'Fixed costs (labour + occupancy + marketing + G&A) ÷ contribution margin', 'AED', -1, 'As EBITDA', 'ebitda'],
    ['Download P&L (PDF)', 'Profit & Loss', 'The statement above as a PDF', '', 0, '', 'ebitda'],
    // ---- Platform costs ----
    ['Net after Platform Costs', 'Platform costs', 'Net Sales − total platform cost', 'AED', 1, 'Orders, bank, contracts', 'commission'],
    ['Total Platform Cost', 'Platform costs', 'Commission + Keeta subsidy + Careem marketing + above contract + card fees + one-off deductions + fixed fees', 'AED', -1, 'Bank settlements, contracts', 'commission'],
    ['Blended Cost % of Net Sales', 'Platform costs', 'Total platform cost ÷ Net Sales', '%', -1, 'As Total Platform Cost', 'commission'],
    ['Commission', 'Platform costs', 'Contract rate × base (menu items incl. VAT after FoodHive discounts, less charges)', 'AED', -1, 'Signed contracts', 'commission'],
    ['Keeta Delivery Subsidy', 'Platform costs', 'AED 4 per Keeta order with items ≥ AED 25, first 12 months of each shop', 'AED', -1, 'Keeta agreement', 'commission'],
    ['Careem Marketing Commitment', 'Platform costs', '4% of Careem base from Sep 2026', 'AED', -1, 'Careem agreement', 'commission'],
    ['Above Contract (bank)', 'Platform costs', 'Bank-settled cost (sales − received, VAT on fees out) − contract model, on orders a settlement covers', 'AED', -1, 'Bank settlements', 'commission'],
    ['Card Fees', 'Platform costs', '1.62% of own-channel card and prepaid sales', 'AED', -1, 'Rates workbook', 'commission'],
    ['One-off Deductions', 'Platform costs', 'Registration fees and other one-off deductions in settlements', 'AED', -1, 'Bank settlements', 'commission'],
    ['Fixed Platform Fees', 'Platform costs', 'Monthly platform and subscription fees, by day, after the last settlement that nets them', 'AED', -1, 'Contracts', 'commission'],
    ['Bank vs Contract', 'Platform costs', 'Bank-settled cost ÷ contract model on the same orders', '%', -1, 'Bank settlements', 'commission'],
    ['Settlements Cover To', 'Platform costs', 'Last day any platform\'s bank settlement covers', 'date', 1, 'Bank settlements', 'commission'],
    ['Next Contract Expiry', 'Platform costs', 'Earliest contract expiry from today; notice 30 days before', 'date', 0, 'Contracts register', 'commission'],
    ['Commission % of Gross Sales', 'Platform costs', 'Total platform cost ÷ Gross Sales', '%', -1, 'As Total Platform Cost', 'commission'],
    ['Highest-Cost Channel', 'Platform costs', 'Channel with the highest platform cost ÷ its Net Sales', 'name', 0, 'As Total Platform Cost', 'commission'],
    // ---- Accounting (Zoho) ----
    ['Total Expenses', 'Expenses & budget', 'Typed expenses + Zoho expense accounts (spread by days) + estimates for regular costs not yet booked + payroll, ex-VAT', 'AED', -1, 'Zoho, entries, payroll', 'expenses'],
    ['Bank Balance', 'Cash & receivables', 'Σ bank account balances today', 'AED', 1, 'Zoho Books', 'acctsales'],
    ['Cash', 'Cash & receivables', 'Σ cash account balances today', 'AED', 1, 'Zoho Books', 'acctsales'],
    ['A/R Outstanding', 'Cash & receivables', 'Unpaid customer invoices today (drafts and void left out)', 'AED', -1, 'Zoho Books', 'acctsales'],
    ['A/P Outstanding', 'Cash & receivables', 'Unpaid supplier bills today (drafts and void left out)', 'AED', -1, 'Zoho Books', 'acctsales'],
    ['Overdue Invoices', 'Cash & receivables', 'Unpaid invoices past their due date', 'AED', -1, 'Zoho Books', 'acctsales'],
    ['Overdue Bills', 'Cash & receivables', 'Unpaid bills past their due date', 'AED', -1, 'Zoho Books', 'acctsales'],
    ['Top Vendor Owed', 'Cash & receivables', 'Supplier with the largest unpaid balance', 'name', 0, 'Zoho Books', 'acctsales'],
    ['Total Assets', 'Cash & receivables', 'Balance sheet today', 'AED', 0, 'Zoho Books', 'acctsales'],
    ['Total Liabilities', 'Cash & receivables', 'Balance sheet today', 'AED', -1, 'Zoho Books', 'acctsales'],
    ['Total Equity', 'Cash & receivables', 'Assets − liabilities', 'AED', 1, 'Zoho Books', 'acctsales'],
    // ---- Cash & receivables (Accounts & Sales) ----
    ['Recon Variance', 'Cash & receivables', 'Declared − system (customer-paid, non-cancelled) over declared lines', 'AED', 0, 'Typed / Zoho daily sales vs orders', 'acctsales'],
    ['Cash Short/Excess', 'Cash & receivables', 'Declared cash − system cash', 'AED', 0, 'Typed / Zoho vs orders', 'acctsales'],
    ['Days Reconciled', 'Cash & receivables', 'Branch-days that traded and have a declaration ÷ branch-days that traded', 'count', 1, 'Entries', 'acctsales'],
    ['Expense % of Net Sales', 'Expenses & budget', 'Total expenses ÷ Net Sales', '%', -1, 'Zoho, entries, payroll', 'expenses'],
    ['Payroll', 'Expenses & budget', 'Monthly payroll × days in range ÷ days in month, split by each kitchen\'s share of Net Sales (salary sheet actual where uploaded)', 'AED', -1, 'HR sheet, settings', 'expenses'],
    ['Top Expense Category', 'Expenses & budget', 'Largest expense category in the range', 'name', 0, 'Zoho, entries', 'expenses'],
    ['Aggregator Outstanding', 'Cash & receivables', 'Expected payouts (customer-paid − platform cost) − payouts received, up to the last recorded payout', 'AED', -1, 'Orders, bank settlements, Zoho', 'acctsales'],
    ['Next Aggregator Payout', 'Cash & receivables', 'Next contract payout date and its expected amount', 'AED', 0, 'Contracts', 'acctsales'],
    ['Collection %', 'Cash & receivables', 'Received ÷ expected payouts for tracked sales', '%', 1, 'Bank settlements, Zoho', 'acctsales'],
    ['Overdue Payouts', 'Cash & receivables', 'Expected payouts more than 7 days past their contract due date with no payout', 'AED', -1, 'Contracts, payouts', 'acctsales'],
    ['Operating Profit', 'Cash & receivables', 'Net Sales − platform costs − COGS − expenses (same as EBITDA from the dashboard build-up)', 'AED', 1, 'As EBITDA', 'acctsales'],
    ['Management Accounts', 'Cash & receivables', 'EBITDA in the management accounts for whole months', 'AED', 1, 'Mgmt accounts', 'acctsales'],
    // ---- Procurement ----
    ['Actual Food Cost %', 'Procurement', 'Food & beverage cost ÷ Net Sales (stock basis when counted, else purchases)', '%', -1, 'Zoho bills, counts', 'procsales'],
    ['Food Cost vs Target', 'Procurement', 'Actual food cost % against the target (25% default)', '%', -1, 'Settings', 'procsales'],
    ['COGS', 'Procurement', 'Food & beverage + packaging cost of goods', 'AED', -1, 'Zoho bills, counts', 'procsales'],
    ['Packaging %', 'Procurement', 'Packaging cost ÷ Net Sales', '%', -1, 'Zoho bills', 'procsales'],
    ['Purchases % of Sales', 'Procurement', 'Total purchases ÷ Net Sales', '%', -1, 'Zoho bills, typed', 'procsales'],
    ['Total Purchases', 'Procurement', 'Σ purchase lines dated in the range (ex-VAT, incl. cleaning)', 'AED', 0, 'Zoho bills, typed', 'procsales'],
    ['Purchases / Order', 'Procurement', 'Total purchases ÷ orders', 'AED', -1, 'Bills, orders', 'procsales'],
    ['Closing Stock', 'Procurement', 'Latest month-end count value per branch', 'AED', 0, 'Counts', 'procsales'],
    ['Stock Days on Hand', 'Procurement', 'Closing stock ÷ (COGS per day)', 'days', -1, 'Counts, COGS', 'procsales'],
    ['Top Supplier', 'Procurement', 'Supplier with the largest spend in the range', 'name', 0, 'Zoho bills', 'procsales'],
    ['Price Increases', 'Procurement', 'Items whose latest price rose against the same supplier\'s previous price in the same unit (over +100% left out: pack size)', 'count', -1, 'Zoho bills', 'procsales'],
    ['Supplier Payables', 'Procurement', 'Open supplier bills today (drafts and void left out)', 'AED', -1, 'Zoho Books', 'procsales'],
    ['Overdue to Suppliers', 'Procurement', 'Open bills past their Zoho due date', 'AED', -1, 'Zoho Books', 'procsales finance'],
    ['Over Credit Limit', 'Procurement', 'Suppliers whose open balance exceeds their credit limit', 'count', -1, 'Zoho, terms sheet', 'procsales'],
    ['Paid Above Approved Price', 'Procurement', 'Σ (paid − approved) × qty on lines more than 2% above the approved price list (ex-VAT)', 'AED', -1, 'Bills, price list', 'procsales'],
    ['Off-list Supplier Buys', 'Procurement', 'Spend on listed items bought from a supplier other than the recommended one', 'AED', -1, 'Bills, price list', 'procsales'],
    // ---- Targets ----
    ['Net Sales Target', 'Targets', 'Monthly company target (Target Setup)', 'AED', 0, 'Browser settings', 'targets'],
    ['Status', 'Targets', 'On track ≥ 98% of the pro-rated target, at risk 90–98%, off track < 90%', 'status', 0, 'Targets', 'targets'],
    ['Projected Net Sales', 'Targets', 'Run-rate of the last 30 complete days × days in the month', 'AED', 1, 'Orders', 'targets'],
    ['Achieved MTD', 'Targets', 'Net Sales month to date', 'AED', 1, 'Orders', 'targets'],
    ['Projected % of Target', 'Targets', 'Projected Net Sales ÷ target', '%', 1, 'Orders, targets', 'targets'],
    ['Achievement %', 'Targets', 'Achieved to date ÷ target pro-rated to complete days', '%', 1, 'Orders, targets', 'targets'],
    ['Gap to Target', 'Targets', 'Target − projected month-end', 'AED', -1, 'Orders, targets', 'targets'],
    ['Target / Day vs Run-rate / Day', 'Targets', 'Target ÷ days in month against the recent daily run-rate', 'AED', 0, 'Orders, targets', 'targets'],
    ['Need / Day vs Current / Day', 'Targets', '(Target − achieved) ÷ days left against the current daily rate', 'AED', 0, 'Orders, targets', 'targets'],
    ['Projected Orders', 'Targets', 'Order run-rate × days in the month', 'count', 1, 'Orders', 'targets'],
    ['Orders vs Target', 'Targets', 'Projected orders ÷ orders target', '%', 1, 'Orders, targets', 'targets'],
    // ---- HR ----
    ['Headcount', 'HR', 'Staff on the salary sheet for the month', 'count', 0, 'HR salary sheet', 'hr'],
    ['New Joiners', 'HR', 'Staff who joined in the month', 'count', 0, 'HR salary sheet', 'hr'],
    ['Avg Tenure', 'HR', 'Average months since joining', 'months', 1, 'HR salary sheet', 'hr'],
    ['Payroll % of Net Sales', 'HR', 'Paid in month ÷ Net Sales (months fully covered by order history)', '%', -1, 'HR sheet, orders', 'hr'],
    ['Paid in Month', 'HR', 'Σ salary paid on the sheet for the month', 'AED', 0, 'HR salary sheet', 'hr'],
    ['Monthly Package', 'HR', 'Σ monthly packages', 'AED', 0, 'HR salary sheet', 'hr'],
    ['Avg Package', 'HR', 'Monthly package ÷ headcount', 'AED', 0, 'HR salary sheet', 'hr'],
    ['Missing IBAN (WPS)', 'HR', 'Staff with no IBAN on file', 'count', -1, 'HR salary sheet', 'hr'],
    ['Visa Pending', 'HR', 'Staff whose visa is not done', 'count', -1, 'HR salary sheet, scans', 'hr'],
    ['Missing Emirates ID', 'HR', 'Staff with no Emirates ID on file', 'count', -1, 'HR salary sheet, scans', 'hr'],
    ['Missing MOL', 'HR', 'Staff with no MOL number on file', 'count', -1, 'HR salary sheet, scans', 'hr'],
    ['Gratuity Accrued', 'HR', 'Basic ÷ 30 × 21 days per year of service (estimate)', 'AED', 0, 'HR salary sheet', 'hr'],
    ['Leave Accrued', 'HR', '30 days a year on basic + housing (estimate)', 'AED', 0, 'HR salary sheet', 'hr'],
    ['In Probation', 'HR', 'Staff within 6 months of joining', 'count', 0, 'HR salary sheet', 'hr'],
    ['Staff Complete', 'HR', 'Staff with every required document on file and valid', 'count', 1, 'Staff documents', 'hrdocs'],
    ['Photos on File', 'HR', 'Staff with a photo', 'count', 1, 'Staff documents', 'hrdocs'],
    ['Expired', 'HR', 'Documents past their expiry date', 'count', -1, 'Staff documents', 'hrdocs'],
    ['Expiring ≤ 30 Days', 'HR', 'Documents expiring within 30 days', 'count', -1, 'Staff documents', 'hrdocs'],
    ['Expiring ≤ 60 Days', 'HR', 'Documents expiring within 60 days', 'count', -1, 'Staff documents', 'hrdocs'],
    ['Missing Scans', 'HR', 'Required documents not filed', 'count', -1, 'Staff documents', 'hrdocs'],
    ['No Expiry Date', 'HR', 'Filed documents with no expiry date', 'count', -1, 'Staff documents', 'hrdocs'],
    ['Files Stored', 'HR', 'Document files stored', 'count', 0, 'Staff documents', 'hrdocs'],
    ['Calculated Payroll', 'HR', 'Σ salary after absences (package − daily rate × unpaid days)', 'AED', 0, 'Attendance, HR sheet', 'hrattend'],
    ['Deductions', 'HR', 'Σ daily rate × unpaid days (A + U + ½H + unpaid sick)', 'AED', 0, 'Attendance', 'hrattend'],
    ['Sheet vs Calculated', 'HR', 'Paid on sheet − calculated salary', 'AED', 0, 'Attendance, HR sheet', 'hrattend'],
    ['Absent Days', 'HR', 'Days marked A (absent without leave)', 'days', -1, 'Attendance', 'hrattend'],
    ['Unpaid Days', 'HR', 'A + U + ½ H + unpaid sick days', 'days', -1, 'Attendance', 'hrattend'],
    ['Leave & Sick Days', 'HR', 'Days marked L or S', 'days', 0, 'Attendance', 'hrattend'],
    ['Leave Over Balance', 'HR', 'Staff whose annual leave exceeds what they have earned', 'count', -1, 'Attendance', 'hrattend']
  ];
  const LIST = M.map(([label, area, formula, unit, better, source, pages]) => ({ label, area, formula, unit, better, source, pages: pages.split(' ') }));
  const BY_LABEL = {};
  LIST.forEach(m => { BY_LABEL[m.label.toLowerCase()] = m; });
  const get = label => BY_LABEL[String(label || '').toLowerCase()] || null;
  // One-line text for a tile tooltip.
  const tip = label => { const m = get(label); return m ? `${m.label} = ${m.formula}.${m.source ? ` Source: ${m.source}.` : ''}` : ''; };
  const byArea = () => AREAS.map(a => ({ area: a, items: LIST.filter(m => m.area === a) })).filter(g => g.items.length);
  const GLOSSARY = [
    ['Net Sales', 'Orders after discounts, excluding VAT: (receipt − discount) ÷ 1.05. Cancelled orders are left out.'],
    ['Gross Sales', 'Receipt total including VAT, before discounts.'],
    ['Food cost', 'Food and beverage only. COGS adds packaging.'],
    ['Platform costs', 'Everything the aggregators take: contract commission, Keeta subsidy, Careem marketing, deductions above contract seen in bank settlements, one-off deductions, monthly fees and card fees. "Commission" alone is the contract percentage.'],
    ['Contribution', 'Net Sales − food & beverage − packaging − platform and card costs: what is left to pay labour, rent and overheads.'],
    ['Prime cost', 'Food & beverage + packaging + labour.'],
    ['EBITDA', 'Contribution − labour − occupancy − marketing − G&A. For whole months the management accounts cover (both kitchens, no brand or channel filter) their EBITDA is the official figure.'],
    ['Net result', 'EBITDA − depreciation (management accounts).'],
    ['Income (Zoho)', 'Income as booked in Zoho Books; used only where Zoho\'s own figure is meant.'],
    ['Estimate', 'A figure marked est.: regular monthly costs not yet booked (median of the last 3 bookings), food cost at the target where nothing was bought, or platform cost after the last bank settlement.']
  ];
  return { AREAS, LIST, get, tip, byArea, GLOSSARY };
});
