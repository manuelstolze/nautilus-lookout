import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { runCli, type CliDependencies } from "../../src/adapters/cli.ts";
import type { GitRunner } from "../../src/readiness/readers.ts";
import type { Environment } from "../../src/readiness/types.ts";
import { chartsRunner, writeFakeCharts, type Catalogs } from "./fake-charts.ts";

const readyFiles: Record<string, string> = {
  "README.md": "Project README\n",
  "CONTRIBUTING.md": "Contribution guide\n",
  "AGENTS.md": "Agent instructions\n",
};

/** A Git that reads `readyFiles` from any clone. */
const readyGit: GitRunner = async (_command, args) => {
  if (args[0] === "ls-tree" && args.includes("docs/adr/")) return { code: 0, stdout: "", stderr: "" };
  if (args[0] === "ls-tree") {
    const tree = Object.keys(readyFiles).map((path) => `100644 blob ${"a".repeat(40)}\t${path}\0`).join("");
    return { code: 0, stdout: tree, stderr: "" };
  }
  if (args[0] === "cat-file") {
    const object = args.at(-1) ?? "";
    return { code: 0, stdout: readyFiles[object.slice(object.indexOf(":") + 1)] ?? "", stderr: "" };
  }
  return { code: 0, stdout: "", stderr: "" };
};

type Run = { code: number; stdout: string; stderr: string; state: string };

async function withCharts(
  catalogs: Catalogs | undefined,
  body: (
    run: (args: string[], options?: { environment?: Environment; git?: GitRunner; now?: string }) => Promise<Run>,
    charts: string,
  ) => Promise<void>,
  version = "3.0.0",
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "lookout-check-test-"));
  try {
    const charts = join(directory, "charts");
    if (catalogs !== undefined) await writeFakeCharts(charts, catalogs, version);
    const temporaryDirectory = join(directory, "tmp");
    await mkdir(temporaryDirectory);
    const state = join(directory, "state");
    await body(async (args, options = {}) => {
      let stdout = "";
      let stderr = "";
      const dependencies: CliDependencies = {
        info: { module: "lookout", version: "1.0.0" },
        runner: chartsRunner(),
        environment: options.environment ?? { NAUTILUS_CHARTS: charts },
        homeDirectory: directory,
        stateDirectory: state,
        readers: { temporaryDirectory, git: options.git ?? readyGit },
        now: () => new Date(options.now ?? "2026-11-28T12:00:00.000Z"),
        stdout: (text) => { stdout += text; },
        stderr: (text) => { stderr += text; },
      };
      const code = await runCli(args, dependencies);
      assert.deepEqual(await readdir(temporaryDirectory), [], "no temporary clone is left");
      return { code, stdout, stderr, state };
    }, charts);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const twoRepositories: Catalogs = {
  private: [{ type: "repository", id: "alpha", remote: "https://example.test/alpha.git", "default-branch": "main" }],
  work: [{ type: "system", id: "platform" }, { type: "repository", id: "beta" }],
};

const HEADER = "Repository ID | Status | Passed | README.md | CONTRIBUTING.md | AGENTS.md or CLAUDE.md"
  + " | GLOSSARY.md or GLOSSARY-MAP.md | docs/adr/ contains a file | CONSTITUTION.md";
const TOTALS = "Totals: ready 1, partly ready 0, not ready 0, check failed 0, not checked 1";

describe("lookout check", () => {
  test("prints the Bridge's text rows and totals with check marks", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stderr, "");
      assert.equal(result.stdout, [
        HEADER,
        "alpha | ready | 3/6 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗",
        "beta | not checked | 0/6 | ✗ | ✗ | ✗ | ✗ | ✗ | ✗",
        TOTALS,
        "",
      ].join("\n"));
    });
  });

  test("prints yes and no instead of marks when NO_COLOR is set, even empty", async () => {
    await withCharts(twoRepositories, async (run, charts) => {
      for (const value of ["1", ""]) {
        const result = await run(["check"], { environment: { NAUTILUS_CHARTS: charts, NO_COLOR: value } });
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, [
          HEADER,
          "alpha | ready | 3/6 | yes | yes | yes | no | no | no",
          "beta | not checked | 0/6 | no | no | no | no | no | no",
          TOTALS,
          "",
        ].join("\n"));
      }
    });
  });

  test("prints only the report with --json, the same report it saves", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["--json", "check"]);
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as Record<string, unknown>;
      assert.deepEqual(Object.keys(report), ["checked_at", "totals", "repositories"]);
      assert.equal(report.checked_at, "2026-11-28T12:00:00.000Z");
      assert.deepEqual(report.totals, { ready: 1, partly_ready: 0, not_ready: 0, check_failed: 0, not_checked: 1 });
      assert.deepEqual((report.repositories as Array<{ id: string; reason?: string }>).map(({ id, reason }) => [id, reason]), [
        ["alpha", undefined],
        ["beta", "no usable local path in Charts"],
      ]);
      assert.equal(await readFile(join(result.state, "readiness.json"), "utf8"), result.stdout);
    });
  });

  test("gives every row of a full check the report's checked_at", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as { checked_at: string; repositories: Array<{ checked_at: string }> };
      assert.deepEqual(report.repositories.map((repository) => repository.checked_at), [report.checked_at, report.checked_at]);
    });
  });

  test("exits 1 with the reason when charts is not on PATH", async () => {
    await withCharts(undefined, async (run) => {
      const text = await run(["check"], { environment: { PATH: "" } });
      assert.equal(text.code, 1);
      assert.equal(text.stdout, "");
      assert.equal(text.stderr, "Charts is not available at charts\n");
      const json = await run(["check", "--json"], { environment: { PATH: "" } });
      assert.equal(json.code, 1);
      assert.deepEqual(JSON.parse(json.stdout), {
        error: { code: "external", message: "Charts is not available at charts", details: { module: "charts", path: "charts" } },
      });
      assert.equal(existsSync(json.state), false);
    });
  });

  test("exits 1 with the reason when NAUTILUS_CHARTS names a folder without Charts", async () => {
    await withCharts(undefined, async (run) => {
      const result = await run(["check"], { environment: { NAUTILUS_CHARTS: "/nonexistent/charts" } });
      assert.equal(result.code, 1);
      assert.equal(result.stderr, "Charts is not available at /nonexistent/charts/bin/charts.js\n");
    });
  });

  test("exits 1 with the reason when Charts reports an unsupported version", async () => {
    await withCharts(twoRepositories, async (run) => {
      const text = await run(["check"]);
      assert.equal(text.code, 1);
      assert.equal(text.stderr, "Charts version 2.4.0 is not supported. version 2.4.0 is outside supported range ^3.0\n");
      const json = await run(["check", "--json"]);
      assert.equal(json.code, 1);
      assert.deepEqual(JSON.parse(json.stdout).error.details, { module: "charts", version: "2.4.0", supported_range: "^3.0" });
      assert.equal(JSON.parse(json.stdout).error.code, "module-version-unsupported");
      assert.equal(existsSync(json.state), false);
    }, "2.4.0");
  });

  test("exits 0 when a repository is check failed, with the Git reason", async () => {
    const catalogs: Catalogs = {
      private: [{ type: "repository", id: "gone", remote: "/nonexistent/gone.git" }, { type: "repository", id: "beta" }],
    };
    await withCharts(catalogs, async (run) => {
      const failingGit: GitRunner = async (_command, args) => args[0] === "clone"
        ? { code: 128, stdout: "", stderr: "fatal: repository '/nonexistent/gone.git' does not exist\n" }
        : { code: 1, stdout: "", stderr: "unexpected Git command" };
      const result = await run(["check", "--json"], { git: failingGit });
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        totals: Record<string, number>;
        repositories: Array<{ id: string; status: string; passed: number; checks: Array<{ passed: boolean }>; reason?: string }>;
      };
      assert.deepEqual(report.totals, { ready: 0, partly_ready: 0, not_ready: 0, check_failed: 1, not_checked: 1 });
      const [gone] = report.repositories;
      assert.deepEqual([gone?.id, gone?.status, gone?.passed], ["gone", "check failed", 0]);
      assert.ok(gone?.checks.every((check) => !check.passed));
      assert.equal(gone?.reason, "fatal: repository '/nonexistent/gone.git' does not exist");
    });
  });

  test("reports a clone that would ask for a password as check failed, without a prompt", async () => {
    const catalogs: Catalogs = { private: [{ type: "repository", id: "secret", remote: "https://example.test/secret.git" }] };
    await withCharts(catalogs, async (run) => {
      const promptingGit: GitRunner = async (_command, args, options) => {
        if (args[0] !== "clone") return { code: 1, stdout: "", stderr: "unexpected Git command" };
        assert.equal(options.env.GIT_TERMINAL_PROMPT, "0");
        assert.equal(options.env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
        return { code: 128, stdout: "", stderr: "fatal: could not read Username for 'https://example.test': terminal prompts disabled\n" };
      };
      const result = await run(["check", "--json"], { git: promptingGit });
      assert.equal(result.code, 0, result.stderr);
      const [repository] = (JSON.parse(result.stdout) as { repositories: Array<{ status: string; reason?: string }> }).repositories;
      assert.equal(repository?.status, "check failed");
      assert.match(repository?.reason ?? "", /terminal prompts disabled/);
    });
  });

  test("reports an empty catalog as an empty report", async () => {
    await withCharts({ private: [] }, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${HEADER}\nTotals: ready 0, partly ready 0, not ready 0, check failed 0, not checked 0\n`);
    });
  });

  test("exits 1 with the Charts reason when no catalogs are registered", async () => {
    await withCharts({}, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 1);
      assert.equal(
        result.stderr,
        "charts catalog list failed: No catalogs are registered. Run `charts catalog create` or `charts catalog clone` first.\n",
      );
    });
  });

  test("refuses unknown options and commands with a usage error", async () => {
    await withCharts(twoRepositories, async (run) => {
      const option = await run(["check", "--all", "--json"]);
      assert.equal(option.code, 1);
      assert.deepEqual(JSON.parse(option.stdout).error, { code: "usage", message: "unknown option: --all", details: {} });
      const twice = await run(["check", "--json", "--json"]);
      assert.equal(twice.code, 1);
      const command = await run(["readiness"]);
      assert.equal(command.code, 1);
      assert.match(command.stderr, /^usage: lookout <check/);
    });
  });

  test("prints its usage with --help", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check", "--help"]);
      assert.equal(result.code, 0);
      assert.match(result.stdout, /^Usage: lookout check \[<id>\] \[--json\]\n/);
    });
  });
});

/** A Git that reads `readyFiles` without CONTRIBUTING.md, so a ready repository becomes partly ready. */
const partlyGit: GitRunner = async (command, args, options) => {
  if (args[0] === "cat-file" && (args.at(-1) ?? "").endsWith(":CONTRIBUTING.md")) return { code: 0, stdout: "", stderr: "" };
  return readyGit(command, args, options);
};

const threeRepositories: Catalogs = {
  private: [
    { type: "repository", id: "alpha", remote: "https://example.test/alpha.git" },
    { type: "repository", id: "beta", remote: "https://example.test/beta.git" },
    { type: "repository", id: "gamma", remote: "https://example.test/gamma.git" },
  ],
  work: [{ type: "system", id: "platform" }],
};

type SavedRow = { id: string; status: string; checked_at: string };
type SavedReport = { checked_at: string; totals: Record<string, number>; repositories: SavedRow[] };

describe("lookout check <id>", () => {
  test("replaces only that row and its checked_at, and prints the row object with --json", async () => {
    await withCharts(threeRepositories, async (run) => {
      const full = await run(["check", "--json"]);
      assert.equal(full.code, 0, full.stderr);
      const path = join(full.state, "readiness.json");
      const before = JSON.parse(await readFile(path, "utf8")) as SavedReport;

      const one = await run(["check", "beta", "--json"], { git: partlyGit, now: "2026-11-29T08:30:00.000Z" });
      assert.equal(one.code, 0, one.stderr);
      const after = JSON.parse(await readFile(path, "utf8")) as SavedReport;
      const row = JSON.parse(one.stdout) as SavedRow;
      assert.deepEqual(row, after.repositories[1]);
      assert.deepEqual([row.id, row.status, row.checked_at], ["beta", "partly ready", "2026-11-29T08:30:00.000Z"]);

      assert.equal(after.checked_at, before.checked_at);
      assert.deepEqual(after.repositories.map(({ id }) => id), ["alpha", "beta", "gamma"]);
      for (const index of [0, 2]) {
        assert.equal(JSON.stringify(after.repositories[index]), JSON.stringify(before.repositories[index]));
      }
      assert.deepEqual(after.totals, { ready: 2, partly_ready: 1, not_ready: 0, check_failed: 0, not_checked: 0 });
      assert.deepEqual(await readdir(full.state), ["readiness.json"]);
    });
  });

  test("prints the heading and the row as text", async () => {
    await withCharts(threeRepositories, async (run) => {
      assert.equal((await run(["check"])).code, 0);
      const result = await run(["check", "gamma"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${HEADER}\ngamma | ready | 3/6 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗\n`);
    });
  });

  test("exits 1 with unknown-repository when Charts does not list the ID as a repository", async () => {
    await withCharts(threeRepositories, async (run) => {
      assert.equal((await run(["check"])).code, 0);
      const path = join((await run(["show"])).state, "readiness.json");
      const saved = await readFile(path, "utf8");
      for (const id of ["delta", "platform"]) {
        const json = await run(["check", id, "--json"]);
        assert.equal(json.code, 1);
        assert.equal(JSON.parse(json.stdout).error.code, "unknown-repository");
        const text = await run(["check", id]);
        assert.equal(text.code, 1);
        assert.match(text.stderr, new RegExp(`Charts does not list a repository with the ID ${id}`));
      }
      assert.equal(await readFile(path, "utf8"), saved);
    });
  });

  test("exits 1 with no-report and the hint when no report is saved, creating no file", async () => {
    await withCharts(threeRepositories, async (run) => {
      const json = await run(["check", "alpha", "--json"]);
      assert.equal(json.code, 1);
      assert.deepEqual(JSON.parse(json.stdout).error, {
        code: "no-report",
        message: "No readiness report yet; run `lookout check` first.",
        details: {},
      });
      const text = await run(["check", "alpha"]);
      assert.equal(text.code, 1);
      assert.equal(text.stderr, "No readiness report yet; run `lookout check` first.\n");
      assert.equal(existsSync(json.state), false);
    });
  });

  test("refuses more than one ID", async () => {
    await withCharts(threeRepositories, async (run) => {
      const result = await run(["check", "alpha", "beta", "--json"]);
      assert.equal(result.code, 1);
      assert.equal(JSON.parse(result.stdout).error.code, "usage");
    });
  });
});
