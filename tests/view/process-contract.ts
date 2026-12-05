// The contract of the view's process port: a started process gives its
// output as data chunks and its exit code, SIGTERM ends one that waits, and
// a missing command reports an `error` event. The fake runs it next to the
// real port.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessHandle, ProcessOptions, ProcessStarter } from "../../src/adapters/processes.ts";

export type Command = [command: string, args: string[]];

export type ProcessSubject = {
  start: ProcessStarter;
  // A command that writes `stdout` and `stderr`, then exits with `code`.
  printing: (stdout: string, stderr: string, code: number) => Command;
  // A command that runs until SIGTERM ends it.
  waiting: () => Command;
  // A command that does not exist.
  missing: () => Command;
};

type Ending = { stdout: string; stderr: string; code: number | null; signal: NodeJS.Signals | null };

const OPTIONS: ProcessOptions = { stdio: ["ignore", "pipe", "pipe"] };

function ending(child: ProcessHandle): Promise<Ending> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ stdout, stderr, code, signal }));
  });
}

export function processContract(name: string, subject: () => ProcessSubject): void {
  test(`${name}: a started process gives its output and exit code`, async () => {
    const { start, printing } = subject();
    const [command, args] = printing("out\n", "err\n", 3);
    assert.deepEqual(await ending(start(command, args, OPTIONS)), {
      stdout: "out\n",
      stderr: "err\n",
      code: 3,
      signal: null,
    });
  });

  test(`${name}: SIGTERM ends a waiting process with the signal and no code`, async () => {
    const { start, waiting } = subject();
    const [command, args] = waiting();
    const child = start(command, args, OPTIONS);
    const ended = ending(child);
    assert.equal(child.kill("SIGTERM"), true);
    assert.deepEqual(await ended, { stdout: "", stderr: "", code: null, signal: "SIGTERM" });
  });

  test(`${name}: a missing command reports an error event with ENOENT`, async () => {
    const { start, missing } = subject();
    const [command, args] = missing();
    await assert.rejects(ending(start(command, args, OPTIONS)), { code: "ENOENT" });
  });
}
