# Performance test cases: 5 critical queries

Source SQL: `frontend/lib` (`users.ts`, `products.ts`, `cart.ts`, `orders.ts`). Schema: `docs/database_structure_report.md`.

## Baseline (live DB, 2026-12-14)

Current data is tiny (131 users, 100 products, 21 orders; PostgreSQL 17.11), so Postgres chooses sequential scans and the numbers below are not capacity figures.

### Measured baseline (read-only, warm)

Produced by `node tests/performance/baseline.mjs` (`tests/performance/read-queries.sql` holds the same queries for `psql`, but with `LIMIT 1` sub-selects instead of the sample values that `cases.mjs` picks, so its plans can show extra Seq Scans). Each case runs 1 warm-up plus 20 measured `EXPLAIN (ANALYZE, BUFFERS)` runs in a read-only transaction; results are saved to `tests/performance/results/baseline.json`. The script was run three times on 2026-12-14 and the figures below are from the last run; p50 varied by under 0.1 ms between runs (Q2-01 by 0.2 ms).

| Case | Query | Rows | Plan | p50 | p95 | Buffer hits |
|---|---|---|---|---|---|---|
| Q1-01 | Login lookup, existing email | 1 | Seq Scan `users` | 0.16 ms | 0.28 ms | 7 |
| Q1-02 | Login lookup, unknown email | 0 | Seq Scan `users` | 0.15 ms | 0.22 ms | 5 |
| Q1-03 | Login lookup, mixed-case email (`::citext`) | 1 | Seq Scan `users` | 0.23 ms | 0.39 ms | 7 |
| Q2-01 | Full catalog list (no filter) | 100 | Seq Scans on `products`, `stock_levels`, `product_images` (once per product) | 1.41 ms | 2.54 ms | 255 |
| Q2-02 | Category filter | 25 | Seq Scan `products` | 0.05 ms | 0.06 ms | 6 |
| Q2-03 | Search `ILIKE '%pro%'` | 0 | Seq Scan `products` | 0.22 ms | 0.23 ms | 4 |
| Q2-04 | Search, no match | 0 | Seq Scan `products` | 0.13 ms | 0.21 ms | 4 |
| Q2-07 | Search with `%` wildcard | 0 | Seq Scan `products` | 0.14 ms | 0.24 ms | 4 |
| Q3-01 | Stock lookup by product | 1 | Seq Scan `stock_levels` | 0.02 ms | 0.03 ms | 3 |
| Q3-05 | Cart view | 1 | Seq Scan `carts`/`cart_items`, then PK index scans | 0.09 ms | 0.16 ms | 9 |
| Q3-06 | Cart count | 1 | Seq Scan `carts`/`cart_items` | 0.06 ms | 0.10 ms | 5 |
| Q5-06 | Order history by user | 1 | Index Scan `idx_orders_user` | 0.04 ms | 0.05 ms | 3 |

The first (cold-cache) executions are not part of these figures; earlier single runs saw 36.7 ms for the first login lookup and 15.7 ms planning for the first search.

Not measured: Q3-02/03/04, Q4-* and Q5-01 to Q5-05 write data or take row locks (`FOR UPDATE`), which a read-only session cannot do. They need the isolated copy from PT-00.

Observations:
- All measured queries run in under 3 ms on the current data, so any budget in this document is met today.
- The full catalog list (Q2-01) is the heaviest: 255 buffer hits, about 40 times the single-row lookups. About 200 of them come from the image lookup, which scans `product_images` once per product (100 times). The planner prefers Seq Scans at this size, so `idx_product_images_product` is unused.
- `upper(email)` is `text`, so Q1-03 needs a `::citext` cast to compare case-insensitively; without it the query returns no rows.
- The `product_availability` view joins `products` and `stock_levels` a second time in the same query, so the plan reads both tables twice.
- Q3-01 and Q1 use Seq Scans only because the tables are small. At scale they must switch to the index (the Q1 and Q3 pass criteria above check this).
- Take the median of at least 5 runs when repeating (PT-01); a single run is indicative only.

## Scaled benchmark and thresholds (100,000 users, 10,000 products, 200,000 orders)

Produced by `node tests/performance/monitor.mjs` after `node tests/performance/seed-scaled.mjs`, 2026-12-14, on two environments with the same dataset sizes (the data is random, so row counts and buffer hits differ slightly between seeds):

- **Local:** PostgreSQL 17.11 on Windows (your machine), one run.
- **CI:** GitHub Actions `ubuntu-latest`, PostgreSQL 17.12 service with default settings (128 MB `shared_buffers`), [run #1](https://github.com/adrianstanciu555/smartphone-shop/actions/runs/49318729783) (`performance-results` artifact). 0 failures, 0 warnings.

Each case is 1 warm-up plus 20 measured runs. The limits are enforced from `tests/performance/budgets.json` by the **Performance** workflow (`.github/workflows/perf.yml`), which fails on a breach. The p95 budgets are the proposed targets from the tables below and are **not signed off yet**. Headroom is the budget divided by the CI p95.

| Case | Local p50 / p95 | CI p50 / p95 | p95 budget | CI headroom | CI rows | CI buffer hits | Plan (CI) | Plan check |
|---|---|---|---|---|---|---|---|---|
| Q1-01 Login, existing email | 0.028 / 0.038 ms | 0.030 / 0.038 ms | 5 ms | ~130x | 1 | 4 | Index Scan `users` | no Seq Scan on `users` |
| Q1-02 Login, unknown email | 0.027 / 0.048 ms | 0.020 / 0.024 ms | 5 ms | ~210x | 0 | 3 | Index Scan `users` | no Seq Scan on `users` |
| Q1-03 Login, mixed-case email | 0.030 / 0.044 ms | 0.031 / 0.042 ms | 5 ms | ~120x | 1 | 4 | Index Scan `users` | no Seq Scan on `users` |
| Q2-01 Full catalog list | 48.8 / 60.3 ms | 48.7 / 52.0 ms | 500 ms | ~10x | 10,000 | 30,549 | Seq Scans on `products`, `brands`, `stock_levels`; Index Scan `product_images` | none |
| Q2-02 Category filter | 0.345 / 0.660 ms | 0.436 / 0.552 ms | 200 ms | ~360x | 1,667 | 235 | Bitmap Index Scan `products` | none |
| Q2-03 Search `ILIKE '%pro%'` | 2.0 / 3.2 ms | 1.95 / 2.03 ms | 200 ms | ~100x | 2,856 | 236 | Bitmap Index Scan `products` | none |
| Q2-04 Search, no match | 0.011 / 0.013 ms | 0.011 / 0.022 ms | 100 ms | ~4,500x | 0 | 7 | Bitmap Index Scan `products` | none |
| Q2-07 Search with `%` | 5.7 / 6.8 ms | 4.7 / 6.7 ms | 500 ms | ~74x | 0 | 232 | Seq Scan `products` | none |
| Q3-01 Stock check | 0.009 / 0.012 ms | 0.011 / 0.022 ms | 5 ms | ~230x | 1 | 3 | Index Scan `stock_levels` | no Seq Scan on `stock_levels` |
| Q3-05 Cart view | 0.054 / 0.084 ms | 0.042 / 0.052 ms | 50 ms | ~960x | 3 | 24 | Index Scan `carts`, Bitmap Index Scan `cart_items` | no Seq Scan on `carts`, `cart_items` |
| Q3-06 Cart count | 0.025 / 0.041 ms | 0.028 / 0.030 ms | 20 ms | ~670x | 1 | 9 | Index Scan `carts`, Bitmap Index Scan `cart_items` | no Seq Scan on `carts`, `cart_items` |
| Q5-06 Order history (heaviest user) | 0.143 / 0.241 ms | 0.177 / 0.297 ms | 50 ms | ~170x | 655 | 629 | Index Scan `orders` | no Seq Scan on `orders` |

CI and local agree closely, so the shared runner is not much slower than a dev machine on this workload. Treat the sub-0.1 ms figures as noise-dominated.

How the gate works:
- **Latency:** a case fails when its measured p95 is above the budget. `max_buffer_hits` can be added per case in `budgets.json`; no case uses it yet.
- **Plan shape:** the "no Seq Scan" checks run only when the dataset has at least 10,000 users (`scaled_min_users`), because the planner correctly prefers Seq Scans on tiny tables.
- **Drift:** with `--compare previous.json` (CI keeps the last `main` result in the Actions cache), a case warns when p95 grows by more than 20% and more than 1 ms. It does not fail the build.
- **Read this carefully:** the budgets have about 10x to 4,500x headroom on the CI numbers, so they catch large regressions (a dropped index, an N+1 query) but not small slowdowns. Tighten them once CI timings are known. Shared CI runners are noisy, so keep a wide margin.
- **Known risk:** Q2-01 is the heaviest case (about 30,500 buffer hits, `listProducts` has no pagination). It grows with the product count, so at 50,000 products (PT-00) it needs re-measuring against its 500 ms budget.
- **Not covered:** the write and concurrency cases (Q3-02 to Q5-05) have thresholds below but no automated check yet.

Every test below must therefore run on a **scaled dataset** (see PT-00) before its results are meaningful.

## Test data and environment

| ID | Step |
|---|---|
| PT-00 | Load a scaled dataset into a **separate copy** of `smartphone_shop`, never the shared DB: 1,000,000 users, 50,000 products (24+ brands, 6 categories), 50,000 `stock_levels`, 150,000 `product_images`, 500,000 carts / 1,500,000 `cart_items`, 2,000,000 orders with items, payments and status history. Run `ANALYZE` afterwards. |
| PT-01 | Warm the cache with one run, then record 5 measured runs per case. Report p50, p95, p99 and the plan (`EXPLAIN (ANALYZE, BUFFERS)`). |
| PT-02 | Use the same PostgreSQL version, `shared_buffers` and pool size (`pg` Pool in `frontend/lib/db.ts`) as production. |

## Q1 Login lookup (`users.ts`: `WHERE email = $1`)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q1-01 | Existing email, single query | 1 user, 1,000 sequential | p95 < 5 ms; plan uses the unique email index (Index Scan, not Seq Scan) |
| Q1-02 | Unknown email, lookup query only | same | p95 < 5 ms; no Seq Scan on `users` |
| Q1-03 | Mixed-case email (citext) | same | Same plan and latency as Q1-01 (the app already lowercases, so also test the query directly with mixed case) |
| Q1-04 | Login burst, existing users | 200 concurrent logins for 60 s | p95 < 300 ms end to end (includes argon2 verification, which is CPU-bound in the app, so also record DB time separately); error rate < 1%; no pool exhaustion (`connection timeout` errors = 0) |
| Q1-05 | Unknown-email pattern | 50 req/s of unknown emails for 5 min | Note: `loginOrRegister` **creates an account** for each unknown email (`INSERT ... ON CONFLICT (email) DO NOTHING`), so this grows `users` and is a write test. Run only on the scaled copy; DB CPU stable, p95 does not degrade as `users` and the index grow |
| Q1-06 | Same new email, concurrent | 50 concurrent first logins with one email | Exactly one user row; no unique-violation errors surface; the losers fall through to the password check |
| Q1-07 | `last_login_at` update | 200 concurrent logins for 60 s, mixed users | `UPDATE users ... WHERE id` uses the primary key; p95 < 10 ms; no lock waits |

## Q2 Catalog listing and search (`products.ts`: `listProducts`)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q2-01 | Unfiltered list (all active products) | 1 user | Record time and row count; flag if it returns the full table (no pagination). p95 < 500 ms at 50,000 products |
| Q2-02 | Category filter only | 100 concurrent for 60 s | Uses `idx_products_category`; p95 < 200 ms |
| Q2-03 | Name search `ILIKE '%term%'` | 100 concurrent, 20 distinct terms | Uses `idx_products_name_trgm` (Bitmap Index Scan); p95 < 200 ms |
| Q2-04 | Search with no match | 100 concurrent | p95 < 100 ms |
| Q2-05 | Category and search combined | 100 concurrent | p95 < 200 ms; plan stays on indexes |
| Q2-06 | `LATERAL` image subquery | `EXPLAIN` on a 100-row result | One index scan on `idx_product_images_product` per row; no Seq Scan on `product_images` |
| Q2-07 | Single-character or `%`/`_` search terms | 50 concurrent | Escaping works, results are correct, p95 < 500 ms |

## Q3 Add to cart: stock check and upsert (`cart.ts`)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q3-01 | Stock check by product | 1,000 sequential | p95 < 5 ms (primary key lookup on `stock_levels`) |
| Q3-02 | Add new item | 100 concurrent users, each its own cart, 60 s | p95 < 150 ms; error rate 0% |
| Q3-03 | Repeat add of the same item (`ON CONFLICT DO UPDATE`) | 50 concurrent on the same cart and product | No deadlocks; final quantity valid and never above available stock. `addToCart` locks the cart row (`FOR UPDATE`) before reading the item, so requests should serialize; check lock wait p95 < 500 ms |
| Q3-04 | Get-or-create active cart (`INSERT ... ON CONFLICT DO NOTHING`, then `SELECT ... FOR UPDATE`) | 100 concurrent first-time users, plus 20 concurrent requests for one user | Never two active carts per user (`uq_carts_active_user`); no unique-violation errors surface to the user |
| Q3-05 | Cart view (join `cart_items`, `products`, `brands`) | Carts with 1, 10, 50 items | p95 < 50 ms; scales roughly linearly |
| Q3-06 | Header cart count (`sum(quantity)`) | 500 req/s for 60 s | p95 < 20 ms, since it runs on every page |

## Q4 Checkout row locking (`orders.ts`: `FOR UPDATE OF s`)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q4-01 | Single checkout, 3 items | 1 user | Transaction p95 < 300 ms |
| Q4-02 | Oversell race | 50 users check out the same product with stock 10 at the same time | Exactly 10 succeed, 40 get `insufficient_stock`; `quantity_on_hand` = 0, never negative |
| Q4-03 | Hot product contention | 200 checkouts over 5 products with 1,000 stock each | No deadlocks; lock wait p95 < 1 s; check `pg_stat_activity` for long `Lock` waits |
| Q4-04 | Lock ordering | 100 concurrent checkouts with the same products added to carts in different order | 0 deadlock errors (the query uses `ORDER BY ci.product_id` before `FOR UPDATE OF s`, so locks are taken in a consistent order; a regression removing it must fail this test) |
| Q4-05 | Throughput ramp | 10 to 200 concurrent users in steps for 10 min | Find the knee where p95 > 1 s; record orders per second |
| Q4-06 | Pool saturation | Concurrent checkouts above the pool size | Requests queue instead of failing; no leaked connections after the run |

## Q5 Order finalization (`orders.ts`: stock decrement, status updates)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q5-01 | Full paid order | 100 sequential | Per-transaction p95 < 300 ms; rows written: `orders`, `order_items`, `payments`, 2 `order_status_history`, `stock_movements`, `stock_levels` update, cart `converted` |
| Q5-02 | Payment failed path | 100 concurrent with a declined card | Order `payment_failed`, **no** stock change, no `deduct` movement; p95 < 300 ms |
| Q5-03 | Idempotent retry | 50 concurrent requests with the same `idempotency_key` | Exactly one order created; the rest return the existing order; p95 < 100 ms for the replays |
| Q5-04 | Soak | 20 orders/s for 30 min | Latency flat (no drift above 20%); no bloat growth on `stock_levels` beyond autovacuum capacity; no connection leaks |
| Q5-05 | Consistency after load | Run after Q4-02, Q4-03, Q5-01 to Q5-04 | `paid` orders = `deduct` movements; every paid order has a `paid` history row; no negative `quantity_available`; sum of `deduct` movements = drop in `quantity_on_hand` |
| Q5-06 | Order history read (`WHERE user_id` ordered by date) | Users with 1, 100, 1,000 orders | Uses `idx_orders_user`; p95 < 50 ms |

## Consistency query for Q5-05

```sql
SELECT
  (SELECT count(*) FROM orders WHERE status = 'paid')                       AS paid_orders,
  (SELECT count(*) FROM stock_movements WHERE type = 'deduct')              AS deduct_movements,
  (SELECT count(*) FROM stock_levels WHERE quantity_available < 0)          AS negative_available,
  (SELECT count(*) FROM orders o
     WHERE o.status = 'paid'
       AND NOT EXISTS (SELECT 1 FROM order_status_history h
                       WHERE h.order_id = o.id AND h.to_status = 'paid'))   AS paid_without_history;
```

`deduct_movements` must equal `paid_orders` for orders created during the run; the last two counts must be 0.

## Suggested tooling

- **Automated monitor (read-only cases)**: `tests/performance/monitor.mjs` runs the same 12 read-only cases as `baseline.mjs` (shared in `cases.mjs`) and checks them against `budgets.json`: p95 latency, and (when the dataset has at least 10,000 users) that Q1, Q3 and Q5-06 use indexes instead of Seq Scans. It exits 1 on a breach and prints a warning when p95 grows more than 20% (and more than 1 ms) against `--compare previous.json`. `.github/workflows/perf.yml` runs it on PRs touching `database/**` or `frontend/lib/**`, on pushes to `main`, and nightly, against a scaled Postgres 17 service seeded by `seed-scaled.mjs`; the last `main` result is kept in the Actions cache for the drift check, and `monitor.json` is uploaded as an artifact. Write cases (Q3-02 to Q5-05) are not covered yet.
  - Local run: create an empty database whose name contains `perf` (owned by the app role), then `DATABASE_URL=postgres://.../smartphone_perf node tests/performance/seed-scaled.mjs` followed by `node tests/performance/monitor.mjs`. The seed **drops schema `public`** and refuses other database names.
  - Default scale is 100,000 users, 10,000 products and 200,000 orders (about 30 s); set `PERF_USERS`, `PERF_PRODUCTS` and `PERF_ORDERS` for the full PT-00 sizes. The seed does not create payments, status history or stock movements, which the read cases do not need.
  - Scaled results (100k users, 10k products) are in "Scaled benchmark and thresholds" above: all cases within budget locally and in CI; Q2-01 is the heaviest (CI p95 52.0 ms, 30,549 buffer hits), and Q2-07 uses a Seq Scan.
- **k6** or **Artillery** for HTTP load against the Next.js app (login, catalog, cart, checkout flows).
- **pgbench** with custom scripts for SQL-only runs of Q1 to Q5.
- **`pg_stat_statements`**, **`pg_stat_activity`** and `EXPLAIN (ANALYZE, BUFFERS)` for query-level evidence.

## Open points to confirm

- The latency thresholds above are proposed targets and need sign-off.
- Q2-01 assumes `listProducts` has no pagination, as the current code shows. If this is intended, the full-table list is the main scalability risk.
