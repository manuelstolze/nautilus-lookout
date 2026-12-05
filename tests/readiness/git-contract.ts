// The contract of the Git runner port, as the readers use it: a recursive
// tree listing with modes, and the size and content of single files and
// symbolic links on a default branch. Each Git fake runs it next to real Git.

import assert from "node:assert/strict";
import { test } from "node:test";
import { treeEntries, type GitRunner } from "../../src/readiness/readers.ts";

export type GitSubject = {
  git: GitRunner;
  // The Git arguments for the repository, such as `-C <path>` before them.
  args: (args: string[]) => string[];
  // The default branch's ref.
  ref: string;
  cleanup: () => Promise<void>;
};

// Gives a repository whose default branch holds `files` and the symbolic `links`, keyed by path.
export type GitSubjectFactory = (files: Record<string, string>, links: Record<string, string>) => Promise<GitSubject>;

const FILES = { "README.md": "# Demo\n", "docs/guide.md": "Read the guide.\n", "package.json": "{}\n" };
const LINKS = { "CLAUDE.md": "README.md" };
const OPTIONS = { timeoutMs: 10_000, env: process.env };

export function gitContract(name: string, factory: GitSubjectFactory): void {
  async function withSubject(body: (subject: GitSubject) => Promise<void>): Promise<void> {
    const subject = await factory(FILES, LINKS);
    try {
      await body(subject);
    } finally {
      await subject.cleanup();
    }
  }

  test(`${name}: ls-tree -r -z lists every file and link with its mode`, () =>
    withSubject(async ({ git, args, ref }) => {
      const result = await git("git", args(["ls-tree", "-r", "-z", ref]), OPTIONS);
      assert.equal(result.code, 0, result.stderr);
      const entries = treeEntries(result.stdout).map(({ path, mode }) => ({ path, mode }));
      assert.deepEqual(
        entries.sort((a, b) => (a.path < b.path ? -1 : 1)),
        [
          { path: "CLAUDE.md", mode: "120000" },
          { path: "README.md", mode: "100644" },
          { path: "docs/guide.md", mode: "100644" },
          { path: "package.json", mode: "100644" },
        ],
      );
    }));

  test(`${name}: cat-file gives a file's size in bytes and its content`, () =>
    withSubject(async ({ git, args, ref }) => {
      const size = await git("git", args(["cat-file", "-s", `${ref}:docs/guide.md`]), OPTIONS);
      assert.equal(size.code, 0, size.stderr);
      assert.equal(size.stdout.trim(), String(Buffer.byteLength(FILES["docs/guide.md"])));
      const content = await git("git", args(["cat-file", "-p", `${ref}:docs/guide.md`]), OPTIONS);
      assert.equal(content.code, 0, content.stderr);
      assert.equal(content.stdout, FILES["docs/guide.md"]);
    }));

  test(`${name}: cat-file -p of a symbolic link gives its target`, () =>
    withSubject(async ({ git, args, ref }) => {
      const content = await git("git", args(["cat-file", "-p", `${ref}:CLAUDE.md`]), OPTIONS);
      assert.equal(content.code, 0, content.stderr);
      assert.equal(content.stdout, LINKS["CLAUDE.md"]);
    }));

  test(`${name}: cat-file of a missing path fails with a non-zero code`, () =>
    withSubject(async ({ git, args, ref }) => {
      for (const flag of ["-s", "-p"]) {
        const result = await git("git", args(["cat-file", flag, `${ref}:missing.md`]), OPTIONS);
        assert.notEqual(result.code, 0);
        assert.equal(result.stdout, "");
      }
    }));
}
