import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readReadiness } from "../../src/readiness/readiness-file.ts";
import { stateDirectory } from "../../src/readiness/state.ts";
import { runReadiness } from "../../src/readiness/readiness.ts";
import type { GitOptions, GitRunner } from "../../src/readiness/readers.ts";
import type { Runner } from "../../src/readiness/types.ts";

const readyFiles: Record<string, string> = {
  "README.md": "Project README\n",
  "CONTRIBUTING.md": "Contribution guide\n",
  "AGENTS.md": "Instructions without a skills heading\n",
};
const rootPaths = [
  "README.md", "CONTRIBUTING.md", "AGENTS.md", "CLAUDE.md", "GLOSSARY.md", "GLOSSARY-MAP.md", "CONSTITUTION.md",
];

async function writeFakeCharts(
  directory: string,
  entries: Array<Record<string, unknown>> | Record<string, Array<Record<string, unknown>>>,
): Promise<string> {
  const script = join(directory, "bin", "charts.js");
  const catalogs = Array.isArray(entries) ? { private: entries, work: [] } : entries;
  await mkdir(join(directory, "bin"), { recursive: true });
  await writeFile(script, [
    `const catalogs = ${JSON.stringify(catalogs)};`,
    "const [command, ...args] = process.argv.slice(2);",
    "const entries = Object.values(catalogs).flat();",
    "if (command === '--version') console.log(JSON.stringify({ module: 'charts', version: '3.0.0' }));",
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
  ].join("\n"));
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
        stderr: result.error ? `${result.stderr ?? ""}${result.error.message}` : result.stderr ?? "",
      };
    },
  };
}

function successfulGit(): GitRunner {
  const rootTree = rootPaths.filter((path) => readyFiles[path] !== undefined)
    .map((path) => `100644 blob ${"a".repeat(40)}\t${path}\0`).join("");
  return async (_command, args) => {
    if (args[0] === "ls-tree" && args.includes("docs/adr/")) {
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args[0] === "ls-tree") return { code: 0, stdout: rootTree, stderr: "" };
    if (args[0] === "cat-file") {
      const object = args.at(-1) ?? "";
      const path = object.slice(object.indexOf(":") + 1);
      return { code: 0, stdout: readyFiles[path] ?? "", stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
}

function failingGit(): GitRunner {
  return async (_command, args, _options: GitOptions) => args[0] === "clone"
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
    const result = await runReadiness(["--json"], {
      runner: chartsRunner(),
      environment: { NAUTILUS_CHARTS: directory, NO_COLOR: "" },
      homeDirectory: directory,
      stateDirectory: join(directory, "state"),
      readers: { temporaryDirectory, git: failingGit() },
      stdout: (text) => { stdout += text; },
      stderr: (text) => { stderr += text; },
    });

    assert.equal(result, 0, stderr);
    const report = JSON.parse(stdout) as { repositories: Array<{ id: string }> };
    assert.deepEqual(report.repositories.map((repository) => repository.id), ["alpha", "beta"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("readiness prints the table and JSON, replaces the saved result, and does not reuse an old result", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-report-test-"));
  try {
    const entries = repositories();
    const script = await writeFakeCharts(directory, entries);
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
    const first = await runReadiness([], {
      ...common,
      environment: { NAUTILUS_CHARTS: directory, NO_COLOR: "" },
      readers: { temporaryDirectory: readerTemp, git: successfulGit() },
      now: () => new Date("2026-11-23T12:00:00.000Z"),
      stdout: (text) => { stdout += text; },
      stderr: (text) => { stderr += text; },
    });
    assert.equal(first, 0);
    assert.equal(stderr, "");
    assert.match(stdout, /^Repository ID \| Status \| Passed \| README\.md/m);
    const saved = readReadiness(state);
    assert.deepEqual(saved?.repositories.map((repository) => repository.reason), [undefined, undefined, undefined]);
    assert.ok(saved?.repositories.every((repository) => repository.total === 6 && repository.checks.length === 6));
    assert.ok(saved?.repositories.every((repository) => repository.checks.filter((check) => check.kind === "required").length === 3));
    for (const id of ["alpha", "beta", "gamma"]) assert.match(stdout, new RegExp(`^${id} \\| ready \\| 3/6 \\| yes \\| yes \\| yes`, "m"));
    assert.match(stdout, /Totals: ready 3, partly ready 0, not ready 0, check failed 0, not checked 0/);
    assert.doesNotMatch(stdout, /✓|✗/);
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:00:00.000Z");

    stdout = "";
    stderr = "";
    const second = await runReadiness(["--json"], {
      ...common,
      environment: { NAUTILUS_CHARTS: directory },
      readers: { temporaryDirectory: readerTemp, git: successfulGit() },
      now: () => new Date("2026-11-23T12:01:00.000Z"),
      stdout: (text) => { stdout += text; },
      stderr: (text) => { stderr += text; },
    });
    assert.equal(second, 0);
    assert.equal(stderr, "");
    const secondReport = JSON.parse(stdout) as { checked_at: string; repositories: Array<{ id: string }> };
    assert.equal(secondReport.checked_at, "2026-11-23T12:01:00.000Z");
    assert.deepEqual(secondReport.repositories.map((repository) => repository.id), ["alpha", "beta", "gamma"]);
    assert.doesNotMatch(stdout, /Repository ID|Totals:/);
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:01:00.000Z");

    stdout = "";
    stderr = "";
    const third = await runReadiness(["--json"], {
      ...common,
      environment: { NAUTILUS_CHARTS: directory },
      readers: { temporaryDirectory: readerTemp, git: failingGit() },
      now: () => new Date("2026-11-23T12:02:00.000Z"),
      stdout: (text) => { stdout += text; },
      stderr: (text) => { stderr += text; },
    });
    assert.equal(third, 0);
    assert.equal(stderr, "");
    const thirdReport = JSON.parse(stdout) as {
      checked_at: string;
      totals: { ready: number; partly_ready: number; not_ready: number; check_failed: number; not_checked: number };
      repositories: Array<{ status: string; passed: number; reason?: string }>;
    };
    assert.deepEqual(thirdReport.totals, { ready: 0, partly_ready: 0, not_ready: 0, check_failed: 3, not_checked: 0 });
    assert.ok(thirdReport.repositories.every((repository) =>
      repository.status === "check failed" && repository.passed === 0 && repository.reason === "fatal: deliberate clone failure"));
    assert.equal(readReadiness(state)?.checked_at, "2026-11-23T12:02:00.000Z");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the state folder is nautilus-lookout under XDG_STATE_HOME, or under ~/.local/state", () => {
  assert.equal(stateDirectory({ XDG_STATE_HOME: "/state" }, "/home/demo"), join("/state", "nautilus-lookout"));
  assert.equal(stateDirectory({ XDG_STATE_HOME: "  " }, "/home/demo"), join("/home/demo", ".local", "state", "nautilus-lookout"));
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
      const environment = setting === "XDG_STATE_HOME"
        ? { NAUTILUS_CHARTS: directory, XDG_STATE_HOME: stateHome }
        : { NAUTILUS_CHARTS: directory };
      const result = await runReadiness(["--json"], {
        runner: chartsRunner(),
        environment,
        homeDirectory: home,
        readers: { temporaryDirectory: directory, git: successfulGit() },
        stdout: () => {},
        stderr: () => {},
      });

      assert.equal(result, 0);
      assert.equal(readReadiness(join(stateHome, "nautilus-lookout"))?.repositories.length, 3);
      assert.deepEqual(await readdir(bridgeState), ["readiness.json"]);
      assert.equal(readReadiness(bridgeState), undefined);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}
