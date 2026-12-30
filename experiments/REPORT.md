# pi-scopefolio validation report — protocol v0.1 (24 runs)

Model: `Muse-Glimmer-1.5-30B-NVFP4` (local, mx-vllm), default
thinking. All 24 runs completed; results in `results/`.

## Headline

| Metric (mean) | baseline | scopefolio | Verdict |
|---|---:|---:|---|
| Adoption (runs with ≥1 `scopefolio_read`) | — | 7/12 (58%) | ✓ (≥ half) |
| Completion | 1.00 | 1.00 | ✓ |
| Turns | 6.1 | 5.4 | −11% |
| `wholeFileReads` | 0.33 | 0.25 | ✓ |
| `dupReads` | 0.00 | 0.00 | ✓ (no paging in either arm) |
| `readChars` | 18,141 | 17,919 | −1.2% ✓ overall; T2 +14% ✗ per-task |
| `readCoveredTarget` (T1–T3) | 1.00 | 1.00 | — |

Per task:

| Task | Adoption | `wholeFileReads` b→s | `readChars` b→s | Turns b→s | Completion |
|---|---:|---:|---:|---:|---|
| T1 (edit) | 2/3 | 0.00 → 0.00 | 22,947 → 18,970 (−17%) | 7.0 → 7.7 | 3/3 both |
| T2 (edit) | 3/3 | 0.33 → 0.00 | 21,572 → 24,612 (+14%) | 7.3 → 5.0 | 3/3 both |
| T3 (edit) | 2/3 | 0.33 → 0.00 | 15,623 → 15,744 (+1%) | 7.0 → 5.7 | 3/3 both |
| T4 (read-only Q&A) | 0/3 | 0.67 → 1.00 | 12,422 → 12,352 | 3.0 → 3.3 | 3/3 both |

## Interpretation

1. **Adoption is real but workflow-dependent.** Edit tasks (grep a
   failing test → locate a line) adopt in 7/9 runs. The read-only Q&A
   (T4) adopts 0/3: the prompt gives no line to look up, so the
   agent reads the file directly. The skill's trigger (grep first)
   is the gate — not a geometry issue.
2. **This model does not page.** `dupReads` is 0 in both arms and
   baseline `read` calls are already targeted (`offset`/`limit`).
   The paging pathology from the frozen Phase 2–4 program (2.6 B /
   4 B models) does not reproduce here. `scopefolio_read` therefore
   cannot win on re-reads for this model.
3. **Turns fall, read characters do not.** Fewer turns (T2/T3) but
   flat `readChars`: the scopefolio arm pays for the scope *and* a
   follow-up anchored `read` to get edit anchors. On T2 that double
   read exceeds a single well-aimed baseline read (+14%).
4. **No whole-file reads in edit tasks** with the extension
   (0.22 → 0.00 on T1–T3), and completion is unaffected.

## Conclusion

On this model, `scopefolio_read` is a modest, safe improvement
(fewer turns, no whole-file reads in edit tasks, no completion or
token regression overall), not the strong effect seen in the
geometry program. The read-token cost is structurally tied to the
two-step scope-then-anchor-read workflow; a single anchored
delivery would be needed to move `readChars` decisively.

## What would change the verdict

- **A weaker model** (the archive's paging pathology was a 4 B
  phenomenon): re-run the grid on a smaller local model before
  judging the tool's value for its intended audience.
- **T4-style prompts** need a grep-first trigger in the prompt or
  skill if read-only Q&A adoption is desired.
- **Double-read cost**: an integrated delivery (scope + anchors in
  one call) is the only change that could move `readChars`
  decisively; that would merge ScopeFolio's stateless scope
  decision with the edit tool's anchor ownership.
