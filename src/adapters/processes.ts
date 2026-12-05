// The boundary file for the processes `lookout view` starts: the check and
// fix children, and the `bridge --version` call when the view starts. Other
// source files reach these processes only through the ports below, which
// their callers inject (testing-boundaries skill).

import { execFile, spawn } from "node:child_process";
import type { CommandResult } from "../readiness/types.ts";

/** One output stream of a started process; null when it is not piped. */
export type ProcessOutput = { on(event: "data", listener: (chunk: Buffer | string) => void): unknown } | null;

/** A started process: its piped output, its exit or start error, and SIGTERM. */
export type ProcessHandle = {
  stdout: ProcessOutput;
  stderr: ProcessOutput;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  kill(signal: "SIGTERM"): boolean;
};

/** How a process is started: no input, with standard output and error piped. */
export type ProcessOptions = { stdio: ["ignore", "pipe", "pipe"] };

/** The port that starts a process without waiting for it. */
export type ProcessStarter = (command: string, args: string[], options: ProcessOptions) => ProcessHandle;

/** The port that runs a command to its end and gives its exit code and output. */
export type CommandRunner = (command: string, args: string[]) => Promise<CommandResult>;

const COMMAND_TIMEOUT_MS = 10_000;

/** Starts a process without a shell; a missing command reports an `error` event. */
export const startProcess: ProcessStarter = (command, args, options) => spawn(command, args, options) as ProcessHandle;

/** Runs a command without a shell, ending it after 10 seconds, for `bridge --version --json` when the view starts. */
export const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
