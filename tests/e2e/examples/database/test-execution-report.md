# Test execution report: database tests, Checkout & Orders

| | |
| --- | --- |
| Suite | Database tests, Checkout & Orders module ([README](README.md), [mindmap](mindmap.md)) |
| Command | `cd tests/e2e; npm run test:db` |
| Date | 2026-12-14, 18:24 (UTC+2) |
| Build | `ef275a3` (feat(tests): add comprehensive database tests for Checkout & Orders module) |
| Environment | Windows x64, Node.js 24.22.1, Playwright 1.65.1, PostgreSQL 17.11, 4 workers, one throwaway `dbtest_*` schema per worker |
| Data | Test data from factories in each worker schema. The `@live` audit reads the real `public` schema read-only: 21 orders (11 `paid`, 10 `payment_failed`) and 100 products, all with a stock row |

All numbers in this report come from the Playwright JSON reporter of the runs listed in [section 7](#7-how-the-numbers-were-measured), or from SQL queries on the database. Percentages and sums are calculated from the raw millisecond values.

## 1. Summary

**Result: PASS. No new defects or regressions.** All 126 tests ended with their expected status. Playwright reports `126 passed` because the 5 tests that track known defects are marked `test.fail` and failed as expected. Defect status is unchanged: **2 High and 3 Medium defects are open**. A green run doesn't mean the module is defect-free.

| Metric | Result |
| --- | --- |
| Tests run | 126 |
| Passed | 121 |
| Known failures (`test.fail`, failed for the expected reason) | 5 |
| Unexpected failures | 0 |
| Flaky | 0 |
| Skipped | 0 |
| Wall-clock time | 5.6 s |
| Stability, `--repeat-each=5` | 630 of 630 as expected (126 × 5), 0 flaky, 38.1 s |
| `npm run typecheck` | Pass |
| `dbtest_*` schemas left after the runs | 0 |

**Release view:** The schema, constraints, defaults, triggers, concurrency control and live data integrity all behave as designed. Two open High defects affect payment and stock correctness (DEF-DB-02, DEF-DB-04). Fix them, or formally accept the risk, before release. Section 6 shows that each recommended fix was applied temporarily and makes its test pass.

## 2. Results by test level

| Level | Spec | Tests | Passed | Known failures | Unexpected | Test time* | Share |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Schema | `schema.spec.ts` | 10 | 10 | 0 | 0 | 0.15 s | 1.8% |
| 2. Constraints | `constraints.spec.ts` | 24 | 21 | 3 (GAP-01..03) | 0 | 0.32 s | 3.7% |
| 3. Defaults, triggers, view | `defaults-triggers.spec.ts` | 13 | 13 | 0 | 0 | 0.08 s | 1.0% |
| 4. Checkout integration | `checkout.spec.ts` | 21 | 20 | 1 (CHK-12) | 0 | 1.86 s | 21.9% |
| 5. Concurrency | `concurrency.spec.ts` | 7 | 6 | 1 (CC-05) | 0 | 5.87 s | 69.2% |
| 6. Integrity audit | `integrity-audit.spec.ts` | 51 | 51 | 0 | 0 | 0.20 s | 2.4% |
| **Total** | | **126** | **121** | **5** | **0** | **8.48 s** | **100%** |

\* Sum of the test durations (8,485 ms). Tests run on 4 workers in parallel, so the sum is longer than the 5.6 s wall-clock time.

### Highlights

- **Schema and migration:** `schema.sql` applies cleanly to an empty schema and creates all 28 tables, 16 enums and the view (SCH-01). Every money column in `schema.sql` is `numeric(10,2)` and no column is `real`, `double precision` or `money` (SCH-03).
- **Business rules:** VAT is rounded per line. The delivery fee is correct at 49.99 and 50.00 and for express delivery. Declined payments leave stock and the cart unchanged. Idempotent replays write nothing new.
- **Atomicity:** CHK-13 makes the last statement of a checkout fail. Order, payment, history, stock and cart are all rolled back, and a retry then succeeds.
- **Concurrency:** No overselling. With 8 buyers for 3 units, exactly 3 orders are paid. No lost updates and no deadlocks. The CC-07 control proves that the deadlock test can detect a deadlock.
- **Integrity audit:** All 16 invariants hold on the checkout data (AUD) and on the live data (LIVE). Each of the 16 negative controls (NEG-01..16) detects the violation it injects, and NEG-00 confirms that every rule has a control. So the invariant queries aren't passing on empty results.
- **Security:** SQL injection text is stored as plain data. No card number is found in any table.

## 3. Defects

The 5 known failures failed for the documented reason, not because of a new error:

| ID | Severity | Test | Observed in this run | Status |
| --- | --- | --- | --- | --- |
| DEF-DB-02 | **High** | GAP-02 | A second `succeeded` payment for the same order was accepted. The expected `23505` was not raised. | Open |
| DEF-DB-04 | **High** | CHK-12 | A cart product without a `stock_levels` row: expected `{ ok: false, items: 0, cart: "active" }`, received `{ ok: true, items: 1, cart: "converted" }`. The product was dropped from the order, the rest was charged and the cart was converted. | Open |
| DEF-DB-05 | Medium | CC-05 | Double submit with the same key: the first response was the paid order, the second was `{ ok: false, code: "cart_empty", error: "Your cart is empty." }`. Data stays correct (CC-04 passes). | Open |
| DEF-DB-01 | Medium | GAP-01 | An order whose `total` ≠ `subtotal - discount_total + shipping_total` was accepted. The expected `23514` was not raised. | Open |
| DEF-DB-03 | Medium | GAP-03 | Changing status from `payment_failed` to `delivered` was accepted. | Open |

### New observation: DEF-DB-05 also affects a declined card

While checking the recommendations, a temporary test repeated the CC-04 double submit with the declined test card. No suite test covers this case:

- First response: `{ ok: false, code: "payment_declined", … }`.
- Second request: no response. `placeOrder()` throws `23505 duplicate key value violates unique constraint "orders_user_id_idempotency_key_key"`. The caller gets an unhandled error instead of the original decline.
- Data stays correct: 1 order, 1 item, 1 payment, 2 history rows, 0 stock movements.

The cause is the same as DEF-DB-05, so it belongs to that defect: the idempotency lookup runs before the transaction and isn't repeated after the second request has waited for the cart lock. For a paid order, the converted cart produces `cart_empty`. For a declined order, the cart is still active, so the second request inserts a second order with the same key.

## 4. Stability and performance

- `--repeat-each=5` ran 630 tests with 0 failures and 0 flaky tests. The gate-based concurrency tests produce the race on every run. Its wall-clock time was 38.1 s in this run and 43.3 s in an earlier run on the same day.
- The concurrency tests take 69.2% of the test time (5,870 of 8,485 ms). Across the 5 repetitions, they have the largest spread: CC-03 took 1.43 to 1.79 s, CC-07 1.47 to 1.77 s, CC-02 1.33 to 1.72 s and CC-04 1.31 to 1.52 s.
- The slowest single test in the 630 executions took 1.79 s, which is 6.0% of the 30 s timeout.
- Each of the other levels takes less than 2 s of test time.
- Wall-clock time varies between runs on the same machine. The run without the `@live` tests (109 tests) took 7.1 s, longer than the full run (126 tests, 5.6 s). Use more than one run before drawing conclusions about duration.

## 5. Recommendations

### 5.1 Product defects (by priority)

Each fix was applied temporarily and run against the full suite (see [section 6](#6-verification-of-the-recommended-fixes)).

| Priority | Defect | Recommendation | Verify with |
| --- | --- | --- | --- |
| P1 | DEF-DB-04 | In `placeOrder()` ([frontend/lib/orders.ts](../../../../frontend/lib/orders.ts)), keep the inner `JOIN stock_levels … FOR UPDATE OF s`. Do **not** change it to a `LEFT JOIN`: PostgreSQL rejects that with `0A000 FOR UPDATE cannot be applied to the nullable side of an outer join`. After the locking query, count the cart's `cart_items`. If fewer rows were locked than the cart has, return `insufficient_stock` before writing anything. No live order is affected today: LIVE-16 passed, and 0 of the 100 live products lack a stock row. | CHK-12, INV-16 |
| P1 | DEF-DB-02 | Add a partial unique index: `CREATE UNIQUE INDEX ux_payments_one_succeeded ON payments (order_id) WHERE status = 'succeeded';`. The index can be created on today's data: LIVE-07 (exactly one payment per order) passed. | GAP-02 |
| P2 | DEF-DB-05 | Inside the transaction, repeat the idempotency lookup right after `SELECT … FROM carts … FOR UPDATE` and before the `cart_empty` check. If an order with the key exists, return it the same way as the pre-check does (paid → the order, otherwise → `payment_declined`). This fixes both the paid case (CC-05) and the declined case (section 3). Add a concurrency test for the declined double submit. | CC-05, CC-04, new CC test |
| P2 | DEF-DB-01 | Add `CHECK (total = subtotal - discount_total + shipping_total)` to `orders`. Live data is already consistent (LIVE-02 passed). Update 2 tests in the same change, because the constraint correctly rejects their data: **CON-02** inserts orders whose totals don't match (for example `subtotal` 10.005, `total` 14.995). Give them matching totals. **NEG INV-02** can no longer corrupt `total`. Drop the constraint inside the rolled-back transaction, as the INV-13 control already does for `stock_levels_check`. | GAP-01, CON-02, NEG INV-02 |
| P3 | DEF-DB-03 | Add a `BEFORE UPDATE OF status` trigger on `orders` that allows only the documented transitions: `pending → paid` (STORY-1353 AC2), `pending → payment_failed` (`placeOrder()`), `paid → processing` and `processing → shipped` (STORY-1355), `shipped → delivered` (STORY-1353 AC4), and `pending`/`paid`/`processing → cancelled` (STORY-1354). Before adding the transitions for returns and refunds, get them confirmed with the product owner; the stories don't define them. BUG-024 in [docs/Bug.md](../../../../docs/Bug.md) reports the same missing rule in the back office API. | GAP-03, INV-10 |

When a defect is fixed, the matching test reports "expected to fail, but passed". Then remove the `test.fail` marker and update the [Findings](README.md#findings) table.

### 5.2 Process and pipeline

1. **Run the suite in CI.** The existing [E2E workflow](../../../../.github/workflows/e2e.yml) runs only `npx playwright test`, whose config looks only in `tests/`, so the 126 database tests never run in CI. The job already has a PostgreSQL 17 service and `DATABASE_URL`. Add a step **after** "Run E2E tests": `npm run test:db -- --grep-invert @live` (109 tests). The order matters: the E2E global setup creates and seeds the CI database, including the `citext` and `pg_trgm` extensions in `public` that the test schemas need. Locally this command took 7.1 s; CI time hasn't been measured yet.
2. **Run the live audit on a schedule.** Run `npm run test:db -- --grep @live` (17 tests) every night against a read-only replica of production or staging, and alert on any failure. The [performance workflow](../../../../.github/workflows/perf.yml) already shows the pattern for a nightly schedule. The local data has only 21 orders, so the audit is most useful on real volumes.
3. **Keep the stability check.** Run `--repeat-each=5` every night or before releases that change `placeOrder()` or the locking. It took 38.1 s and 43.3 s in today's runs.
4. **Track the defects in the bug tracker.** Create tickets for DEF-DB-01..05 that link to the test IDs, so the `test.fail` markers don't become accepted permanent behavior.

### 5.3 Coverage gaps

| Gap | Recommendation |
| --- | --- |
| Checkout doesn't check `products.is_active` | Ask the product owner whether a product deactivated after it was added to a cart may still be bought, then add a CHK test. |
| Discounts: `placeOrder()` never sets `discount_total`, so INV-02 only sees 0.00 on checkout data | Add tests for discount boundaries and rounding when coupons are added. The `schema.sql` comment says coupons apply to the tax-inclusive price. |
| Stock reservations: STORY-1348 requires a 15-minute reservation at checkout, but `placeOrder()` doesn't use `stock_reservations` | The only test that touches reservations is CON-16, which checks that they are deleted with their order. Add tests for reserve, commit, release and expiry when the reservation flow is implemented. |
| Cancellations and refunds are in the schema (`cancelled_at`, `refunds`) but no test covers them | Add invariants from STORY-1354 with a negative control each: only `pending`/`paid`/`processing` orders can be cancelled; a cancelled paid order has one refund for the full amount (AC2, AC4); the units are returned to stock (AC2, see BUG-023). |
| Audit queries at scale | Order-history lookup at scale is already covered by the performance workflow (Q5-06 on 200,000 seeded orders, budget p95 ≤ 50 ms and no sequential scan on `orders`). The runtime of the 16 invariant queries on large data isn't measured. Measure it before running the live audit on production volumes (recommendation 5.2.2). |

## 6. Verification of the recommended fixes

The fixes from 5.1 were applied temporarily: the index, CHECK and trigger appended to `schema.sql`, and the two `placeOrder()` changes. Then the full suite and the declined double-submit test were run. Afterwards, all changes were reverted with `git checkout`.

| Fix | Result |
| --- | --- |
| DEF-DB-02 partial unique index | GAP-02: expected to fail, but passed. No other test affected |
| DEF-DB-04 locked-row count check | CHK-12: expected to fail, but passed |
| DEF-DB-05 idempotency lookup after the cart lock | CC-05: expected to fail, but passed. Declined double submit: both responses `payment_declined` with the same order id |
| DEF-DB-01 CHECK on `total` | GAP-01: expected to fail, but passed. **CON-02 and NEG INV-02 failed** with `orders_total_matches_parts`; they need the test updates described in 5.1 |
| DEF-DB-03 status transition trigger | GAP-03: expected to fail, but passed. No other test affected |
| `LEFT JOIN … FOR UPDATE OF s` (rejected alternative for DEF-DB-04) | PostgreSQL error `0A000`, so not usable |

Run result with all fixes: 120 as expected, 7 unexpected. The 7 are the 5 known-failure tests that now pass, plus CON-02 and NEG INV-02. The extra test was the temporary declined double-submit test, which passed.

## 7. How the numbers were measured

| Run | Command (from `tests/e2e`) | Tests | Wall-clock | Result |
| --- | --- | ---: | ---: | --- |
| Main | `npm run test:db` | 126 | 5.6 s | 126 expected |
| Without live audit | `npm run test:db -- --grep-invert @live` | 109 | 7.1 s | 109 expected |
| Stability | `npm run test:db -- --repeat-each=5` | 630 | 38.1 s | 630 expected |
| Type check | `npm run typecheck` | - | - | Pass |

Durations come from the Playwright JSON reporter (`stats.duration` for wall-clock, `results[].duration` for each test). Live data counts and leftover schemas come from SQL on the application database:

```sql
SELECT status, count(*) FROM public.orders GROUP BY status;
SELECT count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.stock_levels s WHERE s.product_id = p.id)) FROM public.products p;
SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'dbtest_%';
```

To open the HTML report of the last run:

```powershell
npx playwright show-report examples/database/playwright-report
```
