import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readLogFile } from "../../src/log/reader.ts";
import { logFileName } from "../../src/log/writer.ts";

test("a missing day's file reads as no file, and other read errors are thrown", () => {
  const directory = mkdtempSync(join(tmpdir(), "lookout-log-reader-test-"));
  try {
    assert.equal(readLogFile(directory, "2026-12-01"), undefined);
    writeFileSync(join(directory, logFileName("2026-12-02")), "a\nb");
    assert.deepEqual(readLogFile(directory, "2026-12-02"), ["a", "b"]);
    mkdirSync(join(directory, logFileName("2026-12-03")));
    assert.throws(() => readLogFile(directory, "2026-12-03"), { code: "EISDIR" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
