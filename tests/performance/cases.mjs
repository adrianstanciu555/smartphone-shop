// Shared by baseline.mjs and monitor.mjs: read-only EXPLAIN ANALYZE cases and the runner.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../frontend/package.json"));
const { Client } = require("pg");

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envFile = join(here, "../../frontend/.env.local");
  const url = existsSync(envFile) && readFileSync(envFile, "utf8").match(/^DATABASE_URL=(.+)$/m)?.[1];
  if (!url) throw new Error("Set DATABASE_URL or define it in frontend/.env.local");
  return url;
}

export async function connect() {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  return client;
}

// {{name}} placeholders are replaced with literals picked from the data, so the plans
// are not polluted by `LIMIT 1` sub-selects (which are always Seq Scans).
export const cases = [
  ["Q1-01", "Login lookup, existing email", "SELECT id FROM users WHERE email = {{email}}"],
  ["Q1-02", "Login lookup, unknown email", "SELECT id FROM users WHERE email = 'no-such-user@example.com'"],
  ["Q1-03", "Login lookup, mixed-case email", "SELECT id FROM users WHERE email = {{email_upper}}::citext"],
  ["Q2-01", "Full catalog list", `SELECT p.id, p.name, s.quantity_on_hand, img.url FROM products p
    JOIN brands b ON b.id = p.brand_id JOIN product_availability pa ON pa.product_id = p.id
    LEFT JOIN stock_levels s ON s.product_id = p.id
    LEFT JOIN LATERAL (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position LIMIT 1) img ON true
    WHERE p.is_active ORDER BY p.category, p.name`],
  ["Q2-02", "Category filter", "SELECT p.id FROM products p WHERE p.is_active AND p.category = {{category}}"],
  ["Q2-03", "Name search ILIKE '%pro%'", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%pro%'"],
  ["Q2-04", "Search, no match", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%zzzzqx%'"],
  ["Q2-07", "Search with % wildcard", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%\\%%'"],
  ["Q3-01", "Stock check by product", "SELECT quantity_on_hand FROM stock_levels WHERE product_id = {{product_id}}"],
  ["Q3-05", "Cart view", `SELECT ci.product_id, ci.quantity, p.name, b.name FROM carts c
    JOIN cart_items ci ON ci.cart_id = c.id JOIN products p ON p.id = ci.product_id
    JOIN brands b ON b.id = p.brand_id LEFT JOIN stock_levels s ON s.product_id = p.id
    WHERE c.user_id = {{cart_user_id}} AND c.status = 'active'`],
  ["Q3-06", "Cart count", `SELECT coalesce(sum(ci.quantity), 0) FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
    WHERE c.user_id = {{cart_user_id}} AND c.status = 'active'`],
  ["Q5-06", "Order history by user", "SELECT * FROM orders WHERE user_id = {{order_user_id}} ORDER BY created_at DESC"],
];

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

function scanNodes(node, out = []) {
  if (/Scan/.test(node["Node Type"])) out.push({ type: node["Node Type"], table: node["Relation Name"] });
  (node.Plans ?? []).forEach((c) => scanNodes(c, out));
  return out;
}

async function sampleValues(client) {
  const one = async (sql) => (await client.query(sql)).rows[0] ?? {};
  const { email } = await one("SELECT email FROM users OFFSET (SELECT count(*) / 2 FROM users) LIMIT 1");
  const { category, product_id } = await one("SELECT category, id AS product_id FROM products OFFSET (SELECT count(*) / 2 FROM products) LIMIT 1");
  const { user_id: cart_user_id } = await one(
    "SELECT c.user_id FROM carts c WHERE c.status = 'active' AND EXISTS (SELECT 1 FROM cart_items i WHERE i.cart_id = c.id) LIMIT 1");
  const { user_id: order_user_id } = await one("SELECT user_id FROM orders GROUP BY user_id ORDER BY count(*) DESC LIMIT 1");
  // Empty tables yield NULL, which matches no rows instead of failing the cast.
  const lit = (v) => (v == null ? "NULL" : client.escapeLiteral(String(v)));
  return {
    email: lit(email),
    email_upper: lit(email?.toUpperCase()),
    category: `${lit(category)}::product_category`,
    product_id: `${lit(product_id)}::uuid`,
    cart_user_id: `${lit(cart_user_id)}::uuid`,
    order_user_id: `${lit(order_user_id)}::uuid`,
  };
}

/** 1 warm-up + `runs` measured EXPLAIN ANALYZE runs per case, inside a read-only transaction. */
export async function runCases(client, { runs = 20, log = () => {} } = {}) {
  await client.query("BEGIN READ ONLY");
  const samples = await sampleValues(client);
  const results = [];
  for (const [id, name, template] of cases) {
    const sql = template.replace(/\{\{(\w+)\}\}/g, (_, key) => samples[key]);
    const times = [];
    let last;
    for (let i = 0; i <= runs; i++) {
      const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
      last = rows[0]["QUERY PLAN"][0];
      if (i > 0) times.push(last["Execution Time"]);
    }
    times.sort((a, b) => a - b);
    const scans = scanNodes(last.Plan);
    const r = {
      id, name,
      p50_ms: +pct(times, 50).toFixed(3), p95_ms: +pct(times, 95).toFixed(3), max_ms: +times.at(-1).toFixed(3),
      rows: last.Plan["Actual Rows"],
      buffers_hit: last.Plan["Shared Hit Blocks"],
      scans: [...new Set(scans.map((s) => `${s.type}${s.table ? " " + s.table : ""}`))].join("; "),
      seq_scan_tables: [...new Set(scans.filter((s) => s.type === "Seq Scan").map((s) => s.table))],
    };
    results.push(r);
    log(r);
  }
  await client.query("ROLLBACK");
  const { rows } = await client.query(
    "SELECT (SELECT count(*) FROM users)::int users, (SELECT count(*) FROM products)::int products, (SELECT count(*) FROM orders)::int orders, version() version");
  return { date: new Date().toISOString(), runs, dataset: rows[0], results };
}
