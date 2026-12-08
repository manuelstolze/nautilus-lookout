import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeTreeGit } from "./fake-git.ts";
import test from "node:test";
import { readReadiness } from "../../src/readiness/readiness-file.ts";
import { stateDirectory } from "../../src/readiness/state.ts";
import { runReadiness } from "../../src/readiness/readiness.ts";
import type { GitOptions, GitRunner } from "../../src/readiness/readers.ts";
import type { Runner } from "../../src/readiness/types.ts";

/** A `code` repository that passes every required check and fails adr, skills, and guidance-index: ready, 8 of 11. */
const readyFiles: Record<string, string> = {
  "README.md": "Project README\n",
  "CONTRIBUTING.md": "Contribution guide\n",
  "AGENTS.md": "Instructions. Run `npm test`.\n",
  "GLOSSARY.md": "Terms\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
};

async function writeFakeCharts(
  directory: string,
  entries: Array<Record<string, unknown>> | Record<string, Array<Record<string, unknown>>>,
): Promise<string> {
  const script = join(directory, "bin", "charts.js");
  const catalogs = Array.isArray(entries) ? { private: entries, work: [] } : entries;
  await mkdir(join(directory, "bin"), { recursive: true });
  await writeFile(
    script,
    [
      `const catalogs = ${JSON.stringify(catalogs)};`,
      "const [command, ...args] = process.argv.slice(2);",
      "const entries = Object.values(catalogs).flat();",
      "if (command === '--version') console.log(JSON.stringify({ module: 'charts', version: '4.0.0' }));",
      "else if (command === 'catalog' && args[0] === 'list') console.log(JSON.stringify({ catalogs: Object.keys(catalogs).map((name) => ({ name, path: `/catalogs/${name}`, remote: `git@example.test:${name}.git` })) }));",
      "else if (command === 'find') {",
      "  const catalogIndex = args.indexOf('--catalog');",
      "  if (catalogIndex < 0) { console.log(JSON.stringify({ error: { code: 'usage', message: 'find requires --catalog' } })); process.exitCode = 1; }",
      "  else console.log(JSON.stringify({ entries: catalogs[args[catalogIndex + 1]] ?? [] }));",
      "}",
      "else if (command === 'show') {",
      "  const entry = entries.find((candidate) => candidate.id === args[0]);",
      "  if (!entry) { console.log(JSON.stringify({ error: { code: 'entry-not-found', message: 'not listed' } })); process.exitCode = 2; }",
      "  else console.log(JSON.stringify({ ...entry, local_path: null, local_path_status: 'missing' }));",
      "}",
      "else process.exit(2);",
    ].join("\n"),
  );
  return script;
}

function chartsRunner(): Runner {
  return {
    run(command, args, options) {
      const result = spawnSync(command, args, {
        cwd: options?.cwd,
        env: options?.env ?? process.env,
        timeout: options?.timeoutMs,
        encoding: "utf8",
      });
      return {
        code: result.status ?? 1,
        stdout: result.stdout ?? "",
        stderr: result.error ? `${result.stderr ?? ""}${result.error.message}` : (result.stderr ?? ""),
      };
    },
  };
}

function successfulGit(): GitRunner {
  return fakeTreeGit(readyFiles, { "CLAUDE.md": "AGENTS.md" });
}

function failingGit(): GitRunner {
  return async (_command, args, _options: GitOptions) =>
    args[0] === "clone"
      ? { code: 128, stdout: "", stderr: "fatal: deliberate clone failure\n" }
      : { code: 1, stdout: "", stderr: "unexpected Git command" };
}

function repositories() {
  return ["alpha", "beta", "gamma"].map((id) => ({
    type: "repository",
    id,
    remote: `https://example.test/${id}.git`,
    "default-branch": "main",
  }));
}

test("readiness lists repositories from every catalog", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-catalogs-test-"));
  try {
    await writeFakeCharts(directory, {
      alpha: [{ type: "repository", id: "alpha" }],
      beta: [{ type: "repository", id: "beta" }],
    });
    const temporaryDirectory = join(directory, "tmp");
    await mkdir(temporaryDirectory);
    let stdout = "";
    let stderr = "";
    const result = await runReadiness(
      { json: true },
      {
        runner: chartsRunner(),
        environment: { NAUTILUS_CHARTS: directory, NO_COLOR: "" },
        homeDirectory: directory,
        stateDirectory: join(directory, "state"),
        readers: { temporaryDirectory, git: failingGit() },
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
    );

    assert.equal(result, 0, stderr);
    const report = JSON.parse(stdout) as { repositories: Array<{ id: string }> };
    assert.deepEqual(
      report.repositories.map((repository) => repository.id),
      ["alpha", "beta"],
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness prints the table and JSON, replaces the saved result, and does not reuse an old result", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-report-test-"));
  try {
    const entries = repositories();
    await writeFakeCharts(directory, entries);
    const state = join(directory, "state");
    const readerTemp = join(directory, "tmp");
    await mkdir(readerTemp);
    const runner = chartsRunner();
    const common = {
      runner,
      homeDirectory: directory,
      stateDirectory: state,
      readers: { temporaryDirectory: readerTemp },
    };
    let stdout = "";
    let stderr = "";
    const first = await runReadiness(
      { json: false },
      {
        ...common,
        environment: { NAUTILUS_CHARTS: directory, NO_COLOR: "" },
        readers: { temporaryDirectory: readerTemp, git: successfulGit() },
        now: () => new Date("2026-11-23T12:00:00.000Z"),
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
    );
    assert.equal(first, 0);
    assert.equal(stderr, "");
    assert.match(stdout, /^Repository ID \| Status \| Profile \| Passed \| Guidance tokens \| readme/m);
    const saved = readReadiness(state);
    assert.deepEqual(
      saved?.repositories.map((repository) => repository.reason),
      [undefined, undefined, undefined],
    );
    assert.ok(saved?.repositories.every((repository) => repository.total === 11 && repository.checks.length === 11));
    assert.ok(
      saved?.repositories.every(
        (repository) => repository.checks.filter((check) => check.kind === "required").length === 6,
      ),
    );
    for (const id of ["alpha", "beta", "gamma"])
      assert.match(stdout, new RegExp(`^${id} \\| ready \\| code \\| 8/11 \\| 8/3000 \\| yes \\| yes \\| yes`, "m"));
    assert.match(stdout, /Totals: fully ready 0, ready 3, not ready 0, check failed 0, not checked 0/);
    assert.doesNotMatch(stdout, /✓|✗/);
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:00:00.000Z");

    stdout = "";
    stderr = "";
    const second = await runReadiness(
      { json: true },
      {
        ...common,
        environment: { NAUTILUS_CHARTS: directory },
        readers: { temporaryDirectory: readerTemp, git: successfulGit() },
        now: () => new Date("2026-11-23T12:01:00.000Z"),
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
    );
    assert.equal(second, 0);
    assert.equal(stderr, "");
    const secondReport = JSON.parse(stdout) as { checked_at: string; repositories: Array<{ id: string }> };
    assert.equal(secondReport.checked_at, "2026-11-23T12:01:00.000Z");
    assert.deepEqual(
      secondReport.repositories.map((repository) => repository.id),
      ["alpha", "beta", "gamma"],
    );
    assert.doesNotMatch(stdout, /Repository ID|Totals:/);
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:01:00.000Z");

    stdout = "";
    stderr = "";
    const third = await runReadiness(
      { json: true },
      {
        ...common,
        environment: { NAUTILUS_CHARTS: directory },
        readers: { temporaryDirectory: readerTemp, git: failingGit() },
        now: () => new Date("2026-11-23T12:02:00.000Z"),
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
    );
    assert.equal(third, 0);
    assert.equal(stderr, "");
    const thirdReport = JSON.parse(stdout) as {
      checked_at: string;
      totals: Record<string, number>;
      repositories: Array<{ status: string; passed: number; reason?: string; guidance_tokens: number | null }>;
    };
    assert.deepEqual(thirdReport.totals, { fully_ready: 0, ready: 0, not_ready: 0, check_failed: 3, not_checked: 0 });
    assert.ok(
      thirdReport.repositories.every(
        (repository) =>
          repository.status === "check failed" &&
          repository.passed === 0 &&
          repository.reason === "fatal: deliberate clone failure" &&
          repository.guidance_tokens === null,
      ),
    );
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:02:00.000Z");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the state folder is nautilus-lookout under XDG_STATE_HOME, or under ~/.local/state", () => {
  assert.equal(stateDirectory({ XDG_STATE_HOME: "/state" }, "/home/demo"), join("/state", "nautilus-lookout"));
  assert.equal(
    stateDirectory({ XDG_STATE_HOME: "  " }, "/home/demo"),
    join("/home/demo", ".local", "state", "nautilus-lookout"),
  );
  assert.equal(stateDirectory({}, "/home/demo"), join("/home/demo", ".local", "state", "nautilus-lookout"));
});

for (const setting of ["XDG_STATE_HOME", "HOME only"] as const) {
  test(`readiness saves readiness.json under nautilus-lookout, not nautilus-bridge (${setting})`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "readiness-state-test-"));
    try {
      await writeFakeCharts(directory, repositories());
      const home = join(directory, "home");
      const stateHome = setting === "XDG_STATE_HOME" ? join(directory, "state") : join(home, ".local", "state");
      const bridgeState = join(stateHome, "nautilus-bridge");
      await mkdir(bridgeState, { recursive: true });
      await writeFile(join(bridgeState, "readiness.json"), "bridge report\n");
      const environment =
        setting === "XDG_STATE_HOME"
          ? { NAUTILUS_CHARTS: directory, XDG_STATE_HOME: stateHome }
          : { NAUTILUS_CHARTS: directory };
      const result = await runReadiness(
        { json: true },
        {
          runner: chartsRunner(),
          environment,
          homeDirectory: home,
          readers: { temporaryDirectory: directory, git: successfulGit() },
          stdout: () => {},
          stderr: () => {},
        },
      );

      assert.equal(result, 0);
      assert.equal(readReadiness(join(stateHome, "nautilus-lookout"))?.repositories.length, 3);
      assert.deepEqual(await readdir(bridgeState), ["readiness.json"]);
      assert.equal(readReadiness(bridgeState), undefined);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

for (const overridden of [false, true]) {
  const source = overridden ? "a NAUTILUS_CHARTS checkout" : "charts on PATH";
  test(`an unsupported Charts from ${source} says how to update it`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "readiness-hint-test-"));
    try {
      const bin = join(directory, "bin");
      await mkdir(bin);
      await writeFile(join(bin, overridden ? "charts.js" : "charts"), "", { mode: 0o755 });
      let stderr = "";
      const result = await runReadiness(
        { json: false },
        {
          runner: {
            run: () => ({ code: 0, stdout: JSON.stringify({ module: "charts", version: "3.0.0" }), stderr: "" }),
          },
          environment: overridden ? { NAUTILUS_CHARTS: directory } : { PATH: bin },
          homeDirectory: directory,
          stateDirectory: join(directory, "state"),
          stderr: (text) => {
            stderr += text;
          },
        },
      );

      assert.equal(result, 4);
      const hint = overridden ? `git pull && npm ci in ${directory}` : "brew upgrade nautilus-charts";
      assert.ok(stderr.endsWith(`Update it with ${hint}.\n`), stderr);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}
