// Ported from the Bridge's readiness-check.test.ts, with the Lookout's
// commands and the re-check of one repository.

import assert from "node:assert/strict";
import test from "node:test";
import { createCheckController, type CheckChild, type CheckSpawnOptions } from "../../src/view/check.ts";
import { FakeChild } from "./fake-child.ts";

function asChild(child: FakeChild): CheckChild {
  return child as unknown as CheckChild;
}

test("starts one lookout check child and ignores another start until it exits", async () => {
  const child = new FakeChild();
  const calls: Array<{ command: string; args: string[]; options: CheckSpawnOptions }> = [];
  const controller = createCheckController({
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return asChild(child);
    },
  });

  const completed = controller.start();
  assert.ok(completed);
  assert.deepEqual(controller.state(), { status: "checking" });
  assert.equal(controller.start(), undefined);
  assert.equal(controller.start("alpha"), undefined, "a re-check does not start while a check runs");
  assert.deepEqual(calls, [{
    command: "lookout",
    args: ["check", "--json"],
    options: { stdio: ["ignore", "pipe", "pipe"] },
  }]);

  child.exit(0);
  await completed;
  assert.deepEqual(controller.state(), { status: "idle" });
});

test("a re-check runs lookout check <id> --json, after the command's own prefix", async () => {
  const calls: Array<{ command: string; args: string[] }> = [];
  const child = new FakeChild();
  const controller = createCheckController({
    command: "/usr/bin/node",
    prefix: ["/opt/lookout/bin/lookout.js"],
    spawn: (command, args) => {
      calls.push({ command, args });
      return asChild(child);
    },
  });
  const completed = controller.start("nautilus-lookout");
  child.exit(0);
  await completed;
  assert.deepEqual(calls, [{ command: "/usr/bin/node", args: ["/opt/lookout/bin/lookout.js", "check", "nautilus-lookout", "--json"] }]);
});

test("shows the last stderr line after a failed check", async () => {
  const child = new FakeChild();
  const controller = createCheckController({ spawn: () => asChild(child) });
  const completed = controller.start();
  assert.ok(completed);

  child.stderr.emit("data", "first message\nlast failure\n");
  child.exit(1);
  await completed;

  assert.deepEqual(controller.state(), { status: "error", reason: "last failure" });
});

test("shows the message of a --json error when stderr is empty, or the exit code", async () => {
  const json = new FakeChild();
  const controller = createCheckController({ spawn: () => asChild(json) });
  const completed = controller.start("gone");
  json.stdout.emit("data", '{"error":{"code":"unknown-repository","message":"Charts does not list a repository with the ID gone","details":{}}}\n');
  json.exit(1);
  await completed;
  assert.deepEqual(controller.state(), { status: "error", reason: "Charts does not list a repository with the ID gone" });

  const silent = new FakeChild();
  const other = createCheckController({ spawn: () => asChild(silent) });
  const done = other.start();
  silent.exit(2);
  await done;
  assert.deepEqual(other.state(), { status: "error", reason: "lookout check exited with code 2" });
});

test("stop sends SIGTERM and waits until the check child exits", async () => {
  const child = new FakeChild();
  const controller = createCheckController({ spawn: () => asChild(child) });
  const completed = controller.start();
  assert.ok(completed);
  const stopped = controller.stop();

  assert.strictEqual(stopped, completed);
  assert.deepEqual(child.killCalls, ["SIGTERM"]);
  assert.deepEqual(controller.state(), { status: "checking" });

  child.exit(null, "SIGTERM");
  await stopped;
  assert.deepEqual(controller.state(), { status: "idle" });
});

test("onFailure gets the whole stderr, the exit code, and the arguments of a failed child", async () => {
  const child = new FakeChild();
  const failures: unknown[] = [];
  const controller = createCheckController({ spawn: () => asChild(child), onFailure: (failure) => failures.push(failure) });
  const completed = controller.start("alpha");
  child.stderr.emit("data", "first\nsecond\nCharts is not available\n");
  child.exit(1);
  await completed;
  assert.deepEqual(failures, [{ args: ["check", "alpha", "--json"], code: 1, signal: null, stderr: "first\nsecond\nCharts is not available\n" }]);
  assert.deepEqual(controller.state(), { status: "error", reason: "Charts is not available" });
});

test("onFailure is not called for a success or a child stopped on close", async () => {
  const failures: unknown[] = [];
  const ok = new FakeChild();
  const first = createCheckController({ spawn: () => asChild(ok), onFailure: (failure) => failures.push(failure) });
  const done = first.start();
  ok.exit(0);
  await done;

  const stopped = new FakeChild();
  const second = createCheckController({ spawn: () => asChild(stopped), onFailure: (failure) => failures.push(failure) });
  const running = second.start();
  const stopping = second.stop();
  stopped.exit(null, "SIGTERM");
  await Promise.all([running, stopping]);
  assert.deepEqual(failures, []);
});

test("onFailure reports a signal and a child that could not start", async () => {
  const failures: Array<{ signal: unknown; error?: string }> = [];
  const child = new FakeChild();
  const signalled = createCheckController({ spawn: () => asChild(child), onFailure: (failure) => failures.push(failure) });
  const done = signalled.start();
  child.exit(null, "SIGKILL");
  await done;
  const broken = createCheckController({ spawn: () => { throw new Error("spawn ENOENT"); }, onFailure: (failure) => failures.push(failure) });
  await broken.start();
  assert.equal(failures[0]?.signal, "SIGKILL");
  assert.equal(failures[1]?.error, "spawn ENOENT");
});
