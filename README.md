# pi-scopefolio

Deterministic scoped file reading for the pi coding agent,
powered by a TypeScript-only port of ScopeFolio
(v0.2.0 single-line + v0.3.0-draft multi-line).

## What it does

Registers a single read-only tool, `scopefolio_read` — the read
counterpart to [pi-anchoredit](https://github.com/kmlaborat/pi-anchoredit)
(write). After `grep` locates a line, ScopeFolio decides **how much**
to read:

```text
grep ──> line 597
scopefolio_read(file="src/lib.rs", line=597)
  ──> src/lib.rs:401-800
      401 | ...
      597 | ...
      800 | ...
```

The range is the even-split partition leaf (default target 400 lines)
containing the line — not the whole file, and not a guessed
`offset`/`limit`. The agent only supplies **WHERE**; ScopeFolio
determines **HOW MUCH** and returns **WHAT**.

Multi-line mode (`span: [start, end]`) returns the estimated span
expanded by `floor(offset_ratio * partition_lines)` on each side
(raw-span + offset; leaf-union was rejected — see
`docs/SPEC.md` §4.2). `offset_ratio` has no default in span
mode yet (probes: 0.05 ≈ 93%, 0.1 ≈ 98% containment).

## Positioning

| Project | Side | Question it answers |
|---|---|---|
| **ScopeFolio** (Rust CLI/library) | reference | *What is the appropriate scope to read?* |
| **pi-scopefolio** (this repo) | READ, in pi | same, as a pi tool — no Rust binary needed |
| **pi-anchoredit** | WRITE | *Where is it safe to write?* |

The core is implemented entirely in TypeScript (`src/core`), independent
of pi. It re-implements the ScopeFolio v0.2.0 geometry
(`k = max(1, round_half_up(n / t))`, balanced even split,
`o = floor(r * t)`) with BigInt arithmetic, the same defaults
(`t = 400`, `r = 0` for single-line mode), the same rendering, and the
same deterministic error codes, plus the v0.3.0-draft multi-line
`readSpan` geometry. No Rust compilation and no external binary
installation are required.

## Installation

Prerequisites: Node.js `>=22.19.0` (provided by pi).

```bash
pi install git:github.com/kmlaborat/pi-scopefolio
```

## Tool: scopefolio_read

```
scopefolio_read(
  file: "src/lib.rs",
  line: 597,              # single-line mode (mutually exclusive with span)
  # OR span: [590, 620],  # multi-line mode: estimated span (inclusive)
  partition_lines: 400,   # optional, default 400
  offset_ratio: 0         # single-line: optional, default 0; span: required
)
```

Read-only: it returns numbered lines, no edit anchors. See
`skills/scopefolio/SKILL.md` for the division of labour with the
hashline `read`/`replace` tools and `anchoredit_apply`.

## Development

```bash
npm install          # dev dependencies only (typescript, @types/node)
npm test             # node:test suites (geometry, scope, render, file I/O)
npm run typecheck    # tsc --noEmit
```

## Usage log (local only)

While the default `offset_ratio` for span mode is still being
calibrated, every `scopefolio_read` call appends one JSON line
(mode, requested line/span, returned range, parameters, outcome)
to `~/.pi/agent/scopefolio-usage.jsonl`. Nothing leaves the
machine and file content is never recorded. Override with
`SCOPEFOLIO_LOG_FILE`, disable with `SCOPEFOLIO_LOG=off`.
Aggregate with `node tools/summarize-usage.mjs`.

## Documents

| Document | Description |
| :--- | :--- |
| [docs/SPEC.md](docs/SPEC.md) | Extension and Skill specification (v0.2, draft) |
| [experiments/REPORT.md](experiments/REPORT.md) | Real-task validation report |
| [skills/scopefolio/SKILL.md](skills/scopefolio/SKILL.md) | LLM-facing usage guide |

## License

MIT License
