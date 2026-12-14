# Performance test cases: 5 critical queries

Source SQL: `frontend/lib` (`users.ts`, `products.ts`, `cart.ts`, `orders.ts`). Schema: `docs/database_structure_report.md`.

## Baseline (live DB, 2026-12-14)

Current data is tiny (130 users, 100 products, 20 orders), so Postgres chooses sequential scans and the numbers below are not capacity figures.

| Query | Plan | Execution time |
|---|---|---|
| Q2 catalog search (`ILIKE '%pro%'`) | Seq Scan on `products`; 14 buffer hits | 0.2 ms |
| Q1 login lookup (unknown email) | Seq Scan on `users` (130 rows removed) | 36.7 ms on first run (cold cache), 5 buffer hits |

### Measured baseline (read-only `EXPLAIN (ANALYZE, BUFFERS)`, warm, single run each)

| Case | Query | Rows | Plan | Execution | Planning | Buffer hits |
|---|---|---|---|---|---|---|
| Q1-01 | Login lookup, existing email | 1 | Seq Scan `users` | 0.23 ms | 0.11 ms | 5 |
| Q1-02 | Login lookup, unknown email | 0 | Seq Scan `users` | 0.2 ms warm; 36.7 ms on first (cold) run | 0.14 ms | 5 |
| Q2-01 | Full catalog list (no filter) | 100 | Hash joins, Seq Scan `products`, `product_images` scanned once per row | 2.31 ms | 0.84 ms | 259 |
| Q2-03 | Search `ILIKE '%pro%'` | 0 | Seq Scan `products` | 0.20 ms | 15.7 ms (cold) | 14 |
| Q2-05 | Category and `ILIKE '%a%'` | 15 | Seq Scan `products` | 0.27 ms | 0.44 ms | 5 |
| Q3-01 | Stock lookup by product | 1 | Seq Scan `stock_levels` | 0.05 ms | 0.17 ms | 3 |
| Q3-05 | Cart view (2 items) | 2 | Seq Scan `carts`/`cart_items`, then PK index scans | 0.15 ms | 0.92 ms | 14 |
| Q3-06 | Cart count | 1 | Seq Scan `carts`/`cart_items` | 0.10 ms | 0.29 ms | 2 |
| Q5-06 | Order history by user | 1 | Index Scan `idx_orders_user` | 0.09 ms | 0.22 ms | 3 |

Not measured: Q3-02/03/04, Q4-* and Q5-01 to Q5-05 write data or take row locks (`FOR UPDATE`), which a read-only session cannot do. They need the isolated copy from PT-00.

Observations:
- All measured queries run in under 3 ms on the current data, so any budget in this document is met today.
- The full catalog list (Q2-01) is the heaviest: 259 buffer hits, about 10x the others. 200 of them come from the image lookup, which scans `product_images` once per product (100 times). The planner prefers Seq Scans at this size, so `idx_product_images_product` is unused.
- The `product_availability` view joins `products` and `stock_levels` a second time in the same query, so the plan reads both tables twice.
- Q3-01 and Q1 use Seq Scans only because the tables are small. At scale they must switch to the index (the Q1 and Q3 pass criteria above check this).
- Single runs are indicative only. Take the median of 5 runs when repeating (PT-01).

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
| Q1-02 | Unknown email (worst case) | same | p95 < 5 ms; no Seq Scan on `users` |
| Q1-03 | Mixed-case email (citext) | same | Same plan and latency as Q1-01 |
| Q1-04 | Login burst | 200 concurrent logins for 60 s | p95 < 300 ms end to end; error rate < 1%; no pool exhaustion (`connection timeout` errors = 0) |
| Q1-05 | Credential-stuffing pattern | 50 req/s of unknown emails for 5 min | DB CPU stable; p95 does not degrade over time |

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
| Q3-03 | Repeat add of the same item (`ON CONFLICT DO UPDATE`) | 50 concurrent on the same cart and product | No deadlocks; final quantity valid and never above available stock |
| Q3-04 | Get-or-create active cart | 100 concurrent first-time users | Never two active carts per user (`uq_carts_active_user`); no unique-violation errors surface to the user |
| Q3-05 | Cart view (join `cart_items`, `products`, `brands`) | Carts with 1, 10, 50 items | p95 < 50 ms; scales roughly linearly |
| Q3-06 | Header cart count (`sum(quantity)`) | 500 req/s for 60 s | p95 < 20 ms, since it runs on every page |

## Q4 Checkout row locking (`orders.ts`: `FOR UPDATE OF s`)

| ID | Scenario | Load | Pass criteria |
|---|---|---|---|
| Q4-01 | Single checkout, 3 items | 1 user | Transaction p95 < 300 ms |
| Q4-02 | Oversell race | 50 users check out the same product with stock 10 at the same time | Exactly 10 succeed, 40 get `insufficient_stock`; `quantity_on_hand` = 0, never negative |
| Q4-03 | Hot product contention | 200 checkouts over 5 products with 1,000 stock each | No deadlocks; lock wait p95 < 1 s; check `pg_stat_activity` for long `Lock` waits |
| Q4-04 | Lock ordering | 100 concurrent checkouts with the same products in different order | 0 deadlock errors (locks must be taken in a consistent order) |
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

- **Automated monitor (`npm run perf:monitor` in `frontend`)**: `frontend/scripts/perf-monitor.ts` times the five queries and compares p95 with `tests/performance/budgets.json`. Write queries run in a rolled-back transaction. It runs daily and on query changes through `.github/workflows/db-performance.yml`. `PERF_SEED=true` creates a sample cart, and only works on a local database. On a 100-product dataset it only detects gross regressions; run it on the scaled dataset (PT-00) for capacity results.
- **k6** or **Artillery** for HTTP load against the Next.js app (login, catalog, cart, checkout flows).
- **pgbench** with custom scripts for SQL-only runs of Q1 to Q5.
- **`pg_stat_statements`**, **`pg_stat_activity`** and `EXPLAIN (ANALYZE, BUFFERS)` for query-level evidence.

## Open points to confirm

- The latency thresholds above are proposed targets and need sign-off.
- Q2-01 assumes `listProducts` has no pagination, as the current code shows. If this is intended, the full-table list is the main scalability risk.
