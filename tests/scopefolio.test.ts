import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ScopeFolioError,
  buildLineMap,
  boundaries,
  computeScope,
  leafCount,
  leafInterval,
  readFileScope,
  readFileSpan,
  readSpan,
  readScope,
  render,
} from "../src/core/index.ts";

function numbered(n: number): string {
  return Array.from({ length: n }, (_, i) => `${i + 1}`).join("\n") + "\n";
}

describe("leafCount (SPEC §8.1)", () => {
  it("canonical cases, ties round up", () => {
    assert.equal(leafCount(453, 400), 1);
    assert.equal(leafCount(599, 400), 1);
    assert.equal(leafCount(600, 400), 2); // smallest 2-leaf case: 600 = 3t/2
    assert.equal(leafCount(800, 400), 2);
    assert.equal(leafCount(1000, 400), 3);
    assert.equal(leafCount(1200, 400), 3);
    assert.equal(leafCount(100, 25), 4);
    assert.equal(leafCount(1, 400), 1);
  });
});

describe("boundaries / leafInterval (SPEC §8.2, §9)", () => {
  it("n=1000, t=400 -> [1,333] [334,666] [667,1000]", () => {
    assert.deepEqual(boundaries(1000, 3), [0, 333, 666, 1000]);
    assert.deepEqual(leafInterval(1000, 400, 1), { start: 1, end: 333 });
    assert.deepEqual(leafInterval(1000, 400, 333), { start: 1, end: 333 });
    assert.deepEqual(leafInterval(1000, 400, 334), { start: 334, end: 666 });
    assert.deepEqual(leafInterval(1000, 400, 667), { start: 667, end: 1000 });
    assert.deepEqual(leafInterval(1000, 400, 1000), { start: 667, end: 1000 });
  });

  it("n=453, t=200 -> [1,226] [227,453] (unequal split)", () => {
    assert.deepEqual(leafInterval(453, 200, 226), { start: 1, end: 226 });
    assert.deepEqual(leafInterval(453, 200, 227), { start: 227, end: 453 });
  });

  it("invariant grid: leaves tile [1,n], sizes floor/ceil(n/k), k monotone", () => {
    const tGrid = [1, 2, 3, 5, 10, 25, 50, 100, 200, 400, 1000];
    for (const t of tGrid) {
      let prevK = 1;
      for (let n = 1; n <= 2000; n++) {
        const k = leafCount(n, t);
        assert.ok(k >= prevK, `k decreased: n=${n}, t=${t}`);
        prevK = k;
        const b = boundaries(n, k);
        assert.equal(b[0], 0);
        assert.equal(b[k], n);
        for (let j = 0; j < k; j++) {
          assert.ok(b[j] < b[j + 1], `empty leaf: n=${n}, t=${t}, j=${j}`);
          const size = b[j + 1] - b[j];
          assert.ok(size === Math.floor(n / k) || size === Math.ceil(n / k));
          // Oracle agreement at both endpoints of every leaf.
          assert.deepEqual(leafInterval(n, t, b[j] + 1), { start: b[j] + 1, end: b[j + 1] });
          assert.deepEqual(leafInterval(n, t, b[j + 1]), { start: b[j] + 1, end: b[j + 1] });
        }
        // Single-leaf rule: k == 1 iff 2n < 3t.
        assert.equal(k === 1, 2 * n < 3 * t, `n=${n}, t=${t}`);
      }
    }
  });
});

describe("computeScope (SPEC §10, §11)", () => {
  it("offset expands both sides against t, clamps at bounds", () => {
    assert.deepEqual(computeScope(1000, 500, 400, 0.1), { startLine: 294, endLine: 706 });
    assert.deepEqual(computeScope(1000, 1, 400, 0.5), { startLine: 1, endLine: 533 });
    assert.deepEqual(computeScope(1000, 1000, 400, 0.5), { startLine: 467, endLine: 1000 });
    // r > 1 is valid and clamps to the whole file.
    assert.deepEqual(computeScope(1000, 500, 400, 2), { startLine: 1, endLine: 1000 });
  });

  it("target line is always inside the scope", () => {
    for (let line = 1; line <= 1200; line++) {
      const s = computeScope(1200, line, 400, 0.1);
      assert.ok(s.startLine <= line && line <= s.endLine, `line ${line}`);
    }
  });
});

describe("buildLineMap / readScope", () => {
  it("preserves content byte-for-byte, including CRLF and missing terminator", () => {
    assert.equal(readScope("A\nB\nC", 3, 400, 0).content, "A\nB\nC");
    assert.equal(readScope("A\r\nB\r\nC\r\n", 2, 400, 0).content, "A\r\nB\r\nC\r\n");
    assert.equal(buildLineMap("").lineCount, 0);
    assert.equal(buildLineMap("\n").lineCount, 1);
    assert.equal(buildLineMap("A\nB").lineCount, 2);
  });

  it("small file is a single leaf", () => {
    const r = readScope("A\nB\nC\n", 2, 400, 0);
    assert.deepEqual([r.startLine, r.endLine, r.content], [1, 3, "A\nB\nC\n"]);
  });

  it("n=800, t=400, line 100 -> [1, 400]", () => {
    const r = readScope(numbered(800), 100, 400, 0);
    assert.deepEqual([r.startLine, r.endLine], [1, 400]);
    assert.equal(r.content, numbered(400));
  });

  it("deterministic: same input, same output", () => {
    const text = numbered(5000);
    assert.deepEqual(readScope(text, 2500, 400, 0.1), readScope(text, 2500, 400, 0.1));
  });

  it("errors mirror the Rust codes", () => {
    const bad = (fn: () => unknown, code: string) => {
      assert.throws(fn, (e: unknown) => e instanceof ScopeFolioError && e.code === code);
    };
    bad(() => readScope("A\n", 0, 400, 0), "INVALID_LINE");
    bad(() => readScope("A\n", 2, 400, 0), "INVALID_LINE");
    bad(() => readScope("", 1, 400, 0), "INVALID_LINE");
    bad(() => readScope("A\n", 1, 0, 0), "INVALID_PARTITION_LINES");
    bad(() => readScope("A\n", 1, 400, -0.1), "INVALID_OFFSET_RATIO");
    bad(() => readScope("A\n", 1, 400, Number.NaN), "INVALID_OFFSET_RATIO");
    bad(() => readScope("A\n", 1, 400, Number.POSITIVE_INFINITY), "INVALID_OFFSET_RATIO");
  });
});

describe("render (SPEC §14)", () => {
  it("header + numbered lines, Rust CLI format", () => {
    const r = readScope("one\n  indented\nthree\n", 2, 400, 0);
    assert.equal(render("src/lib.rs", r), "src/lib.rs:1-3\n\n1 | one\n2 |   indented\n3 | three\n");
  });

  it("no trailing empty line when content has no terminator", () => {
    assert.equal(render("f.txt", readScope("A\nB", 2, 400, 0)), "f.txt:1-2\n\n1 | A\n2 | B\n");
  });
});

describe("readFileScope", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-scopefolio-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads a scope from disk", async () => {
    const path = join(dir, "big.txt");
    await writeFile(path, numbered(1000));
    const r = await readFileScope(path, 500, 400, 0.1);
    assert.deepEqual([r.startLine, r.endLine], [294, 706]);
  });

  it("FILE_NOT_FOUND for a missing file", async () => {
    await assert.rejects(
      readFileScope(join(dir, "nope.txt"), 1, 400, 0),
      (e: unknown) => e instanceof ScopeFolioError && e.code === "FILE_NOT_FOUND",
    );
  });

  it("IO_ERROR for non-UTF-8 content", async () => {
    const path = join(dir, "bad.bin");
    await writeFile(path, Buffer.from([0x41, 0xff, 0x42, 0x0a]));
    await assert.rejects(
      readFileScope(path, 1, 400, 0),
      (e: unknown) => e instanceof ScopeFolioError && e.code === "IO_ERROR",
    );
  });
});

describe("readSpan (multi-line mode)", () => {
  it("returns the exact span without a buffer", () => {
    const r = readSpan(numbered(1000), 100, 200, 400, 0);
    assert.deepEqual([r.startLine, r.endLine], [100, 200]);
    assert.equal(r.content, Array.from({ length: 101 }, (_, i) => String(100 + i)).join("\n") + "\n");
  });

  it("buffer expands both sides by floor(r * t)", () => {
    const r = readSpan(numbered(1000), 330, 340, 400, 0.05);
    assert.deepEqual([r.startLine, r.endLine], [310, 360]);
  });

  it("clamps at file bounds", () => {
    assert.deepEqual(
      [readSpan(numbered(1000), 1, 5, 400, 0.1).startLine, readSpan(numbered(1000), 1, 5, 400, 0.1).endLine],
      [1, 45],
    );
    assert.deepEqual(
      [readSpan(numbered(1000), 995, 1000, 400, 0.1).startLine, readSpan(numbered(1000), 995, 1000, 400, 0.1).endLine],
      [955, 1000],
    );
  });

  it("degenerate span is not a leaf", () => {
    assert.deepEqual(
      [readSpan(numbered(1000), 500, 500, 400, 0.1).startLine, readSpan(numbered(1000), 500, 500, 400, 0.1).endLine],
      [460, 540],
    );
  });

  it("invalid spans throw INVALID_SPAN; config errors take precedence", () => {
    const bad = (fn: () => unknown, code: string) => {
      assert.throws(fn, (e: unknown) => e instanceof ScopeFolioError && e.code === code);
    };
    bad(() => readSpan(numbered(1000), 0, 5, 400, 0), "INVALID_SPAN");
    bad(() => readSpan(numbered(1000), 1, 1001, 400, 0), "INVALID_SPAN");
    bad(() => readSpan(numbered(1000), 10, 5, 400, 0), "INVALID_SPAN");
    bad(() => readSpan(numbered(1000), 0, 9, 0, 0), "INVALID_PARTITION_LINES");
  });

  it("readFileSpan reads a span from disk", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-scopefolio-span-"));
    try {
      const path = join(dir, "big.txt");
      await writeFile(path, numbered(1000));
      const r = await readFileSpan(path, 330, 340, 400, 0.05);
      assert.deepEqual([r.startLine, r.endLine], [310, 360]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
