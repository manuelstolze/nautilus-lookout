import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLog } from "../../src/log/writer.ts";

const NOW = new Date("2026-12-04T10:00:00Z");

function folder(): string {
  return mkdtempSync(join(tmpdir(), "lookout-log-"));
}

function logOf(stateDirectory: string, now = NOW) {
  return createLog({ stateDirectory, now: () => now, pid: 42, command: "view" });
}

function lines(stateDirectory: string): Record<string, any>[] {
  return readFileSync(join(stateDirectory, "lookout-2026-12-04.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test("a record is one JSON line in the file of its UTC day", () => {
  const dir = folder();
  logOf(dir).write("lookout.view.fix.opened", "opened", { "repository.id": "a", space: "s" });
  const [record] = lines(dir);
  assert.equal(record!.Timestamp, "2026-12-04T10:00:00Z");
  assert.deepEqual(record!.Attributes, {
    "event.name": "lookout.view.fix.opened",
    "lookout.command": "view",
    "process.pid": 42,
    "repository.id": "a",
    space: "s",
  });
});

test("the file date is the UTC date", () => {
  const dir = folder();
  logOf(dir, new Date("2026-12-04T23:59:59Z")).write("lookout.view.fix.opened", "x", {});
  logOf(dir, new Date("2026-12-05T00:00:00Z")).write("lookout.view.fix.opened", "x", {});
  assert.deepEqual(readdirSync(dir).sort(), ["lookout-2026-12-04.jsonl", "lookout-2026-12-05.jsonl"]);
});

test("a 20 KiB standard error keeps its last 16 KiB and truncated: true", () => {
  const dir = folder();
  const stderr = "a".repeat(4096) + "b".repeat(16 * 1024);
  logOf(dir).write("lookout.view.check.failed", "failed", { "process.command_args": [], stderr });
  const { Attributes } = lines(dir)[0]!;
  assert.equal(Attributes.stderr, "b".repeat(16 * 1024));
  assert.equal(Attributes.truncated, true);
});

test("a text of 16 KiB or less is kept whole without truncated", () => {
  const dir = folder();
  logOf(dir).write("lookout.view.check.failed", "failed", { stderr: "a".repeat(16 * 1024) });
  const { Attributes } = lines(dir)[0]!;
  assert.equal(Attributes.stderr.length, 16 * 1024);
  assert.equal("truncated" in Attributes, false);
});

test("URL user information is replaced by ***", () => {
  const dir = folder();
  logOf(dir).write("lookout.repository.check_failed", "failed", {
    reason: "clone https://user:token@example.com/r.git failed; ssh://git@host/x",
  });
  assert.equal(
    lines(dir)[0]!.Attributes.reason,
    "clone https://***@example.com/r.git failed; ssh://***@host/x",
  );
});

test("the first record removes only log files older than the last 14 UTC days", () => {
  const dir = folder();
  const names = [
    "lookout-2026-12-04.jsonl",
    "lookout-2026-11-21.jsonl", // 13 days ago
    "lookout-2026-11-20.jsonl", // 14 days ago
    "lookout-2026-11-04.jsonl", // 30 days ago
    "readiness.json",
    "notes.txt",
  ];
  for (const name of names) {
    writeFileSync(join(dir, name), "{}\n");
  }
  logOf(dir).write("lookout.view.fix.opened", "x", {});
  assert.deepEqual(readdirSync(dir).sort(), [
    "lookout-2026-11-21.jsonl",
    "lookout-2026-12-04.jsonl",
    "notes.txt",
    "readiness.json",
  ]);
});

test("a folder at the log path or a read-only state folder throws nothing", () => {
  const dir = folder();
  mkdirSync(join(dir, "lookout-2026-12-04.jsonl"));
  logOf(dir).write("lookout.view.fix.opened", "x", {});

  const locked = folder();
  chmodSync(locked, 0o500);
  try {
    logOf(locked).write("lookout.view.fix.opened", "x", {});
    logOf(join(locked, "missing")).write("lookout.view.fix.opened", "x", {});
  } finally {
    chmodSync(locked, 0o700);
    rmSync(locked, { recursive: true });
  }
});

test("two processes appending 200 records each leave 400 parseable lines", async () => {
  const dir = folder();
  const worker = join(import.meta.dirname, "append-worker.ts");
  const run = () =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [worker, dir, "200"], { stdio: "inherit" });
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    });
  await Promise.all([run(), run()]);
  const all = lines(dir);
  assert.equal(all.length, 400);
  assert.ok(all.every((record) => record.Attributes["event.name"] === "lookout.view.check.failed"));
});
