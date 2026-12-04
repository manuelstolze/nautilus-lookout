// The fix child: `bridge specify <id> --readiness --json`, one at a time,
// with the space from its JSON or the first stderr line of a failure.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckChild } from "../../src/view/check.ts";
import { createFixController } from "../../src/view/fix.ts";
import { FakeChild } from "./fake-child.ts";

function controller(children: FakeChild[], calls: Array<{ command: string; args: string[] }> = []) {
  return createFixController({
    command: "node",
    prefix: ["/bridge/bin/bridge.js"],
    spawn: (command, args) => {
      calls.push({ command, args });
      const child = new FakeChild();
      children.push(child);
      return child as unknown as CheckChild;
    },
  });
}

test("runs bridge specify <id> --readiness --json after the command's prefix, one at a time", async () => {
  const children: FakeChild[] = [];
  const calls: Array<{ command: string; args: string[] }> = [];
  const fix = controller(children, calls);
  const completion = fix.start("alpha");
  assert.ok(completion);
  assert.equal(fix.running(), true);
  assert.equal(fix.start("beta"), undefined, "a second start waits for the first run");
  assert.deepEqual(calls, [{ command: "node", args: ["/bridge/bin/bridge.js", "specify", "alpha", "--readiness", "--json"] }]);
  children[0].stdout.emit("data", '{"repository":"alpha","backend":"herdr-core",');
  children[0].stdout.emit("data", '"harness_type":"claude","space":"nautilus-alpha"}\n');
  children[0].exit(0);
  assert.deepEqual(await completion, { status: "opened", space: "nautilus-alpha" });
  assert.equal(fix.running(), false);
});

test("a failed run gives the first stderr line, a --json error, or the exit code", async () => {
  const children: FakeChild[] = [];
  const fix = controller(children);
  const first = fix.start("alpha");
  children[0].stderr.emit("data", "\nCharts lists no local path for alpha\nmore detail\n");
  children[0].exit(1);
  assert.deepEqual(await first, { status: "failed", reason: "Charts lists no local path for alpha" });

  const second = fix.start("alpha");
  children[1].stdout.emit("data", '{"error":{"code":"not-found","message":"no repository alpha"}}');
  children[1].exit(2);
  assert.deepEqual(await second, { status: "failed", reason: "no repository alpha" });

  const third = fix.start("alpha");
  children[2].exit(3);
  assert.deepEqual(await third, { status: "failed", reason: "bridge specify exited with code 3" });
});

test("a spawn error fails the run without blocking the next one", async () => {
  const fix = createFixController({ spawn: () => { throw new Error("spawn bridge ENOENT"); } });
  assert.deepEqual(await fix.start("alpha"), { status: "failed", reason: "spawn bridge ENOENT" });
  assert.equal(fix.running(), false);
});

test("stop sends SIGTERM and waits until the fix child exits", async () => {
  const children: FakeChild[] = [];
  const fix = controller(children);
  const completion = fix.start("alpha");
  let stopped = false;
  const stopping = fix.stop().then(() => { stopped = true; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(children[0].killCalls, ["SIGTERM"]);
  assert.equal(stopped, false, "stop waits for the exit");
  children[0].exit(null, "SIGTERM");
  await stopping;
  assert.deepEqual(await completion, { status: "stopped" });
});

test("onFailure gets the whole stderr and the exit code of a failed run, and nothing for success or stop", async () => {
  const failures: unknown[] = [];
  const children: FakeChild[] = [];
  const fix = createFixController({
    spawn: () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as CheckChild;
    },
    onFailure: (failure) => failures.push(failure),
  });
  const failed = fix.start("alpha");
  children[0].stderr.emit("data", "one\ntwo\nthree\n");
  children[0].exit(2);
  await failed;
  assert.deepEqual(failures, [{ id: "alpha", code: 2, signal: null, stderr: "one\ntwo\nthree\n" }]);

  const opened = fix.start("alpha");
  children[1].stdout.emit("data", '{"space":"s"}');
  children[1].exit(0);
  await opened;

  const running = fix.start("beta");
  const stopping = fix.stop();
  children[2].exit(null, "SIGTERM");
  await Promise.all([running, stopping]);
  assert.equal(failures.length, 1);
});
