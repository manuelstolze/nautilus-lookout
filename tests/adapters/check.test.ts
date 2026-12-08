import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { runCli, type CliDependencies } from "../../src/adapters/cli.ts";
import type { GitRunner } from "../../src/readiness/readers.ts";
import type { Environment } from "../../src/readiness/types.ts";
import { chartsRunner, writeFakeCharts, type Catalogs } from "./fake-charts.ts";
import { fakeTreeGit } from "../readiness/fake-git.ts";

const AGENTS = "Agent instructions.\n- [CONTRIBUTING.md](CONTRIBUTING.md): read before you commit.\nRun `npm test`.\n";

/** A `code` repository that passes every required check and fails adr, skills, and guidance-index: ready, 8 of 11. */
const readyFiles: Record<string, string> = {
  "README.md": "Project README\n",
  "CONTRIBUTING.md": "Contribution guide\n",
  "AGENTS.md": AGENTS,
  "GLOSSARY.md": "Terms\n",
  "CONSTITUTION.md": "Rules\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
};
const TOKENS = Math.ceil(AGENTS.length / 4);

/** A Git that reads `readyFiles`, with CLAUDE.md as a link to AGENTS.md, from any clone. */
const readyGit: GitRunner = fakeTreeGit(readyFiles, { "CLAUDE.md": "AGENTS.md" });

type Run = { code: number; stdout: string; stderr: string; state: string };

async function withCharts(
  catalogs: Catalogs | undefined,
  body: (
    run: (args: string[], options?: { environment?: Environment; git?: GitRunner; now?: string }) => Promise<Run>,
    charts: string,
  ) => Promise<void>,
  version = "4.0.0",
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
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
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
  work: [
    { type: "system", id: "platform" },
    { type: "repository", id: "beta" },
  ],
};

const HEADER =
  "Repository ID | Status | Profile | Passed | Guidance tokens | readme | contributing | guidance | glossary" +
  " | verify-command | guidance-ceiling | links | adr | skills | guidance-index | guidance-budget";
const TOTALS = "Totals: fully ready 0, ready 1, not ready 0, check failed 0, not checked 1";
const READY_ROW = `alpha | ready | code | 8/11 | ${TOKENS}/3000 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✓`;

describe("lookout check", () => {
  test("prints the Bridge's text rows and totals with check marks", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stderr, "");
      assert.equal(
        result.stdout,
        [
          HEADER,
          READY_ROW,
          "beta | not checked | code | 0/11 | – | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗",
          TOTALS,
          "",
        ].join("\n"),
      );
    });
  });

  test("prints yes and no instead of marks when NO_COLOR is set, even empty", async () => {
    await withCharts(twoRepositories, async (run, charts) => {
      for (const value of ["1", ""]) {
        const result = await run(["check"], { environment: { NAUTILUS_CHARTS: charts, NO_COLOR: value } });
        assert.equal(result.code, 0, result.stderr);
        assert.equal(
          result.stdout,
          [
            HEADER,
            READY_ROW.replaceAll("✓", "yes").replaceAll("✗", "no"),
            "beta | not checked | code | 0/11 | – | no | no | no | no | no | no | no | no | no | no | no",
            TOTALS,
            "",
          ].join("\n"),
        );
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
      assert.deepEqual(report.totals, { fully_ready: 0, ready: 1, not_ready: 0, check_failed: 0, not_checked: 1 });
      type Row = {
        id: string;
        reason?: string;
        profile: string;
        guidance_tokens: number | null;
        total: number;
        checks: unknown[];
      };
      const rows = report.repositories as Row[];
      assert.deepEqual(
        rows.map(({ id, reason, profile, guidance_tokens, total }) => [id, reason, profile, guidance_tokens, total]),
        [
          ["alpha", undefined, "code", TOKENS, 11],
          ["beta", "no usable local path in Charts", "code", null, 11],
        ],
      );
      assert.ok(rows.every((row) => row.checks.length === row.total));
      assert.doesNotMatch(result.stdout, /partly|CONSTITUTION/);
      assert.equal(await readFile(join(result.state, "readiness.json"), "utf8"), result.stdout);
    });
  });

  test("gives every row of a full check the report's checked_at", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as { checked_at: string; repositories: Array<{ checked_at: string }> };
      assert.deepEqual(
        report.repositories.map((repository) => repository.checked_at),
        [report.checked_at, report.checked_at],
      );
    });
  });

  test("exits 4 with the reason when charts is not on PATH", async () => {
    await withCharts(undefined, async (run) => {
      const text = await run(["check"], { environment: { PATH: "" } });
      assert.equal(text.code, 4);
      assert.equal(text.stdout, "");
      assert.equal(text.stderr, "Charts is not available at charts\n");
      const json = await run(["check", "--json"], { environment: { PATH: "" } });
      assert.equal(json.code, 4);
      assert.deepEqual(JSON.parse(json.stdout), {
        error: {
          code: "external",
          message: "Charts is not available at charts",
          details: { module: "charts", path: "charts" },
        },
      });
      assert.equal(existsSync(join(json.state, "readiness.json")), false);
    });
  });

  test("exits 4 with the reason when NAUTILUS_CHARTS names a folder without Charts", async () => {
    await withCharts(undefined, async (run) => {
      const result = await run(["check"], { environment: { NAUTILUS_CHARTS: "/nonexistent/charts" } });
      assert.equal(result.code, 4);
      assert.equal(result.stderr, "Charts is not available at /nonexistent/charts/bin/charts.js\n");
    });
  });

  for (const version of ["3.0.0", "5.0.0"]) {
    test(`exits 4 with the reason when Charts reports the unsupported version ${version}`, async () => {
      await withCharts(
        twoRepositories,
        async (run, charts) => {
          const text = await run(["check"]);
          assert.equal(text.code, 4);
          assert.equal(
            text.stderr,
            `Charts version ${version} is not supported. version ${version} is outside supported range ^4.0 || ^0.1. Update it with git pull && npm ci in ${charts}.\n`,
          );
          const json = await run(["check", "--json"]);
          assert.equal(json.code, 4);
          assert.deepEqual(JSON.parse(json.stdout).error.details, {
            module: "charts",
            version,
            supported_range: "^4.0 || ^0.1",
          });
          assert.equal(JSON.parse(json.stdout).error.code, "module-version-unsupported");
          assert.equal(existsSync(join(json.state, "readiness.json")), false);
        },
        version,
      );
    });
  }

  test("exits 0 when a repository is check failed, with the Git reason", async () => {
    const catalogs: Catalogs = {
      private: [
        { type: "repository", id: "gone", remote: "/nonexistent/gone.git" },
        { type: "repository", id: "beta" },
      ],
    };
    await withCharts(catalogs, async (run) => {
      const failingGit: GitRunner = async (_command, args) =>
        args[0] === "clone"
          ? { code: 128, stdout: "", stderr: "fatal: repository '/nonexistent/gone.git' does not exist\n" }
          : { code: 1, stdout: "", stderr: "unexpected Git command" };
      const result = await run(["check", "--json"], { git: failingGit });
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        totals: Record<string, number>;
        repositories: Array<{
          id: string;
          status: string;
          passed: number;
          checks: Array<{ passed: boolean }>;
          reason?: string;
        }>;
      };
      assert.deepEqual(report.totals, { fully_ready: 0, ready: 0, not_ready: 0, check_failed: 1, not_checked: 1 });
      const [gone] = report.repositories;
      assert.deepEqual([gone?.id, gone?.status, gone?.passed], ["gone", "check failed", 0]);
      assert.ok(gone?.checks.every((check) => !check.passed));
      assert.equal(gone?.reason, "fatal: repository '/nonexistent/gone.git' does not exist");
    });
  });

  test("reports a clone that would ask for a password as check failed, without a prompt", async () => {
    const catalogs: Catalogs = {
      private: [{ type: "repository", id: "secret", remote: "https://example.test/secret.git" }],
    };
    await withCharts(catalogs, async (run) => {
      const promptingGit: GitRunner = async (_command, args, options) => {
        if (args[0] !== "clone") return { code: 1, stdout: "", stderr: "unexpected Git command" };
        assert.equal(options.env.GIT_TERMINAL_PROMPT, "0");
        assert.equal(options.env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
        return {
          code: 128,
          stdout: "",
          stderr: "fatal: could not read Username for 'https://example.test': terminal prompts disabled\n",
        };
      };
      const result = await run(["check", "--json"], { git: promptingGit });
      assert.equal(result.code, 0, result.stderr);
      const [repository] = (JSON.parse(result.stdout) as { repositories: Array<{ status: string; reason?: string }> })
        .repositories;
      assert.equal(repository?.status, "check failed");
      assert.match(repository?.reason ?? "", /terminal prompts disabled/);
    });
  });

  test("reports an empty catalog as an empty report", async () => {
    await withCharts({ private: [] }, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(
        result.stdout,
        `${HEADER}\nTotals: fully ready 0, ready 0, not ready 0, check failed 0, not checked 0\n`,
      );
    });
  });

  test("exits 4 with the Charts reason when no catalogs are registered", async () => {
    await withCharts({}, async (run) => {
      const result = await run(["check"]);
      assert.equal(result.code, 4);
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
      assert.deepEqual(JSON.parse(option.stdout).error, {
        code: "usage",
        message: "unknown option: --all",
        details: {},
      });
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

/** A Git that reads `readyFiles` with an empty CONTRIBUTING.md, so a ready repository becomes not ready. */
const notReadyGit: GitRunner = fakeTreeGit({ ...readyFiles, "CONTRIBUTING.md": "" }, { "CLAUDE.md": "AGENTS.md" });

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

      const one = await run(["check", "beta", "--json"], { git: notReadyGit, now: "2026-11-29T08:30:00.000Z" });
      assert.equal(one.code, 0, one.stderr);
      const after = JSON.parse(await readFile(path, "utf8")) as SavedReport;
      const row = JSON.parse(one.stdout) as SavedRow;
      assert.deepEqual(row, after.repositories[1]);
      assert.deepEqual([row.id, row.status, row.checked_at], ["beta", "not ready", "2026-11-29T08:30:00.000Z"]);

      assert.equal(after.checked_at, before.checked_at);
      assert.deepEqual(
        after.repositories.map(({ id }) => id),
        ["alpha", "beta", "gamma"],
      );
      for (const index of [0, 2]) {
        assert.equal(JSON.stringify(after.repositories[index]), JSON.stringify(before.repositories[index]));
      }
      assert.deepEqual(after.totals, { fully_ready: 0, ready: 2, not_ready: 1, check_failed: 0, not_checked: 0 });
      assert.deepEqual(
        (await readdir(full.state)).filter((name) => !name.endsWith(".jsonl")),
        ["readiness.json"],
      );
    });
  });

  test("prints the heading and the row as text", async () => {
    await withCharts(threeRepositories, async (run) => {
      assert.equal((await run(["check"])).code, 0);
      const result = await run(["check", "gamma"]);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${HEADER}\n${READY_ROW.replace("alpha", "gamma")}\n`);
    });
  });

  test("exits 2 with unknown-repository when Charts does not list the ID as a repository", async () => {
    await withCharts(threeRepositories, async (run) => {
      assert.equal((await run(["check"])).code, 0);
      const path = join((await run(["show"])).state, "readiness.json");
      const saved = await readFile(path, "utf8");
      for (const id of ["delta", "platform"]) {
        const json = await run(["check", id, "--json"]);
        assert.equal(json.code, 2);
        assert.equal(JSON.parse(json.stdout).error.code, "unknown-repository");
        const text = await run(["check", id]);
        assert.equal(text.code, 2);
        assert.match(text.stderr, new RegExp(`Charts does not list a repository with the ID ${id}`));
      }
      assert.equal(await readFile(path, "utf8"), saved);
    });
  });

  test("exits 2 with no-report and the hint when no report is saved, creating no file", async () => {
    await withCharts(threeRepositories, async (run) => {
      const json = await run(["check", "alpha", "--json"]);
      assert.equal(json.code, 2);
      assert.deepEqual(JSON.parse(json.stdout).error, {
        code: "no-report",
        message: "No readiness report yet; run `lookout check` first.",
        details: {},
      });
      const text = await run(["check", "alpha"]);
      assert.equal(text.code, 2);
      assert.equal(text.stderr, "No readiness report yet; run `lookout check` first.\n");
      assert.equal(existsSync(join(json.state, "readiness.json")), false);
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

describe("lookout check: profiles and earlier reports", () => {
  const tagged: Catalogs = {
    private: [
      { type: "repository", id: "config-repo", remote: "https://example.test/config.git", tags: ["config"] },
      { type: "repository", id: "infra-repo", remote: "https://example.test/infra.git", tags: ["infrastructure"] },
    ],
  };

  test("gives each row the profile from its tags, counts only applicable checks, and marks the others –", async () => {
    await withCharts(tagged, async (run) => {
      const result = await run(["check", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout) as {
        repositories: Array<{
          id: string;
          profile: string;
          total: number;
          status: string;
          checks: Array<{ name: string }>;
        }>;
      };
      const config = report.repositories.find((row) => row.id === "config-repo");
      assert.equal(config?.profile, "config");
      assert.equal(config?.total, 8);
      assert.deepEqual(
        config?.checks.filter(({ name }) => ["glossary", "verify-command", "adr"].includes(name)),
        [],
      );
      assert.equal(report.repositories.find((row) => row.id === "infra-repo")?.profile, "infra");

      const text = await run(["show"]);
      assert.match(
        text.stdout,
        /^config-repo \| ready \| config \| 7\/8 \| \d+\/1500 \| ✓ \| ✓ \| ✓ \| – \| – \| ✓ \| ✓ \| – \| ✗ \| ✓ \| ✓$/m,
      );
    });
  });

  test("counts a saved 1.x report as no report: show says so and check <id> fails with no-report", async () => {
    await withCharts(twoRepositories, async (run) => {
      const state = (await run(["show"])).state;
      await mkdir(state, { recursive: true });
      const oldReport = {
        checked_at: "2026-11-27T08:00:00.000Z",
        totals: { ready: 1, partly_ready: 0, not_ready: 0, check_failed: 0, not_checked: 0 },
        repositories: [
          {
            id: "alpha",
            status: "ready",
            passed: 3,
            total: 6,
            checked_at: "2026-11-27T08:00:00.000Z",
            checks: [
              "README.md",
              "CONTRIBUTING.md",
              "AGENTS.md or CLAUDE.md",
              "GLOSSARY.md or GLOSSARY-MAP.md",
              "docs/adr/ contains a file",
              "CONSTITUTION.md",
            ].map((name, index) => ({ name, kind: index < 3 ? "required" : "recommended", passed: index < 3 })),
          },
        ],
      };
      await writeFile(join(state, "readiness.json"), JSON.stringify(oldReport));
      const show = await run(["show"]);
      assert.equal(show.code, 0);
      assert.equal(show.stdout, "No readiness report yet; run `lookout check`.\n");
      assert.equal((await run(["show", "--json"])).stdout, '{"report":null}\n');
      const one = await run(["check", "alpha", "--json"]);
      assert.equal(one.code, 2);
      assert.equal(JSON.parse(one.stdout).error.code, "no-report");
    });
  });
});

type LogLine = {
  Timestamp: string;
  SeverityText: string;
  SeverityNumber: number;
  Body: string;
  Attributes: Record<string, any>;
};

async function logLines(state: string): Promise<LogLine[]> {
  const file = join(state, "lookout-2026-11-28.jsonl");
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LogLine);
}

describe("lookout check: the log", () => {
  test("a full check logs each read and one closing record", async () => {
    const catalogs: Catalogs = {
      private: [
        { type: "repository", id: "alpha", remote: "https://example.test/alpha.git", "default-branch": "main" },
        { type: "repository", id: "gone", remote: "/nonexistent/gone.git" },
      ],
    };
    await withCharts(catalogs, async (run) => {
      const git: GitRunner = async (command, args, options) =>
        args[0] === "clone" && args.some((arg) => arg.includes("gone"))
          ? {
              code: 128,
              stdout: "",
              stderr: "fatal: repository 'https://user:token@example.com/r.git' does not exist\nsecond line\n",
            }
          : readyGit(command, args, options);
      const result = await run(["check", "--json"], { git });
      assert.equal(result.code, 0, result.stderr);
      const lines = await logLines(result.state);
      assert.equal(lines.length, 3);
      for (const line of lines) {
        assert.deepEqual(Object.keys(line), ["Timestamp", "SeverityText", "SeverityNumber", "Body", "Attributes"]);
        assert.match(line.Timestamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        assert.equal(typeof line.Attributes["event.name"], "string");
        assert.equal(line.Attributes["lookout.command"], "check");
        assert.equal(typeof line.Attributes["process.pid"], "number");
      }
      const byName = (name: string) => lines.find((line) => line.Attributes["event.name"] === name)!;
      const checked = byName("lookout.repository.checked");
      assert.equal(checked.SeverityText, "INFO");
      assert.equal(checked.Attributes["repository.id"], "alpha");
      assert.equal(typeof checked.Attributes.duration_ms, "number");
      assert.equal(checked.Attributes.status, "ready");
      const failed = byName("lookout.repository.check_failed");
      assert.equal(failed.SeverityText, "WARN");
      assert.equal(failed.SeverityNumber, 13);
      assert.equal(failed.Attributes["repository.id"], "gone");
      assert.equal(
        failed.Attributes.reason,
        "fatal: repository 'https://***@example.com/r.git' does not exist\nsecond line",
      );
      const done = byName("lookout.check.completed");
      assert.equal(done.SeverityText, "INFO");
      assert.equal(done.Attributes["repository.count"], 2);
      assert.equal(done.Attributes["totals.ready"], 1);
      assert.equal(done.Attributes["totals.check_failed"], 1);
      assert.equal(typeof done.Attributes.duration_ms, "number");
    });
  });

  test("check <id> logs one read and one closing record", async () => {
    await withCharts(twoRepositories, async (run) => {
      assert.equal((await run(["check"])).code, 0);
      const result = await run(["check", "alpha"]);
      assert.equal(result.code, 0, result.stderr);
      const lines = (await logLines(result.state)).slice(3);
      assert.deepEqual(
        lines.map((line) => line.Attributes["event.name"]),
        ["lookout.repository.checked", "lookout.check.completed"],
      );
      assert.equal(lines[0]!.Attributes["repository.id"], "alpha");
      assert.equal(lines[1]!.Attributes["repository.id"], "alpha");
      assert.equal(lines[1]!.Attributes["lookout.command"], "check");
    });
  });

  test("missing Charts prints the same error and logs one check.failed", async () => {
    await withCharts(undefined, async (run) => {
      const result = await run(["check", "--json"]);
      assert.equal(result.code, 4);
      assert.equal(JSON.parse(result.stdout).error.code, "external");
      const lines = await logLines(result.state);
      assert.equal(lines.length, 1);
      assert.equal(lines[0]!.Attributes["event.name"], "lookout.check.failed");
      assert.equal(lines[0]!.SeverityText, "ERROR");
      assert.equal(lines[0]!.Attributes["error.code"], "external");
      assert.match(lines[0]!.Body, /^Charts is not available at /);
      assert.equal(typeof lines[0]!.Attributes.duration_ms, "number");
    });
  });

  test("a usage error logs nothing", async () => {
    await withCharts(twoRepositories, async (run) => {
      const result = await run(["check", "--bogus"]);
      assert.equal(result.code, 1);
      assert.equal(existsSync(result.state), false);
    });
  });

  test("a read-only state folder or a folder at the log path changes nothing else", async () => {
    await withCharts(twoRepositories, async (run, charts) => {
      const plain = await run(["check", "--json"]);
      const reference = JSON.parse(plain.stdout);
      await rm(plain.state, { recursive: true });

      await mkdir(join(plain.state, "lookout-2026-11-28.jsonl"), { recursive: true });
      const blocked = await run(["check", "--json"]);
      assert.equal(blocked.code, 0);
      assert.equal(blocked.stderr, "");
      assert.deepEqual(JSON.parse(blocked.stdout), reference);
      assert.ok(existsSync(join(blocked.state, "readiness.json")));
      await rm(blocked.state, { recursive: true });

      // A log file that cannot be appended to is skipped as silently.
      await mkdir(blocked.state, { recursive: true });
      const file = join(blocked.state, "lookout-2026-11-28.jsonl");
      await writeFile(file, "");
      await chmod(file, 0o444);
      const readOnly = await run(["check", "--json"], { environment: { NAUTILUS_CHARTS: charts } });
      assert.equal(readOnly.code, 0);
      assert.equal(readOnly.stderr, "");
      assert.deepEqual(JSON.parse(readOnly.stdout), reference);
      assert.equal(await readFile(file, "utf8"), "");
    });
  });
});
