import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { applicableChecks, CHECK_MATRIX } from "../../src/readiness/profiles.ts";
import {
  parseReadiness,
  readReadiness,
  readinessPath,
  writeReadiness,
  type ReadinessReport,
} from "../../src/readiness/readiness-file.ts";

function report(checked_at: string): ReadinessReport {
  const checks = applicableChecks("config").map((name) => ({
    name,
    kind: CHECK_MATRIX[name].config ?? "recommended",
    passed: CHECK_MATRIX[name].config === "required",
  }));
  return {
    checked_at,
    totals: { fully_ready: 0, ready: 1, not_ready: 0, check_failed: 0, not_checked: 1 },
    repositories: [
      { id: "demo", status: "ready", profile: "config", passed: 3, total: 8, checks, guidance_tokens: 420, checked_at },
      {
        id: "offline",
        status: "check failed",
        profile: "config",
        passed: 0,
        total: 8,
        checks: checks.map((check) => ({ ...check, passed: false })),
        guidance_tokens: null,
        reason: "offline",
        checked_at,
      },
    ],
  };
}

/** A report as Lookout 1.x saved it: six checks, partly_ready in the totals, no profile or tokens. */
function oneX(checked_at: string): unknown {
  const checks = [
    "README.md",
    "CONTRIBUTING.md",
    "AGENTS.md or CLAUDE.md",
    "GLOSSARY.md or GLOSSARY-MAP.md",
    "docs/adr/ contains a file",
    "CONSTITUTION.md",
  ].map((name, index) => ({ name, kind: index < 3 ? "required" : "recommended", passed: index < 3 }));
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

test("readiness counts a 1.x report, or an empty one with 1.x totals, as no report", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    const old = oneX("2026-11-23T12:00:00.000Z");
    await writeFile(readinessPath(directory), JSON.stringify(old));
    assert.equal(readReadiness(directory), undefined);
    assert.equal(parseReadiness(JSON.stringify({ ...(old as object), repositories: [] })), undefined);
    const current = report("2026-11-23T12:00:00.000Z");
    const withPartly = { ...current, totals: { ...current.totals, partly_ready: 0 } };
    assert.equal(parseReadiness(JSON.stringify(withPartly)), undefined);
    const wrongTotal = { ...current, repositories: [{ ...current.repositories[0], total: 11 }] };
    assert.equal(parseReadiness(JSON.stringify(wrongTotal)), undefined);
    const noProfile = { ...current, repositories: [{ ...current.repositories[0], profile: undefined }] };
    assert.equal(parseReadiness(JSON.stringify(noProfile)), undefined);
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
    assert.equal(saved?.repositories[0]?.checks.length, 8);
    assert.equal(saved?.repositories[0]?.checks.filter((check) => check.kind === "required").length, 3);
    assert.equal(saved?.repositories[1]?.guidance_tokens, null);
    assert.deepEqual(Object.keys(saved?.totals ?? {}), [
      "fully_ready",
      "ready",
      "not_ready",
      "check_failed",
      "not_checked",
    ]);
    assert.deepEqual(await readdir(directory), ["readiness.json"]);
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

test("readiness rethrows a read error other than a missing file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readiness-file-test-"));
  try {
    await mkdir(readinessPath(directory));
    assert.throws(() => readReadiness(directory), { code: "EISDIR" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
