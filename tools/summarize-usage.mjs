#!/usr/bin/env node
// Summarize the local ScopeFolio usage log (default ~/.pi/agent/scopefolio-usage.jsonl).
// Usage: node tools/summarize-usage.mjs [logfile]
// Only call metadata is logged (see extensions/scopefolio/log.ts); no content.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const path = process.argv[2] ?? process.env.SCOPEFOLIO_LOG_FILE ?? join(homedir(), ".pi", "agent", "scopefolio-usage.jsonl");
let records = [];
try {
  records = readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
} catch {
  console.log(`No usage log at ${path} (nothing recorded yet).`);
  process.exit(0);
}
const ok = records.filter((r) => r.ok);
const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : "—");
const countBy = (key) => {
  const m = new Map();
  for (const r of ok) m.set(String(r[key] ?? "∅"), (m.get(String(r[key] ?? "∅")) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
const lines = ok.map((r) => r.lines_returned ?? 0).sort((a, b) => a - b);
const avg = lines.length ? (lines.reduce((a, b) => a + b, 0) / lines.length).toFixed(1) : "—";
const median = lines.length ? lines[Math.floor(lines.length / 2)] : "—";

console.log(`ScopeFolio usage — ${path}`);
console.log(`calls: ${records.length}  ok: ${ok.length} (${pct(ok.length, records.length)})  errors: ${records.length - ok.length}`);
console.log(`mode: ${countBy("mode").map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`offset_ratio: ${countBy("offset_ratio").map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`partition_lines: ${countBy("partition_lines").map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`project: ${countBy("project").map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`model: ${countBy("model").map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`lines_returned: avg ${avg}  median ${median}  max ${lines.at(-1) ?? "—"}`);
const errBy = new Map();
for (const r of records.filter((r) => !r.ok)) errBy.set(r.error ?? "?", (errBy.get(r.error ?? "?") ?? 0) + 1);
if (errBy.size) console.log(`errors: ${[...errBy.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join("  ")}`);
// Re-reads: same file + returned range requested more than once.
const seen = new Map();
for (const r of ok) {
  const k = `${r.file}:${r.start_line}-${r.end_line}`;
  seen.set(k, (seen.get(k) ?? 0) + 1);
}
const rereads = [...seen.values()].filter((v) => v > 1).reduce((a, b) => a + b, 0);
console.log(`re-reads (same range requested >1x): ${rereads} calls`);
