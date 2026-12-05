#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runCli, type ModuleInfo } from "../src/adapters/cli.ts";
import type { Runner } from "../src/readiness/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The module's name and version from `package.json`, the one place that holds the version. */
export function moduleInfo(): ModuleInfo {
  const { version } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as { version: string };
  return { module: "lookout", version };
}

/** Runs a command to completion and returns its exit code and output. */
export const processRunner: Runner = {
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
      stderr: result.error ? `${result.stderr ?? ""}${result.error.message}` : (result.stderr ?? ""),
    };
  },
};

export function main(argv = process.argv.slice(2)): Promise<number> {
  return runCli(argv, {
    info: moduleInfo(),
    runner: processRunner,
    environment: process.env,
    homeDirectory: homedir(),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().then((code) => {
    process.exitCode = code;
  });
}
