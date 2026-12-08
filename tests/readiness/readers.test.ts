import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  readRepositories,
  readRepositoryWith,
  type GitOptions,
  type GitRunner,
  type ReaderDependencies,
} from "../../src/readiness/readers.ts";
import type { RepoView } from "../../src/readiness/repo-view.ts";
import type { JsonRecord } from "../../src/readiness/types.ts";
import { runCli } from "../../src/adapters/cli.ts";
import { chartsRunner, writeFakeCharts } from "../adapters/fake-charts.ts";

function runGit(command: string, args: string[], options: GitOptions) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeoutMs,
    encoding: "utf8",
  });
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.error ? `${result.stderr ?? ""}${result.error.message}` : (result.stderr ?? ""),
  };
}

function git(args: string[], cwd?: string): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stderr}`);
  return result.stdout.trim();
}

async function makeRepository(directory: string): Promise<string> {
  const repository = join(directory, "project");
  await mkdir(repository, { recursive: true });
  git(["init", "-b", "main", repository]);
  await writeFile(join(repository, "README.md"), "main branch README\n");
  await writeFile(join(repository, "CONTRIBUTING.md"), "Contribution guide\n");
  await writeFile(join(repository, "AGENTS.md"), "Instructions without a skills heading\n");
  await mkdir(join(repository, "docs", "adr"), { recursive: true });
  await writeFile(join(repository, "docs", "adr", "0001.md"), "Decision\n");
  git(["-C", repository, "add", "."]);
  git([
    "-C",
    repository,
    "-c",
    "user.name=Readiness Test",
    "-c",
    "user.email=readiness@example.test",
    "commit",
    "-m",
    "initial",
  ]);
  return repository;
}

type Contents = { files: Map<string, string>; adrFiles: string[] };

/** The README and the ADR files, read through the one view that `check` and `suggest` share. */
async function rootContents(view: RepoView): Promise<Contents> {
  const files = new Map<string, string>();
  const readme = await view.read("README.md");
  if (readme !== undefined) files.set("README.md", readme);
  return { files, adrFiles: view.list().filter((path) => path.startsWith("docs/adr/")) };
}

async function readRepository(entry: JsonRecord, dependencies: ReaderDependencies) {
  const outcome = await readRepositoryWith(entry, dependencies, rootContents);
  return outcome.read.kind === "read" ? { ...outcome.read, contents: outcome.inspected } : outcome.read;
}

function contents(result: Awaited<ReturnType<typeof readRepository>>): Contents {
  assert.equal(result.kind, "read");
  if (result.kind !== "read" || !("contents" in result) || result.contents === undefined) {
    throw new Error("expected repository contents");
  }
  return result.contents;
}

test("remote reads use a temporary blob-less clone and leave a local checkout unchanged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-reader-test-"));
  try {
    const seed = await makeRepository(directory);
    const bare = join(directory, "remote.git");
    git(["clone", "--bare", seed, bare]);
    git(["--git-dir", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
    const checkout = join(directory, "checkout");
    git(["clone", bare, checkout]);
    git(["-C", checkout, "checkout", "-b", "other"]);
    await writeFile(join(checkout, "README.md"), "other branch working file\n");
    await writeFile(join(checkout, "CONTRIBUTING.md"), "staged local change\n");
    git(["-C", checkout, "add", "CONTRIBUTING.md"]);
    await writeFile(join(checkout, "untracked.txt"), "untracked local file\n");

    const snapshot = async () =>
      JSON.stringify({
        head: git(["-C", checkout, "rev-parse", "HEAD"]),
        refs: git(["-C", checkout, "for-each-ref", "--format=%(refname) %(objectname)"]),
        index: git(["-C", checkout, "ls-files", "--stage"]),
        status: git(["-C", checkout, "status", "--porcelain=v1", "--untracked-files=all"]),
        readme: await readFile(join(checkout, "README.md"), "utf8"),
        contributing: await readFile(join(checkout, "CONTRIBUTING.md"), "utf8"),
      });
    const before = await snapshot();
    const calls: Array<{ args: string[]; options: GitOptions }> = [];
    const actualGit: GitRunner = async (command, args, options) => {
      calls.push({ args, options });
      return runGit(command, args, options);
    };
    const result = await readRepository(
      {
        id: "demo",
        remote: bare,
        "default-branch": "main",
        local_path: checkout,
        local_path_status: "ok",
      },
      { git: actualGit, temporaryDirectory: directory },
    );
    const after = await snapshot();

    const repositoryContents = contents(result);
    assert.equal(repositoryContents.files.get("README.md"), "main branch README\n");
    assert.deepEqual(repositoryContents.adrFiles, ["docs/adr/0001.md"]);
    assert.equal(after, before);

    const clone = calls.find(({ args }) => args[0] === "clone");
    assert.ok(clone);
    assert.deepEqual(clone.args.slice(0, 8), [
      "clone",
      "--depth",
      "1",
      "--filter=blob:none",
      "--no-checkout",
      "--single-branch",
      "--branch",
      "main",
    ]);
    const clonePath = clone.args.at(-1);
    assert.ok(clonePath);
    assert.equal(existsSync(join(clonePath, ".git")), false);
    assert.equal(existsSync(join(clonePath, "..")), false);
    assert.deepEqual(
      (await readdir(directory)).filter((name) => name.startsWith("lookout-readiness-")),
      [],
    );
    assert.equal(clone.options.env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(clone.options.env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
    assert.ok(clone.options.timeoutMs <= 60_000 && clone.options.timeoutMs > 0);
    assert.equal(
      calls.some(({ args }) => args.includes(checkout)),
      false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("local reads use the Charts default branch without checkout or fetch", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-local-test-"));
  try {
    const repository = await makeRepository(directory);
    git(["-C", repository, "checkout", "-b", "other"]);
    await writeFile(join(repository, "README.md"), "other branch README\n");
    git([
      "-C",
      repository,
      "-c",
      "user.name=Readiness Test",
      "-c",
      "user.email=readiness@example.test",
      "commit",
      "-am",
      "other branch",
    ]);
    await writeFile(join(repository, "untracked.txt"), "untracked local file\n");
    const snapshot = () =>
      JSON.stringify({
        branch: git(["-C", repository, "symbolic-ref", "HEAD"]),
        head: git(["-C", repository, "rev-parse", "HEAD"]),
        refs: git(["-C", repository, "for-each-ref", "--format=%(refname) %(objectname)"]),
        status: git(["-C", repository, "status", "--porcelain=v1", "--untracked-files=all"]),
      });
    const before = snapshot();
    const head = git(["-C", repository, "rev-parse", "HEAD"]);
    const calls: string[][] = [];
    const actualGit: GitRunner = async (command, args, options) => {
      calls.push(args);
      return runGit(command, args, options);
    };

    const result = await readRepository(
      {
        id: "demo",
        local_path: repository,
        local_path_status: "ok",
        "default-branch": "main",
      },
      { git: actualGit },
    );

    assert.equal(contents(result).files.get("README.md"), "main branch README\n");
    assert.equal(git(["-C", repository, "rev-parse", "HEAD"]), head);
    assert.equal(snapshot(), before);
    assert.ok(calls.every((args) => args[0] === "-C" && args[1] === repository));
    assert.equal(
      calls.some((args) => args.includes("fetch") || args.includes("checkout")),
      false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("local entries without a usable path or Charts default branch are not checked", async () => {
  let calls = 0;
  const git: GitRunner = async () => {
    calls += 1;
    return { code: 0, stdout: "", stderr: "" };
  };

  assert.deepEqual(await readRepository({ id: "no-path" }, { git }), {
    kind: "not checked",
    reason: "no usable local path in Charts",
  });
  assert.deepEqual(
    await readRepository({ id: "no-branch", local_path: "/work/demo", local_path_status: "ok" }, { git }),
    {
      kind: "not checked",
      reason: "no default branch in Charts",
    },
  );
  assert.equal(calls, 0);
});

test("remote entries without a Charts branch use the remote default branch", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-default-branch-test-"));
  try {
    const calls: Array<{ args: string[]; options: GitOptions }> = [];
    const fakeGit: GitRunner = async (_command, args, options) => {
      calls.push({ args, options });
      return { code: 0, stdout: "", stderr: "" };
    };
    const result = await readRepository(
      { id: "demo", remote: "https://example.test/demo.git" },
      {
        git: fakeGit,
        temporaryDirectory: directory,
      },
    );

    assert.equal(result.kind, "read");
    const clone = calls.find(({ args }) => args[0] === "clone");
    assert.ok(clone);
    assert.equal(clone.args.includes("--branch"), false);
    assert.equal(clone.options.env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(clone.options.env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("remote failures report the Git error and disable prompts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-failed-clone-test-"));
  try {
    let cloneOptions: GitOptions | undefined;
    const fakeGit: GitRunner = async (_command, args, options) => {
      if (args[0] === "clone") {
        cloneOptions = options;
        return { code: 128, stdout: "", stderr: "fatal: deliberate clone failure\n" };
      }
      throw new Error("Git must not read a failed clone");
    };
    const result = await readRepository(
      { id: "demo", remote: "https://example.test/missing.git" },
      {
        git: fakeGit,
        temporaryDirectory: directory,
      },
    );

    assert.deepEqual(result, { kind: "check failed", reason: "fatal: deliberate clone failure" });
    assert.equal(cloneOptions?.env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(cloneOptions?.env.GIT_SSH_COMMAND, "ssh -o BatchMode=yes");
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("at most four repository reads run at the same time", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-concurrency-test-"));
  try {
    let activeClones = 0;
    let maximumClones = 0;
    const fakeGit: GitRunner = async (_command, args) => {
      if (args[0] === "clone") {
        activeClones += 1;
        maximumClones = Math.max(maximumClones, activeClones);
        await new Promise((resolve) => setTimeout(resolve, 10));
        activeClones -= 1;
      }
      return { code: 0, stdout: "", stderr: "" };
    };
    const results = await readRepositories(
      Array.from({ length: 5 }, (_, index) => ({
        id: `repo-${index}`,
        remote: `https://example.test/repo-${index}.git`,
      })),
      { git: fakeGit, temporaryDirectory: directory },
      () => async (view) => view.list(),
    );

    assert.equal(results.length, 5);
    assert.equal(maximumClones, 4);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/** A repository whose main branch holds symbolic links: one to AGENTS.md, one out of the tree, and a loop. */
async function makeLinkedRepository(directory: string): Promise<string> {
  const repository = await makeRepository(directory);
  await symlink("AGENTS.md", join(repository, "CLAUDE.md"));
  await symlink("../outside.md", join(repository, "ESCAPE.md"));
  await symlink("LOOP-B.md", join(repository, "LOOP-A.md"));
  await symlink("LOOP-A.md", join(repository, "LOOP-B.md"));
  await mkdir(join(repository, ".agents", "skills", "engineering", "review"), { recursive: true });
  await writeFile(
    join(repository, ".agents", "skills", "engineering", "review", "SKILL.md"),
    "---\nname: review\n---\n",
  );
  await mkdir(join(repository, ".claude", "skills"), { recursive: true });
  await symlink("../../.agents/skills/engineering/review", join(repository, ".claude", "skills", "review"));
  git(["-C", repository, "add", "."]);
  git([
    "-C",
    repository,
    "-c",
    "user.name=Readiness Test",
    "-c",
    "user.email=readiness@example.test",
    "commit",
    "-m",
    "links",
  ]);
  return repository;
}

/** What the view says about each symbolic link of `makeLinkedRepository`. */
async function linkFacts(view: RepoView) {
  return {
    claudeMode: view.mode("CLAUDE.md"),
    agentsMode: view.mode("AGENTS.md"),
    claude: await view.resolve("CLAUDE.md"),
    claudeText: await view.read("CLAUDE.md"),
    escape: await view.resolve("ESCAPE.md"),
    escapeText: await view.read("ESCAPE.md"),
    loop: await view.resolve("LOOP-A.md"),
    skill: await view.resolve(".claude/skills/review/SKILL.md"),
  };
}

const LINK_FACTS = {
  claudeMode: "120000",
  agentsMode: "100644",
  claude: "AGENTS.md",
  claudeText: "Instructions without a skills heading\n",
  escape: undefined,
  escapeText: undefined,
  loop: undefined,
  skill: ".agents/skills/engineering/review/SKILL.md",
};

test("the view gives a symbolic link mode 120000 and resolves it inside the tree, for a local ref and a clone", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-links-test-"));
  try {
    const repository = await makeLinkedRepository(directory);
    const gitRunner: GitRunner = async (command, args, options) => runGit(command, args, options);
    const local = await readRepositoryWith(
      { id: "demo", local_path: repository, local_path_status: "ok", "default-branch": "main" },
      { git: gitRunner },
      linkFacts,
    );
    assert.deepEqual(local.inspected, LINK_FACTS);

    const bare = join(directory, "remote.git");
    git(["clone", "--bare", repository, bare]);
    const temporaryDirectory = join(directory, "tmp");
    await mkdir(temporaryDirectory);
    const remote = await readRepositoryWith(
      { id: "demo", remote: `file://${bare}`, "default-branch": "main" },
      { git: gitRunner, temporaryDirectory },
      linkFacts,
    );
    assert.deepEqual(remote.inspected, LINK_FACTS);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("check, check <id>, and suggest leave a local checkout's working tree, index, and refs unchanged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-unchanged-test-"));
  try {
    const repository = await makeLinkedRepository(directory);
    git(["-C", repository, "checkout", "-b", "other"]);
    await writeFile(join(repository, "README.md"), "other branch README\n");
    await writeFile(join(repository, "CONTRIBUTING.md"), "staged change\n");
    git(["-C", repository, "add", "CONTRIBUTING.md"]);
    await writeFile(join(repository, "untracked.txt"), "untracked local file\n");
    const snapshot = async () =>
      JSON.stringify({
        branch: git(["-C", repository, "symbolic-ref", "HEAD"]),
        head: git(["-C", repository, "rev-parse", "HEAD"]),
        refs: git(["-C", repository, "for-each-ref", "--format=%(refname) %(objectname)"]),
        index: git(["-C", repository, "ls-files", "--stage"]),
        status: git(["-C", repository, "status", "--porcelain=v1", "--untracked-files=all"]),
        readme: await readFile(join(repository, "README.md"), "utf8"),
      });
    const before = await snapshot();

    const local = { local_path: repository, local_path_status: "ok", "default-branch": "main" };
    const charts = join(directory, "charts");
    await writeFakeCharts(charts, { work: [{ type: "repository", id: "demo", ...local }] }, "0.1.0", { demo: local });
    const calls: string[][] = [];
    const run = async (args: string[]) => {
      let stdout = "";
      const code = await runCli(args, {
        info: { module: "lookout", version: "2.0.0" },
        runner: chartsRunner(),
        environment: { NAUTILUS_CHARTS: charts },
        homeDirectory: directory,
        stateDirectory: join(directory, "state"),
        readers: {
          git: async (command, gitArgs, options) => {
            calls.push(gitArgs);
            return runGit(command, gitArgs, options);
          },
        },
        stdout: (text) => {
          stdout += text;
        },
        stderr: () => {},
      });
      assert.equal(code, 0, stdout);
      return stdout;
    };
    await run(["check", "--json"]);
    await run(["check", "demo", "--json"]);
    await run(["suggest", "demo", "--json"]);

    assert.equal(await snapshot(), before);
    assert.ok(calls.length > 0);
    assert.ok(calls.every((args) => args[0] === "-C" && args[1] === repository));
    assert.equal(
      calls.some((args) => args.includes("fetch") || args.includes("checkout")),
      false,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a blob-less clone fetches the blobs the checks read in one request first, and a full clone fetches none", async () => {
  const directory = await mkdtemp(join(tmpdir(), "readiness-prefetch-test-"));
  try {
    const tree = [
      `100644 blob ${"1".repeat(40)}\tAGENTS.md`,
      `120000 blob ${"2".repeat(40)}\tCLAUDE.md`,
      `100644 blob ${"3".repeat(40)}\t.agents/skills/review/SKILL.md`,
      `100644 blob ${"4".repeat(40)}\tservices/a/AGENTS.md`,
      `100644 blob ${"5".repeat(40)}\tsrc/index.ts`,
      `100644 blob ${"6".repeat(40)}\tnode_modules/pkg/AGENTS.md`,
    ]
      .map((line) => `${line}\0`)
      .join("");
    const run = async (refuseFilter: boolean) => {
      const fetches: string[][] = [];
      const fakeGit: GitRunner = async (_command, args) => {
        if (args[0] === "clone") {
          return refuseFilter && args.includes("--filter=blob:none")
            ? { code: 128, stdout: "", stderr: "fatal: filter not supported\n" }
            : { code: 0, stdout: "", stderr: "" };
        }
        if (args.includes("fetch")) fetches.push(args);
        if (args[0] === "ls-tree") return { code: 0, stdout: tree, stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      };
      const outcome = await readRepositoryWith(
        { id: "demo", remote: "https://example.test/demo.git" },
        { git: fakeGit, temporaryDirectory: directory },
        async (view) => view.list().length,
      );
      assert.equal(outcome.inspected, 6);
      return fetches;
    };
    const fetches = await run(false);
    assert.equal(fetches.length, 1);
    assert.deepEqual(
      fetches[0]?.filter((arg) => /^[0-9]{40}$/.test(arg)),
      ["1", "2", "3", "4"].map((digit) => digit.repeat(40)),
    );
    assert.ok(fetches[0]?.includes("--filter=blob:none") && fetches[0]?.includes("origin"));
    assert.deepEqual(await run(true), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("each read carries its duration in milliseconds", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-readers-duration-"));
  try {
    const failing: GitRunner = async () => ({ code: 128, stdout: "", stderr: "fatal: no\n" });
    const entries = [{ id: "a", remote: "https://example.test/a.git" }, { id: "b" }];
    const reads = await readRepositories(
      entries,
      { git: failing, temporaryDirectory: directory },
      () => async () => "x",
    );
    for (const outcome of reads) {
      assert.equal(typeof outcome.durationMs, "number");
      assert.ok((outcome.durationMs ?? -1) >= 0);
    }
    const single = await readRepositoryWith(
      entries[0]!,
      { git: failing, temporaryDirectory: directory },
      async () => "x",
    );
    assert.equal(typeof single.durationMs, "number");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
