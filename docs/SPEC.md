# pi-scopefolio Specification

Version: 0.2.0 (Draft)

The key words "MUST", "MUST NOT", "SHOULD", and "MAY" are to be
interpreted as in RFC 2119.

## 1. Overview

**pi-scopefolio** is a pi coding agent extension that provides
deterministic scoped file reading via a TypeScript-only port of the
ScopeFolio Rust reference implementation (ScopeFolio v0.2.0,
`docs/SPEC_v0.2.0.md` in the ScopeFolio repository).

It exposes a single tool to the LLM:

| Tool | Use |
| :--- | :--- |
| `scopefolio_read` | Read the appropriate scope around a located line or an estimated span |

**Recommended workflow:** `grep` to locate a line, then
`scopefolio_read` for its scope. Editing is done with other tools
(see §5).

## 2. Architecture

```text
LLM Agent
  ↓ scopefolio_read(file, line, [partition_lines], [offset_ratio])
pi-scopefolio Extension
  ↓ readFileScope + render
src/core (TypeScript-only, pi-independent)
  ↓
Source File (UTF-8 text)
```

The extension is a thin adapter. All scope geometry, line mapping,
validation, and rendering is performed by the core in `src/core`.
No external binary is required.

## 3. Normative requirements

1. The core MUST implement ScopeFolio v0.2.0 geometry exactly:
   `k = max(1, round_half_up(n / t))` (ties up, integer form),
   `b(i) = floor(n * i / k)`, leaf `j = [b(j) + 1, b(j + 1)]`,
   offset `o = floor(r * t)` against the target size, clamped to
   `[1, n]`.
2. The core MUST resolve the leaf containing `line` with the
   closed-form oracle `j = ceil(line * k / n) - 1` (SPEC §9), which
   the Rust reference proves equivalent to walking the canonical
   binary tree for every line of every file.
3. Defaults MUST be `partition_lines = 400` and, in single-line mode,
   `offset_ratio = 0`. Multi-line mode MUST NOT inherit a default
   `offset_ratio` until the buffer default is fixed by measurement;
   callers MUST pass it explicitly.
4. The core MUST be stateless and deterministic: same file contents,
   line, `t`, and `r` produce identical output; no persistent
   indexes, caches, hashes, or session state.
5. Returned content MUST be byte-for-byte the selected source lines
   (UTF-8 only; non-UTF-8 input is a deterministic error). Rendering
   adds only the `file:start-end` header and `N | ` line numbers.
6. Errors MUST use the Rust reference codes (SPEC §18):
   `FILE_NOT_FOUND`, `INVALID_LINE`, `INVALID_SPAN`,
   `INVALID_PARTITION_LINES`, `INVALID_OFFSET_RATIO`,
   `IO_ERROR: ...`. The extension surfaces them prefixed with
   `scopefolio_read: `.
7. `scopefolio_read` MUST be read-only. It MUST NOT expose `k`,
   boundaries, or partition-tree structure.

## 4. Extension API

### 4.1 Single-line mode

### 4.1.1 scopefolio_read

| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `file` | string | yes | Path to the file (relative to the working directory, or absolute). |
| `line` | integer ≥ 1 | yes | Target line number (1-based), as identified by `grep`. Mutually exclusive with `span`. |
| `partition_lines` | integer ≥ 1 | no | Target leaf size. Default 400. |
| `offset_ratio` | number ≥ 0 | no | Expansion ratio: `floor(offset_ratio * partition_lines)` lines on each side. Default 0. Values > 1 are valid and clamp at the file bounds. |

On success the tool returns the rendered scope as text and
`details: { start_line, end_line, partition_lines, offset_ratio }`.

### 4.2 Multi-line mode

| Parameter | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `span` | `[start, end]` | yes | Estimated target span (1-based, inclusive). Mutually exclusive with `line`. |
| `partition_lines` | integer ≥ 1 | no | Buffer scale only: `B = floor(offset_ratio * partition_lines)`. Default 400. |
| `offset_ratio` | number ≥ 0 | yes | Buffer ratio; no default — see requirement 3. |

The return range is the raw span expanded symmetrically by
`B`, clamped to `[1, n]`: `[max(1, start - B), min(n, end + B)]`.
Leaf-union MUST NOT be used (it is discontinuous at leaf boundaries
and returns up to ~666 lines for a 3-line target).
Validation order: file read, `t`, `r`, then span (reversed or
out-of-range spans are `INVALID_SPAN`). The function
`readSpan` (core) / `readFileSpan` MUST be pure and
deterministic.

Buffer model (closed, per probes): file-length-proportional A
(`B = floor(r * t)`) is retained; span-length-proportional B and
length-adaptive buffers were not supported by the data. The
default `r` remains OPEN: r = 0.05 gave 93% containment and
r = 0.1 gave 98% on the widened probe (60 runs).

## 5. Division of labour

* **Location (WHERE)** — the agent, via `grep`/`glob`.
* **Scope (HOW MUCH / WHAT)** — `scopefolio_read`.
* **Editing** — the line-anchored tools (`read` + `replace` /
  `replace_match` / `insert` / `copy` / `move`) for whole-line edits
  in multi-line code; `anchoredit_apply` for edits inside a long
  line or files with no meaningful line structure.

`scopefolio_read` returns no anchors, so a whole-line edit requires
a follow-up anchored `read` of the returned range. This is
intentional: ScopeFolio stays a pure, stateless read view, and
anchor ownership stays with the edit tool.

## 6. Non-goals

* Searching for lines, semantic/fuzzy retrieval, or file surveying
* Editing, anchor discovery, or session state
* Context retention (pinning, re-read budgets) — a harness concern
* Binary or non-UTF-8 files

## 8. Usage log (development phase)

The extension MUST append one JSON line per call to a local
usage log (default `~/.pi/agent/scopefolio-usage.jsonl`,
override `SCOPEFOLIO_LOG_FILE`, disable `SCOPEFOLIO_LOG=off`).
Records MUST contain call metadata only (mode, requested
line/span, returned range, parameters, outcome, duration) and
MUST NOT contain file content, prompts, or transcripts. The log
MUST NOT be transmitted anywhere. Logging failures MUST NOT
affect the read. The core MUST remain stateless; logging is an
extension concern only.

## 7. Guarantees

1. Every returned scope contains the requested target line (or
   the whole requested span, in multi-line mode).
2. The same input always produces the same range and rendering.
3. No state is written anywhere by a read.
4. Files are never modified.
