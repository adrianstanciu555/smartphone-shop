# Database testing: complex queries

Queries 1, 4 and 5 below belong to the Checkout & Orders module. They are covered by runnable tests, together with the rest of that module (schema, constraints, concurrency, integrity audit), in [tests/e2e/examples/database](../tests/e2e/examples/database/README.md). Queries 2 and 3 (product listing, cart view) have no runnable tests yet.

## 1. Checkout stock lock

Source: `frontend/lib/orders.ts`

Locks the stock rows of the cart items (ordered by product to avoid deadlocks) and computes available stock.

```sql
SELECT ci.product_id, p.name, p.sku, p.price, p.tax_rate, ci.quantity,
       s.quantity_on_hand - s.quantity_reserved AS available
FROM cart_items ci
JOIN products p ON p.id = ci.product_id
JOIN stock_levels s ON s.product_id = ci.product_id
WHERE ci.cart_id = $1
ORDER BY ci.product_id
FOR UPDATE OF s
```

## 2. Product listing

Source: `SELECT_PRODUCT` in `frontend/lib/products.ts`. The WHERE clause is built dynamically; the full form with both filters is shown.

```sql
SELECT p.id, p.sku, p.name, b.name AS brand, p.category, p.price, p.rating,
       pa.availability, coalesce(s.quantity_available, 0) AS available,
       img.url AS image_url, img.alt_text AS image_alt
FROM products p
JOIN brands b ON b.id = p.brand_id
JOIN product_availability pa ON pa.product_id = p.id
LEFT JOIN stock_levels s ON s.product_id = p.id
LEFT JOIN LATERAL (
  SELECT url, alt_text FROM product_images WHERE product_id = p.id ORDER BY position LIMIT 1
) img ON true
WHERE p.is_active
  AND p.name ILIKE $1
  AND p.category = $2::product_category
ORDER BY p.category, p.name
```

## 3. Cart view

Source: `getCart` in `frontend/lib/cart.ts`

```sql
SELECT ci.product_id, p.name, b.name AS brand, ci.quantity, p.price,
       coalesce(s.quantity_available, 0) AS available
FROM carts c
JOIN cart_items ci ON ci.cart_id = c.id
JOIN products p ON p.id = ci.product_id
JOIN brands b ON b.id = p.brand_id
LEFT JOIN stock_levels s ON s.product_id = p.id
WHERE c.user_id = $1 AND c.status = 'active'
ORDER BY ci.added_at, p.name
```

## 4. Stock deduction after payment

Source: `placeOrder` in `frontend/lib/orders.ts`. Runs once per order line, in the same transaction as the lock in query 1.

```sql
UPDATE stock_levels SET quantity_on_hand = quantity_on_hand - $2 WHERE product_id = $1;

INSERT INTO stock_movements (product_id, type, quantity, reference)
VALUES ($1, 'deduct', $2, $3);  -- $2 is negative
```

## 5. Checkout idempotency lookup

Source: `placeOrder` in `frontend/lib/orders.ts`. Runs before the transaction so a repeated submit returns the existing order instead of charging twice.

```sql
SELECT id, status FROM orders WHERE user_id = $1 AND idempotency_key = $2
```

### Why these five

| # | Query | Risk if wrong |
|---|---|---|
| 1 | Checkout stock lock | Overselling, deadlocks |
| 2 | Product listing | Wrong or missing products, wrong availability |
| 3 | Cart view | Wrong items or totals, data leakage between users |
| 4 | Stock deduction | Stock not reduced or negative stock |
| 5 | Idempotency lookup | Duplicate orders and double charges |

---

# Test variations

Run against a test database (`POST /api/test/reset` restores the seed data). Placeholders: `$1` = cart id / user id / search term as noted.

## Validation status

Validated against the `smartphone_shop` database (read-only, 2026-12-14).

**Run and passing:**
- Q1, Q2 and Q3 execute and return rows (Q1 without `FOR UPDATE OF s`, see below).
- 1.2/1.3 (over-stock check), 1.5 (missing stock row check query): 0 rows in the seed data.
- 2.5 (no match), 2.6 (literal `%` / `_`), 2.7 (invalid enum raises an error), 2.11 (lateral join duplicates), 2.12 (products without image), 2.13 (injection string): behave as expected.
- 3.9 (multiple active carts per user): 0 rows.

**Not run (needs a writable test database or a second session):**
- `FOR UPDATE OF s` in Query 1: the validation tool is read-only, so the locking clause was not executed.
- 1.1, 1.4, 1.6: not run as written; only the Q1 query shape was checked against one real cart.
- 1.7, 1.8: lock ordering and concurrent checkout (need two sessions with open transactions).
- 1.5 setup, 2.10, 3.6: need a `stock_levels` row to be deleted first. The seed data has none missing.
- 2.8: needs `UPDATE products SET is_active = false`.
- 2.9: not run as a dedicated case. The seed data has 19 products with no available stock, but the listing query was not run for them.
- 2.1-2.4: only the combined `case` filter (2.4) was run; the other filter combinations were not.
- 2.11 and 2.12 negative cases: need products with several images and with no images. The seed data has none without images.
- 3.1-3.4, 3.7, 3.8: only one user's cart was run; empty cart, no active cart, unknown user, tie-breaking and cross-user checks were not.
- 3.5: needs a cart item with `quantity` above available stock. The seed data has none.
- 3.10: upsert is a write; not run.
- 2.11b, 3.9b: new cases from schema inspection (equal image positions, second active cart); both need writes and were not run.

Run the write and setup cases after `POST /api/test/reset`, then reset again.

## Issues found during validation

No query returned a wrong result or a syntax error. The issues were in the test document and the validation method.

| # | Issue | Resolution |
|---|---|---|
| 1 | `FOR UPDATE OF s` (Query 1) cannot run through the read-only validation tool. | Validated the query without the locking clause. The lock behaviour (1.7, 1.8) is marked as not run and needs two live sessions. |
| 2 | Queries used `$1`/`$2` placeholders, which cannot run directly. | Substituted real values taken from the database (an active cart, its user and product) and literal filter values. |
| 3 | Several variations need data that does not exist in the seed data (over-stocked carts, missing stock rows, products without images). The check queries return 0 rows, so they only prove the query runs, not that the scenario is handled. | Marked these cases as needing setup on a writable test database after `POST /api/test/reset`. |
| 4 | The first version of the "not run" note listed the 1.5 check query as unrun, although it had been run. | Reworded to separate the check query (run, 0 rows) from the setup that deletes a stock row (not run). |
| 5 | Case 2.7 (invalid category) raises an error instead of returning rows. | Expected: the error `invalid input value for enum product_category` confirms the `::product_category` cast rejects bad input. |

## Schema notes (from MCP schema inspection)

Inspected on `smartphone_shop` (`public` schema: 28 tables, 16 enums, 1 view).

Exact row counts at inspection time: 100 products, 100 `stock_levels`, 100 `product_images`, 130 users, 96 carts (86 active), 102 `cart_items`, 20 orders. 19 products have no available stock. Planner estimates such as `reltuples` were stale and should not be used.

| Table / object | Relevant facts |
|---|---|
| `products` | PK `id`, unique `sku`, FK `brand_id` to `brands`. Indexes on category, price, brand, trigram on `name`, GIN on `search_vector` and `specs`. |
| `stock_levels` | PK `product_id` (FK to products, `ON DELETE CASCADE`). `quantity_available` is a generated column: `quantity_on_hand - quantity_reserved`. `low_stock_threshold` defaults to 10. |
| `product_images` | FK to products (`ON DELETE CASCADE`). Index on `(product_id, position)`; `position` is not unique. |
| `carts` | FK `user_id` (cascade). Partial unique index `uq_carts_active_user` on `(user_id) WHERE status = 'active'`: one active cart per user. |
| `cart_items` | PK `(cart_id, product_id)` (the upsert conflict target). `product_id` FK has no cascade, so a product in a cart cannot be deleted. |
| `orders` | Unique `cart_id`, unique `order_number`, unique `(user_id, idempotency_key)` (checkout idempotency). |
| `product_availability` (view) | `out_of_stock` if available <= 0 (or no stock row), `low_stock` if available <= threshold, else `in_stock`. |
| Enums | `product_category`: smartphone, case, charger, cable, headphones, screen_protector. `cart_status`: active, converted, abandoned. |

## Query 1: Checkout stock lock

| # | Variation | How to set up | Expected result |
|---|---|---|---|
| 1.1 | Happy path | Cart with items whose quantity <= available | One row per item, `available >= quantity` |
| 1.2 | Insufficient stock | Cart item quantity > `quantity_on_hand - quantity_reserved` | Row returned, `quantity > available`; app returns `insufficient_stock` |
| 1.3 | Reserved stock | Set `quantity_reserved = quantity_on_hand` for a product in the cart (`quantity_available` is a generated column and cannot be updated directly) | `available = 0`, checkout blocked |
| 1.4 | Empty cart | `cart_id` of a cart with no items | 0 rows; app returns `cart_empty` |
| 1.5 | Product without stock row | Delete the `stock_levels` row of a cart product | Item missing from result (inner join); cart looks smaller than it is |
| 1.6 | Unknown cart id | Random UUID | 0 rows |
| 1.7 | Lock ordering | Two checkouts with overlapping products in different cart order | Rows always sorted by `product_id`; no deadlock |
| 1.8 | Concurrent checkout of last unit | Two sessions run the query in transactions for the last unit | Second session blocks until the first commits, then sees `available = 0` |

```sql
-- 1.2 / 1.3: items in any active cart that exceed available stock
SELECT ci.cart_id, ci.product_id, ci.quantity,
       s.quantity_on_hand - s.quantity_reserved AS available
FROM cart_items ci
JOIN stock_levels s ON s.product_id = ci.product_id
WHERE ci.quantity > s.quantity_on_hand - s.quantity_reserved;

-- 1.5: cart items with no stock row (dropped by the inner join)
SELECT ci.cart_id, ci.product_id
FROM cart_items ci
LEFT JOIN stock_levels s ON s.product_id = ci.product_id
WHERE s.product_id IS NULL;

-- 1.8: run in two psql sessions
BEGIN;
SELECT product_id FROM stock_levels WHERE product_id = '<product-id>' FOR UPDATE;
-- keep open, run the same statement in the second session: it must wait
ROLLBACK;
```

## Query 2: Product listing

| # | Variation | Parameters | Expected result |
|---|---|---|---|
| 2.1 | No filters | only `p.is_active` | All active products, sorted by category, then name |
| 2.2 | Name search | `$1 = '%case%'` | Only names containing "case", case-insensitive |
| 2.3 | Category filter | `$2 = 'smartphone'` | Only smartphones |
| 2.4 | Combined filters | `'%case%'` + `'case'` | Intersection of both filters |
| 2.5 | No match | `'%zzzz%'` | 0 rows |
| 2.6 | LIKE wildcard escaping | `'%\%%'` or `'%\_%'` | Matches only literal `%` / `_`, not everything |
| 2.7 | Invalid category | `'phone'::product_category` | Error: invalid input value for enum |
| 2.8 | Inactive product | `UPDATE products SET is_active = false WHERE ...` | Product no longer listed |
| 2.9 | Out of stock | product with `quantity_on_hand - quantity_reserved <= 0` (`quantity_available` is generated) | Listed, `availability` shows out of stock, `available = 0` |
| 2.10 | No stock row | delete the product's `stock_levels` row | Listed with `available = 0` (`coalesce`) |
| 2.11 | Multiple images | product with several `product_images` | Exactly one row, image with the lowest `position` |
| 2.11b | Images with equal `position` | two `product_images` rows for one product with the same `position` (no unique constraint prevents this) | Still exactly one row, but which image is returned is not deterministic; consider a tie-breaker such as `id` |
| 2.12 | No image | product without `product_images` rows | Listed with `image_url IS NULL` |
| 2.13 | SQL injection string | `$1 = ''' OR 1=1 --'` | Treated as literal text, 0 rows |

```sql
-- 2.2 + 2.4: combined filters
SELECT p.category, p.name, pa.availability, coalesce(s.quantity_available, 0) AS available
FROM products p
JOIN brands b ON b.id = p.brand_id
JOIN product_availability pa ON pa.product_id = p.id
LEFT JOIN stock_levels s ON s.product_id = p.id
WHERE p.is_active AND p.name ILIKE '%case%' AND p.category = 'case'::product_category
ORDER BY p.category, p.name;

-- 2.11: the lateral join must not duplicate products
SELECT p.id, count(*) AS rows_returned
FROM products p
LEFT JOIN LATERAL (
  SELECT url FROM product_images WHERE product_id = p.id ORDER BY position LIMIT 1
) img ON true
GROUP BY p.id
HAVING count(*) > 1;  -- expect 0 rows

-- 2.12: products without an image
SELECT p.id, p.name FROM products p
WHERE NOT EXISTS (SELECT 1 FROM product_images i WHERE i.product_id = p.id);
```

## Query 3: Cart view

| # | Variation | How to set up | Expected result |
|---|---|---|---|
| 3.1 | Happy path | User with an active cart and items | One row per item, ordered by `added_at`, then name |
| 3.2 | Empty cart | Active cart with no items | 0 rows |
| 3.3 | No active cart | User whose only cart has `status <> 'active'` | 0 rows |
| 3.4 | Unknown user | Random UUID | 0 rows |
| 3.5 | Quantity above stock | `quantity > quantity_available` | Row returned; app marks `isAvailable = false` |
| 3.6 | No stock row | Delete the product's `stock_levels` row | Row returned, `available = 0` (`LEFT JOIN` + `coalesce`) |
| 3.7 | Same `added_at` | Items inserted in one transaction | Tie broken by `p.name` |
| 3.8 | Other user's cart | `$1` = a different user | Only that user's items, no leakage |
| 3.9 | Multiple carts per user | One active, one converted/abandoned | Only the active cart's items |
| 3.9b | Second active cart | `INSERT` a second `active` cart for the same user | Rejected by partial unique index `uq_carts_active_user` (unique violation) |
| 3.10 | Upsert (`addToCart`) | Add the same product twice | One `cart_items` row, quantity updated, no duplicate key error |

```sql
-- 3.1: sanity check, items of every active cart
SELECT c.user_id, ci.product_id, ci.quantity,
       coalesce(s.quantity_available, 0) AS available
FROM carts c
JOIN cart_items ci ON ci.cart_id = c.id
LEFT JOIN stock_levels s ON s.product_id = ci.product_id
WHERE c.status = 'active';

-- 3.9: users with more than one active cart (always 0: enforced by unique index uq_carts_active_user)
SELECT user_id, count(*) FROM carts
WHERE status = 'active' GROUP BY user_id HAVING count(*) > 1;

-- 3.10: upsert must not create duplicates
INSERT INTO cart_items (cart_id, product_id, quantity) VALUES ($1, $2, 1)
ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity;
SELECT count(*) FROM cart_items WHERE cart_id = $1 AND product_id = $2;  -- expect 1
```
