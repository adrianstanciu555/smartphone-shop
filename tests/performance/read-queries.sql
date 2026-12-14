-- Read-only performance cases (Q1, Q2, Q3, Q5-06). See docs/database-performance-test-cases.md.
-- Run: psql -d smartphone_shop -f tests/performance/read-queries.sql
-- Run each case 6 times (1 warm-up + 5 measured) and compare Execution Time with the budgets in the doc.

\echo Q1-01 login lookup, existing email
EXPLAIN (ANALYZE, BUFFERS)
SELECT id FROM users WHERE email = (SELECT email FROM users LIMIT 1);

\echo Q1-02 login lookup, unknown email
EXPLAIN (ANALYZE, BUFFERS)
SELECT id FROM users WHERE email = 'no-such-user@example.com';

\echo Q1-03 login lookup, mixed-case email
EXPLAIN (ANALYZE, BUFFERS)
SELECT id FROM users WHERE email = upper((SELECT email FROM users LIMIT 1))::citext;

\echo Q2-01 full catalog list
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.id, p.name, pa.product_id, s.quantity_on_hand, img.url
FROM products p
JOIN brands b ON b.id = p.brand_id
JOIN product_availability pa ON pa.product_id = p.id
LEFT JOIN stock_levels s ON s.product_id = p.id
LEFT JOIN LATERAL (
  SELECT url FROM product_images WHERE product_id = p.id ORDER BY position LIMIT 1
) img ON true
WHERE p.is_active
ORDER BY p.category, p.name;

\echo Q2-03 name search
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%pro%';

\echo Q2-04 search with no match
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%zzzzqx%';

\echo Q2-07 wildcard characters in search
EXPLAIN (ANALYZE, BUFFERS)
SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%\%%';

\echo Q3-01 stock check by product
EXPLAIN (ANALYZE, BUFFERS)
SELECT quantity_on_hand FROM stock_levels WHERE product_id = (SELECT id FROM products LIMIT 1);

\echo Q3-05 cart view
EXPLAIN (ANALYZE, BUFFERS)
SELECT ci.product_id, ci.quantity, p.name, b.name
FROM carts c
JOIN cart_items ci ON ci.cart_id = c.id
JOIN products p ON p.id = ci.product_id
JOIN brands b ON b.id = p.brand_id
LEFT JOIN stock_levels s ON s.product_id = p.id
WHERE c.user_id = (SELECT user_id FROM carts WHERE status = 'active' LIMIT 1) AND c.status = 'active';

\echo Q3-06 cart count
EXPLAIN (ANALYZE, BUFFERS)
SELECT coalesce(sum(ci.quantity), 0)
FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
WHERE c.user_id = (SELECT user_id FROM carts WHERE status = 'active' LIMIT 1) AND c.status = 'active';

\echo Q5-06 order history
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM orders
WHERE user_id = (SELECT user_id FROM orders LIMIT 1)
ORDER BY created_at DESC;
