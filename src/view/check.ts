// Runs `lookout check --json` or `lookout check <id> --json` as a child of
// the view, one at a time. The child writes the saved report; the view only
// reads it again once the child exits. On close, stop sends SIGTERM and
// waits until the child has exited. Ported from the Bridge viewer's
// readiness-check.ts.

import { spawn as nodeSpawn } from "node:child_process";
import type { CheckState } from "./model.ts";

type Stream = { on(event: "data", listener: (chunk: Buffer | string) => void): unknown } | null;

export type CheckChild = {
  stdout: Stream;
  stderr: Stream;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  kill(signal: "SIGTERM"): boolean;
};

export type CheckSpawnOptions = { stdio: ["ignore", "pipe", "pipe"] };
// How a check child failed, for the Lookout log: the whole standard error the
// view kept, with the exit code or signal. The notice shows only the last line.
export type CheckFailure = {
  args: string[];
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  error?: string;
};
export type CheckControllerOptions = {
  // The `lookout` command, and the arguments before `check`, such as the
  // path of bin/lookout.js when the command is Node.
  command?: string;
  prefix?: string[];
  spawn?: (command: string, args: string[], options: CheckSpawnOptions) => CheckChild;
  kill?: (child: CheckChild, signal: "SIGTERM") => void;
  // Called once for each child that failed; not for one stopped on close.
  onFailure?: (failure: CheckFailure) => void;
};
export type CheckController = {
  // Starts a full check, or a re-check of one repository; does nothing and
  // returns undefined while a check runs.
  start(id?: string): Promise<void> | undefined;
  state(): CheckState;
  stop(): Promise<void>;
};

const MAX_OUTPUT = 64 * 1024;

function defaultSpawn(command: string, args: string[], options: CheckSpawnOptions): CheckChild {
  return nodeSpawn(command, args, options) as CheckChild;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The message of a `--json` error that the child printed on standard output.
function jsonErrorMessage(stdout: string): string | undefined {
  try {
    const value = JSON.parse(stdout.trim()) as { error?: { message?: unknown } };
    return typeof value.error?.message === "string" && value.error.message ? value.error.message : undefined;
  } catch {
    return undefined;
  }
}

export function checkArgs(id?: string): string[] {
  return id === undefined ? ["check", "--json"] : ["check", id, "--json"];
}

export function createCheckController(options: CheckControllerOptions = {}): CheckController {
  const command = options.command ?? "lookout";
  const prefix = options.prefix ?? [];
  const spawn = options.spawn ?? defaultSpawn;
  const kill = options.kill ?? ((child, signal) => { child.kill(signal); });
  let currentState: CheckState = { status: "idle" };
  let child: CheckChild | undefined;
  let exited = true;
  let stopping = false;
  let stdoutOutput = "";
  let stderrOutput = "";
  let completion: Promise<void> | undefined;
  let currentArgs: string[] = [];
  let resolveCompletion: (() => void) | undefined;

  const lastStderrLine = (): string | undefined => stderrOutput.trim().split(/\r?\n/).filter(Boolean).at(-1);
  const finish = (
    currentChild: CheckChild,
    code: number | null,
    signal: NodeJS.Signals | null,
    error?: Error,
  ): void => {
    if (child !== currentChild || exited) return;
    exited = true;
    if (stopping) currentState = { status: "idle" };
    else if (!error && code === 0 && signal === null) currentState = { status: "idle" };
    else currentState = {
      status: "error",
      reason: lastStderrLine()
        ?? jsonErrorMessage(stdoutOutput)
        ?? (error ? errorMessage(error) : `lookout check exited with ${signal ?? `code ${code}`}`),
    };
    if (currentState.status === "error") {
      options.onFailure?.({
        args: currentArgs,
        code,
        signal,
        stderr: stderrOutput,
        ...(error ? { error: errorMessage(error) } : {}),
      });
    }
    resolveCompletion?.();
    resolveCompletion = undefined;
  };

  return {
    start(id) {
      if (child && !exited) return undefined;
      currentState = { status: "checking" };
      stopping = false;
      stdoutOutput = "";
      stderrOutput = "";
      exited = false;
      currentArgs = checkArgs(id);
      let nextChild: CheckChild;
      try {
        nextChild = spawn(command, [...prefix, ...currentArgs], { stdio: ["ignore", "pipe", "pipe"] });
      } catch (error) {
        exited = true;
        currentState = { status: "error", reason: errorMessage(error) };
        options.onFailure?.({ args: currentArgs, code: null, signal: null, stderr: "", error: errorMessage(error) });
        return Promise.resolve();
      }
      child = nextChild;
      completion = new Promise<void>((resolve) => { resolveCompletion = resolve; });
      nextChild.stdout?.on("data", (chunk) => {
        if (child === nextChild) stdoutOutput = `${stdoutOutput}${String(chunk)}`.slice(-MAX_OUTPUT);
      });
      nextChild.stderr?.on("data", (chunk) => {
        if (child === nextChild) stderrOutput = `${stderrOutput}${String(chunk)}`.slice(-MAX_OUTPUT);
      });
      nextChild.once("exit", (code, signal) => finish(nextChild, code, signal));
      nextChild.once("error", (error) => finish(nextChild, null, null, error));
      return completion;
    },
    state() {
      return currentState;
    },
    stop() {
      if (!child || exited) return Promise.resolve();
      if (!stopping) {
        stopping = true;
        try {
          kill(child, "SIGTERM");
        } catch (error) {
          currentState = { status: "error", reason: errorMessage(error) };
        }
      }
      return completion ?? Promise.resolve();
    },
  };
}
