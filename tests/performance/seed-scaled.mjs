// Builds a scaled copy of the shop database for performance runs (PT-00, reduced by default).
// Run: DATABASE_URL=postgres://.../smartphone_perf node tests/performance/seed-scaled.mjs
// DESTRUCTIVE: drops and recreates schema "public". Refused unless the database name contains "perf" or CI=true.
// Size via PERF_USERS (default 100000), PERF_PRODUCTS (10000), PERF_ORDERS (200000); full PT-00 is 1000000 / 50000 / 2000000.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, here } from "./cases.mjs";

const num = (name, fallback) => {
  const v = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(v) || v < 10) throw new Error(`${name} must be an integer >= 10`);
  return v;
};
const users = num("PERF_USERS", 100000);
const products = num("PERF_PRODUCTS", 10000);
const orders = num("PERF_ORDERS", 200000);

const client = await connect();
const { rows: [{ db }] } = await client.query("SELECT current_database() AS db");
if (!/perf/i.test(db) && process.env.CI !== "true") {
  throw new Error(`Refusing to reset "${db}": database name must contain "perf" (or set CI=true)`);
}

const t0 = Date.now();
const step = async (label, sql, params) => {
  const s = Date.now();
  await client.query(sql, params);
  console.log(`${label} (${((Date.now() - s) / 1000).toFixed(1)}s)`);
};

await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
await client.query(readFileSync(join(here, "../../database/migrations/schema.sql"), "utf8"));

await step("brands", `INSERT INTO brands (name, slug) SELECT 'Brand ' || i, 'brand-' || i FROM generate_series(1, 24) i`);
await step("users", `
  INSERT INTO users (email, password_hash, name, status)
  SELECT 'user' || i || '@perf.test', 'x', 'User ' || i, 'active' FROM generate_series(1, $1::int) i`, [users]);
await step("products", `
  INSERT INTO products (sku, name, brand_id, category, price, tax_rate, rating)
  SELECT 'SKU-' || i,
         (ARRAY['Phone Pro','Phone Lite','Case Slim','Charger Fast','Cable Braided','Headphones Pro','Screen Guard'])[1 + i % 7] || ' ' || i,
         1 + i % 24,
         (ARRAY['smartphone','case','charger','cable','headphones','screen_protector'])[1 + i % 6]::product_category,
         round((5 + random() * 995)::numeric, 2), 5.00, round((random() * 5)::numeric, 1)
  FROM generate_series(1, $1::int) i`, [products]);
await step("stock_levels", `INSERT INTO stock_levels (product_id, quantity_on_hand) SELECT id, 50 FROM products`);
await step("product_images", `
  INSERT INTO product_images (product_id, url, alt_text, position)
  SELECT p.id, '/products/img-' || pos || '.png', 'image', pos FROM products p, generate_series(0, 2) pos`);

await client.query("CREATE TEMP TABLE np AS SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM products");
await client.query("CREATE TEMP TABLE nu AS SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM users");
await step("carts", `INSERT INTO carts (user_id, status) SELECT id, 'active' FROM nu WHERE n % 2 = 0`);
await step("cart_items", `
  INSERT INTO cart_items (cart_id, product_id, quantity)
  SELECT c.id, np.id, 1 + k
  FROM (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM carts) c
  CROSS JOIN generate_series(0, 2) k
  JOIN np ON np.n = (c.n + k * ($1::int / 3)) % $1::int`, [products]);
// Skewed user choice so a few users have long order histories (Q5-06).
await step("orders", `
  WITH picks AS MATERIALIZED (
    SELECT floor($2::int * power(random(), 2))::int AS un, random() AS r FROM generate_series(1, $1::int)
  )
  INSERT INTO orders (user_id, idempotency_key, status, delivery_method, shipping_address, subtotal, total, paid_at, created_at)
  SELECT nu.id, gen_random_uuid(), 'paid', 'standard', '{}'::jsonb, 100, 100, now(), now() - picks.r * interval '365 days'
  FROM picks JOIN nu ON nu.n = picks.un`, [orders, users]);
await step("order_items", `
  INSERT INTO order_items (order_id, product_id, product_name, sku, unit_price, tax_rate, quantity, line_total)
  SELECT o.id, p.id, p.name, p.sku, p.price, p.tax_rate, 1, p.price
  FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM orders) o
  CROSS JOIN generate_series(0, 1) k
  JOIN (SELECT id, name, sku, price, tax_rate, row_number() OVER (ORDER BY id) - 1 AS n FROM products) p
    ON p.n = (o.n * 7 + k) % $1::int`, [products]);
await step("analyze", "ANALYZE");
await client.end();
console.log(`Seeded ${users} users, ${products} products, ${orders} orders in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
