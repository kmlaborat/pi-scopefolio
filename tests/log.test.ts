import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendUsageLog, usageLogPath } from "../extensions/scopefolio/log.ts";

function withLogEnv(fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "scopefolio-log-"));
  const saved = {
    file: process.env.SCOPEFOLIO_LOG_FILE,
    flag: process.env.SCOPEFOLIO_LOG,
    session: process.env.PI_SESSION_ID,
    model: process.env.PI_MODEL,
    provider: process.env.PI_PROVIDER,
  };
  process.env.SCOPEFOLIO_LOG_FILE = join(dir, "usage.jsonl");
  delete process.env.SCOPEFOLIO_LOG;
  process.env.PI_SESSION_ID = "sess-1";
  process.env.PI_MODEL = "test-model";
  process.env.PI_PROVIDER = "test-provider";
  try {
    fn(dir);
  } finally {
    for (const [k, v] of Object.entries({ SCOPEFOLIO_LOG_FILE: saved.file, SCOPEFOLIO_LOG: saved.flag, PI_SESSION_ID: saved.session, PI_MODEL: saved.model, PI_PROVIDER: saved.provider })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("appendUsageLog writes one JSON line per call with context", () => {
  withLogEnv((dir) => {
    appendUsageLog({ ok: true, mode: "span", file: "src/a.ts", span: [10, 20], partition_lines: 400, offset_ratio: 0.05, start_line: 1, end_line: 60, lines_returned: 60, duration_ms: 3 });
    appendUsageLog({ ok: false, mode: "line", file: "src/b.ts", line: 999, partition_lines: 400, offset_ratio: 0, error: "INVALID_LINE", duration_ms: 1 });
    const lines = readFileSync(join(dir, "usage.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, 2);
    const first = JSON.parse(lines[0]);
    assert.equal(first.mode, "span");
    assert.equal(first.ok, true);
    assert.equal(first.lines_returned, 60);
    assert.equal(first.model, "test-model");
    assert.equal(first.session_id, "sess-1");
    assert.equal(typeof first.ts, "string");
    assert.equal(first.version, "0.2.0");
    const second = JSON.parse(lines[1]);
    assert.equal(second.error, "INVALID_LINE");
  });
});

test("SCOPEFOLIO_LOG=off disables writing", () => {
  withLogEnv((dir) => {
    process.env.SCOPEFOLIO_LOG = "off";
    assert.equal(usageLogPath(), null);
    appendUsageLog({ ok: true, mode: "line", file: "a.ts", line: 1, partition_lines: 400, offset_ratio: 0, duration_ms: 1 });
    assert.equal(existsSync(join(dir, "usage.jsonl")), false);
  });
});

test("default path lives under ~/.pi/agent", () => {
  const saved = process.env.SCOPEFOLIO_LOG_FILE;
  delete process.env.SCOPEFOLIO_LOG_FILE;
  try {
    const p = usageLogPath();
    assert.ok(p && p.endsWith(join(".pi", "agent", "scopefolio-usage.jsonl")));
  } finally {
    if (saved !== undefined) process.env.SCOPEFOLIO_LOG_FILE = saved;
  }
});
