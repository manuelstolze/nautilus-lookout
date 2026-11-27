import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseReadiness, readReadiness, readinessPath, writeReadiness, type ReadinessReport } from "../../src/readiness/readiness-file.ts";

function report(checked_at: string): ReadinessReport {
  const checks = Array.from({ length: 6 }, (_, index) => ({
    name: `check ${index + 1}`,
    kind: index < 3 ? "required" as const : "recommended" as const,
    passed: index < 3,
  }));
  return {
    checked_at,
    totals: { ready: 1, partly_ready: 0, not_ready: 0, check_failed: 0, not_checked: 0 },
    repositories: [{ id: "demo", status: "ready", passed: 3, total: 6, checks, checked_at }],
  };
}

test("readiness reads missing or invalid files as no result", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    assert.equal(readReadiness(directory), undefined);
    await writeFile(readinessPath(directory), "not JSON");
    assert.equal(readReadiness(directory), undefined);
    assert.equal(parseReadiness(JSON.stringify({ checked_at: "bad", totals: {}, repositories: [] })), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness rejects saved reports with seven checks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    const current = report("2026-11-23T12:00:00.000Z");
    const old = {
      ...current,
      repositories: current.repositories.map((repository) => ({
        ...repository,
        total: 7,
        checks: [...repository.checks, { name: "old check", kind: "required", passed: true }],
      })),
    };
    await writeFile(readinessPath(directory), JSON.stringify(old));
    assert.equal(parseReadiness(JSON.stringify(old)), undefined);
    assert.equal(readReadiness(directory), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness replaces the saved report through a temporary file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    const first = report("2026-11-23T12:00:00.000Z");
    const second = report("2026-11-23T12:01:00.000Z");
    writeReadiness(directory, first);
    writeReadiness(directory, second);

    const saved = readReadiness(directory);
    assert.deepEqual(saved, second);
    assert.equal(saved?.repositories[0]?.checks.length, 6);
    assert.equal(saved?.repositories[0]?.checks.filter((check) => check.kind === "required").length, 3);
    assert.deepEqual(await readdir(directory), ["readiness.json"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness reads a 1.0.0 report without row checked_at, filling in the report's", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    const current = report("2026-11-23T12:00:00.000Z");
    const old = {
      ...current,
      repositories: [
        ...current.repositories.map(({ checked_at: _, ...repository }) => repository),
        { ...current.repositories[0], id: "other", checked_at: undefined },
      ],
    };
    await writeFile(readinessPath(directory), JSON.stringify(old));
    const saved = readReadiness(directory);
    assert.ok(saved, "a 1.0.0 report is read");
    assert.deepEqual(saved.repositories.map((repository) => [repository.id, repository.checked_at]), [
      ["demo", "2026-11-23T12:00:00.000Z"],
      ["other", "2026-11-23T12:00:00.000Z"],
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness keeps each row's own checked_at and rejects an invalid one", () => {
  const current = report("2026-11-23T12:00:00.000Z");
  const mixed = { ...current, repositories: [{ ...current.repositories[0], checked_at: "2026-11-24T08:00:00.000Z" }] };
  assert.equal(parseReadiness(JSON.stringify(mixed))?.repositories[0]?.checked_at, "2026-11-24T08:00:00.000Z");
  const invalid = { ...current, repositories: [{ ...current.repositories[0], checked_at: "yesterday" }] };
  assert.equal(parseReadiness(JSON.stringify(invalid)), undefined);
});
