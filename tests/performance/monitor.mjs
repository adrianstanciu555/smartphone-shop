// Performance gate: runs the read-only cases and checks them against budgets.json.
// Run: node tests/performance/monitor.mjs [--compare previous.json] [--out results/monitor.json]
// Exit code 1 when a budget (p95, buffer hits, plan shape) is breached; drift vs --compare only warns.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { connect, here, runCases } from "./cases.mjs";

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const hasArg = (name) => process.argv.includes(name);
const outPath = resolve(hasArg("--out") ? arg("--out") : join(here, "results/monitor.json"));
const comparePath = hasArg("--compare") ? resolve(arg("--compare")) : null;
const budgets = JSON.parse(readFileSync(join(here, "budgets.json"), "utf8"));

const client = await connect();
const report = await runCases(client, { runs: 20 });
await client.end();

const scaled = report.dataset.users >= budgets.scaled_min_users;
const previous = comparePath && existsSync(comparePath) ? JSON.parse(readFileSync(comparePath, "utf8")) : null;
const failures = [];
const warnings = [];

for (const r of report.results) {
  const budget = budgets.cases[r.id];
  if (!budget) continue;
  if (r.p95_ms > budget.p95_ms) failures.push(`${r.id} p95 ${r.p95_ms} ms exceeds budget ${budget.p95_ms} ms`);
  if (budget.max_buffer_hits != null && r.buffers_hit > budget.max_buffer_hits) {
    failures.push(`${r.id} buffer hits ${r.buffers_hit} exceed budget ${budget.max_buffer_hits}`);
  }
  if (scaled) {
    const seq = (budget.no_seq_scan ?? []).filter((t) => r.seq_scan_tables.includes(t));
    if (seq.length) failures.push(`${r.id} uses Seq Scan on ${seq.join(", ")} (expected an index)`);
  }
  const prev = previous?.results.find((p) => p.id === r.id);
  const { max_increase_ratio, min_increase_ms } = budgets.drift;
  if (prev && r.p95_ms > prev.p95_ms * max_increase_ratio && r.p95_ms - prev.p95_ms > min_increase_ms) {
    warnings.push(`${r.id} p95 drifted ${prev.p95_ms} -> ${r.p95_ms} ms`);
  }
}

console.log(`Dataset: ${report.dataset.users} users, ${report.dataset.products} products, ${report.dataset.orders} orders (${scaled ? "scaled: plan checks on" : "small: plan checks off"})`);
console.log("case\tp50\tp95\tbudget\thits\tplan");
for (const r of report.results) {
  console.log(`${r.id}\t${r.p50_ms}\t${r.p95_ms}\t${budgets.cases[r.id]?.p95_ms ?? "-"}\t${r.buffers_hit}\t${r.scans}`);
}
if (!previous && comparePath) console.log(`No previous results at ${comparePath}; drift check skipped.`);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ ...report, scaled, failures, warnings }, null, 2));

for (const w of warnings) console.log(`::warning title=Performance drift::${w}`);
for (const f of failures) console.log(`::error title=Performance budget::${f}`);
process.exit(failures.length ? 1 : 0);
