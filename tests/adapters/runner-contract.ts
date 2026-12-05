// The contract of the Runner port that reaches Charts: a command runs to its
// end with the working folder, environment, and timeout given, and gives its
// exit code and output; a missing command or a timeout gives a failing code
// and a reason. The fake Charts runner runs it next to the real runner.

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Runner } from "../../src/readiness/types.ts";

export function runnerContract(name: string, runner: () => Runner): void {
  async function withScript(source: string, body: (script: string, directory: string) => void): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), "lookout-runner-contract-"));
    try {
      const script = join(directory, "script.mjs");
      await writeFile(script, source);
      body(script, directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  test(`${name}: gives the exit code, standard output, and standard error`, () =>
    withScript('process.stdout.write("out"); process.stderr.write("err"); process.exitCode = 2;', (script) => {
      assert.deepEqual(runner().run(process.execPath, [script]), { code: 2, stdout: "out", stderr: "err" });
    }));

  test(`${name}: runs in the working folder with the environment given`, () =>
    withScript(
      "process.stdout.write(JSON.stringify([process.cwd(), process.env.LOOKOUT_CONTRACT]));",
      (script, directory) => {
        const result = runner().run(process.execPath, [script], {
          cwd: directory,
          env: { ...process.env, LOOKOUT_CONTRACT: "set" },
        });
        assert.equal(result.code, 0, result.stderr);
        const [cwd, value] = JSON.parse(result.stdout) as [string, string];
        assert.equal(cwd.endsWith(directory.split("/").at(-1)!), true);
        assert.equal(value, "set");
      },
    ));

  test(`${name}: a command past its timeout fails with a non-zero code and a reason`, () =>
    withScript("setTimeout(() => {}, 10_000);", (script) => {
      const result = runner().run(process.execPath, [script], { timeoutMs: 200 });
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /ETIMEDOUT/);
    }));

  test(`${name}: a missing command fails with code 1 and ENOENT`, () => {
    const result = runner().run("lookout-contract-missing-command", []);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /ENOENT/);
  });
}
