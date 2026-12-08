import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { runCli, type CliDependencies } from "../../src/adapters/cli.ts";
import { FIX_HINTS } from "../../src/readiness/hints.ts";
import type { GitOptions, GitRunner } from "../../src/readiness/readers.ts";
import { tokens } from "../../src/readiness/guidance-size.ts";
import { CHECK_MATRIX, CHECK_NAMES } from "../../src/readiness/profiles.ts";
import type { ReadinessRepository } from "../../src/readiness/readiness-file.ts";
import { missingChecks, NO_SAVED_REPORT_NOTE } from "../../src/readiness/suggest.ts";
import type { Environment } from "../../src/readiness/types.ts";
import { fixHint as viewHint } from "../../src/view/model.ts";
import { chartsRunner, writeFakeCharts, type Catalogs } from "./fake-charts.ts";
import { fakeTreeGit } from "../readiness/fake-git.ts";

/** A Git that serves `files` as the default branch of any clone or local ref. */
const treeGit = (files: Record<string, string>, links: Record<string, string> = {}): GitRunner =>
  fakeTreeGit(files, links);

const INDEX = [
  "- [CONTRIBUTING.md](CONTRIBUTING.md): read before you commit.",
  "- [GLOSSARY.md](GLOSSARY.md): read when a term is unclear.",
  "",
  "Run `npm test`.",
  "",
].join("\n");

/** A `code` repository that passes all eleven checks, with CLAUDE.md as a link to AGENTS.md. */
const ALL: Record<string, string> = {
  "README.md": "Readme\n",
  "CONTRIBUTING.md": "Guide\n",
  "AGENTS.md": INDEX,
  "GLOSSARY.md": "Terms\n",
  "docs/adr/0001-first.md": "ADR\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
  ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: Review a diff.\n---\n",
};
const ALL_LINKS = { "CLAUDE.md": "AGENTS.md" };
const allGit = () => treeGit(ALL, ALL_LINKS);

const NOT_READY_AGENTS = "- [CONTRIBUTING.md](CONTRIBUTING.md): read before you commit.\n\nRun `npm test`.\n";

/** Lacks CLAUDE.md, GLOSSARY.md, a skill, and the glossary link: not ready, 7 of 11. */
const NOT_READY: Record<string, string> = {
  "README.md": "Readme\n",
  "CONTRIBUTING.md": "Guide\n",
  "AGENTS.md": NOT_READY_AGENTS,
  "docs/adr/0001-first.md": "ADR\n",
  "CONSTITUTION.md": "Rules\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test --hidden-body" } }),
  "src/index.ts": "export {};\n",
};

const CATALOGS: Catalogs = {
  private: [
    { type: "repository", id: "alpha", remote: "https://example.test/alpha.git", "default-branch": "main" },
    { type: "repository", id: "beta", remote: "https://example.test/beta.git", "default-branch": "main" },
    { type: "system", id: "platform" },
  ],
};

const CHARTS_DETAILS = {
  alpha: { description: "The alpha service", system: "platform", tags: ["api", "typescript"], "depends-on": ["beta"] },
};

type Run = { code: number; stdout: string; stderr: string };
type RunOptions = { environment?: Environment; git?: GitRunner; now?: string };

async function withSuggest(
  body: (
    run: (args: string[], options?: RunOptions) => Promise<Run>,
    paths: { state: string; charts: string; directory: string },
  ) => Promise<void>,
  catalogs: Catalogs = CATALOGS,
  details: Record<string, Record<string, unknown>> = CHARTS_DETAILS,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "lookout-suggest-test-"));
  try {
    const charts = join(directory, "charts");
    await writeFakeCharts(charts, catalogs, "4.0.0", details);
    const temporaryDirectory = join(directory, "tmp");
    await mkdir(temporaryDirectory);
    const state = join(directory, "state");
    await body(
      async (args, options = {}) => {
        let stdout = "";
        let stderr = "";
        const dependencies: CliDependencies = {
          info: { module: "lookout", version: "1.2.0" },
          runner: chartsRunner(),
          environment: options.environment ?? { NAUTILUS_CHARTS: charts },
          homeDirectory: directory,
          stateDirectory: state,
          readers: { temporaryDirectory, git: options.git ?? treeGit(NOT_READY) },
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
        return { code, stdout, stderr };
      },
      { state, charts, directory },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe("lookout suggest: missing checks", () => {
  test("lists every failed check, required first, with path, hint, and details, for not ready 7 of 11", async () => {
    await withSuggest(async (run) => {
      const result = await run(["suggest", "alpha", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      const output = JSON.parse(result.stdout);
      assert.deepEqual(Object.keys(output), [
        "id",
        "status",
        "profile",
        "passed",
        "total",
        "guidance_tokens",
        "checked_at",
        "missing",
        "facts",
        "report_updated",
      ]);
      assert.deepEqual(Object.keys(output.facts), ["guidance", "scripts", "languages", "profile", "tokens", "charts"]);
      assert.equal(output.id, "alpha");
      assert.equal(output.status, "not ready");
      assert.equal(output.profile, "code");
      assert.equal(output.passed, 7);
      assert.equal(output.total, 11);
      const agentsTokens = tokens(NOT_READY_AGENTS.length);
      assert.equal(output.guidance_tokens, agentsTokens);
      assert.deepEqual(output.facts.tokens, {
        root: agentsTokens,
        imports: 0,
        nested: 0,
        skills: 0,
        total: agentsTokens,
        budget: 3000,
        ceiling: 6000,
      });
      assert.deepEqual(output.missing, [
        {
          check: "guidance",
          kind: "required",
          path: "AGENTS.md and CLAUDE.md",
          hint: FIX_HINTS.guidance,
          details: ["CLAUDE.md is missing"],
        },
        {
          check: "glossary",
          kind: "required",
          path: "GLOSSARY.md or GLOSSARY-MAP.md",
          hint: FIX_HINTS.glossary,
          details: ["GLOSSARY.md and GLOSSARY-MAP.md are missing or empty"],
        },
        {
          check: "skills",
          kind: "recommended",
          path: ".agents/skills/ or .claude/skills/",
          hint: FIX_HINTS.skills,
          details: ["found no SKILL.md with name and description"],
        },
        {
          check: "guidance-index",
          kind: "recommended",
          path: "AGENTS.md",
          hint: FIX_HINTS["guidance-index"],
          details: ["AGENTS.md lacks a link to GLOSSARY.md or GLOSSARY-MAP.md with a hint on when to read it"],
        },
      ]);
      assert.equal(result.stdout.includes("hidden-body"), false);
      assert.equal(result.stdout.includes("CONSTITUTION"), false);
    });
  });

  test("prints compact status, missing, and facts blocks as text", async () => {
    await withSuggest(async (run) => {
      const result = await run(["suggest", "alpha"]);
      assert.equal(result.code, 0, result.stderr);
      const agentsTokens = tokens(NOT_READY_AGENTS.length);
      assert.equal(
        result.stdout,
        [
          "Repository: alpha",
          "Status: not ready, 7/11 passed",
          "Profile: code",
          "",
          "Missing:",
          "- guidance (required, path AGENTS.md and CLAUDE.md)",
          `  ${FIX_HINTS.guidance}`,
          "  · CLAUDE.md is missing",
          "- glossary (required, path GLOSSARY.md or GLOSSARY-MAP.md)",
          `  ${FIX_HINTS.glossary}`,
          "  · GLOSSARY.md and GLOSSARY-MAP.md are missing or empty",
          "- skills (recommended, path .agents/skills/ or .claude/skills/)",
          `  ${FIX_HINTS.skills}`,
          "  · found no SKILL.md with name and description",
          "- guidance-index (recommended, path AGENTS.md)",
          `  ${FIX_HINTS["guidance-index"]}`,
          "  · AGENTS.md lacks a link to GLOSSARY.md or GLOSSARY-MAP.md with a hint on when to read it",
          "",
          "Facts:",
          "Guidance: README.md, CONTRIBUTING.md, AGENTS.md; ADR files: 1; docs: none",
          `Guidance tokens: ${agentsTokens} of 3000 budget, 6000 ceiling; root ${agentsTokens}, imports 0, nested 0, skills 0`,
          "Scripts: package.json: test",
          "Languages: Markdown 5, TypeScript 1",
          "Charts: system platform; tags api, typescript; depends on beta",
          "Description: The alpha service",
          "",
          NO_SAVED_REPORT_NOTE,
          "",
        ].join("\n"),
      );
    });
  });

  test("gives a hint and details for the new checks: verify-command, links, and the guidance budget", async () => {
    await withSuggest(async (run) => {
      const files = {
        ...ALL,
        "README.md": "See [missing](docs/missing.md).\n",
        "AGENTS.md": `${INDEX.replace("`npm test`", "`make check`")}${"x".repeat(13_000)}`,
        Makefile: "build:\n\techo ok\n",
      };
      const output = JSON.parse((await run(["suggest", "alpha", "--json"], { git: treeGit(files, ALL_LINKS) })).stdout);
      const missing = (name: string) => output.missing.find(({ check }: { check: string }) => check === name);
      assert.equal(output.status, "not ready");
      assert.equal(missing("verify-command").hint, FIX_HINTS["verify-command"]);
      assert.deepEqual(missing("verify-command").details, ["found: npm run test, make build, npx nx"]);
      assert.deepEqual(missing("links").details, ["README.md links docs/missing.md, which does not exist"]);
      assert.equal(missing("guidance-budget").hint, FIX_HINTS["guidance-budget"]);
      assert.match(missing("guidance-budget").details[0], /^\d+ of 3000 tokens$/);
      assert.equal(missing("guidance-ceiling"), undefined);
    });
  });

  test("prints Nothing to suggest. when all eleven pass, and lists only adr for a ready repository without it", async () => {
    await withSuggest(async (run) => {
      const all = await run(["suggest", "alpha"], { git: allGit() });
      assert.equal(all.code, 0, all.stderr);
      assert.match(
        all.stdout,
        /^Repository: alpha\nStatus: fully ready, 11\/11 passed\nProfile: code\n\nNothing to suggest\.\n\nFacts:\n/,
      );
      const allJson = JSON.parse((await run(["suggest", "alpha", "--json"], { git: allGit() })).stdout);
      assert.deepEqual(allJson.missing, []);

      const withoutAdr = { ...ALL };
      delete withoutAdr["docs/adr/0001-first.md"];
      const ready = JSON.parse(
        (await run(["suggest", "alpha", "--json"], { git: treeGit(withoutAdr, ALL_LINKS) })).stdout,
      );
      assert.equal(ready.status, "ready");
      assert.deepEqual(
        ready.missing.map(({ check }: { check: string }) => check),
        ["adr"],
      );
    });
  });

  test("facts.charts holds description, system, tags, and depends-on from charts show", async () => {
    await withSuggest(async (run) => {
      const output = JSON.parse((await run(["suggest", "alpha", "--json"])).stdout);
      assert.deepEqual(output.facts.charts, CHARTS_DETAILS.alpha);
      const bare = JSON.parse((await run(["suggest", "beta", "--json"])).stdout);
      assert.deepEqual(bare.facts.charts, { description: null, system: null, tags: null, "depends-on": null });
    });
  });
});

describe("lookout suggest: the saved report", () => {
  test("replaces the row and its checked_at, keeps the other rows byte-equal, and sets report_updated", async () => {
    await withSuggest(async (run, { state }) => {
      assert.equal((await run(["check"], { git: allGit(), now: "2026-11-27T08:00:00.000Z" })).code, 0);
      const path = join(state, "readiness.json");
      const before = JSON.parse(await readFile(path, "utf8"));
      const result = await run(["suggest", "alpha", "--json"], { now: "2026-11-28T12:00:00.000Z" });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stderr, "");
      assert.equal(JSON.parse(result.stdout).report_updated, true);
      const after = JSON.parse(await readFile(path, "utf8"));
      const row = (report: { repositories: ReadinessRepository[] }, id: string) =>
        report.repositories.find((repository) => repository.id === id);
      assert.equal(row(after, "alpha")?.checked_at, "2026-11-28T12:00:00.000Z");
      assert.equal(row(after, "alpha")?.status, "not ready");
      assert.notEqual(JSON.stringify(row(after, "alpha")), JSON.stringify(row(before, "alpha")));
      assert.equal(JSON.stringify(row(after, "beta")), JSON.stringify(row(before, "beta")));
      assert.equal(after.checked_at, before.checked_at);
      assert.deepEqual(
        after.repositories.map(({ id }: ReadinessRepository) => id),
        ["alpha", "beta"],
      );
      assert.equal((await run(["suggest", "alpha"])).stdout.includes(NO_SAVED_REPORT_NOTE), false);
    });
  });

  test("without a saved report, creates no file, prints the note, and sets report_updated false", async () => {
    await withSuggest(async (run, { state }) => {
      const json = await run(["suggest", "alpha", "--json"]);
      assert.equal(json.code, 0, json.stderr);
      assert.equal(JSON.parse(json.stdout).report_updated, false);
      assert.equal(json.stderr, `${NO_SAVED_REPORT_NOTE}\n`);
      const text = await run(["suggest", "alpha"]);
      assert.equal(text.code, 0);
      assert.ok(text.stdout.endsWith(`\n${NO_SAVED_REPORT_NOTE}\n`));
      assert.equal(NO_SAVED_REPORT_NOTE, "No saved report; run `lookout check` to save one.");
      assert.equal(existsSync(join(state, "readiness.json")), false);
    });
  });
});

describe("lookout suggest: errors and unreadable repositories", () => {
  test("an unknown ID or a system exits 2 with unknown-repository", async () => {
    await withSuggest(async (run) => {
      for (const id of ["delta", "platform"]) {
        const json = await run(["suggest", id, "--json"]);
        assert.equal(json.code, 2);
        assert.equal(JSON.parse(json.stdout).error.code, "unknown-repository");
        const text = await run(["suggest", id]);
        assert.equal(text.code, 2);
        assert.equal(text.stderr, `Charts does not list a repository with the ID ${id}\n`);
      }
    });
  });

  test("an unreadable remote prints check failed with its reason, no missing or facts, updates the row, and exits 0", async () => {
    await withSuggest(async (run, { state }) => {
      assert.equal((await run(["check"], { git: allGit() })).code, 0);
      const failing: GitRunner = async () => ({ code: 128, stdout: "", stderr: "fatal: repository not found\n" });
      const json = await run(["suggest", "alpha", "--json"], { git: failing, now: "2026-11-28T13:00:00.000Z" });
      assert.equal(json.code, 0, json.stderr);
      const output = JSON.parse(json.stdout);
      assert.deepEqual(output, {
        id: "alpha",
        status: "check failed",
        profile: "code",
        passed: 0,
        total: 11,
        guidance_tokens: null,
        checked_at: "2026-11-28T13:00:00.000Z",
        reason: "fatal: repository not found",
        report_updated: true,
      });
      const saved = JSON.parse(await readFile(join(state, "readiness.json"), "utf8"));
      assert.equal(saved.repositories[0].status, "check failed");
      assert.equal(saved.totals.check_failed, 1);
      const text = await run(["suggest", "alpha"], { git: failing });
      assert.equal(text.code, 0);
      assert.equal(
        text.stdout,
        "Repository: alpha\nStatus: check failed, 0/11 passed\nProfile: code\nReason: fatal: repository not found\n",
      );
    });
  });

  test("a missing or unsupported Charts fails as check does", async () => {
    await withSuggest(async (run, { directory }) => {
      const environment = { NAUTILUS_CHARTS: join(directory, "no-charts") };
      for (const json of [true, false]) {
        const flag = json ? ["--json"] : [];
        const check = await run(["check", ...flag], { environment });
        const suggest = await run(["suggest", "alpha", ...flag], { environment });
        assert.equal(suggest.code, 4);
        assert.deepEqual({ ...suggest, code: check.code }, check);
        if (json) assert.equal(JSON.parse(suggest.stdout).error.code, "external");
        else assert.match(suggest.stderr, /^Charts is not available at /);
      }
    });
    const old = { private: [{ type: "repository", id: "alpha", remote: "https://example.test/alpha.git" }] };
    const directory = await mkdtemp(join(tmpdir(), "lookout-suggest-version-"));
    try {
      for (const version of ["3.0.0", "5.0.0"]) {
        const charts = join(directory, `charts-${version}`);
        await writeFakeCharts(charts, old, version);
        let stdout = "";
        const code = await runCli(["suggest", "alpha", "--json"], {
          info: { module: "lookout", version: "1.2.0" },
          runner: chartsRunner(),
          environment: { NAUTILUS_CHARTS: charts },
          homeDirectory: directory,
          stateDirectory: join(directory, "state"),
          stdout: (text) => {
            stdout += text;
          },
          stderr: () => {},
        });
        assert.equal(code, 4, version);
        const error = JSON.parse(stdout).error;
        assert.equal(error.code, "module-version-unsupported", version);
        assert.deepEqual(error.details, { module: "charts", version, supported_range: "^4.0 || ^0.1" });
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("refuses a missing ID, a second ID, and unknown options", async () => {
    await withSuggest(async (run) => {
      for (const args of [
        ["suggest", "--json"],
        ["suggest", "alpha", "beta", "--json"],
        ["suggest", "alpha", "--all", "--json"],
      ]) {
        const result = await run(args);
        assert.equal(result.code, 1, args.join(" "));
        assert.equal(JSON.parse(result.stdout).error.code, "usage");
      }
    });
  });
});

function runGit(command: string, args: string[], options: GitOptions) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeoutMs,
    encoding: "utf8",
  });
  return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function git(args: string[]): string {
  const result = spawnSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stderr}`);
  return result.stdout.trim();
}

async function commitFiles(repository: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), text);
  }
  git(["-C", repository, "add", "."]);
  git(["-C", repository, "-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-qm", "files"]);
}

/** A local checkout on another branch, with staged, unstaged, and untracked changes. */
async function busyCheckout(repository: string): Promise<void> {
  git(["-C", repository, "checkout", "-qb", "work"]);
  await writeFile(join(repository, "README.md"), "edited on work\n");
  await writeFile(join(repository, "staged.md"), "staged\n");
  git(["-C", repository, "add", "staged.md"]);
  await writeFile(join(repository, "untracked.txt"), "untracked\n");
}

function snapshot(repository: string): string {
  return JSON.stringify({
    branch: git(["-C", repository, "symbolic-ref", "HEAD"]),
    head: git(["-C", repository, "rev-parse", "HEAD"]),
    refs: git(["-C", repository, "for-each-ref", "--format=%(refname) %(objectname)"]),
    status: git(["-C", repository, "status", "--porcelain=v1", "--untracked-files=all"]),
    index: git(["-C", repository, "ls-files", "--stage"]),
  });
}

describe("lookout suggest: the checked repository stays unchanged", () => {
  test("a local checkout without a remote keeps its status, branch, and refs", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-suggest-local-"));
    try {
      const repository = join(directory, "local");
      git(["init", "-qb", "main", repository]);
      await commitFiles(repository, NOT_READY);
      await busyCheckout(repository);
      const catalogs = { private: [{ type: "repository", id: "local", "default-branch": "main" }] };
      const details = { local: { local_path: repository, local_path_status: "ok" } };
      await withSuggest(
        async (run) => {
          const before = snapshot(repository);
          const result = await run(["suggest", "local", "--json"], {
            git: async (command, args, options) => runGit(command, args, options),
          });
          assert.equal(result.code, 0, result.stderr);
          const output = JSON.parse(result.stdout);
          assert.equal(output.status, "not ready");
          assert.deepEqual(output.facts.scripts, { "package.json": ["test"] });
          assert.equal(snapshot(repository), before);
        },
        catalogs,
        details,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a remote read leaves the local checkout unchanged and no temporary clone, also when it fails", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-suggest-remote-"));
    try {
      const seed = join(directory, "seed");
      git(["init", "-qb", "main", seed]);
      await commitFiles(seed, NOT_READY);
      const bare = join(directory, "remote.git");
      git(["clone", "-q", "--bare", seed, bare]);
      git(["--git-dir", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
      const checkout = join(directory, "checkout");
      git(["clone", "-q", bare, checkout]);
      await busyCheckout(checkout);
      const catalogs = {
        private: [
          { type: "repository", id: "remote", remote: `file://${bare}`, "default-branch": "main" },
          {
            type: "repository",
            id: "gone",
            remote: `file://${join(directory, "missing.git")}`,
            "default-branch": "main",
          },
        ],
      };
      const details = {
        remote: { local_path: checkout, local_path_status: "ok" },
        gone: { local_path: checkout, local_path_status: "ok" },
      };
      await withSuggest(
        async (run) => {
          const realGit: GitRunner = async (command, args, options) => runGit(command, args, options);
          const before = snapshot(checkout);
          const read = await run(["suggest", "remote", "--json"], { git: realGit });
          assert.equal(read.code, 0, read.stderr);
          assert.equal(JSON.parse(read.stdout).status, "not ready");
          const failed = await run(["suggest", "gone", "--json"], { git: realGit });
          assert.equal(failed.code, 0, failed.stderr);
          assert.equal(JSON.parse(failed.stdout).status, "check failed");
          assert.equal(snapshot(checkout), before);
        },
        catalogs,
        details,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

/** The checks whose hint differs between `suggest` and the view. */
function hintMismatches(
  view: (name: string) => string | undefined,
  suggest: (name: string) => string | undefined,
): string[] {
  return CHECK_NAMES.filter((name) => view(name) === undefined || view(name) !== suggest(name));
}

describe("hint parity", () => {
  const failedRow: ReadinessRepository = {
    id: "all-failed",
    status: "not ready",
    profile: "code",
    passed: 0,
    total: CHECK_NAMES.length,
    checks: CHECK_NAMES.map((name) => ({ name, kind: CHECK_MATRIX[name].code ?? "recommended", passed: false })),
    guidance_tokens: 0,
    checked_at: "2026-11-28T12:00:00.000Z",
  };
  const suggestHint = (name: string) => missingChecks(failedRow).find(({ check }) => check === name)?.hint;

  test("suggest and lookout view give the same hint for every check", () => {
    assert.deepEqual(hintMismatches(viewHint, suggestHint), []);
    for (const name of CHECK_NAMES) assert.equal(suggestHint(name), FIX_HINTS[name]);
  });

  test("the parity check fails when one consumer overrides one hint", () => {
    const overridden = (name: string) => (name === "skills" ? "Write some skills." : viewHint(name));
    assert.deepEqual(hintMismatches(overridden, suggestHint), ["skills"]);
    assert.deepEqual(
      hintMismatches(viewHint, (name) => (name === "readme" ? "Other." : suggestHint(name))),
      ["readme"],
    );
  });
});

describe("lookout suggest: the log", () => {
  const read = async (
    state: string,
  ): Promise<Array<{ SeverityText: string; Body: string; Attributes: Record<string, any> }>> =>
    (await readFile(join(state, "lookout-2026-11-28.jsonl"), "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));

  test("logs one repository record and one closing record", async () => {
    await withSuggest(async (run, { state }) => {
      const result = await run(["suggest", "alpha", "--json"]);
      assert.equal(result.code, 0, result.stderr);
      const lines = await read(state);
      assert.deepEqual(
        lines.map((line) => line.Attributes["event.name"]),
        ["lookout.repository.checked", "lookout.suggest.completed"],
      );
      assert.ok(lines.every((line) => line.Attributes["lookout.command"] === "suggest"));
      assert.equal(lines[0]!.Attributes["repository.id"], "alpha");
      assert.equal(typeof lines[0]!.Attributes.duration_ms, "number");
      assert.equal(lines[1]!.Attributes["repository.id"], "alpha");
      assert.equal(lines[1]!.Attributes.report_updated, false);
      assert.equal(typeof lines[1]!.Attributes.duration_ms, "number");
    });
  });

  test("an error that ends the command logs suggest.failed; a usage error logs nothing", async () => {
    await withSuggest(async (run, { state }) => {
      assert.equal((await run(["suggest", "nope", "--json"])).code, 2);
      const [line] = await read(state);
      assert.equal(line!.Attributes["event.name"], "lookout.suggest.failed");
      assert.equal(line!.SeverityText, "ERROR");
      assert.equal(line!.Attributes["error.code"], "unknown-repository");
      assert.equal(line!.Attributes["repository.id"], "nope");
      assert.equal((await run(["suggest"])).code, 1);
      assert.equal((await read(state)).length, 1);
    });
  });
});
