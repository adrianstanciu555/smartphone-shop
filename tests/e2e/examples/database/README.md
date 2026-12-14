# Database tests: Checkout & Orders

Runnable database tests for the Smartphone Shop, written with Playwright and TypeScript. They cover one module end to end at the database level: **Checkout & Orders**. The tests check the schema, constraints, defaults and triggers, run the real checkout code (`placeOrder()` and `getOrder()` from [frontend/lib/orders.ts](../../../../frontend/lib/orders.ts)) against PostgreSQL, race checkouts against each other, and audit data integrity, including a read-only audit of the live data. No browser or web server is used. These tests are kept separate from the 122-test main suite.

Visual overview: [database tests mindmap](mindmap.md). Latest results and recommendations: [test execution report](test-execution-report.md). The query-level test design for the whole database is in [docs/database_testing.md](../../../../docs/database_testing.md).

## Why this module

Checkout is where the database does the most work and where mistakes cost real money. A defect here can sell the same last unit twice, charge a customer twice, store a total that doesn't match its lines, or leave stock deducted after a failed payment. The module also uses most of the database features the project relies on: `numeric` money columns, CHECK, UNIQUE and FK constraints, enums, a sequence, a generated column, triggers, a view, JSONB, row locks and transactions.

### Objects under test

| Object | Role in checkout |
| --- | --- |
| `orders` | One row per checkout attempt: status, delivery, address snapshot (JSONB), money totals, idempotency key, `order_number` from `order_number_seq` |
| `order_items` | Snapshot of name, SKU, price and VAT rate per product at the time of purchase |
| `payments` | One payment per attempt; provider intent id is unique |
| `order_status_history` | Audit trail of status changes |
| `stock_levels` | `quantity_on_hand`, `quantity_reserved`, generated `quantity_available`; locked with `FOR UPDATE` during checkout |
| `stock_movements` | One `deduct` movement per sold line, `reference` = order id |
| `carts`, `cart_items` | Input of checkout; the cart is `converted` on success |
| `product_availability` (view) | `in_stock`, `low_stock`, `out_of_stock` shown in the catalog |
| `set_updated_at()` triggers | Keep `updated_at` current on `orders`, `payments`, `stock_levels` |

### Business rules covered

| Rule | Source | Tests |
| --- | --- | --- |
| Prices include 5% VAT, rounded per line | [README business rules](../../../../README.md#business-rules), `orders.ts` | CHK-01, CHK-03, INV-04 |
| Standard delivery €4.99, free from €50.00; express €9.99 | Business rules | CHK-02, INV-05 |
| Never sell more than the stock | Business rules | CON-12, CON-13, CHK-04, CHK-11, CC-01..03, INV-13 |
| Paid: stock deducted, cart converted. Declined: `payment_failed`, stock unchanged, cart kept for a retry | [frontend README](../../../../frontend/README.md) | CHK-01, CHK-05, CHK-06, INV-08, INV-09, INV-11, INV-12, INV-16 |
| A checkout is idempotent: one order and one charge per key | `orders.ts`, OpenAPI `Idempotency-Key` | CON-05, CON-08, CHK-07, CHK-08, CC-04, CC-05 |
| Customers see only their own orders | Business rules | CHK-15 |
| Orders keep what was bought, even if the product changes | Snapshot design | CHK-14 |
| Card data is handled only by the payment provider (PCI DSS) | Business rules | CHK-17 |
| A failed checkout leaves nothing behind | Transaction design | CHK-09..11, CHK-13 |

## How the tests are isolated

Each Playwright worker creates its own **throwaway schema** in the application database (`dbtest_<epoch>_<random>`), builds it from [database/migrations/schema.sql](../../../../database/migrations/schema.sql), and drops it when the worker ends. Connections set `search_path=<schema>,public`, so tables, types, functions, the sequence and the view are created in the test schema, while the extensions (`citext`, `pg_trgm`) stay in `public`.

- The application's own tables and data are never touched. The tests can run while the app or the main suite is running.
- Tests can **commit**, which is what the real checkout does. Concurrency tests need several sessions to see each other's committed rows, which a single rolled-back transaction can't provide.
- SCH-01 checks that the migration applies to an empty schema. Every run therefore also tests the migration script.
- Tests that don't need commits (constraints, defaults, triggers, negative controls) run inside a transaction that is always rolled back (`inRollback`). They use savepoints to assert several failures in one case.
- Factories create uniquely named users, products and carts, so tests in the same worker never depend on each other's rows.
- A schema left behind by a killed run is dropped by a later run once it is older than an hour.

The `app` fixture points `DATABASE_URL` at the test schema and then imports the real `frontend/lib/orders.ts`. The pool in `frontend/lib/db.ts` is created on first import, so the app code runs unchanged against the test schema. Its connections are tagged with `application_name = <schema>_app`, so concurrency tests can see in `pg_stat_activity` when a checkout is waiting for a lock.

## Folder contents

```text
examples/database/
├── playwright.config.ts          # no browser or web server; loads DATABASE_URL from frontend/.env.local; 4 workers
├── support/
│   ├── fixtures.ts               # schema / db / app / connect fixtures, inRollback, savepoint, expectPgError, SQLSTATE
│   ├── factories.ts              # createUser, createProduct, createCart, checkoutInput, stockOf, footprint, purgeCustomer
│   └── invariants.ts             # INV-01..16: cross-table rules as SQL that returns the violating rows
├── schema.spec.ts                # 10 tests
├── constraints.spec.ts           # 24 tests
├── defaults-triggers.spec.ts     # 13 tests
├── checkout.spec.ts              # 21 tests
├── concurrency.spec.ts           # 7 tests
├── integrity-audit.spec.ts       # 51 tests
├── mindmap.md
└── README.md
```

The HTML report goes to `examples/database/playwright-report/` and failure output to `examples/database/test-results/`. Both are gitignored.

## Test levels

| Level | Spec | Tests | Question it answers |
| --- | --- | --- | --- |
| 1. Structure | `schema.spec.ts` | 10 | Is the schema what the code expects? |
| 2. Constraints | `constraints.spec.ts` | 24 | Does the database itself reject bad data, at the exact boundaries? |
| 3. Defaults, triggers, view | `defaults-triggers.spec.ts` | 13 | Do automatic values and derived data behave as documented? |
| 4. Integration with the app | `checkout.spec.ts` | 21 | Does the real checkout write a complete, correct and atomic set of rows? |
| 5. Concurrency | `concurrency.spec.ts` | 7 | Do locks prevent overselling and double charging when requests race? |
| 6. Data integrity audit | `integrity-audit.spec.ts` | 51 | Do the cross-table rules hold on all data, and would they catch a violation? |

126 tests in total. Five of them are known failures (see [Findings](#findings)).

## Test catalogue

### 1. Schema (`schema.spec.ts`)

| ID | Test |
| --- | --- |
| SCH-01 | `schema.sql` applies cleanly to an empty schema and creates every object (28 tables, 16 enums, 1 view) |
| SCH-02 | Module columns have the expected types and nullability |
| SCH-03 | The 9 money columns used by checkout (`products.price`, 5 order totals, 2 order-item amounts, `payments.amount`) are `numeric(10,2)`, and no column in the schema is `real`, `double precision` or `money` |
| SCH-04 | Keys, unique constraints and foreign-key delete rules (CASCADE vs NO ACTION) match the design |
| SCH-05 | Indexes used by checkout and order history exist with the right columns |
| SCH-06 | The idempotency lookup can use an index: with sequential scans disabled, `EXPLAIN` shows the unique key or `idx_orders_user (user_id, created_at DESC)` |
| SCH-07 | Order numbers come from `order_number_seq`, starting at 100000 |
| SCH-08 | `quantity_available` is a stored generated column (`on_hand - reserved`) |
| SCH-09 | `BEFORE UPDATE` `updated_at` triggers exist on `orders`, `payments`, `stock_levels` |
| SCH-10 | Status enums contain exactly the documented values |

### 2. Constraints (`constraints.spec.ts`)

Each case tests the boundary value that must be accepted and the first value that must be rejected. It also checks the SQLSTATE and the **name** of the constraint that fired, so a test can't pass because a different rule failed.

| ID | Test | Expected error |
| --- | --- | --- |
| CON-01 (×5) | `subtotal`, `tax_total`, `discount_total`, `shipping_total`, `total`: 0.00 accepted, -0.01 rejected | 23514 `orders_<column>_check` |
| CON-02 | `numeric(10,2)` rounds 10.005 to 10.01 and rejects 100,000,000.00 | 22003 |
| CON-03 | `order_items.quantity`: 1 accepted, 0 and -1 rejected | 23514 |
| CON-04 | `order_items.tax_rate`: 0.00 and 5.00 accepted, -0.01 and 5.01 rejected | 23514 |
| CON-05 | An idempotency key gives one order per customer; another customer may reuse it | 23505 `orders_user_id_idempotency_key_key` |
| CON-06 | A cart is linked to at most one order; many orders may have no cart | 23505 `orders_cart_id_key` |
| CON-07 | A product appears at most once per order | 23505 |
| CON-08 | A payment provider intent id is recorded only once | 23505 `payments_provider_payment_intent_key` |
| CON-09 | Orders, items and payments must reference existing rows | 23503 |
| CON-10 | Unknown delivery methods and statuses are rejected by the enums | 22P02 |
| CON-11 | `shipping_address` and `idempotency_key` are mandatory | 23502 |
| CON-12 | Deducting more than on hand is rejected; deducting all of it is allowed | 23514 |
| CON-13 | Reserved stock can never exceed stock on hand | 23514 `stock_levels_check` |
| CON-14 | `quantity_available` can't be written | 428C9 |
| CON-15 | A stock movement must change the quantity (0 rejected) | 23514 |
| CON-16 | Deleting an unpaid order cascades to items, status history and reservations | - |
| CON-17 | Orders with a payment, sold products, customers with orders and ordered carts can't be deleted | 23503 |
| GAP-01..03 | Rules the database does **not** enforce (known failures, see Findings) | - |

### 3. Defaults, triggers and view (`defaults-triggers.spec.ts`)

| ID | Test |
| --- | --- |
| DEF-01 | A minimal order gets the documented defaults: `pending`, EUR, `tax_total` and `discount_total` 0.00, no `cart_id`, `paid_at` or `cancelled_at`, `order_number` ≥ 100000, `created_at` = `updated_at` |
| DEF-02 | Order numbers increase and are never reused, even after a rollback |
| DEF-03 | Payments default to provider `stripe`, status `pending`, EUR |
| TRG-01 (×3) | Updating `orders`, `payments`, `stock_levels` sets `updated_at` to the transaction time |
| TRG-02 | Updating an order keeps `created_at` |
| AVL-01 (×6) | `product_availability` boundaries: 11 available → `in_stock`; 10 and 1 → `low_stock`; all reserved, nothing on hand, or no stock row → `out_of_stock` |

### 4. Checkout integration (`checkout.spec.ts`)

These tests call the real `placeOrder()` and then read every table it should have written, or must not have written. `footprint(userId)` counts a customer's orders, items, payments, history rows and stock movements in one query. It proves "exactly one set" or "nothing at all".

| ID | Test |
| --- | --- |
| CHK-01 | Happy path, 19.99 × 2 + 100.00: order (subtotal 139.98, VAT 6.66, free shipping, total 139.98), 2 item snapshots, 1 succeeded payment, history `NULL → pending → paid`, stock 50 → 48 and 49, 2 `deduct` movements, cart converted |
| CHK-02 (×4) | Delivery fee boundaries: 49.99 → 4.99; 50.00 → free; express 10.00 → 9.99; express 100.00 → still 9.99 |
| CHK-03 | VAT is rounded per line: three 0.10 lines give 0.00 VAT (rounding the total would give 0.01) |
| CHK-04 | Buying exactly the remaining stock leaves 0 and the view shows `out_of_stock` |
| CHK-05 | Declined card: order `payment_failed` with no cart link, failed payment with `card_declined`, history note, stock and cart unchanged, no movements |
| CHK-06 | After a decline, a retry with a new key succeeds on the same cart |
| CHK-07 | Same key after success: same response, nothing new written, stock deducted once |
| CHK-08 | Same key after a decline: returns the original decline, even with a good card |
| CHK-09 | Active cart with no items → `cart_empty`, nothing written |
| CHK-10 | Only a converted cart → `cart_empty`, no new cart created |
| CHK-11 (×2) | Quantity above stock, or reserved units not available → `insufficient_stock`, nothing written, cart kept |
| CHK-12 | A cart product without a stock row must block checkout (**known failure**, DEF-DB-04) |
| CHK-13 | Fault injection: a trigger makes the last statement fail. Order, payment, history, stock and cart are all rolled back, and a retry then succeeds |
| CHK-14 | The order keeps the name and price it was bought at after the product is renamed and repriced |
| CHK-15 | `getOrder` returns an order only to its owner; unknown and malformed ids give `null` |
| CHK-16 | SQL injection and non-ASCII text in the address are stored as plain data |
| CHK-17 | Card numbers are not stored in any table (every row of every table is scanned as text) |

### 5. Concurrency (`concurrency.spec.ts`)

Timing-based race tests are flaky. These tests use a **gate** instead:

1. Another session locks the contested row (`SELECT … FOR UPDATE`).
2. The checkouts start, and the test waits until `pg_stat_activity` shows all of them waiting for a lock.
3. The gate is released, and all checkouts compete for the row at the same moment.

The race therefore happens on every run, not only when the timing is right. The suite passed 630 of 630 tests with `--repeat-each=5`.

| ID | Test |
| --- | --- |
| CC-01 | Two customers buy the last unit at once: exactly one `ok`, one `insufficient_stock`; stock 0; one movement of -1 |
| CC-02 | Eight customers compete for three units: exactly 3 paid, 5 `insufficient_stock`, stock 0, all invariants hold |
| CC-03 | A stock change committed while checkout waits is re-read, not overwritten: sold out elsewhere → `insufficient_stock`; restocked +5 → `ok`, on hand 5 (no lost update); change rolled back → `ok` |
| CC-04 | The same checkout submitted twice at once gives 1 order, 1 payment, 1 deduction |
| CC-05 | Both responses of that double submit point to the same paid order (**known failure**, DEF-DB-05) |
| CC-06 | 10 rounds of carts with the same two products added in opposite order check out together without a deadlock (rows are locked in `product_id` order) |
| CC-07 | Control for CC-06: locking the same rows in opposite order with plain SQL does deadlock (40P01). This shows that CC-06 would catch a deadlock |

### 6. Integrity audit (`integrity-audit.spec.ts`)

[support/invariants.ts](support/invariants.ts) holds 16 cross-table rules. The database can't enforce them with a constraint. Each rule is a query that returns the rows that break it, so an empty result means the rule holds.

| ID | Rule |
| --- | --- |
| INV-01 | `subtotal` = sum of `line_total` |
| INV-02 | `total` = `subtotal - discount_total + shipping_total` |
| INV-03 | `line_total` = `unit_price × quantity` |
| INV-04 | `tax_total` = sum of per-line VAT included in the price |
| INV-05 | Shipping matches the delivery method and the €50 threshold |
| INV-06 | `payments.amount` = `orders.total` |
| INV-07 | Every order has at least one item and exactly one payment |
| INV-08 | Paid order: succeeded payment, `paid_at`, linked to a converted cart of the same customer |
| INV-09 | `payment_failed` order: failed payment with a failure code, no `paid_at`, no cart link |
| INV-10 | History starts with `NULL → pending`, and its last entry equals `orders.status` |
| INV-11 | Each paid line has exactly one `deduct` movement of `-quantity` |
| INV-12 | No `deduct` movement for an order that isn't paid |
| INV-13 | Stock is never negative and reserved never exceeds on hand |
| INV-14 | The address snapshot has all required keys |
| INV-15 | Orders and payments are in EUR |
| INV-16 | A paid order contains exactly the products and quantities of the cart it converted |

The rules run three times:

| Group | Tests | What it does |
| --- | --- | --- |
| AUD-00..16 | 17 | `beforeAll` places a mix of orders through the real checkout: standard delivery below the €50 threshold (2 × 12.50 + 20.00 = 45.00, total 49.99, two VAT rates), above it (999.99, free), express, declined, and declined then paid. Every rule must return no rows. AUD-00 checks that paid and failed orders exist, so the audit doesn't pass on an empty table |
| NEG-00..16 | 17 | **Negative controls.** In a rolled-back transaction, each test breaks one seeded order in exactly the way its rule describes, for example total +0.01, a deleted movement or a missing address key. The rule must then report it. NEG-00 checks that every rule has a control. Without these, a wrong query that never returns rows would always "pass" |
| LIVE-00..16 | 17 | Tag `@live`. Runs every rule **read-only** against the application's real `public` schema. The session uses `default_transaction_read_only=on`, and LIVE-00 proves that a write is rejected (25006) |

## Findings

Running the tests found these. Each one is kept visible with `test.fail(true, "Known issue …")`, so the run stays green. When a defect is fixed, Playwright reports "expected to fail, but passed" as a reminder to remove the marker.

| # | Finding | Severity | Test |
| --- | --- | --- | --- |
| DEF-DB-01 | No CHECK ties `orders.total` to `subtotal - discount_total + shipping_total`. Only the application keeps them consistent. Integrity depends on INV-02 audits | Medium | GAP-01 |
| DEF-DB-02 | An order can have two `succeeded` payments. Nothing at database level prevents a double charge record (for example a partial unique index on `payments(order_id) WHERE status = 'succeeded'`) | High | GAP-02 |
| DEF-DB-03 | No guard on status transitions. An order can go from `payment_failed` straight to `delivered` | Medium | GAP-03 |
| DEF-DB-04 | The checkout locks stock with an `INNER JOIN stock_levels`. A cart product without a stock row is **silently left out of the order**, the rest is charged and the cart is converted. INV-16 detects such orders in existing data | High | CHK-12 |
| DEF-DB-05 | Double submit with the same idempotency key: the database stays correct (1 order, 1 charge, CC-04 passes), but the second request waits for the cart lock, then finds the cart converted and answers `cart_empty` ("Your cart is empty.") instead of the paid order. The customer sees an error for an order that was paid | Medium | CC-05 |

The live data passed all 16 rules. The 21 orders in the database when the suite was written broke none of them.

Open question, not tested: checkout doesn't check `products.is_active`. No documented rule says whether a product deactivated after it was added to a cart may still be bought.

## Prerequisites

1. PostgreSQL running, with the database created and seeded as for the main suite (`cd frontend && npm run db:reset`).
2. `frontend/.env.local` with `DATABASE_URL`, and `npm ci` done in `frontend/`. The checkout code under test imports `pg` from there.
3. `npm ci` in `tests/e2e`. No browser is needed.

The database user needs `CREATE` on the database to create the test schemas. The application user `shop_app` has it.

## How to run

All commands run in `tests/e2e`.

```powershell
cd tests/e2e
npm run test:db
```

Expected result: `126 passed`. The 5 known failures count as passed because they are expected to fail.

Open the report:

```powershell
npx playwright show-report examples/database/playwright-report
```

| Goal | Command (from `tests/e2e`) |
| --- | --- |
| One level | `npm run test:db -- checkout` (or `schema`, `constraints`, `defaults`, `concurrency`, `integrity`) |
| One case | `npm run test:db -- -g "CHK-13"` |
| Without the live-data audit | `npm run test:db -- --grep-invert @live` |
| Only the live-data audit | `npm run test:db -- --grep @live` |
| Check stability | `npm run test:db -- --repeat-each=5` |
| Another database | `$env:DATABASE_URL="postgres://user:pass@host:5432/db"; npm run test:db` |

Good to know:

- `npm test`, `npm run allure` and CI don't run these tests. The main config only looks in `tests/`. `npm run typecheck` does check them, including the imported frontend code.
- The live-data audit reads the real tables. It fails if the shared database holds inconsistent data, for example rows edited by hand. That is intended: it is the audit's job.

## Reading a failure

- **Constraint tests** fail with the SQLSTATE or constraint name that was expected and the one received, under the database error message. For example `Expected: "stock_levels_quantity_on_hand_check" Received: "stock_levels_check"`.
- **Invariant tests** fail with the ids of the violating rows. Look them up in the test schema while debugging, or in `public` for `LIVE` tests.
- **Concurrency tests** that time out in `waitForBlockedCheckouts` mean that the checkouts never showed up as waiting for a lock in `pg_stat_activity`. The most likely cause is a change to the locking in `placeOrder()`.
- A failed worker is restarted with a new schema, so one failure doesn't cascade into the next tests.

## Adding a test

1. Use the fixtures from `support/fixtures.ts`: `db` for SQL, `app` for the real checkout, `connect()` for extra sessions.
2. Create data with the factories. Never rely on rows created by another test.
3. Wrap the test in `inRollback(db, …)` unless it has to commit. If it must commit data that breaks an invariant, remove it afterwards (`purgeCustomer`), because the audit scans the whole worker schema.
4. Assert errors with `expectPgError(promise, SQLSTATE.x, "constraint_name")`.
5. For a new cross-table rule, add it to `support/invariants.ts` **and** add a negative control in `integrity-audit.spec.ts`. NEG-00 fails until you do.
6. For a real defect that can't be fixed now, keep the test, add `test.fail(true, "Known issue DEF-DB-0x: …")` and add it to [Findings](#findings).

## How the tests were verified

- `npm run typecheck` passes.
- `npm run test:db`: 126 of 126 passed. `--repeat-each=5`: 630 of 630 passed with 4 parallel workers, so the concurrency tests are stable.
- Each known failure was checked for the right reason by running it once without `test.fail`:
  - CC-05: the second response was `{ ok: false, code: "cart_empty" }` while the first was the paid order.
  - CHK-12: checkout answered `ok: true`, the order had 1 item instead of 2, and the cart was converted.
  - GAP-01, GAP-02, GAP-03: each write succeeded where a constraint or guard should have rejected it.
- The first runs found 3 errors in the tests themselves, which were fixed:
  - SCH-06 expected the unique idempotency index, but the planner chose `idx_orders_user (user_id, created_at DESC)`, which also serves the lookup. Both indexes are now accepted.
  - SCH-04 compared `confdeltype` directly. It is a blank character for primary and unique keys, so the value is now trimmed.
  - CON-12: an on-hand value of -1 breaks two CHECKs, and PostgreSQL may report either one. Both names are now accepted.
- After the run, no `dbtest_%` schemas were left in the database.
