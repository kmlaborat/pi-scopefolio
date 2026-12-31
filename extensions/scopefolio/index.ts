/**
 * ScopeFolio Extension for pi (TypeScript-only).
 *
 * Registers `scopefolio_read`, a single read-only tool that returns the
 * deterministic ScopeFolio scope for a target line. The geometry is
 * performed by the pi-independent core in `src/core` (a port of the
 * Rust reference, ScopeFolio v0.2.0); this file only adapts the pi
 * tool interface. No external binary is required.
 *
 * ScopeFolio is the read counterpart to pi-anchoredit (write): the
 * agent locates a line with `grep`, ScopeFolio decides HOW MUCH to
 * read, and edits then go through the line-anchored tools
 * (hashline `replace`/`insert`) or `anchoredit_apply` for
 * intra-line / structure-less targets. See skills/scopefolio.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  DEFAULT_OFFSET_RATIO,
  DEFAULT_PARTITION_LINES,
  ScopeFolioError,
  readFileScope,
  readFileSpan,
  render,
} from "../../src/core/index.ts";
import { appendUsageLog } from "./log.ts";

const execFileAsync = promisify(execFile);

/**
 * Resolve a tool-supplied file path (same strategy as pi-anchoredit):
 * Windows absolute paths pass through; a leading "/" path is tried
 * against `cwd` first, then translated via `cygpath -w` on Windows
 * (Git Bash / MSYS2 mount style); relative paths resolve against `cwd`.
 * Unresolvable paths are kept as-is so the core reports FILE_NOT_FOUND.
 */
async function resolveFilePath(file: string, cwd: string): Promise<string> {
  if (process.platform === "win32" && /^[a-zA-Z]:[\\/]/.test(file)) {
    return file;
  }
  if (file.startsWith("/")) {
    const native = resolve(cwd, file);
    if (existsSync(native)) {
      return native;
    }
    if (process.platform === "win32") {
      try {
        const { stdout } = await execFileAsync("cygpath", ["-w", file]);
        const converted = stdout.trim();
        if (converted) {
          return converted;
        }
      } catch {
        // cygpath unavailable — fall through to the original path.
      }
    }
    return file;
  }
  return resolve(cwd, file);
}

export default function (pi: ExtensionAPI) {
  // ---------------------------------------------------------------------------
  // Tool: scopefolio_read
  // ---------------------------------------------------------------------------
  pi.registerTool({
    name: "scopefolio_read",
    label: "ScopeFolio Read",
    description:
      "Return the deterministic ScopeFolio scope around a target line, or for an estimated span: single-line mode returns the even-split leaf (default target 400 lines) containing the line; multi-line mode (span: [start, end]) returns the span expanded by floor(offset_ratio * partition_lines) on each side. Use after `grep` has located a line/span when you need its local context without choosing a read range yourself. Read-only: it returns no anchors and cannot edit.",
    promptSnippet: "Read the appropriate scope around a line located by grep",
    promptGuidelines: [
      "Use scopefolio_read after `grep` identifies a target line, instead of guessing a `read` offset/limit or reading the whole file.",
      "Keep defaults (partition_lines=400, offset_ratio=0) unless the task explicitly needs a different scope size; do not tune them speculatively.",
      "scopefolio_read returns numbered lines only, no edit anchors. To edit whole lines, follow up with a hashline `read` of the returned range (offset=start_line, limit=end_line-start_line+1) and then `replace`/`insert`; for an edit inside a long line or in a structure-less file, use `anchoredit_apply` with an exact substring copied verbatim from the returned lines (strip the `N | ` prefix).",
      "Do not use scopefolio_read to search for a line (use `grep` first), to survey a whole file, or to edit.",
    ],
    // Plain JSON Schema. Pi validates tool arguments as JSON Schema
    // regardless of which library built the schema, so no TypeBox
    // runtime dependency is needed. (TSchema is imported type-only.)
    parameters: {
      type: "object",
      properties: {
        file: {
          type: "string",
          description: "Path to the file to read (relative to the working directory, or absolute).",
        },
        line: {
          type: "integer",
          minimum: 1,
          description: "Target line number (1-based), as identified by `grep`.",
        },
        span: {
          type: "array",
          items: { type: "integer", minimum: 1 },
          minItems: 2,
          maxItems: 2,
          description: "Multi-line mode: estimated span [start, end] (1-based, inclusive). Mutually exclusive with `line`; returns the span expanded by floor(offset_ratio * partition_lines) on each side. `line` is required only when `span` is omitted.",
        },
        partition_lines: {
          type: "integer",
          minimum: 1,
          description: "Target leaf size in lines. Default 400.",
        },
        offset_ratio: {
          type: "number",
          minimum: 0,
          description:
            "Expansion: floor(offset_ratio * partition_lines) lines on each side (leaf in single-line mode, span in multi-line mode). Default 0 in single-line mode. Required in multi-line (span) mode — the span buffer default is not yet fixed.",
        },
      },
      required: ["file"],
    } as unknown as TSchema,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const startedAt = Date.now();
      const { file } = params as { file: string };
      const span = (params as { span?: [number, number] }).span;
      const line = (params as { line?: number }).line;
      const logBase = {
        mode: span ? ("span" as const) : ("line" as const),
        file,
        line,
        span,

        partition_lines: (params as { partition_lines?: number }).partition_lines ?? DEFAULT_PARTITION_LINES,
        offset_ratio: (params as { offset_ratio?: number }).offset_ratio ?? DEFAULT_OFFSET_RATIO,
      };
      if (span && line !== undefined) {
        appendUsageLog({ ...logBase, ok: false, error: "MUTUALLY_EXCLUSIVE", duration_ms: Date.now() - startedAt });
        throw new Error("scopefolio_read: `line` and `span` are mutually exclusive");
      }
      if (!span && line === undefined) {
        appendUsageLog({ ...logBase, ok: false, error: "MISSING_LINE", duration_ms: Date.now() - startedAt });
        throw new Error("scopefolio_read: `line` is required when `span` is omitted");
      }
      const partition_lines =
        (params as { partition_lines?: number }).partition_lines ?? DEFAULT_PARTITION_LINES;
      const offset_ratio =
        (params as { offset_ratio?: number }).offset_ratio;
      if (span && offset_ratio === undefined) {
        appendUsageLog({ ...logBase, ok: false, error: "MISSING_OFFSET_RATIO", duration_ms: Date.now() - startedAt });
        throw new Error("scopefolio_read: offset_ratio is required in span mode (no default yet)");
      }
      const effectiveOffsetRatio = offset_ratio ?? DEFAULT_OFFSET_RATIO;
      if (signal?.aborted) {
        throw new Error("scopefolio_read: aborted");
      }
      const filePath = await resolveFilePath(file, ctx.cwd);
      try {
        const result = span
          ? await readFileSpan(filePath, span[0], span[1], partition_lines, effectiveOffsetRatio)
          : await readFileScope(filePath, line as number, partition_lines, effectiveOffsetRatio);
        appendUsageLog({
          ...logBase,
          ok: true,
          partition_lines,
          offset_ratio: effectiveOffsetRatio,
          start_line: result.startLine,
          end_line: result.endLine,
          lines_returned: result.endLine - result.startLine + 1,
          duration_ms: Date.now() - startedAt,
        });
        return {
          content: [{ type: "text", text: render(file, result) }],
          details: {
            start_line: result.startLine,
            end_line: result.endLine,
            partition_lines,
            offset_ratio: effectiveOffsetRatio,
          },
        };
      } catch (error) {
        appendUsageLog({
          ...logBase,
          ok: false,
          partition_lines,
          offset_ratio: effectiveOffsetRatio,
          error: error instanceof ScopeFolioError ? error.code : String(error),
          duration_ms: Date.now() - startedAt,
        });
        if (error instanceof ScopeFolioError) {
          // Preserve the core error code (FILE_NOT_FOUND, INVALID_LINE,
          // INVALID_SPAN, INVALID_PARTITION_LINES, INVALID_OFFSET_RATIO,
          // IO_ERROR: ...) in the tool error message.
          throw new Error(`scopefolio_read: ${error.message}`);
        }
        throw error;
      }
    },
  });
}
