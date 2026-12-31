---
name: scopefolio
description: "Deterministic scoped reading with scopefolio_read: after `grep` locates a line, read exactly the appropriate ~400-line scope around it instead of guessing a read range or reading the whole file. Read-only — no anchors, no editing. Use hashline read/replace for whole-line edits and anchoredit_apply for edits inside long or structure-less lines."
---

# scopefolio

`scopefolio_read` returns the deterministic ScopeFolio scope for a
target line: the even-split partition leaf (default target
`partition_lines = 400`) containing that line, rendered as numbered
lines. The agent specifies **WHERE** (a line number); ScopeFolio
determines **HOW MUCH** to read.

It is the read counterpart of [pi-anchoredit](https://github.com/kmlaborat/pi-anchoredit)
(write). ScopeFolio decides the scope, then editing goes through the
appropriate edit tool — see "Editing after a scope read" below.

## Workflow

```text
grep ──> line number
scopefolio_read(file, line) ──> numbered scope around the line
reason about the scope
edit with the appropriate tool (below)
```

## When to Use scopefolio_read

- After `grep` has identified a line and you need its local context,
  without having to choose a `read` offset/limit yourself.
- When a plain `read` would return the whole file, or you would
  otherwise page through many small slices.

## When NOT to Use It

- **Do not search with it.** It takes a line number; find the line
  with `grep` first. It does not replace `grep`/`glob`.
- **Do not use it to survey a whole file** or to browse an outline.
- **Do not edit with it.** It is read-only and returns no anchors.
- **Do not tune `partition_lines` / `offset_ratio` speculatively.**
  Keep the defaults (400 / 0) in single-line mode. `offset_ratio` only expands the leaf
  by `floor(offset_ratio * partition_lines)` lines on each side; it
  is not a retention or overlap fix.

## Primary Tool: scopefolio_read

```
scopefolio_read(
  file: path to the file,
  line: target line number (1-based, from `grep`),   # single-line mode
  # OR
  span: [start, end],                                 # multi-line mode:
  #   estimated span (1-based, inclusive); returns the span expanded by
  #   floor(offset_ratio * partition_lines) on each side. `line` and
  #   `span` are mutually exclusive.
  partition_lines: target leaf size (optional, default 400),
  offset_ratio: expansion ratio (single-line: optional, default 0; span: required, no default yet)
)
```

Multi-line mode is for when `grep` shows an approximate span
rather than a single target line: pass the span as estimated and
let the buffer absorb the uncertainty. `offset_ratio` is required
in span mode (its default is not yet fixed): pass an explicit
value, e.g. 0.05 or 0.1, based on how uncertain the estimate is.

Output:

```text
src/lib.rs:401-800

401 | ...
597 | ...
800 | ...
```

The `N | ` prefix is presentation metadata. The line text after it is
verbatim file content.

## Editing after a scope read

`scopefolio_read` gives you numbered lines, not edit anchors. Pick
the edit tool by the shape of the edit:

- **Whole-line edits in ordinary multi-line code** (the common
  case): re-read exactly the returned range with the line-anchored
  `read` (`offset` = returned `start_line`,
  `limit` = `end_line - start_line + 1`), then use
  `replace` / `replace_match` / `insert` on the served anchors.
- **Edits inside a long line, or files with no meaningful line
  structure** (single-line files, minified/generated/packed data,
  large single-line JSON/config blobs): use `anchoredit_apply` with
  an exact byte-sequence anchor copied **verbatim** from the
  `scopefolio_read` output (strip the `N | ` prefix; keep
  indentation and line endings exactly as shown).

## Error Handling

| Error | Action |
|---|---|
| `FILE_NOT_FOUND` | Check the path. |
| `INVALID_LINE` | The line is outside the file — re-run `grep` and use its line number. |
| `INVALID_SPAN` | The span is out of range or reversed — re-check the estimate against `grep` results. |
| `INVALID_PARTITION_LINES` | `partition_lines` must be ≥ 1. |
| `INVALID_OFFSET_RATIO` | `offset_ratio` must be finite and ≥ 0. |
| `IO_ERROR: ...` | Unreadable file or non-UTF-8 content; check the file. |

## Anti-Patterns

- Guessing a `read` offset/limit instead of using `scopefolio_read`
  after `grep`.
- Re-reading the same line with `scopefolio_read` repeatedly
  instead of working from the scope already returned.
- Copying a `scopefolio_read` line into `anchoredit_apply`
  *with* the `N | ` prefix, or re-indenting it.
- Exposing or reasoning about partition structure — the tool hides
  it on purpose.

## References

- Specification: [docs/SPEC.md](../../docs/SPEC.md)
- Rust reference implementation: ScopeFolio (`docs/SPEC_v0.2.0.md`)
