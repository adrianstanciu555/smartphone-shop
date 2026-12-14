// Read-only baseline: 1 warm-up + 20 measured EXPLAIN ANALYZE runs per case.
// Run: node tests/performance/baseline.mjs   (DATABASE_URL, or frontend/.env.local)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, here, runCases } from "./cases.mjs";

const client = await connect();
const report = await runCases(client, {
  runs: 20,
  log: (r) => console.log(`${r.id}\tp50 ${r.p50_ms}\tp95 ${r.p95_ms}\trows ${r.rows}\thits ${r.buffers_hit}\t${r.scans}`),
});
await client.end();

mkdirSync(join(here, "results"), { recursive: true });
writeFileSync(join(here, "results/baseline.json"), JSON.stringify(report, null, 2));
