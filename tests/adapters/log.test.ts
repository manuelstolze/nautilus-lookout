import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { runCli } from "../../src/adapters/cli.ts";
import { chartsRunner } from "./fake-charts.ts";

const NOW = "2026-12-04T12:00:00.000Z";

function record(timestamp: string, name: string, body: string, attributes: Record<string, unknown> = {}): string {
  return JSON.stringify({
    Timestamp: timestamp,
    SeverityText: "INFO",
    SeverityNumber: 9,
    Body: body,
    Attributes: { "event.name": name, "lookout.command": "check", "process.pid": 1, ...attributes },
  });
}

const TODAY = [
  record("2026-12-04T10:00:00Z", "lookout.repository.checked", "alpha is ready", { "repository.id": "alpha" }),
  record("2026-12-04T10:00:02Z", "lookout.check.completed", "Checked 1 repositories"),
];

async function withState(
  files: Record<string, string>,
  body: (
    run: (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>,
    state: string,
  ) => Promise<void>,
  createState = true,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "lookout-log-cli-"));
  try {
    const state = join(directory, "state");
    if (createState) {
      await mkdir(state);
      for (const [name, content] of Object.entries(files)) await writeFile(join(state, name), content);
    }
    await body(async (args) => {
      let stdout = "";
      let stderr = "";
      const code = await runCli(args, {
        info: { module: "lookout", version: "2.1.0" },
        runner: chartsRunner(),
        environment: {},
        homeDirectory: directory,
        stateDirectory: state,
        now: () => new Date(NOW),
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      });
      return { code, stdout, stderr };
    }, state);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("lookout log", () => {
  test("prints today's records as readable lines", async () => {
    await withState({ "lookout-2026-12-04.jsonl": `${TODAY.join("\n")}\n` }, async (run) => {
      const result = await run(["log"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(
        result.stdout,
        [
          "2026-12-04T10:00:00Z alpha repository.checked alpha is ready",
          "2026-12-04T10:00:02Z lookout check.completed Checked 1 repositories",
          "",
        ].join("\n"),
      );
      assert.equal(result.stderr, "");
    });
  });

  test("--json prints the stored lines unchanged", async () => {
    await withState({ "lookout-2026-12-04.jsonl": `${TODAY.join("\n")}\n` }, async (run) => {
      const result = await run(["log", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${TODAY.join("\n")}\n`);
    });
  });

  test("--date prints a kept earlier day", async () => {
    const earlier = record("2026-12-01T08:00:00Z", "lookout.check.failed", "Charts is not available");
    await withState(
      { "lookout-2026-12-04.jsonl": `${TODAY.join("\n")}\n`, "lookout-2026-12-01.jsonl": `${earlier}\n` },
      async (run) => {
        const result = await run(["log", "--date", "2026-12-01"]);
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, "2026-12-01T08:00:00Z lookout check.failed Charts is not available\n");
        assert.equal((await run(["log", "--date", "2026-12-01", "--json"])).stdout, `${earlier}\n`);
      },
    );
  });

  test("a bad date, a day without a file, an unknown option, a missing value, and an extra argument are usage errors", async () => {
    await withState({ "lookout-2026-12-04.jsonl": `${TODAY.join("\n")}\n` }, async (run) => {
      for (const args of [
        ["log", "--date", "2026-13-01"],
        ["log", "--date", "yesterday"],
        ["log", "--date", "2026-02-30"],
        ["log", "--date", "2026-11-01"],
        ["log", "--bogus"],
        ["log", "--date"],
        ["log", "extra"],
      ]) {
        const text = await run(args);
        assert.equal(text.code, 1, args.join(" "));
        assert.equal(text.stdout, "");
        assert.notEqual(text.stderr, "");
        const json = await run([...args, "--json"]);
        assert.equal(json.code, 1, args.join(" "));
        assert.equal(JSON.parse(json.stdout).error.code, "usage");
      }
      const noValue = await run(["log", "--date", "--json"]);
      assert.equal(noValue.code, 1);
      assert.equal(JSON.parse(noValue.stdout).error.code, "usage");
    });
  });

  test("a corrupt line prints as <unreadable line N> and the rest still prints", async () => {
    const content = `${TODAY[0]}\nnot json\n{"a":1}\n\n${TODAY[1]}\n`;
    await withState({ "lookout-2026-12-04.jsonl": content }, async (run) => {
      const text = await run(["log"]);
      assert.equal(text.code, 0);
      assert.equal(
        text.stdout,
        [
          "2026-12-04T10:00:00Z alpha repository.checked alpha is ready",
          "<unreadable line 2>",
          "<unreadable line 3>",
          "2026-12-04T10:00:02Z lookout check.completed Checked 1 repositories",
          "",
        ].join("\n"),
      );
      const json = await run(["log", "--json"]);
      assert.equal(json.code, 0);
      assert.equal(json.stdout, `${TODAY[0]}\n${TODAY[1]}\n`);
      assert.equal(json.stderr, "<unreadable line 2>\n<unreadable line 3>\n");
    });
  });

  test("with no state folder or no file for today it prints nothing, exits 0, and creates nothing", async () => {
    await withState(
      {},
      async (run, state) => {
        for (const args of [["log"], ["log", "--json"]]) {
          const result = await run(args);
          assert.deepEqual(result, { code: 0, stdout: "", stderr: "" });
        }
        assert.equal(existsSync(state), false);
      },
      false,
    );
    await withState({ "readiness.json": "{}" }, async (run, state) => {
      assert.deepEqual(await run(["log"]), { code: 0, stdout: "", stderr: "" });
      assert.deepEqual(await readdir(state), ["readiness.json"]);
    });
  });

  test("prints its usage with --help", async () => {
    await withState({}, async (run) => {
      const result = await run(["log", "--help"]);
      assert.equal(result.code, 0);
      assert.match(result.stdout, /^Usage: lookout log \[--date <YYYY-MM-DD>\] \[--json\]/);
    });
  });
});
