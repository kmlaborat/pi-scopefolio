/**
 * Local usage log for ScopeFolio (development / field-feedback phase).
 *
 * One JSON line per `scopefolio_read` call, appended to
 * `~/.pi/agent/scopefolio-usage.jsonl` (override with
 * `SCOPEFOLIO_LOG_FILE`; disable with `SCOPEFOLIO_LOG=off`).
 *
 * The log NEVER leaves the machine: no network calls, and it records
 * only call metadata (mode, requested line/span, returned range,
 * parameters, outcome) — never file content, prompts, or session
 * transcripts. Logging failures are swallowed: a read must never
 * fail because the log could not be written.
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

export const USAGE_LOG_VERSION = "0.2.0";

export interface UsageRecord {
  ok: boolean;
  mode: "line" | "span";
  /** File path exactly as supplied by the caller (not resolved). */
  file: string;
  /** Working-directory basename, for project grouping. */
  project?: string;
  line?: number;
  span?: [number, number];
  partition_lines: number;
  offset_ratio: number;
  start_line?: number;
  end_line?: number;
  lines_returned?: number;
  error?: string;
  duration_ms: number;
  ts?: string;
  version?: string;
  session_id?: string;
  provider?: string;
  model?: string;
}

/** Path of the usage log, or null when logging is disabled. */
export function usageLogPath(): string | null {
  const flag = process.env.SCOPEFOLIO_LOG;
  if (flag === "off" || flag === "0") return null;
  const override = process.env.SCOPEFOLIO_LOG_FILE;
  if (override) return override;
  return join(homedir(), ".pi", "agent", "scopefolio-usage.jsonl");
}

/** Append one usage record. Never throws. */
export function appendUsageLog(record: UsageRecord): void {
  try {
    const path = usageLogPath();
    if (!path) return;
    const entry: UsageRecord = {
      ...record,
      project: record.project ?? basename(process.cwd()),
      ts: record.ts ?? new Date().toISOString(),
      version: record.version ?? USAGE_LOG_VERSION,
      session_id: record.session_id ?? process.env.PI_SESSION_ID,
      provider: record.provider ?? process.env.PI_PROVIDER,
      model: record.model ?? process.env.PI_MODEL,
    };
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify(entry) + "\n", "utf8");
  } catch {
    // Best-effort only: never let logging break a read.
  }
}
