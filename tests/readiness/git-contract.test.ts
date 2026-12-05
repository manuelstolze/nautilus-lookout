// Runs the Git runner contract against the Git fake and against real Git
// in a temporary repository.

import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runGit } from "../../src/readiness/readers.ts";
import { fakeTreeGit } from "./fake-git.ts";
import { gitContract } from "./git-contract.ts";

const GIT_ENVIRONMENT = {
  ...process.env,
  GIT_AUTHOR_NAME: "Lookout Test",
  GIT_AUTHOR_EMAIL: "lookout@example.test",
  GIT_COMMITTER_NAME: "Lookout Test",
  GIT_COMMITTER_EMAIL: "lookout@example.test",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd: string, args: string[]): void {
  const result = spawnSync("git", args, { cwd, env: GIT_ENVIRONMENT, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
}

gitContract("the Git fake", async (files, links) => ({
  git: fakeTreeGit(files, links),
  args: (args) => ["-C", "/fake/repository", ...args],
  ref: "refs/heads/main",
  cleanup: async () => {},
}));

gitContract("real Git", async (files, links) => {
  const directory = await mkdtemp(join(tmpdir(), "lookout-git-contract-"));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(directory, path)), { recursive: true });
    await writeFile(join(directory, path), text);
  }
  for (const [path, target] of Object.entries(links)) await symlink(target, join(directory, path));
  git(directory, ["init", "--quiet", "--initial-branch=main"]);
  git(directory, ["add", "--all"]);
  git(directory, ["commit", "--quiet", "--message", "Add the files"]);
  return {
    git: runGit,
    args: (args) => ["-C", directory, ...args],
    ref: "refs/heads/main",
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
});
