import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandResult, JsonRecord } from "./types.ts";
import { READ_BYTE_LIMIT, repoView, type RepoView, type TreeEntry } from "./repo-view.ts";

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

/** The blob and link entries of `git ls-tree -r -z` output, with their modes; submodules are left out. */
export function treeEntries(output: string): TreeEntry[] {
  return output.split("\0").filter(Boolean).flatMap((entry) => {
    const separator = entry.indexOf("\t");
    if (separator < 0) return [];
    const [mode, type] = entry.slice(0, separator).trim().split(/\s+/);
    return type === "blob" && mode ? [{ path: entry.slice(separator + 1), mode }] : [];
  });
}

/**
 * A view of `ref`'s whole tree, with each path's mode, that reads single files on demand, so a
 * blob-less clone fetches only those (ADR 0005).
 */
async function gitRepoView(
  ref: string,
  gitArgs: (args: string[]) => string[],
  options: GitOptions,
  git: GitRunner,
): Promise<RepoView> {
  const tree = await git("git", gitArgs(["ls-tree", "-r", "-z", ref]), options);
  if (tree.code !== 0) throw new Error(failureReason(tree));
  const size = async (path: string): Promise<number | undefined> => {
    const result = await git("git", gitArgs(["cat-file", "-s", `${ref}:${path}`]), options);
    const bytes = Number(result.stdout.trim());
    return result.code === 0 && Number.isSafeInteger(bytes) ? bytes : undefined;
  };
  return repoView(treeEntries(tree.stdout), {
    size,
    read: async (path) => {
      const bytes = await size(path);
      if (bytes === undefined || bytes > READ_BYTE_LIMIT) return undefined;
      const content = await git("git", gitArgs(["cat-file", "-p", `${ref}:${path}`]), options);
      return content.code === 0 ? content.stdout : undefined;
    },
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

/** How a repository read went; a read repository is looked at through `Inspect` while it can be read. */
export type RepositoryReadResult =
  | { kind: "read" }
  | { kind: "check failed" | "not checked"; reason: string };

/** Looks at a read repository's default branch while it can still be read, before a temporary clone is removed. */
export type Inspect<T> = (view: RepoView) => Promise<T>;

/** A read result, and what `inspect` returned when the repository was read. */
export type InspectedRead<T> = { read: RepositoryReadResult; inspected?: T };

/**
 * Reads one repository's default branch, through a temporary clone or the local default-branch ref,
 * and passes `inspect` a view of it. `check` and `suggest` both read through here (ADR 0005). A failed
 * inspection makes the read `check failed`.
 */
export async function readRepositoryWith<T>(
  entry: JsonRecord,
  dependencies: ReaderDependencies,
  inspect: Inspect<T>,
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
        const inspected = await inspect(await gitRepoView("HEAD", same, options, boundedGit));
        outcome = { read: { kind: "read" }, inspected };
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
    const inspected = await inspect(await gitRepoView(ref, local, options, boundedGit));
    return { read: { kind: "read" }, inspected };
  } catch (error) {
    return { read: checkFailed(error instanceof Error ? error.message : String(error)) };
  }
}

/**
 * Reads the given entries, at most MAX_CONCURRENT_REPOSITORIES at a time, and inspects each with what
 * `inspectFor` gives for it; the results keep the entries' order.
 */
export async function readRepositories<T>(
  entries: readonly JsonRecord[],
  dependencies: ReaderDependencies,
  inspectFor: (entry: JsonRecord, index: number) => Inspect<T>,
): Promise<InspectedRead<T>[]> {
  const results = new Array<InspectedRead<T>>(entries.length);
  let next = 0;
  const workerCount = Math.min(MAX_CONCURRENT_REPOSITORIES, entries.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= entries.length) return;
      const entry = entries[index] as JsonRecord;
      results[index] = await readRepositoryWith(entry, dependencies, inspectFor(entry, index));
    }
  }));
  return results;
}
