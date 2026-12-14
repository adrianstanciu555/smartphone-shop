// Read-only baseline: 1 warm-up + 20 measured EXPLAIN ANALYZE runs per case.
// Run: node tests/performance/baseline.mjs   (reads DATABASE_URL from frontend/.env.local)
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../frontend/package.json"));
const { Client } = require("pg");

const env = readFileSync(join(here, "../../frontend/.env.local"), "utf8");
const url = process.env.DATABASE_URL ?? env.match(/^DATABASE_URL=(.+)$/m)?.[1];
const RUNS = 20;

const cases = [
  ["Q1-01", "Login lookup, existing email", "SELECT id FROM users WHERE email = (SELECT email FROM users LIMIT 1)"],
  ["Q1-02", "Login lookup, unknown email", "SELECT id FROM users WHERE email = 'no-such-user@example.com'"],
  ["Q1-03", "Login lookup, mixed-case email", "SELECT id FROM users WHERE email = upper((SELECT email FROM users LIMIT 1))::citext"],
  ["Q2-01", "Full catalog list", `SELECT p.id, p.name, s.quantity_on_hand, img.url FROM products p
    JOIN brands b ON b.id = p.brand_id JOIN product_availability pa ON pa.product_id = p.id
    LEFT JOIN stock_levels s ON s.product_id = p.id
    LEFT JOIN LATERAL (SELECT url FROM product_images WHERE product_id = p.id ORDER BY position LIMIT 1) img ON true
    WHERE p.is_active ORDER BY p.category, p.name`],
  ["Q2-02", "Category filter", "SELECT p.id FROM products p WHERE p.is_active AND p.category = (SELECT category FROM products LIMIT 1)"],
  ["Q2-03", "Name search ILIKE '%pro%'", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%pro%'"],
  ["Q2-04", "Search, no match", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%zzzzqx%'"],
  ["Q2-07", "Search with % wildcard", "SELECT p.id FROM products p WHERE p.is_active AND p.name ILIKE '%\\%%'"],
  ["Q3-01", "Stock check by product", "SELECT quantity_on_hand FROM stock_levels WHERE product_id = (SELECT id FROM products LIMIT 1)"],
  ["Q3-05", "Cart view", `SELECT ci.product_id, ci.quantity, p.name, b.name FROM carts c
    JOIN cart_items ci ON ci.cart_id = c.id JOIN products p ON p.id = ci.product_id
    JOIN brands b ON b.id = p.brand_id LEFT JOIN stock_levels s ON s.product_id = p.id
    WHERE c.user_id = (SELECT user_id FROM carts WHERE status = 'active' LIMIT 1) AND c.status = 'active'`],
  ["Q3-06", "Cart count", `SELECT coalesce(sum(ci.quantity), 0) FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
    WHERE c.user_id = (SELECT user_id FROM carts WHERE status = 'active' LIMIT 1) AND c.status = 'active'`],
  ["Q5-06", "Order history by user", "SELECT * FROM orders WHERE user_id = (SELECT user_id FROM orders LIMIT 1) ORDER BY created_at DESC"],
];

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const scanTypes = (node, out = new Set()) => {
  if (/Scan/.test(node["Node Type"])) out.add(`${node["Node Type"]}${node["Relation Name"] ? " " + node["Relation Name"] : ""}`);
  (node.Plans ?? []).forEach((c) => scanTypes(c, out));
  return out;
};

const client = new Client({ connectionString: url });
await client.connect();
await client.query("BEGIN READ ONLY");
const results = [];
for (const [id, name, sql] of cases) {
  const times = [];
  let last;
  for (let i = 0; i <= RUNS; i++) {
    const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
    last = rows[0]["QUERY PLAN"][0];
    if (i > 0) times.push(last["Execution Time"]);
  }
  times.sort((a, b) => a - b);
  const r = {
    id, name,
    p50_ms: +pct(times, 50).toFixed(3), p95_ms: +pct(times, 95).toFixed(3), max_ms: +times.at(-1).toFixed(3),
    rows: last.Plan["Actual Rows"],
    buffers_hit: last.Plan["Shared Hit Blocks"],
    scans: [...scanTypes(last.Plan)].join("; "),
  };
  results.push(r);
  console.log(`${id}\tp50 ${r.p50_ms}\tp95 ${r.p95_ms}\trows ${r.rows}\thits ${r.buffers_hit}\t${r.scans}`);
}
await client.query("ROLLBACK");
const { rows: counts } = await client.query(
  "SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM products) products, (SELECT count(*) FROM orders) orders, version() version");
await client.end();

mkdirSync(join(here, "results"), { recursive: true });
writeFileSync(join(here, "results/baseline.json"),
  JSON.stringify({ date: new Date().toISOString(), runs: RUNS, dataset: counts[0], results }, null, 2));
