import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { errorCode, isMissingFile } from "../adapters/files.ts";
import { forwardedError, type ForwardedError } from "./errors.ts";
import { record } from "./json.ts";
import type { CommandResult, Environment, JsonRecord, ModuleLocation } from "./types.ts";

function expandPath(value: string, homeDirectory: string): string {
  if (value === "~") return homeDirectory;
  if (value.startsWith("~/")) return resolve(homeDirectory, value.slice(2));
  return resolve(value);
}

// A PATH entry with no such file, a file in place of a folder, or a file
// without execute permission is no command here; other errors are thrown.
const NOT_A_COMMAND = new Set(["ENOENT", "ENOTDIR", "EACCES"]);

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch (error) {
    if (isMissingFile(error) || NOT_A_COMMAND.has(errorCode(error) ?? "")) return false;
    throw error;
  }
}

function findOnPath(name: string, pathValue: string | undefined): boolean {
  if (!pathValue) return false;
  return pathValue.split(delimiter).some((folder) => folder !== "" && isExecutableFile(join(folder, name)));
}

// Where a module's command is: a checkout named by `NAUTILUS_<NAME>`, run
// as `bin/<name>.js` with Node, or `<name>` on `PATH`. The override wins.
function locateModule(name: string, environment: Environment, homeDirectory: string): ModuleLocation {
  const override = environment[`NAUTILUS_${name.toUpperCase()}`]?.trim();
  if (override) {
    const script = join(expandPath(override, homeDirectory), "bin", `${name}.js`);
    let available = false;
    try {
      available = statSync(script).isFile();
    } catch (error) {
      // A set override with no command is unavailable.
      if (!isMissingFile(error) && errorCode(error) !== "ENOTDIR") throw error;
    }
    return { command: process.execPath, args: [script], available, overridden: true };
  }

  return {
    command: name,
    args: [],
    available: findOnPath(name, environment.PATH),
    overridden: false,
  };
}

/** Where the `charts` command is: a checkout named by `NAUTILUS_CHARTS`, or `charts` on `PATH`. */
export function locateCharts(
  environment: Environment = process.env,
  homeDirectory = homedir(),
): ModuleLocation {
  return locateModule("charts", environment, homeDirectory);
}

/** Where the `bridge` command is, for the view's fix key: a checkout named by `NAUTILUS_BRIDGE`, or `bridge` on `PATH`. */
export function locateBridge(
  environment: Environment = process.env,
  homeDirectory = homedir(),
): ModuleLocation {
  return locateModule("bridge", environment, homeDirectory);
}

export type ModuleRunner<Result extends CommandResult | Promise<CommandResult>> = (
  command: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
) => Result;

export type ModuleTransport<Result extends CommandResult | Promise<CommandResult>> = (
  module: ModuleLocation,
  args: string[],
  env?: NodeJS.ProcessEnv,
) => Result;

export function moduleTransport<Result extends CommandResult | Promise<CommandResult>>(
  run: ModuleRunner<Result>,
): ModuleTransport<Result> {
  return (module, args, env) => run(module.command, [...module.args, ...args, "--json"], env);
}

/** A failed module command, with the module's own error code. */
export type ModuleFailure = ForwardedError;

function failureOf(code: string, message: string, details: JsonRecord = {}): ModuleFailure {
  return forwardedError(code, message, details);
}

export function moduleFailure(result: CommandResult, label: string): ModuleFailure {
  let value: unknown;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    // Use command output when it is not JSON.
  }

  const failureValue = record(value)?.error ?? value;
  const failure = record(failureValue);
  const code = typeof failure?.code === "string" ? failure.code : "external";
  const details = record(failure?.details) ?? {};
  if (typeof failureValue === "string" && failureValue.trim()) {
    return failureOf("external", failureValue.trim());
  }
  if (typeof failure?.message === "string" && failure.message.trim()) {
    return failureOf(code, failure.message.trim(), details);
  }

  const detail = (result.stderr || result.stdout).trim();
  const message = detail ? `${label} failed: ${detail}` : `${label} failed with exit code ${result.code}`;
  return failureOf(code, message, details);
}
