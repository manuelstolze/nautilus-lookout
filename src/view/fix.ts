// Runs `bridge specify <id> --readiness --json` as a child of the view, for
// the fix key, one at a time and apart from the check child, so a fix run
// never waits for a check. The child's JSON on standard output names the
// space where the specify session opened; on failure the view shows the
// first line of its standard error. On close, stop sends SIGTERM and waits
// until the child has exited, as the check child's controller does.

import { execFile, spawn as nodeSpawn } from "node:child_process";
import type { CommandResult } from "../readiness/types.ts";
import type { CheckChild, CheckSpawnOptions } from "./check.ts";

// What a fix run ended with: the space where the session opened, the reason
// it failed, or stopped because the view closed.
export type FixResult =
  | { status: "opened"; space: string }
  | { status: "failed"; reason: string }
  | { status: "stopped" };

// How a fix child failed, for the Lookout log: the repository, the exit code
// or signal, and the standard error the view kept.
export type FixFailure = {
  id: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  error?: string;
};

export type FixControllerOptions = {
  // The `bridge` command, and the arguments before `specify`, such as the
  // path of bin/bridge.js when NAUTILUS_BRIDGE names a checkout.
  command?: string;
  prefix?: string[];
  spawn?: (command: string, args: string[], options: CheckSpawnOptions) => CheckChild;
  kill?: (child: CheckChild, signal: "SIGTERM") => void;
  // Called once for each fix run that failed; not for one stopped on close.
  onFailure?: (failure: FixFailure) => void;
};

export type FixController = {
  // Starts a fix run for one repository; does nothing and returns undefined
  // while one runs.
  start(id: string): Promise<FixResult> | undefined;
  running(): boolean;
  stop(): Promise<void>;
};

const MAX_OUTPUT = 64 * 1024;
const VERSION_TIMEOUT_MS = 10_000;

export function fixArgs(id: string): string[] {
  return ["specify", id, "--readiness", "--json"];
}

function defaultSpawn(command: string, args: string[], options: CheckSpawnOptions): CheckChild {
  return nodeSpawn(command, args, options) as CheckChild;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseJson(stdout: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(stdout.trim());
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

// The space from the child's JSON, or the message of a `--json` error.
function openedSpace(stdout: string): string | undefined {
  const space = parseJson(stdout)?.space;
  return typeof space === "string" && space ? space : undefined;
}

function jsonErrorMessage(stdout: string): string | undefined {
  const error = parseJson(stdout)?.error as { message?: unknown } | undefined;
  return typeof error?.message === "string" && error.message ? error.message : undefined;
}

export function createFixController(options: FixControllerOptions = {}): FixController {
  const command = options.command ?? "bridge";
  const prefix = options.prefix ?? [];
  const spawn = options.spawn ?? defaultSpawn;
  const kill = options.kill ?? ((child, signal) => { child.kill(signal); });
  let child: CheckChild | undefined;
  let exited = true;
  let stopping = false;
  let completion: Promise<FixResult> | undefined;

  return {
    start(id) {
      if (child && !exited) return undefined;
      stopping = false;
      let nextChild: CheckChild;
      try {
        nextChild = spawn(command, [...prefix, ...fixArgs(id)], { stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        options.onFailure?.({ id, code: null, signal: null, stderr: "", error: errorMessage(error) });
        return Promise.resolve({ status: "failed", reason: errorMessage(error) });
      }
      child = nextChild;
      exited = false;
      let stdout = "";
      let stderr = "";
      nextChild.stdout?.on("data", (chunk) => { stdout = `${stdout}${String(chunk)}`.slice(0, MAX_OUTPUT); });
      nextChild.stderr?.on("data", (chunk) => { stderr = `${stderr}${String(chunk)}`.slice(0, MAX_OUTPUT); });
      completion = new Promise<FixResult>((resolve) => {
        const finish = (code: number | null, signal: NodeJS.Signals | null, error?: Error) => {
          if (exited) return;
          exited = true;
          if (stopping) return resolve({ status: "stopped" });
          const firstLine = stderr.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
          const failure = { id, code, signal, stderr, ...(error ? { error: errorMessage(error) } : {}) };
          if (!error && code === 0 && signal === null) {
            const space = openedSpace(stdout);
            if (!space) options.onFailure?.(failure);
            return resolve(space ? { status: "opened", space } : { status: "failed", reason: firstLine ?? "bridge specify printed no space" });
          }
          options.onFailure?.(failure);
          resolve({
            status: "failed",
            reason: firstLine
              ?? jsonErrorMessage(stdout)
              ?? (error ? errorMessage(error) : `bridge specify exited with ${signal ?? `code ${code}`}`),
          });
        };
        nextChild.once("exit", (code, signal) => finish(code, signal));
        nextChild.once("error", (error) => finish(null, null, error));
      });
      return completion;
    },
    running() {
      return child !== undefined && !exited;
    },
    async stop() {
      if (!child || exited) return;
      if (!stopping) {
        stopping = true;
        kill(child, "SIGTERM");
      }
      await completion;
    },
  };
}

// Runs a command without a shell and gives its exit code and output, for
// `bridge --version --json` when the view starts.
export function runCommand(command: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8", timeout: VERSION_TIMEOUT_MS }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}
