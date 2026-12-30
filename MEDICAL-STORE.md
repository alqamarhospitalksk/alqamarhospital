# Medical Store Module — How It Works

The Medical Store module is Al Qamar General Hospital's in-house pharmacy: it manages the medicine
catalog, stock levels (via expiry-dated batches), purchases from suppliers, sales to
patients/walk-in customers, stock adjustments, and returns — with a full audit trail
for every stock movement.

Only users with role **MEDICAL_STORE** or **MANAGEMENT** can access any page or API
route in this module (enforced per-route server-side, not just hidden in the nav).

---

## 1. Pages & Features

### Store Dashboard — `/medical-store`
- Today's Revenue, Low Stock count, Expiring-soon count, Expired count (auto-refreshes every 15s).
- Revenue trend chart (Today / Weekly / Monthly / Yearly).
- Stock-status pie chart — every medicine is counted in exactly one bucket (OK / Low / Expiring / Expired), worst status wins, so nothing is double-counted.
- Low Stock, Expiring Soon, and Expired bar-chart panels.

### Medicine Catalog — `/medical-store/catalog`
- Add/edit medicines: Name, Generic Name, Category (Tablet/Syrup/Injection/Capsule/Ointment/Other), Base Unit (Strip/Bottle/Box/Piece/Vial), Low-Stock reorder threshold. There is no price field: prices are set per batch at Purchase. The list shows what the stock on the shelf sells at (older stock first).
- **Sale Prices** (per medicine): every batch on the shelf with its price per base unit, and a way to correct one (typed per carton/box/strip/tablet, converted to the base unit). Sales already made keep their price.
- **Dynamic packaging levels** — configure however a medicine is actually packed, e.g. "1 Strip = 10 Tablets", "1 Box = 10 Strips", with a live "1 X = N units" preview. Levels are unlimited and medicine-specific.

### Purchase / Stock In — `/medical-store/purchase`
- Pick a supplier, then add one line per medicine received.
- Per line: batch number, which packaging level it was received as (e.g. "Box"), quantity at that level, total cost paid, **sale price** (required, typed for a chosen pack: "per carton / box / strip / tablet", filled in with the last price), expiry date.
- The sale price is converted to a price per base unit and stored on the batch. **Each batch keeps its own price until it runs out**: after a new consignment at a higher price, older stock still sells at its old price. The latest purchase's price is kept on the medicine to fill in the next purchase.
- The system converts the entered level + quantity into base units automatically and back-calculates the cost per base unit.
- Every purchase creates a new, separately tracked **batch** — nothing merges into existing stock.
- Recent Purchases history table below the form.

### Sell Medicine (POS) — `/medical-store/sell`
- Select a registered patient (search by MR#/name) or type a walk-in customer name.
- Add medicine lines; quantity is entered per packaging level (e.g. "2 Strips + 3 loose tablets"). Live stock and price shown per line.
- Optional discount, chosen **per medicine line** from a dropdown of 5% steps up to that line's profit margin (profit as a share of the sale price: bought at 40, sold at 50 is a 20% margin, so 5/10/15/20%). The sale never goes below cost, and the server refuses a discount larger than the profit. The sale's discount is the sum of the lines; a reason is required if it is greater than zero.
- Hovering the sale price on a line shows what the store paid for it (just the number).
- Payment method: Cash / Card / Bank Transfer / Online.
- "Complete Sale" posts the transaction and opens a printable 80mm receipt with a daily token number.
- Recent Sales table with a re-print button. In-patient credit sales show their admission number and whether they are paid yet.
- **Edit sale** (button on today's plain counter sales in Recent Sales): fixes a mistake (wrong medicine, quantity, discount, payment method). The form opens filled in (choose the discount again) with a required reason. On save, in one transaction: the old sale's medicine goes back into the exact batches it came from (a `SALE_RETURN` stock movement noted "edited"), the old sale and its payment become CANCELLED (so day closing and the reports never count them), and the corrected sale is saved as a new sale with a new number (`editedFromSaleId` points back). The old sale stays in the list as "Edited → new number". Not allowed: a sale from another day, after today's day closing, with a return against it, already edited, or charged to an in-patient bill. A cancelled sale cannot be returned (return the new one). Code: `lib/medical-store-sale.ts` (shared with a new sale), `POST /api/medical-store/sales/[id]/edit`.
- **Edit sale and approval**: an edit that lowers the bill, or changes cash to another payment method, is sent to the Store Admin with the reason ("Send for approval") and shows as "Waiting for approval". The old bill stays as it is until the Store Admin approves. Any other edit is saved at once.

### In-patients — `/medical-store/inpatients`
- **Admitted and OT patients**: every patient currently admitted (Admissions page) and every open OT case (OT page), with what the store has issued so far. **Issue medicine** opens the Sell page in in-patient mode (`/medical-store/sell?admissionId=…` or `?otCaseId=…`):
  - the patient is fixed;
  - there is no discount and no payment;
  - the store chooses what the medicine is for: **Ward**, **OT** or **Home (discharge)**.
  
  The medicine still leaves stock first-expiry-first-out, and the sale is recorded as unpaid credit on the patient's bill.
- Once the operator generates an admission's final invoice, or discharges an OT patient, no more medicine can be issued to it. (An operation done during an admission is charged to the admission, not listed separately.)
- **Waiting for payment**: every stay that still owes the store. When the money reaches the counter (from the family, or handed over by the operator), click **Mark paid** and choose the method. This creates the store's payment for each credit sale, so it counts as store income and in **today's day closing**. The operator cannot discharge the patient until this is done.
- **View invoice** (both lists): the patient's medicine bill, one line per credit sale (amount = list price of the medicine still with the patient), with a **discount** box on each unpaid line, an optional note, **Save discount** and an 80mm **Print invoice**. The discount is written onto the sale itself (`discount`/`total`, as on a counter sale; `lib/store-credit-discount.ts`, `POST /api/medical-store/inpatients/discount`), so what is owed, the Mark paid payment, store revenue/profit, later returns and the admission/OT pages all follow it. It can change until Mark paid, never takes a sale below cost (same rule as the counter), and is audited (`STORE_DISCOUNT`).
- **Returns** of unused medicine on an unpaid credit sale (Sale Returns page) only reduce what the patient owes; no cash is handed back, and they don't appear as cash refunds in day closing. After the bill is paid, a return is a normal cash refund.
- **Revenue**: medicine given on credit is not counted in the Store Dashboard or Reports until it is marked paid. It then counts on the day it was paid, minus anything returned before payment.

### Stock Adjustments — `/medical-store/adjustments`
- Search a medicine, pick the exact batch (shows remaining quantity + expiry), choose a reason — Damage, Expired, Return to Supplier, or Stock Correction — enter the quantity to remove, and a required free-text reason.
- A single adjustment only ever **reduces** stock; there is no "add stock" adjustment — stock only increases via Purchases, a restocked Sale Return, or a stock count that finds extra.
- The **Stock count** tab on the same page (`?tab=count`; `/medical-store/stock-count` redirects there) is the full physical count: every batch in stock with the system quantity, the counted quantity typed where it differs, each difference saved as a STOCK_COUNT adjustment (shortages as store wastage at cost, surpluses added without income). Recent Adjustments shows both kinds, a stock-count gain with "+".

### Suppliers — `/medical-store/suppliers`
- Add a supplier (Name, Contact Person, Phone, Address) and view the list.
- Add-only — there's currently no edit/delete for suppliers.

### Day Closing — `/medical-store/day-closing`
- Each store login has its own cash drawer, counted from their last closing (not by calendar day), like the front desk (`lib/store-drawer.ts`): opening cash (kept at the last closing) + cash taken (counter sales and in-patient bills marked paid) − cash handed back (sale returns; an edited sale counts once, at its corrected amount, so only money really given back for it is here) − suppliers paid in cash + cash suppliers handed back for returned stock.
- **Who receives it**: the Medical Store Admin while there is an active one otherwise management. Either way it goes into the store wallet.
- **Close my day**: hand over the cash (or keep some as change for the next shift; it becomes the opening cash). There is no cash count: the amount handed over may not be more than the cash in hand, which the page and the server both check. A slip is printed. The closing waits on management's **Cash received** page (`/handovers`); once management confirms it, the cash is in the admin wallet.
- The suppliers this login paid in the period are listed; only CASH ones come out of the drawer.
- **My handovers**: each row shows what management received and has **Print slip**, which prints the handover slip again (marked COPY, with received by/at, or the cancel reason) if the paper one is lost.
- The drawer never pays out more than it holds: a CASH supplier payment (Supplier Payments page shows the cash in hand) or a cash sale return above the cash in hand is refused.
- Day closings made before this (one per day for the whole store) are listed below as history.

### Dashboard — `/medical-store`
- The four cards on top are the store login's own, for a period (this shift, today, yesterday, this week, custom up to 31 days): gross collected, paid to suppliers, discount given, and cash in hand right now. Management sees the whole store there.
- The next four cards (in-patients pending, low stock, expiring, expired) and the charts are the same for everyone.
- The store's profit (gross collected before returns, net balance = the cash left after sale returns and suppliers, cost of medicines sold, profit, margin) is on the management dashboard, and the store's revenue and profit are part of the hospital's gross collected and net revenue there.

### Store Wallet — `/store-wallet` (Medical Store Admin; management can see it)
- Holds all the store's money, whoever received or paid it, also from before the wallet existed: cash received from operators on **Cash received**, plus money added from the owner (at once) or the admin (after management approves, or given by management directly).
- Supplier payments by the Store Admin or management come out of it, by any method, and lower what the supplier is owed. They are refused above the balance.
- **Give to admin**: spare money leaves the store wallet at once and enters the admin wallet when management confirms it.
- **Balance with each operator**: the cash each store login holds now, and what they handed over that is not received yet.

### Purchase Returns — `/medical-store/returns/purchase`
- Pick a supplier, see every batch with remaining stock from that supplier's purchases, enter a return quantity per batch and a reason.
- Decrements the batch and credits the return at that batch's original purchase cost.

### Sale Returns — `/medical-store/returns/sale`
- Find a past sale, see its line items with how much of each is still returnable.
- Enter a return quantity per item, choose **Return to Sellable Stock** or **Quarantine/Damaged**, and a reason.
- **Every return by a store operator needs the Store Admin's approval** (Approvals page of the Store Admin; not management's). Until then nothing changes: no refund, no stock, no cash. The request shows under "Return requests" as waiting, approved or rejected (with the note), and the operator can withdraw it. The customer gets the money after approval, out of the cash of the operator who asked.
- While a return or edit waits: the same sale can't be returned, edited or marked paid, and the operator can't close the day. There must be an active Store Admin login.
- A return management takes ("Medicine returns") is saved at once.
- Refunds at the original sale price; only restocks the batch if "Return to Sellable Stock" was chosen.
- Any store login can take a return, but a cash refund comes out of that login's own drawer. When it holds less than the refund, the return is refused and the customer goes to management, who opens the same page as **Medicine returns** (Finance menu) and hands the cash back from the admin wallet.

### Reports — `/medical-store/reports`
- Date-range picker (Daily/Weekly/Monthly presets or custom range).
- Stat tiles: Gross Collected (sold for, less discounts), Cost of medicines sold, Profit, Profit margin, Purchases Cost, Purchase Returns, current Stock Value (live snapshot at purchase cost), Discounts Given.
- Tables: Top-Selling Medicines, Sales by Category, Purchases by Supplier.

---

## 2. End-to-End Procedure

```
1. Catalog setup
   Add the medicine → define its packaging levels (e.g. Strip → Box → Carton)
   → set its low-stock threshold. (The sale price is entered at Purchase.)

2. Supplier setup
   Add the supplier you buy this medicine from.

3. Purchase (stock in)
   Record a purchase from the supplier → choose which packaging level was
   received and the quantity → the system creates a new dated batch and
   works out the per-unit cost automatically.

4. Sell (stock out)
   Ring up a sale for a patient or walk-in customer. Stock is drawn
   automatically using FEFO (First-Expiry-First-Out) — the earliest-expiring,
   non-expired batch is used first, splitting across batches if one batch
   isn't enough. Already-expired batches can never be sold.

5. Adjustments (as needed)
   Write off damaged or expired stock, or correct a miscount, against a
   specific batch — always a reduction, with a reason on record.

6. Returns (as needed)
   Purchase Return — send stock back to a supplier, credited at cost.
   Sale Return — a patient returns medicine; refund at sale price, and
   optionally put the stock back if it's still sellable.

7. Monitor
   Dashboard for a live day-to-day view (revenue, low/expiring/expired
   stock); Reports for a date-range financial breakdown.
```

---

## 3. Business Rules Worth Knowing

- **FEFO, not FIFO** — sales always draw from the batch expiring soonest, not the batch purchased first.
- **No selling expired stock** — once a batch's expiry date has passed, it's excluded from sales entirely (it still shows up in the Dashboard's "Expired" bucket and can be written off via Adjustments).
- **No negative stock** — sales, adjustments, and purchase returns all validate against the batch's actual remaining quantity.
- **"Expiring soon" means one real calendar month out**, not a fixed 30 days, so the count doesn't drift across shorter/longer months.
- **Packaging levels are cumulative** — each level is defined relative to the level below it (e.g. "1 Box = 10 Strips", "1 Strip = 10 Tablets" → 1 Box = 100 Tablets), computed automatically wherever quantities are shown.
- **Purchase cost is derived, not typed in per unit** — staff enter the total cost paid for the received quantity, and the system works out the cost per base unit for that batch.
- **Each batch has its own sale price** — set at Purchase (lib/medicine-sale-price.ts). A sale that spans two batches charges each part at its own batch's price, and the Sell page shows that split before saving. Stock bought in before prices were set per purchase follows the medicine's price until the next purchase or price change fixes it at that price. A batch with no price cannot be sold.
- **Medicine sales feed the hospital's shared revenue system** — a medicine sale posts into the same central Payment records used by OPD/Lab/OT/Emergency, so it counts toward hospital-wide revenue reporting, not just the Medical Store's own numbers.
- **Every stock movement is logged** — purchases, sales, adjustments, and both return types all write to an internal stock ledger with before/after quantities, for a full audit trail per medicine and per batch.

---

## 4. Access Control

Every Medical Store page and API route requires the signed-in user's role to be
`MEDICAL_STORE` (operator), `STORE_ADMIN` or `MANAGEMENT`. Any other role gets a 403 from the API, and the
Medical Store section is hidden from their navigation entirely. The Store Admin has the stock, purchasing,
supplier and report side only: selling, returns from customers, stock adjustments and day closing are refused. It approves or
rejects the operators' sale returns and sale edits on its Approvals page; it does not make them itself.
