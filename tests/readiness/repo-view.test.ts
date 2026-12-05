import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { readRepositoryWith, type GitOptions, type GitRunner } from "../../src/readiness/readers.ts";
import { memoryRepoView, TREE_PATH_LIMIT, type RepoView } from "../../src/readiness/repo-view.ts";

const FILES: Record<string, string> = {
  "README.md": "Project README\n",
  "CONTRIBUTING.md": "   \n",
  "docs/adr/0001.md": "Decision\n",
  "src/main.ts": "export {};\n",
};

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

/** A Git fixture repository whose `main` holds FILES; an `other` branch holds different files. */
async function fixture(directory: string): Promise<string> {
  const repository = join(directory, "project");
  git(["init", "-b", "main", repository]);
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), text);
  }
  git(["-C", repository, "add", "."]);
  git(["-C", repository, "-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-m", "initial"]);
  git(["-C", repository, "checkout", "-b", "other"]);
  await writeFile(join(repository, "other.md"), "only on other\n");
  git(["-C", repository, "add", "."]);
  git(["-C", repository, "-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-m", "other"]);
  return repository;
}

/** The same assertions for every RepoView of FILES. */
async function assertFilesView(view: RepoView): Promise<void> {
  assert.deepEqual([...view.list()].sort(), Object.keys(FILES).sort());
  assert.equal(view.partial, false);
  assert.equal(view.exists("README.md"), true);
  assert.equal(view.exists("other.md"), false);
  assert.equal(view.exists("docs/adr/"), true);
  assert.equal(view.exists("docs/missing/"), false);
  assert.equal(await view.read("README.md"), "Project README\n");
  assert.equal(await view.read("missing.md"), undefined);
  assert.equal(await view.nonEmpty("README.md"), true);
  assert.equal(await view.nonEmpty("CONTRIBUTING.md"), false);
  assert.equal(await view.nonEmpty("missing.md"), false);
}

describe("RepoView", () => {
  test("the in-memory view lists, finds, and reads files", async () => {
    await assertFilesView(memoryRepoView(FILES));
  });

  test("a local checkout's default-branch ref gives the same view", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-view-local-"));
    try {
      const repository = await fixture(directory);
      let checked = false;
      const outcome = await readRepositoryWith(
        { id: "demo", local_path: repository, local_path_status: "ok", "default-branch": "main" },
        { git: async (command, args, options) => runGit(command, args, options) },
        async (view) => {
          await assertFilesView(view);
          checked = true;
          return "inspected";
        },
      );
      assert.equal(outcome.read.kind, "read");
      assert.equal(outcome.inspected, "inspected");
      assert.equal(checked, true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a temporary blob-less clone gives the same view and is removed afterwards", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-view-remote-"));
    try {
      const repository = await fixture(directory);
      const bare = join(directory, "remote.git");
      git(["clone", "--bare", repository, bare]);
      git(["--git-dir", bare, "symbolic-ref", "HEAD", "refs/heads/main"]);
      const temporaryDirectory = join(directory, "tmp");
      await mkdir(temporaryDirectory);
      const outcome = await readRepositoryWith(
        { id: "demo", remote: `file://${bare}`, "default-branch": "main" },
        { git: async (command, args, options) => runGit(command, args, options), temporaryDirectory },
        async (view) => {
          await assertFilesView(view);
          return true;
        },
      );
      assert.equal(outcome.read.kind, "read");
      assert.equal(outcome.inspected, true);
      assert.deepEqual(await readdir(temporaryDirectory), []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a tree above the cap is cut at 100,000 paths and marked partial", async () => {
    const paths = Array.from({ length: TREE_PATH_LIMIT + 1 }, (_, index) => `src/file-${index}.ts`);
    const memory = memoryRepoView(Object.fromEntries(paths.map((path) => [path, "x"])));
    assert.equal(memory.list().length, TREE_PATH_LIMIT);
    assert.equal(memory.partial, true);

    const fakeGit: GitRunner = async (_command, args) => {
      if (args.includes("ls-tree"))
        return {
          code: 0,
          stdout: paths.map((path) => `100644 blob ${"a".repeat(40)}\t${path}\0`).join(""),
          stderr: "",
        };
      return { code: 0, stdout: "", stderr: "" };
    };
    const outcome = await readRepositoryWith(
      { id: "big", local_path: "/work/big", local_path_status: "ok", "default-branch": "main" },
      { git: fakeGit },
      async (view) => ({ count: view.list().length, partial: view.partial }),
    );
    assert.deepEqual(outcome.inspected, { count: TREE_PATH_LIMIT, partial: true });
    const small = await readRepositoryWith(
      { id: "small", local_path: "/work/small", local_path_status: "ok", "default-branch": "main" },
      { git: async () => ({ code: 0, stdout: `100644 blob ${"a".repeat(40)}\ta.ts\0`, stderr: "" }) },
      async (view) => view.partial,
    );
    assert.equal(small.inspected, false);
  });

  test("falls back to a full shallow clone when the filter is refused", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-view-fallback-"));
    try {
      const clones: string[][] = [];
      const fakeGit: GitRunner = async (_command, args) => {
        if (args[0] === "clone") {
          clones.push(args);
          return args.includes("--filter=blob:none")
            ? { code: 128, stdout: "", stderr: "fatal: server does not support filter\n" }
            : { code: 0, stdout: "", stderr: "" };
        }
        if (args[0] === "ls-tree") return { code: 0, stdout: `100644 blob ${"a".repeat(40)}\tREADME.md\0`, stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      };
      const outcome = await readRepositoryWith(
        { id: "demo", remote: "https://example.test/demo.git", "default-branch": "main" },
        { git: fakeGit, temporaryDirectory: directory },
        async (view) => view.list(),
      );
      assert.equal(outcome.read.kind, "read");
      assert.deepEqual(outcome.inspected, ["README.md"]);
      assert.equal(clones.length, 2);
      assert.equal(clones[1]?.includes("--filter=blob:none"), false);
      assert.deepEqual(clones[1]?.slice(0, 5), ["clone", "--depth", "1", "--no-checkout", "--single-branch"]);
      assert.deepEqual(await readdir(directory), []);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("a clone failing for another reason is not retried", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-view-noretry-"));
    try {
      let clones = 0;
      const outcome = await readRepositoryWith(
        { id: "demo", remote: "https://example.test/missing.git" },
        {
          git: async () => {
            clones += 1;
            return { code: 128, stdout: "", stderr: "fatal: repository not found\n" };
          },
          temporaryDirectory: directory,
        },
        async () => "never",
      );
      assert.deepEqual(outcome.read, { kind: "check failed", reason: "fatal: repository not found" });
      assert.equal(typeof outcome.durationMs, "number");
      assert.equal(clones, 1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
