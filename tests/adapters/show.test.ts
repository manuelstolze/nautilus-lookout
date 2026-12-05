import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { NO_REPORT_HINT, runCli } from "../../src/adapters/cli.ts";
import type { GitRunner } from "../../src/readiness/readers.ts";
import type { Environment, Runner } from "../../src/readiness/types.ts";
import { chartsRunner, writeFakeCharts } from "./fake-charts.ts";

const noGit: GitRunner = async () => ({ code: 1, stdout: "", stderr: "Git must not run" });

/** A runner that fails the test when show tries to run Charts. */
const refusingRunner: Runner = {
  run(command) {
    throw new Error(`show must not run ${command}`);
  },
};

async function inState(
  body: (
    directory: string,
    run: (
      args: string[],
      runner?: Runner,
      environment?: Environment,
    ) => Promise<{
      code: number;
      stdout: string;
      stderr: string;
    }>,
  ) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "lookout-show-test-"));
  try {
    await body(
      directory,
      async (args, runner = refusingRunner, environment = { XDG_STATE_HOME: join(directory, "state") }) => {
        let stdout = "";
        let stderr = "";
        const code = await runCli(args, {
          info: { module: "lookout", version: "1.0.0" },
          runner,
          environment,
          homeDirectory: join(directory, "home"),
          readers: { git: noGit, temporaryDirectory: directory },
          now: () => new Date("2026-11-28T12:00:00.000Z"),
          stdout: (text) => {
            stdout += text;
          },
          stderr: (text) => {
            stderr += text;
          },
        });
        return { code, stdout, stderr };
      },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("lookout show", () => {
  test('prints the hint, or {"report": null} with --json, and exits 0 when no report is saved', async () => {
    await inState(async (_directory, run) => {
      assert.deepEqual(await run(["show"]), { code: 0, stdout: `${NO_REPORT_HINT}\n`, stderr: "" });
      assert.equal(NO_REPORT_HINT, "No readiness report yet; run `lookout check`.");
      const json = await run(["show", "--json"]);
      assert.equal(json.code, 0);
      assert.equal(json.stderr, "");
      assert.deepEqual(JSON.parse(json.stdout), { report: null });
    });
  });

  test("treats an unreadable saved report as no report", async () => {
    await inState(async (directory, run) => {
      await mkdir(join(directory, "state", "nautilus-lookout"), { recursive: true });
      await writeFile(join(directory, "state", "nautilus-lookout", "readiness.json"), "not JSON");
      assert.deepEqual(JSON.parse((await run(["show", "--json"])).stdout), { report: null });
    });
  });

  test("prints the report that the last check saved, in the same text and JSON, without checking", async () => {
    await inState(async (directory, run) => {
      const charts = join(directory, "charts");
      await writeFakeCharts(charts, {
        private: [
          { type: "repository", id: "alpha" },
          { type: "repository", id: "beta" },
        ],
      });
      const environment = { NAUTILUS_CHARTS: charts, XDG_STATE_HOME: join(directory, "state") };
      const checkedJson = await run(["check", "--json"], chartsRunner(), environment);
      assert.equal(checkedJson.code, 0, checkedJson.stderr);
      const checkedText = await run(["check"], chartsRunner(), environment);
      assert.equal(checkedText.code, 0, checkedText.stderr);
      const checkedPlain = await run(["check"], chartsRunner(), { ...environment, NO_COLOR: "1" });

      const shownJson = await run(["show", "--json"]);
      assert.equal(shownJson.code, 0, shownJson.stderr);
      assert.equal(shownJson.stdout, checkedJson.stdout);
      const shown = JSON.parse(shownJson.stdout) as { checked_at: string; repositories: Array<{ checked_at: string }> };
      assert.ok(shown.repositories.every((repository) => repository.checked_at === shown.checked_at));
      assert.equal(
        shownJson.stdout,
        await readFile(join(directory, "state", "nautilus-lookout", "readiness.json"), "utf8"),
      );
      assert.deepEqual(await run(["show"]), { code: 0, stdout: checkedText.stdout, stderr: "" });
      assert.deepEqual(
        await run(["show"], refusingRunner, { XDG_STATE_HOME: join(directory, "state"), NO_COLOR: "" }),
        {
          code: 0,
          stdout: checkedPlain.stdout,
          stderr: "",
        },
      );
    });
  });

  test("reads the report from ~/.local/state/nautilus-lookout without XDG_STATE_HOME", async () => {
    await inState(async (directory, run) => {
      const charts = join(directory, "charts");
      await writeFakeCharts(charts, { private: [{ type: "repository", id: "alpha" }] });
      const checked = await run(["check", "--json"], chartsRunner(), { NAUTILUS_CHARTS: charts });
      assert.equal(checked.code, 0, checked.stderr);
      assert.equal(
        await readFile(join(directory, "home", ".local", "state", "nautilus-lookout", "readiness.json"), "utf8"),
        checked.stdout,
      );
      assert.equal((await run(["show", "--json"], refusingRunner, {})).stdout, checked.stdout);
    });
  });

  test("refuses unknown options with a usage error", async () => {
    await inState(async (_directory, run) => {
      const result = await run(["show", "--all", "--json"]);
      assert.equal(result.code, 1);
      assert.deepEqual(JSON.parse(result.stdout).error, {
        code: "usage",
        message: "unknown option: --all",
        details: {},
      });
    });
  });
});
