import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandResult, JsonRecord } from "./types.ts";
import type { RepositoryContents, RepositoryReadResult } from "./checks.ts";
import { READ_BYTE_LIMIT, repoView, type RepoView } from "./repo-view.ts";

const ROOT_FILES = [
  "README.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "CLAUDE.md",
  "GLOSSARY.md",
  "GLOSSARY-MAP.md",
  "CONSTITUTION.md",
] as const;
const TIMEOUT_MS = 60_000;
export const MAX_CONCURRENT_REPOSITORIES = 4;

export type GitOptions = { cwd?: string; timeoutMs: number; env: NodeJS.ProcessEnv };
export type GitRunner = (command: string, args: string[], options: GitOptions) => Promise<CommandResult>;
export type ReaderDependencies = {
  git?: GitRunner;
  temporaryDirectory?: string;
  environment?: NodeJS.ProcessEnv;
};

function runCommand(command: string, args: string[], options: GitOptions): Promise<CommandResult> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let finished = false;
    let timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["ignore", "pipe", "pipe"] });
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      stderr += `Git timed out after ${options.timeoutMs} ms`;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 1_000);
    }, options.timeoutMs);
    const complete = (result: CommandResult): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };

    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", (error) => complete({ code: 1, stdout, stderr: `${stderr}${error.message}` }));
    child.on("close", (code) => complete({ code: timedOut ? 1 : code ?? 1, stdout, stderr }));
  });
}

function gitEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...environment,
    GIT_TERMINAL_PROMPT: "0",
    GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
  };
}

function failureReason(result: CommandResult): string {
  return (result.stderr || result.stdout).trim() || `Git exited with code ${result.code}`;
}

function withinDeadline(git: GitRunner, deadline: number): GitRunner {
  return (command, args, options) => git(command, args, {
    ...options,
    timeoutMs: Math.max(1, Math.min(options.timeoutMs, deadline - Date.now())),
  });
}

function blobNames(output: string): string[] {
  return output.split("\0").filter(Boolean).flatMap((entry) => {
    const separator = entry.indexOf("\t");
    if (separator < 0) return [];
    const type = entry.slice(0, separator).trim().split(/\s+/)[1];
    return type === "blob" ? [entry.slice(separator + 1)] : [];
  });
}

async function readContents(
  ref: string,
  gitArgs: (args: string[]) => string[],
  options: GitOptions,
  git: GitRunner,
): Promise<RepositoryContents> {
  const root = await git("git", gitArgs(["ls-tree", "-z", ref, "--", ...ROOT_FILES]), options);
  if (root.code !== 0) throw new Error(failureReason(root));
  const adr = await git("git", gitArgs(["ls-tree", "-r", "-z", "--name-only", ref, "--", "docs/adr/"]), options);
  if (adr.code !== 0) throw new Error(failureReason(adr));

  const files = new Map<string, string>();
  for (const path of blobNames(root.stdout)) {
    const content = await git("git", gitArgs(["cat-file", "-p", `${ref}:${path}`]), options);
    if (content.code !== 0) throw new Error(failureReason(content));
    files.set(path, content.stdout);
  }
  const adrFiles = adr.stdout.split("\0").filter(Boolean);
  return { files, adrFiles };
}

/** A view of `ref`'s whole tree that reads single files on demand, so a blob-less clone fetches only those. */
async function gitRepoView(
  ref: string,
  gitArgs: (args: string[]) => string[],
  options: GitOptions,
  git: GitRunner,
): Promise<RepoView> {
  const tree = await git("git", gitArgs(["ls-tree", "-r", "-z", "--name-only", ref]), options);
  if (tree.code !== 0) throw new Error(failureReason(tree));
  return repoView(tree.stdout.split("\0").filter(Boolean), async (path) => {
    const size = await git("git", gitArgs(["cat-file", "-s", `${ref}:${path}`]), options);
    if (size.code !== 0 || Number(size.stdout.trim()) > READ_BYTE_LIMIT) return undefined;
    const content = await git("git", gitArgs(["cat-file", "-p", `${ref}:${path}`]), options);
    return content.code === 0 ? content.stdout : undefined;
  });
}

/** Whether a failed clone failed because the host or Git refused `--filter=blob:none`. */
function filterRefused(result: CommandResult): boolean {
  return /filter|partial clone/i.test(`${result.stderr}\n${result.stdout}`);
}

function notChecked(reason: string): RepositoryReadResult {
  return { kind: "not checked", reason };
}

function checkFailed(reason: string): RepositoryReadResult {
  return { kind: "check failed", reason };
}

/** Looks at a read repository's default branch while it can still be read, before a temporary clone is removed. */
export type Inspect<T> = (view: RepoView) => Promise<T>;

/** A read result, and what `inspect` returned when the repository was read. */
export type InspectedRead<T> = { read: RepositoryReadResult; inspected?: T };

export async function readRepository(entry: JsonRecord, dependencies: ReaderDependencies = {}): Promise<RepositoryReadResult> {
  return (await readRepositoryWith(entry, dependencies)).read;
}

/**
 * Reads one repository as `readRepository` does and, when it was read, passes `inspect` a view of the
 * same default branch. A failed inspection makes the read `check failed`.
 */
export async function readRepositoryWith<T>(
  entry: JsonRecord,
  dependencies: ReaderDependencies = {},
  inspect?: Inspect<T>,
): Promise<InspectedRead<T>> {
  const git = dependencies.git ?? runCommand;
  const environment = gitEnvironment(dependencies.environment ?? process.env);
  const remote = typeof entry.remote === "string" && entry.remote.trim() ? entry.remote.trim() : undefined;

  if (remote) {
    const deadline = Date.now() + TIMEOUT_MS;
    const boundedGit = withinDeadline(git, deadline);
    let temporaryRoot: string | undefined;
    let outcome: InspectedRead<T> = { read: checkFailed("Could not read repository") };
    try {
      temporaryRoot = await mkdtemp(join(dependencies.temporaryDirectory ?? tmpdir(), "lookout-readiness-"));
      const clonePath = join(temporaryRoot, "repository");
      const defaultBranch = typeof entry["default-branch"] === "string" && entry["default-branch"].trim()
        ? entry["default-branch"].trim()
        : undefined;
      const cloneArgs = (filter: boolean): string[] => [
        "clone", "--depth", "1", ...(filter ? ["--filter=blob:none"] : []), "--no-checkout", "--single-branch",
        ...(defaultBranch ? ["--branch", defaultBranch] : []),
        remote, clonePath,
      ];
      let cloned = await boundedGit("git", cloneArgs(true), { timeoutMs: TIMEOUT_MS, env: environment });
      if (cloned.code !== 0 && filterRefused(cloned)) {
        await rm(clonePath, { recursive: true, force: true });
        cloned = await boundedGit("git", cloneArgs(false), { timeoutMs: TIMEOUT_MS, env: environment });
      }
      if (cloned.code !== 0) {
        outcome = { read: checkFailed(failureReason(cloned)) };
      } else {
        const options = { cwd: clonePath, timeoutMs: TIMEOUT_MS, env: environment };
        const same = (commandArgs: string[]) => commandArgs;
        const contents = await readContents("HEAD", same, options, boundedGit);
        const inspected = inspect ? await inspect(await gitRepoView("HEAD", same, options, boundedGit)) : undefined;
        outcome = { read: { kind: "read", contents }, ...(inspect ? { inspected } : {}) };
      }
    } catch (error) {
      outcome = { read: checkFailed(error instanceof Error ? error.message : String(error)) };
    } finally {
      if (temporaryRoot) {
        try {
          await rm(temporaryRoot, { recursive: true, force: true });
        } catch (error) {
          outcome = {
            read: checkFailed(`Could not remove temporary clone: ${error instanceof Error ? error.message : String(error)}`),
          };
        }
      }
    }
    return outcome;
  }

  if (entry.local_path_status !== "ok" || typeof entry.local_path !== "string" || !entry.local_path.trim()) {
    return { read: notChecked("no usable local path in Charts") };
  }
  const defaultBranch = typeof entry["default-branch"] === "string" && entry["default-branch"].trim()
    ? entry["default-branch"].trim()
    : undefined;
  if (!defaultBranch) return { read: notChecked("no default branch in Charts") };

  try {
    const localPath = entry.local_path.trim();
    const ref = `refs/heads/${defaultBranch}`;
    const boundedGit = withinDeadline(git, Date.now() + TIMEOUT_MS);
    const local = (args: string[]) => ["-C", localPath, ...args];
    const options = { timeoutMs: TIMEOUT_MS, env: environment };
    const contents = await readContents(ref, local, options, boundedGit);
    const inspected = inspect ? await inspect(await gitRepoView(ref, local, options, boundedGit)) : undefined;
    return { read: { kind: "read", contents }, ...(inspect ? { inspected } : {}) };
  } catch (error) {
    return { read: checkFailed(error instanceof Error ? error.message : String(error)) };
  }
}

export async function readRepositories(
  entries: readonly JsonRecord[],
  dependencies: ReaderDependencies = {},
): Promise<RepositoryReadResult[]> {
  const results = new Array<RepositoryReadResult>(entries.length);
  let next = 0;
  const workerCount = Math.min(MAX_CONCURRENT_REPOSITORIES, entries.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= entries.length) return;
      results[index] = await readRepository(entries[index], dependencies);
    }
  }));
  return results;
}
