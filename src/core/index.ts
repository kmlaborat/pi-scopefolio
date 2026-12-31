/**
 * ScopeFolio core (pi-independent, TypeScript-only port of the Rust
 * reference implementation, ScopeFolio v0.2.0).
 *
 * Given the current file and a target line, this returns the appropriate
 * local scope: the even-split partition leaf containing that line,
 * expanded by `floor(offset_ratio * partition_lines)` on each side and
 * clamped to the file bounds. The agent specifies WHERE (a line);
 * ScopeFolio determines HOW MUCH.
 *
 * The geometry is pure integer arithmetic on `(n, t)` only:
 *   k = max(1, round_half_up(n / t))        (ties round up)
 *   b(i) = floor(n * i / k)                (boundary prefixes)
 *   leaf j = [b(j) + 1, b(j + 1)]
 * The leaf containing `line` is resolved with the closed-form oracle
 * `j = ceil(line * k / n) - 1` (SPEC §9), which the Rust reference
 * proves equivalent to walking the canonical binary tree for every
 * line of every file. BigInt is used for all products so the formulas
 * cannot lose precision for any safe-integer `n` / `t`.
 *
 * Stateless and deterministic: every invocation re-derives everything
 * from the current file contents. No cache, index, hash, or session
 * state. Content is returned byte-for-byte (as decoded text): line
 * endings, whitespace, and encoding are never normalized.
 */

import { readFile } from "node:fs/promises";

export const DEFAULT_PARTITION_LINES = 400;
export const DEFAULT_OFFSET_RATIO = 0;

export class ScopeFolioError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "ScopeFolioError";
    this.code = code;
  }
}

export interface ReadResult {
  /** First line of the returned range (1-based, inclusive). */
  startLine: number;
  /** Last line of the returned range (1-based, inclusive). */
  endLine: number;
  /** Raw text of the selected lines, exactly as they appear in the file. */
  content: string;
}

/** Leaf count: `k = max(1, round_half_up(n / t))` (SPEC §8.1). */
export function leafCount(n: number, t: number): number {
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(t) || t < 1) {
    throw new ScopeFolioError("INVALID_INPUT");
  }
  // Integer form: floor((2n + t) / (2t)); ties round up.
  const k = (2n * BigInt(n) + BigInt(t)) / (2n * BigInt(t));
  return Math.max(1, Number(k));
}

/** Boundary prefixes `b(i) = floor(n * i / k)` for `0 <= i <= k` (SPEC §8.2). */
export function boundaries(n: number, k: number): number[] {
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(k) || k < 1) {
    throw new ScopeFolioError("INVALID_INPUT");
  }
  const out: number[] = [];
  for (let i = 0; i <= k; i++) {
    out.push(Number((BigInt(n) * BigInt(i)) / BigInt(k)));
  }
  return out;
}

/**
 * The leaf partition containing the 1-based `line`, as an inclusive
 * `[start, end]` interval (SPEC §8.2, §11).
 */
export function leafInterval(n: number, t: number, line: number): { start: number; end: number } {
  if (!Number.isSafeInteger(line) || line < 1 || line > n) {
    throw new ScopeFolioError("INVALID_LINE");
  }
  const k = leafCount(n, t);
  // Closed-form oracle: j = ceil(line * k / n) - 1 (SPEC §9).
  const j = Number((BigInt(line) * BigInt(k) + BigInt(n) - 1n) / BigInt(n) - 1n);
  const start = Number((BigInt(n) * BigInt(j)) / BigInt(k)) + 1;
  const end = Number((BigInt(n) * BigInt(j + 1)) / BigInt(k));
  return { start, end };
}

/** Validate configuration exactly as SPEC §17 / §18 (Rust `read` order). */
function validateConfig(partitionLines: number, offsetRatio: number): void {
  if (!Number.isSafeInteger(partitionLines) || partitionLines < 1) {
    throw new ScopeFolioError("INVALID_PARTITION_LINES");
  }
  if (!Number.isFinite(offsetRatio) || offsetRatio < 0) {
    throw new ScopeFolioError("INVALID_OFFSET_RATIO");
  }
}

/** Selected scope for a file of `n` lines (SPEC §10, §11). */
export function computeScope(
  n: number,
  line: number,
  partitionLines: number,
  offsetRatio: number,
): { startLine: number; endLine: number } {
  validateConfig(partitionLines, offsetRatio);
  if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(line) || line < 1 || line > n) {
    throw new ScopeFolioError("INVALID_LINE");
  }
  const leaf = leafInterval(n, partitionLines, line);
  // Offset is floor(r * t) against the target size, in IEEE-754 f64.
  const offset = Math.floor(partitionLines * offsetRatio);
  return {
    startLine: Math.max(1, leaf.start - offset),
    endLine: Math.min(n, leaf.end + offset),
  };
}

export interface LineMap {
  lineCount: number;
  /** Inclusive start index of each line (0-based array). */
  starts: number[];
  /** Exclusive end index of each line (includes the `\n` if present). */
  ends: number[];
}

/**
 * Derive line structure from decoded text (Rust `lines::build`).
 * A line is a sequence terminated by `\n`; the final line counts
 * even without a trailing terminator. Terminators stay in the range,
 * so selected lines are byte-for-byte (CRLF preserved).
 */
export function buildLineMap(text: string): LineMap {
  const starts: number[] = [];
  const ends: number[] = [];
  if (text.length === 0) {
    return { lineCount: 0, starts, ends };
  }
  let lineStart = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0x0a) {
      starts.push(lineStart);
      ends.push(i + 1);
      lineStart = i + 1;
    }
  }
  if (lineStart < text.length) {
    starts.push(lineStart);
    ends.push(text.length);
  }
  return { lineCount: starts.length, starts, ends };
}

/** Read a scope from already-decoded UTF-8 text. */
export function readScope(
  text: string,
  line: number,
  partitionLines: number = DEFAULT_PARTITION_LINES,
  offsetRatio: number = DEFAULT_OFFSET_RATIO,
): ReadResult {
  validateConfig(partitionLines, offsetRatio);
  const lineMap = buildLineMap(text);
  const { startLine, endLine } = computeScope(lineMap.lineCount, line, partitionLines, offsetRatio);
  const content = text.slice(lineMap.starts[startLine - 1], lineMap.ends[endLine - 1]);
  return { startLine, endLine, content };
}

/**
 * Read a scope from a file on disk. Error codes mirror the Rust
 * reference (SPEC §18): `FILE_NOT_FOUND`, `INVALID_LINE`,
 * `INVALID_PARTITION_LINES`, `INVALID_OFFSET_RATIO`, `IO_ERROR: ...`.
 */
/** Load a file and decode it as UTF-8 (fatal on invalid UTF-8). */
async function loadText(filePath: string): Promise<string> {
  let raw: Buffer;
  try {
    raw = await readFile(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new ScopeFolioError("FILE_NOT_FOUND");
    }
    throw new ScopeFolioError(
      "IO_ERROR",
      `IO_ERROR: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new ScopeFolioError("IO_ERROR", "IO_ERROR: invalid UTF-8");
  }
}

export async function readFileScope(
  filePath: string,
  line: number,
  partitionLines: number = DEFAULT_PARTITION_LINES,
  offsetRatio: number = DEFAULT_OFFSET_RATIO,
): Promise<ReadResult> {
  validateConfig(partitionLines, offsetRatio);
  return readScope(await loadText(filePath), line, partitionLines, offsetRatio);
}

/**
 * Read a span `[start, end]` from decoded UTF-8 text (multi-line
 * mode, SPEC_v0.3.0-DRAFT §2): `[start - o, end + o]` clamped,
 * where `o = floor(offsetRatio * partitionLines)` — Model A, a
 * symmetric buffer in leaf-size units, independent of file size.
 * A degenerate span `[line, line]` returns `[line - o, line + o]`,
 * NOT the leaf. The span MUST be validated after loading.
 */
export function readSpan(
  text: string,
  start: number,
  end: number,
  partitionLines: number = DEFAULT_PARTITION_LINES,
  offsetRatio: number = DEFAULT_OFFSET_RATIO,
): ReadResult {
  validateConfig(partitionLines, offsetRatio);
  const lineMap = buildLineMap(text);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end > lineMap.lineCount || start > end) {
    throw new ScopeFolioError("INVALID_SPAN");
  }
  const offset = Math.floor(partitionLines * offsetRatio);
  const startLine = Math.max(1, start - offset);
  const endLine = Math.min(lineMap.lineCount, end + offset);
  return { startLine, endLine, content: text.slice(lineMap.starts[startLine - 1], lineMap.ends[endLine - 1]) };
}

/** Read a span from a file on disk (multi-line mode). */
export async function readFileSpan(
  filePath: string,
  start: number,
  end: number,
  partitionLines: number = DEFAULT_PARTITION_LINES,
  offsetRatio: number = DEFAULT_OFFSET_RATIO,
): Promise<ReadResult> {
  validateConfig(partitionLines, offsetRatio);
  return readSpan(await loadText(filePath), start, end, partitionLines, offsetRatio);
}

/**
 * Render a read result exactly like the Rust CLI (SPEC §14): a
 * `file:start-end` header, a blank line, then each line prefixed with
 * its line number (`N | text`). The numbering is presentation
 * metadata only; the line text itself is verbatim (a trailing `\r`
 * in CRLF files is preserved, as in the Rust renderer).
 */
export function render(file: string, result: ReadResult): string {
  const text = result.content;
  let out = `${file}:${result.startLine}-${result.endLine}\n\n`;
  const width = String(result.endLine).length;
  const trailingNewline = text.endsWith("\n");
  const parts = text.split("\n");
  for (let i = 0; i < parts.length; i++) {
    if (trailingNewline && i + 1 === parts.length) {
      continue; // final "\n" produced an empty tail element
    }
    const lineNo = String(result.startLine + i).padStart(width, " ");
    out += `${lineNo} | ${parts[i]}\n`;
  }
  return out;
}
