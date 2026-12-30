# Al Qamar General Hospital — project context for agents

Clinic operations and cash-ledger web app for **Al Qamar General Hospital** (Pakistan). Money is PKR, the clinic day is
`Asia/Karachi`, and some printed material is in Urdu. Staff on one hospital network use it all day:
the front desk (OPD, tests, OT, emergency), the lab, the in-house pharmacy ("medical store") and management.
Internal names you will see: package `frontend`, cookie prefix `careledger_`.

@../AGENTS.md

**This Next.js version has breaking changes compared with your training data. Read
`node_modules/next/dist/docs/` before using a Next API you are not sure of.** `next dev` rewrites
`AGENTS.md` itself, so a diff there is expected. Route files (`route.ts`) may only export HTTP handlers;
put shared helpers in `lib/`.

## Stack

| Layer | What is used |
|---|---|
| Framework | Next.js 16.4 App Router (`app/`), React 19.3, TypeScript 5 (strict). `pages/` is empty. |
| UI | Chakra UI v3 (theme in `app/providers.tsx`) + Emotion, Tailwind v4 (only `app/globals.css`), Font Awesome icons, `react-toastify` for messages, `recharts` for charts |
| Data | Prisma 7 with the **MariaDB driver adapter** (`@prisma/adapter-mariadb`) against MySQL/MariaDB on InnoDB. `mariadb` is forced to 3.5.4 through `overrides` in `package.json` (security fix; the adapter pins 3.4.5). |
| Exports | `exceljs`, used only in `app/api/reports/export` and `app/api/medical-store/reports/export` |
| Unused dependencies | `pdf-lib`, `framer-motion` (not imported anywhere) |

## Commands

```bash
npm run dev        # predev: ensure-deps, then Turbopack (webpack on Linux)
npm run build      # wipes .next, prisma generate, next build --webpack; postbuild: apply-db-updates
npm run db:update  # apply-db-updates on its own (e.g. after uploading a .next built on a PC)
npm run lint       # eslint 9 + eslint-config-next. Baseline: 31 errors / 12 warnings already exist (mostly react-hooks/set-state-in-effect)
npx tsc --noEmit   # type-check; must stay clean
npm run db:seed    # tsx prisma/seed.ts: starter logins (only missing ones) + sample catalog/beds
npm run db:migrate # prisma migrate dev (developer PC only)
```

There is no test suite. To verify a change, type-check, build, and use the running app
(`/api/health` returns `{"status":"ok"}` when the database is reachable). `npm run build` deletes `.next`,
which breaks a running `next dev`; build into another folder with `NEXT_DIST_DIR=.next-build npx next build --webpack`
(and undo the paths Next then adds to `tsconfig.json`). For end-to-end checks, use a throwaway database
(`DB_NAME=clinicdb_test`, `prisma db push`, seed) and a second dev server on another port with its own
`NEXT_DIST_DIR`, rather than the developer's `clinicdb`.

## Layout

```
app/                     pages (all "use client") + app/api/** route handlers
  workspace-shell.tsx    sidebar nav per role, session check, forced password change, lab-result polling
  dashboard.tsx          management dashboard (rendered by app/page.tsx, which redirects LAB/store)
  operator-dashboard.tsx front-desk dashboard for OPERATOR (also rendered by app/page.tsx)
  dashboard-ui.tsx       shared dashboard pieces (KPI tile, panel, ranked bars, header, chart colours)
  use-polling.ts         polling hook: no overlap, pauses in hidden tabs, slows down after failures
  stat-card / table-pagination / date-input / ledger-date-filter   shared UI pieces
lib/                     server helpers (db, auth, roles, transactions, business rules)
prisma/schema.prisma     ~40 models; table/column names are snake_case via @map
prisma/migrations/       developer-PC migration history
scripts/                 CommonJS start-up helpers (not linted)
lab-machine/README.md    set-up guide for the CBC machine; its lab PC scripts are in public/lab-machine/
deploy/                  GoDaddy/cPanel hosting: schema.sql, create-admin.mjs, server.js, README
proxy.ts                 (Next 16's name for middleware) redirects to /login when the session cookie is absent
instrumentation.ts       sets TZ=Asia/Karachi when unset
req/                     client requirement notes, proposals, logos (reference only, not code)
MEDICAL-STORE.md         how the pharmacy module works, end to end
changes.md               design of the Admission (in-patient) module, with what was finally built (section 8)
```

## Roles and modules

`UserRole` = `OPERATOR | MANAGEMENT | LAB | MEDICAL_STORE | STORE_ADMIN` (`lib/roles.ts`; the last two are shown as "Medical Store Operator" and "Medical Store Admin"). Every role lands on `/` after login:
management and operators get their dashboard there (`app/dashboard.tsx`, `app/operator-dashboard.tsx`), LAB and
MEDICAL_STORE / STORE_ADMIN are redirected to `/lab` and `/medical-store`. Nav is in `app/workspace-shell.tsx`:

| Role | Pages |
|---|---|
| OPERATOR (front desk) | `/` dashboard (API `app/api/dashboard/operator`; the money and count cards follow a period button: this shift = since the operator's last closing, today, yesterday, this week, custom up to 31 days, and show only that login's own figures; pending results, in-patients and cash in hand are always live), `/patients`, `/opd`, `/diagnostics` (tests billing), `/results`, `/admissions` (+ `/admissions/[id]`), `/ot`, `/emergency`, `/doctor-payout` (pay doctors, close the day) |
| MANAGEMENT | `/` dashboard, `/approvals`, `/doctors`, `/reports`, `/payouts`, `/employees`, `/expenses`, `/hospital-settings`, `/inventory`, `/rooms` (beds + admission technician fees), `/handovers` (confirm cash handed over by operators), `/admin-wallet` (wallet credits/debits), `/fixed-assets` (assets and shareholders), `/users` |
| LAB | `/lab`, `/lab/upload` (all tests of the chosen days, done ones too: enter/edit, view and print results), `/lab/machine` (what the CBC machine sent, assign it to a test, connector key), `/lab/inventory` (the lab's own stock), `/configuration` (test and price catalog with result templates) |
| MEDICAL_STORE | `/medical-store/**`: catalog, suppliers, supplier-payments, purchase, reorder, sell (POS; `?admissionId=` / `?otCaseId=` = in-patient credit mode), inpatients, day-closing, adjustments (two tabs: one batch, and the full stock count; `?tab=count`; the old `/medical-store/stock-count` only redirects there), stock (all medicines with quantity; `stock/history?medicineId=` = one medicine's movements), expiry, returns/sale, returns/purchase, reports |
| STORE_ADMIN | `/medical-store` dashboard (whole store, wallet, cash with each operator), `/approvals` (the store operators' sale returns and sale edits, theirs alone to decide), `/store-wallet`, `/handovers` (the store's only), and the store's catalog, stock, expiry, reorder, purchase, suppliers, supplier-payments, returns/purchase, reports. APIs: `canUseStore()` (`lib/roles.ts`). Counter work (sales, sale returns, mark paid, adjustments, stock count, day closing) is refused |

Others: `/login`, `/change-password`, `/profile`, `/dev` (developer console, see below).
MANAGEMENT is usually allowed on the other roles' APIs as well; check each route's `roleError` list.

Domain notes:
- **Patients** have an `mrNumber`. `guardianRelation` (FATHER default, HUSBAND, GUARDIAN) says whose name `fatherName` is: always print it with `guardianLabel()` / `guardianText()` (`lib/guardian.ts`), never a fixed "Father Name".
- **Family by mobile number** (`lib/patient-family.ts`): a mobile number belongs to one family. Registering (or changing to) a number already in use is refused with 409 `MOBILE_IN_USE` and the matching records until the desk picks one (`familyPatientId`), which puts the same `Patient.familyId` on everyone with that number; otherwise another number is needed. A newborn admitted to NICU joins the family by itself. A CNIC is still one person's.
- **OPD visits** get an `opdNumber` and a per-doctor daily token.
- **OPD discount and return**: `OpdVisit.consultationFee` is what was charged after a discount (`discountAmount`, `discountReason`); a discount of the whole fee is stored as a `FREE` payment. A returned slip (`status` RETURNED, `app/api/opd/[id]/return`) keeps its row and token, its Payment becomes REFUNDED, and any query that adds up or counts OPD visits (doctor share, patients seen, test billing lookups) must filter `status: "ACTIVE"`. Operators may only return slips made today; management any date. There is no OPD hard delete any more.
- **Expense edit**: management can modify hand-entered expenses only (`lib/expense-edit.ts`, `PATCH /api/finance/expenses/[id]`, amount 0 allowed, reason required, change kept in `auditLog` UPDATE). Inventory, supplier and stock-made expenses are changed on their own pages.
- **Diagnostics** modules are `LABORATORY`, `X-RAY`, `ULTRASOUND`, `ECG` and `ECO`. A `DiagnosticReceipt` holds items. Lab results are typed values from per-test parameter templates (`lib/lab-results.ts`, `lib/lab-template-library.ts`). The old PDF-upload columns are legacy and not read.
- **Doctor earnings**: `lib/doctor-share.ts` computes the OPD hospital/doctor split, OT doctor fees, admission visit fees (the doctor's separate admission split, on visited days of discharged stays), and per-module referral % on diagnostics.
- **OT cases**: line items, advances/part-payments, invoice and discharge. Like an admission, booking records nothing as paid unless an advance is typed in (`paidNow`; "DUE" from older screens = none) and items default to Due. The family pays with "Collect payment" (`RECORD_PAYMENT`, at most the balance), and "Discharge & Bill" opens a final bill: `DISCHARGE` with `settleMethod` collects what is still due, or hands back an excess as a negative Payment, in the same transaction. A case with `admissionId` belongs to an admission: no payments or discharge on the OT page (the API refuses them), items only as Due.
  - New OT cases have no typed-in medicine fees (`otMedicineFee`/`homeMedicineFee` stay 0; old cases keep theirs). The store issues the medicine on credit to the OT case (`MedicineSale.otCaseId`), and OT discharge is refused until the store has marked it paid.
- **Admissions** (in-patients; rules in `lib/admission.ts`, API `app/api/admissions/**`):
  - Categories MEDICAL, SURGICAL, CRITICAL (also "suspicious"), NICU. Each may only use beds of certain `RoomBed.category` values (`allowedRoomCategories`); a manually entered room is always allowed.
  - Day rows (`AdmissionDay`: room, doctor fee, technician fee) are added on read by `accrueAdmissionDays`. A stay under 24 hours is 1 day; after that, every calendar date is charged. There is no scheduler; never add a cron for this.
  - The operator can mark a day "doctor did not arrive", which drops that day's doctor fee.
  - Status ADMITTED → INVOICED (charges stop at `invoicedAt`; REOPEN is allowed) → DISCHARGED, or CANCELLED.
  - Discharge needs the hospital balance at exactly 0 (an excess advance is handed back as a negative Payment) and no unsettled store credit.
  - **Admission forms** ("Admission form" on `/admissions/[id]`; `app/admissions/admission-forms.ts`): the ward's five paper forms (treatment chart, diagnostic = vitals sheet, permission = consent + operation notes, treatment = injection sheet, discharge card on 2 landscape pages) as A4 HTML shown in an iframe and printed from it. Only what the system knows is filled in (patient, stay, operations not cancelled, Hospital settings); what the ward writes by hand stays blank. Nothing is saved.
  - At discharge `moveOperationPayments` (`lib/admission.ts`) moves each linked operation's fee onto the OT case (`Payment.otCaseId`, rows moved whole or cut in two with the same method/time/cashier), so "Operation theater" income and the OT invoice show it paid and the rest stays under "In-patient admission". Admissions discharged before that carry no OT payment: `operationPaidByAdmission` makes their OT invoice and balance read as paid.
- **Invoice discounts** (OT and admission; `lib/bill-discount.ts`, table `bill_discounts`, one row per discounted line): the operator types a discount against any line of the invoice ("View invoice" on `/admissions/[id]`, the invoice modal on `/ot`), action `SET_DISCOUNTS` (admission `INVOICE` can carry the same `discounts`). A discount never exceeds its line, comes off the bill only (income = what is paid; doctors' earnings read the fee columns and do not change) and is allowed until discharge. `OtCase.total` is the bill after its discounts: recompute it with `refreshOtTotal()` whenever lines or discounts change. A linked operation is discounted as a whole on its admission (row on the OT case, `lineKey` OPERATION); the OT page refuses it. A discount never records money: an excess the patient paid over the bill is handed back at discharge (OT: the final bill dialog; admission: "Refund excess" after invoicing).
- **Medical store**: medicines have packaging levels (`lib/medical-store-packaging.ts`). Stock lives in expiry-dated batches and sales draw first-expiry-first-out. Every movement is a `MedicineStockTransaction`. Details in `MEDICAL-STORE.md`.
  - Sale prices are per batch (`MedicineBatch.salePriceOverride`, per base unit), set at Purchase; each batch keeps its price until it runs out. `MedicineItem.salePrice` is only the latest purchase's price (and the price of old batches without one). Use `lib/medicine-sale-price.ts`; the catalog no longer edits the price.
  - In-patient medicine is a `MedicineSale` with `admissionId` or `otCaseId` (an OT case outside any admission), `purpose` (WARD/OT/HOME) and `creditStatus` UNSETTLED. It has no Payment until the store's "Mark paid" (`app/api/medical-store/inpatients`) creates it. `creditOwed`/`creditNet` in `lib/admission.ts` compute what is owed.
  - **Sale returns and sale edits need the Store Admin** (`lib/store-sale-approvals.ts`; section STORE_SALES of `approval_requests`, entity `MedicineSale`): every return by a store operator, and an edit that lowers the bill or the cash (cash to card), is only saved as a request (API answers 202 `{ request }`); no return row, stock or money exists until a STORE_ADMIN approves it. Management neither sees nor decides these; its own return ("Medicine returns") is saved at once. Approval saves it in the operator's name at that moment (their drawer pays), after working it out again: a different refund or bill total is refused. One waiting request per sale; while it waits, that sale can't be returned, edited or marked paid, and the operator can't close the day. Without an active STORE_ADMIN the request is refused. Shared rules: `lib/medical-store-return.ts`, `lib/medical-store-sale-edit.ts`.
  - **Edit sale** (`POST /api/medical-store/sales/[id]/edit`, `lib/medical-store-sale-edit.ts`): today's plain counter sale only. One transaction puts the old sale's stock back into its own batches, sets the old sale and its Payment to CANCELLED and saves the corrected sale through `recordSale` with `editedFromSaleId`. Anything that adds up store sales must skip `status: "CANCELLED"` (the report builder does; payments are filtered by status PAID) and a cancelled sale cannot be returned.
  - **Store invoice discount** ("View invoice" on `/medical-store/inpatients`; `lib/store-credit-discount.ts`, `POST /api/medical-store/inpatients/discount`): one line per credit sale, discount until "Mark paid", capped at the profit like a counter sale. It is stored on the sale's own `discount`/`total` (not `bill_discounts`), so `creditNet`, the settle Payment and store reports need nothing extra. A CREDIT return made after a discount refunds at the discounted ratio, so the line's discount is read back as kept list price - net, and saving moves `sale.discount` by the difference.
  - A return on an unsettled credit sale has `refundMode` CREDIT. It is excluded from cash refunds (day closing).
  - **Store money in the hospital figures** (management dashboard, Billing & reports, its PDF and Excel export; `lib/store-separation.ts`): the store's revenue comes in as one figure, `storeProfitTotals()` (`lib/medical-store-report.ts`, the same rules as the store's Reports page), as `totals.MEDICAL_STORE` inside Gross collected, and its cost of medicines sold (`medicineCost`) comes off, so net revenue = gross - doctor share - expenses - medicine cost. Payments with `medicineSaleId`, store refunds and the expenses in `STORE_EXPENSE_CATEGORIES` stay out of the hospital's own lists and totals (they would count the store twice). The store row on the management dashboard has five cards: "Gross collected" (every medicine payment taken, before returns), "Net balance" (`storeCashTotals()` in `lib/store-drawer.ts`: the store logins' cash taken - sale returns - paid to suppliers + purchase returns, so it equals what they hold plus what they handed over; keep it in step with `counterCashEvents`), cost, profit and margin (`storeProfitTotals()`, returns off); the store dashboard's top cards are the store login's own (collected, paid to suppliers, discount, cash in hand) for a period like the front desk's (`lib/dashboard-period.ts`).
  - Store revenue (`lib/medical-store-report.ts`): counter sales count when sold. Credit sales count only once SETTLED, dated `settledAt`, and their CREDIT returns come off on that date.
  - **Store cash drawer** (`lib/store-drawer.ts`; API `app/api/medical-store/day-closing`; page `/medical-store/day-closing`): per store login, like the front desk's drawer below and in the same `OperatorDayClosing` table (the closer's role tells which counter; `supplierCashPaid` is the store's cash paid to suppliers less cash suppliers handed back). Cash in hand = opening cash + CASH medicine payments taken (counter sales and "Mark paid") - cash sale returns - cash paid to suppliers + cash back on purchase returns. An edited sale's old payment (CANCELLED) still counts for whoever took it, and the editor hands its cash back, so edits across shifts stay right; `saleCash()` then shows a sale and its edits as one net amount, so "collected" and "handed back" are not both raised by the old amount. A store login cannot pay out more cash than it holds (`storeCashInHand`): a CASH sale return or a CASH supplier payment above it is refused (the return message sends the customer to management, who takes it on "Medicine returns", the same page, and pays from the admin wallet). The Store Admin (management while there is none) confirms store handovers on `/handovers` and they join the store wallet. The old per-day `MedicineDayClosing` rows are only shown as history.
- **Diagnostic receipts** come from the OPD tests counter (`opdVisitId`, paid on the spot) or from an admission (`admissionId`, action ORDER_TESTS: no payment, the total is on the admission's hospital bill, the referring doctor is the attending doctor). `opdVisitId` is therefore optional. The lab's result entry is the same for both.
  - A third kind is the **walk-in** at the tests counter: someone who came only for tests, paid on the spot, with no `opdVisitId` and no `admissionId`, and no OPD visit/token/consultation fee. The operator types the name only: `patientId` is NULL and the name is in `walkInName` (older walk-ins point at a registered patient). Always show a receipt's patient through `receiptPatient()` in `lib/walk-in.ts` (MR number and gender come back "" for a name-only walk-in). `doctorId` is NULL for it (no referring doctor, so no referral share; the API shows `WALK_IN_DOCTOR_LABEL`). The operator's `/results` page has a "Walk-in Lab Customers" record card (`/api/diagnostics/results?walkIn=true&from=&to=`).
- **Doctor statement** (`lib/doctor-statement.ts`, `GET /api/doctors/[id]/statement`, "View Statement" on `/doctors`): the rows behind a doctor's balance for a date range, defaulting to the day of the doctor's last payout until today. Totals use `doctorTotals`/`shareFromTotals`, so they equal the Payouts page. Both payout paths (`/payouts` and the front desk `/doctor-payout`) return `statement` (built before the payout is saved) and print it on the slip via `app/doctor-statement-slip.ts`.
- **Payments**: each `Payment` belongs to exactly one source (OPD / receipt / OT / emergency / medicine sale / admission). Use `lib/payment-source.ts` to label them; never re-derive this.
- **Front-desk cash drawer** (`lib/operator-drawer.ts`; API `app/api/operator/**`; pages `/doctor-payout`, `/handovers`; the store's drawer works the same way, see above; the "Close my day" form is read by `lib/drawer-closing.ts` for both): per operator, cash in hand = opening cash + cash payments taken (not store sales) - cash handed back - cash doctor payouts, all from the shared counter events in `lib/counter-cash.ts` (also used by the store drawer and, for management's own counter work, the admin wallet): a cash payment counts for whoever took it, even if refunded or cancelled later, and a slip return or test refund/cancel counts for whoever handed the money back, at that moment; counted from the operator's last `OperatorDayClosing` (or today's midnight if none), not by calendar day. Opening cash is that closing's `keptCash`: change the operator kept in the drawer instead of handing it over (handed over = `countedCash - keptCash`; management receives and confirms that figure). The operator pays a doctor from the drawer (CASH only, at most the balance due and the cash in hand); it saves the same `DOCTOR_PAYOUT` expense as the Payouts page. "Close my day" has no cash count: the closer enters only the amount handed over, which may not exceed their cash in hand (the page disables the button and the server refuses it, `readHandoverForm`); the record stores cash in hand as `countedCash` (0 if negative, the shortfall as `difference`). Management then confirms receipt (`status` PENDING -> RECEIVED); the received amount is fixed at the handed-over figure (the dialog shows it read-only and `PATCH /api/operator/handovers/[id]` records it whatever is sent), or management cancels a PENDING handover (CANCELLED, cash back in the closer's drawer). "My handovers" on both counters has "Print slip" (`printHandoverSlip` in `app/cash-slip.ts`, rows from `closingHistoryRow` in `lib/drawer-closing.ts`) to print a lost slip again, marked COPY with what management did. Management's doctor payout (`POST /api/finance`, DOCTOR_PAYOUT) is refused above the doctor's lifetime balance due, like the front desk's. A closing only moves custody of money already booked as Payment/Expense: never create income or expense from it. A take and a return by the same person in one period net to zero; a return of someone else's or an earlier period's money takes cash out of the returner's current period.
- **Store wallet** (`lib/store-wallet.ts`, `/store-wallet`, `app/api/store-wallet/**`, table `store_wallet_funds`): the medical store's money, one wallet shared by all STORE_ADMIN logins; the balance is the sum of its events, like the admin wallet (both ledgers are built by `lib/wallet-ledger.ts` and shown by `app/wallet-page.tsx`). ALL store money is in it whoever handled it, also management's from before the role existed (from `walletStart()`), and none of it is in the admin wallet; it is derived, so no data was migrated. In: store handovers received by anyone, OWNER money (at once), ADMIN money (asked by the Store Admin and approved by management, or given by management directly; comes off the admin wallet), CASH purchase returns by a STORE_ADMIN or management, cash management takes at the store counter. Out: every supplier payment by a STORE_ADMIN or management, any method (refused above the balance), and TO_ADMIN money (leaves at once, enters the admin wallet when management confirms; rejected/cancelled = back). Never income or expense. Which wallet a handover goes into follows the closer's role. While an active STORE_ADMIN exists only they can receive or cancel store handovers, otherwise management does (`storeHandoverReceiver`, `handoverScope`, `canReceiveHandover`); the front desk always hands over to management.
- **Fixed assets** (`/fixed-assets`, API `app/api/fixed-assets/**`, management only): a register of values, never income or expense. A `FixedAsset` has a total value and `FixedAssetShare` rows (one per `Shareholder`, summing exactly to the total; money is compared in whole paisa, `lib/fixed-assets.ts`). A shareholder's value is the sum of their shares and their percentage is that value out of all assets. Assets and shareholders can only be added so far (no edit or delete).
- **Admin wallet and Pay to Owner** (`lib/admin-wallet.ts`, `app/api/owner-payouts`, `app/payouts/owner-payout.tsx`; card also on the management dashboard as `adminWalletBalance`, with `pendingHandover`, cash handed over but not yet confirmed, under it): the money management holds. Its balance is the sum of `walletEvents()`, the same list the **Admin wallet page** shows (`/admin-wallet`, `GET /api/admin-wallet?from=&to=`, `walletLedger()`: every credit and debit with running balance, opening, totals and remaining for a period, default today), so the two always agree. In: `receivedAmount` of RECEIVED front-desk `OperatorDayClosing` rows (all store money is in the store wallet, see above); cash MANAGEMENT users take at the front-desk counters (the `lib/counter-cash.ts` events of management users, cash only); inventory sales (negative flagged expense); expenses corrected down. Out: every expense management records, whatever the method (Expenses page, doctor and salary payouts on Payouts/Employees, inventory purchases; flagged `fromAdminWallet`, and refused when the wallet is short); cash management hands back at a counter (slip returns, test refunds/cancels, excess advances); owner payouts; expenses corrected up. The wallet starts at the first day closing's `periodStart` (`walletStart()`): management's expenses and counter cash from before then are not in it (that cash never came into it either), but a later correction of such an expense moves it by the difference. Corrections come from the Expense UPDATE audit rows the edit writes in the same transaction. Not in it: the front desk's doctor payouts and everything the store pays from its own drawer (the handover is already that much smaller), store stock write-offs and the SUPPLIER_* expense rows (supplier money is read from `SupplierPayment`/`MedicinePurchaseReturn`, since approvals write correction rows under the reviewer's name), and card/bank/online money taken at a counter. An owner payout is refused above the balance, is not an expense (profit figures do not change), and is divided among shareholders by their fixed-asset holdings with `splitPayout()` (whole paisa, shares sum exactly); the split is kept in `splitJson`.
- **Inventory** (`/inventory`, `app/api/inventory/**`, `lib/inventory*.ts`; management only; not the fixed assets and not the medical store): hospital supplies by type (`INVENTORY_TYPES`: medicine, tool, equipment, linen, cleaning, stationery, other; old items may still carry DISPOSABLE/CONSUMABLE). Each item also has a `kind`, CONSUMABLE or NON_CONSUMABLE (chosen when adding; old disposable/consumable items were backfilled as CONSUMABLE). A non-consumable gets Faulty/Sell, a consumable gets **Consume** instead (`POST /api/inventory/[id]/consume`: asks the quantity, takes it off `quantity`, no money, `InventoryTransaction` type CONSUME); both can be restocked and disposed, and the faulty/sell routes refuse consumables. Add and restock are purchases paid from the admin wallet (refused if the wallet is short, checked before anything is written): an `INVENTORY` expense with `fromAdminWallet`, listed on the Expenses page. Being ordinary expenses, they count in the hospital's expenses and net profit (dashboard, Billing & reports). **Faulty** moves units from `quantity` to `faultyQuantity` (no money). **Sell** takes units from either bucket and books a negative `INVENTORY_SALE` expense with `fromAdminWallet` (proceeds go into the wallet, come off the expense total and raise the hospital net profit). **Dispose** writes units off (reason required, no money, the purchase was already expensed). Every movement is an `InventoryTransaction` (RESTOCK, FAULTY, SELL, DISPOSE) with its `amount`.
- **Lab inventory** (`lib/lab-inventory.ts`, `app/api/lab-inventory/**`; pages `/lab/inventory` and the "Lab inventory" card on `/inventory`): the laboratory's own stock, separate from the hospital inventory. The lab adds items (never a quantity); management buys (`LabInventorySupply`, PENDING, an `INVENTORY` expense from the admin wallet; cost 0 = stock the lab already had) and may cancel it while it waits (the cost goes back to the wallet); the quantity is added only when the lab confirms what arrived. A LABORATORY test lists the items it uses (`LabTestInventory`, edited on `/configuration`); saving its result for the first time takes them off in the same transaction, a correction takes nothing more. Short stock never blocks a result: the quantity goes below 0. Every change is a `LabInventoryMovement`, and an item's quantity is always their sum.
- **CBC machine** (MQ-24, HL7 over TCP; set-up guide `lab-machine/README.md`): the hosted app cannot reach the machine, so a connector on the lab PC (`public/lab-machine/cbc-connector.ps1`, plain Windows PowerShell 5.1, ASCII only; a scheduled task installed by the `setup.cmd` that `/lab/machine` builds in the browser from it, `setup.ps1` and the new key: `app/lab/machine/setup-file.ts`) takes its messages, saves them in a queue, answers the ACK, and posts them to `POST /api/lab-machine/ingest`. That route signs in with a machine key (`LabMachine.keyHash`, made on `/lab/machine`), not a session. `lib/cbc-machine.ts` (also used by the pages) reads the message and fills a template: values are matched by name and **converted to the row's unit** (WBC 7.5 10^9/L = 7500 /cmm); what cannot be converted or is not a number stays empty with a note, and granulocytes/MID are never offered as neutrophils/monocytes. `LabMachineResult` keeps the raw message (pictures dropped; the same result sent twice is stored once), `kind` RESULT/QC/UNREAD, `status` NEW/USED/IGNORED. Nothing is saved for a patient by itself: the lab fills the result form from a machine result and saves it, which links the two in the same transaction (`linkMachineResult`; one machine result can only belong to one test, 409 otherwise).
- **Approvals** (`/approvals`; API `app/api/approvals/**`; `lib/approvals.ts`, `lib/store-approvals.ts`; table `approval_requests`): changes that wait for a decision. One tab per `section`, and `APPROVAL_SECTIONS` says which one role decides it: STORE_SALES (Store Admin, see the medical store above) and STORE (management): corrections to a purchase (quantity, line cost, batch sale price, expiry date), a purchase return (quantity, price per unit) or a supplier payment (amount, method, date), asked for with "Request edit" on those store pages (`app/medical-store/store-edit-request.tsx`). Nothing changes until approval; then the record itself is changed in one transaction (stock moves as ADJUSTMENT_IN/OUT referencing the purchase or return; the supplier expense gets a correction row, never an edit) after checking the record still matches the request's `beforeJson`. One PENDING request per record; reject needs a note; only the requester can withdraw. Every request is kept with before/changes, requester, reviewer and note.
- **Employees/payouts**: salary cycle rules live in `lib/payment-cycle.ts` and are shared by both pages.

## How code is written here

**API route** (`app/api/<area>/route.ts`). Every handler starts with the same guard, because `proxy.ts`
only checks that a cookie exists and only on some paths:

```ts
const user = await getCurrentUser();
if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
const denied = roleError(user, ["OPERATOR", "MANAGEMENT"]);
if (denied) return denied;
```

- Relative imports (`../../../lib/db`); the `@/*` alias exists but is not used.
- Validate the body by hand (`await request.json().catch(() => null)`, `Number(...)`, `typeof ... === "string"`). Return `{ error: "Plain sentence for staff." }` with 400/403/404.
- Respond with plain JSON. Convert Prisma `Decimal` with `.toString()`; the client does the arithmetic.
- Mutations write an `auditLog` row (`action`, `entity`, `entityId`, `userId`, `afterJson`).
- Anything that takes a "next number" (tokens, receipt and OT numbers) runs inside `runTransaction` (`lib/transaction.ts`, retries on duplicate-key or deadlock) and uses the `DailySequence` table.
- Dynamic route params are a Promise: `context: { params: Promise<{ id: string }> }`.

**Page** (`app/<area>/page.tsx`): `"use client"`, data via `fetch("/api/...")`, errors through
`toast.error(data.error ?? "...")`, built from Chakra components and Font Awesome icons, with `TablePagination`
for lists (page numbers: `PageNumbers` in `app/page-numbers.tsx`, at most five at a time). Live screens use `usePolling`, not `setInterval`. Put a `RefreshButton` (`app/refresh-button.tsx`) in the
header of dashboards and of lists other staff change. Never use `window.confirm`/`alert`: use `useConfirm()` from
`app/confirm-dialog.tsx` (`if (!(await confirm({ title, message }))) return;` and render its dialog once).

**Printing**: receipts, slips and lab reports are HTML strings written into `window.open(...)` and printed
on 80mm thermal paper (`@page { size: 80mm auto }`). Escape user values with the page's `escapeHtml`.

**Table PDFs** ("Download PDF" at a list table's top right): `<TablePdfButton build={() => ({ title, filter, summary, sections: [{ columns, rows, totals }] })} />` (`app/table-pdf.tsx`) prints the rows the table holds on screen, with the page's own filters already applied (all pages of the table, not only the visible one), on A4 with the letterhead in a hidden iframe ("Save as PDF"; layout in `app/list-pdf.ts`). No dialog and no server call: build the rows from the same filtered array the table renders, and describe the filters in `filter` (`pdfDates`, `pdfFilter`).

**Dates** (a common source of bugs):
- `@db.Date` columns (`visitDate`, `saleDate`, `expenseDate`, ...) compare in UTC. Wrap every boundary you query them with in `toDateColumnBoundary()` (`lib/date-range.ts`). `DateTime` columns don't need it.
- Show dates with `formatDate()` (dd/mm/yyyy) from `lib/format-date.ts`.
- "Today" means the clinic's day in Asia/Karachi.
- In pages, never take "today" from the PC (`new Date()`, `getDate()`, `toISOString().slice(0, 10)`): PCs have wrong dates or zones. Use `useClinicToday()` (`app/clinic-clock.ts`, internet time from `/api/time` via `lib/internet-time.ts`; re-renders at midnight) and the helpers in `lib/clinic-date.ts` (`clinicPeriodRange`, `clinicDateOf` for a timestamp's Pakistan day, `clinicNow`, `clinicToday`). Format times with `timeZone: "Asia/Karachi"`. Server code keeps the server clock, which also stamps the records.

Comment style: short "why" comments in plain English, written for the next maintainer.

## Auth

- Passwords are scrypt `salt:hash` (`lib/auth.ts` `hashPassword`/`verifyPassword`).
- The session is a random token in the `careledger_session` cookie. The DB `Session` table stores its sha256, and it expires after 8 hours.
- `mustChangePassword` (set for every newly created or reset account) sends the user to `/change-password`. This is enforced in `workspace-shell.tsx`.
- **Wrong-password lock** (`lib/login-lock.ts`, columns `users.failed_login_count`, `login_locked_until`, `login_blocked_at`): per username only, never per IP/network, so other staff on the same connection can still sign in. Wrong passwords in a row: 1st and 2nd no wait, 3rd 10 s, 4th 30 s, 5th 1 min, 6th blocks the account (423). A correct password clears the count. Only management unblocks, through Reset Password on `/users` (which also sets a new temporary password); `/dev` create-admin unblocks too. Unknown or inactive usernames are not counted. Do not add an IP-based limit without asking.
- Users are never deleted or renamed; they are only deactivated (`active=false`).
- **Never put real passwords or credentials in committed files.** Seed passwords come from `.env` (`SEED_*`).

## Database changes (production constraint)

Production is GoDaddy cPanel shared hosting. There, the schema is loaded by importing `deploy/schema.sql` in phpMyAdmin,
and **`prisma migrate` is not used**. A schema change therefore has to go into all four places:

1. `prisma/schema.prisma`
2. a new folder in `prisma/migrations/` (developer PCs)
3. `scripts/apply-db-updates.cjs`, as an idempotent, check-first step. It runs after `npm run build` (postbuild), with `npm run db:update`, and again when the server starts (`instrumentation.ts` spawns it before the app serves requests, because GoDaddy Node.js Hosting has no terminal and an unbuilt preview never reaches postbuild). It runs on Linux or anywhere when `AUTO_DB_UPDATES=true` (`false` turns it off) and never touches existing data. The one step that adds data is the lab test price list (`scripts/data/lab-price-list.json`, built by `npx tsx scripts/attach-lab-templates.ts --json`): it inserts missing tests once, marked by a `daily_sequences` row. GoDaddy's **Import SQL** replaces the whole database, so never use it for a partial file.
4. `deploy/schema.sql` (for fresh installs)

Run `npx prisma generate` after editing the schema. `scripts/ensure-deps.cjs` (predev/prestart) repairs a broken
`node_modules` on the host and generates the Prisma client when it is missing **or older than `prisma/schema.prisma`**
(a stale client fails with "Unknown field ..."). On a Windows dev PC, `apply-db-updates` only runs with
`AUTO_DB_UPDATES=true` (and `DB_NAME`) in `.env.local`; Node does not read `.env.local` itself, so a manual
`npm run db:update` needs those set in the shell.

## Environment (`.env`, gitignored)

| Variable | Purpose |
|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | App connection. Defaults: `localhost`, `3306`, `root`, empty, `clinicdb` |
| `DB_SSL` | `off`, `true` or `strict`. Production defaults to SSL without certificate checks; dev defaults to plain |
| `DATABASE_URL` | Prisma CLI only (`prisma.config.ts` uses a placeholder if unset) |
| `SEED_MANAGEMENT_PASSWORD`, `SEED_OPERATOR_PASSWORD`, `SEED_STORE_PASSWORD`, `SEED_LAB_PASSWORD` | `db:seed` starter logins (`management`, `operator`, `store`, `lab`) |
| `DEV_ACCESS_PASSWORD`, `ENABLE_DEV_CONSOLE` | `/dev` console. Off in production unless `ENABLE_DEV_CONSOLE=true` |
| `MYSQLDUMP_PATH`, `MYSQL_PATH` | Binaries for `/dev` backup and restore (written to `/backups`, gitignored) |
| `AUTO_DB_UPDATES`, `DEV_BUNDLER`, `NEXT_DIST_DIR`, `TZ`, `PORT` | Script and runtime switches described above |

A developer PC runs a local MySQL/MariaDB (WAMP) with database `clinicdb`. The `/dev` console can back up,
restore, wipe ("clean") the database and create a MANAGEMENT login. Its own HMAC cookie survives a wipe.

## Hosting

- `deploy/server.js` is the cPanel start file (production mode, TZ default).
- `npm start` runs `scripts/start.cjs`, which drops `NODE_EXTRA_CA_CERTS` when that file is unreadable (GoDaddy points it at a root-only file, and Node then logs "Ignoring extra certs ... Permission denied" on the first TLS/database connection), then starts `next start`.
- Open tabs find out about updates on their own: `workspace-shell.tsx` polls `/api/version` (no DB, no auth) every 2 minutes in production. When the server's `BUILD_TIME` differs from the one the tab was built with, it shows a "Reload now" bar and reloads by itself at the next page change.
- `app/layout.tsx` sets `dynamic = "force-dynamic"`, so pages are sent as `no-store`. Do not remove it: prerendered pages carry `s-maxage=31536000`, and the host's cache then served old screens after every update while the APIs were new.
- GoDaddy Node.js Hosting publishes the preview's stale `.next` and serves it as is. `prestart` runs `scripts/ensure-build.cjs`, which compares a source fingerprint (`.next/source-stamp.json`, written by `postbuild --stamp`) and rebuilds into `.next-rebuild` before swapping it in when the code changed. It logs a "code version" (also `codeVersion` in `/api/health`). Compare it with `node scripts/ensure-build.cjs --version` on the PC: a different value means the host was published from a preview that had not pulled the latest push.
- HTTPS is required because the session cookie is `secure` in production.
- `next.config.mjs` (plain JS: a .ts config fails on Hostinger, see its header) sets security headers, `allowedDevOrigins` for GoDaddy's preview, and an optional `distDir`.
- Update process: see `deploy/README.md` ("Updating the app later").
