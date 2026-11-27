import { ERROR_EXIT_CODE, errorOutput, lookoutError } from "../readiness/errors.ts";
import type { ErrorCode } from "../readiness/errors.ts";
import type { ReaderDependencies } from "../readiness/readers.ts";
import { readReadiness } from "../readiness/readiness-file.ts";
import { runReadiness, table } from "../readiness/readiness.ts";
import { stateDirectory as defaultStateDirectory } from "../readiness/state.ts";
import type { Environment, Runner } from "../readiness/types.ts";

/** The module's name and version, which the composition root reads from `package.json`. */
export type ModuleInfo = { module: string; version: string };

type JsonSchema = Record<string, unknown>;

/** One command of the Lookout: what `describe --json` lists and what the dispatcher runs. */
export type CommandSpec = {
  name: string;
  usage: string;
  summary: string;
  options: JsonSchema;
  output: { type: "object"; fields: Record<string, string> };
  errors: ErrorCode[];
};

const JSON_OPTION: JsonSchema = { type: "boolean", description: "print JSON instead of text" };

function optionsSchema(properties: Record<string, JsonSchema> = {}): JsonSchema {
  return { type: "object", properties, required: [], additionalProperties: false };
}

const REPORT_FIELDS = {
  checked_at: "when the check ran, as an ISO 8601 time",
  totals: "the number of repositories per status: ready, partly_ready, not_ready, check_failed, not_checked",
  repositories: "per repository: id, status, passed, total, checks (name, kind, passed), and a reason when not read",
};

/** Every command, in help order. */
export const COMMANDS: CommandSpec[] = [
  {
    name: "check",
    usage: "[--json]",
    summary: "Checks the agent readiness of every repository in Charts and saves the report.",
    options: optionsSchema({ json: JSON_OPTION }),
    output: { type: "object", fields: REPORT_FIELDS },
    errors: ["usage", "external", "module-version-unsupported"],
  },
  {
    name: "show",
    usage: "[--json]",
    summary: "Prints the saved report without checking; with no saved report, a hint or {\"report\": null}.",
    options: optionsSchema({ json: JSON_OPTION }),
    output: { type: "object", fields: { ...REPORT_FIELDS, report: "null when no report has been saved" } },
    errors: ["usage"],
  },
];

export const NO_REPORT_HINT = "No readiness report yet; run `lookout check`.";

/** Prints the saved report as `check` prints it, or the empty-report form. Always exits 0. */
function runShow(
  args: string[],
  dependencies: CliDependencies,
  stdout: (text: string) => void,
  fail: (code: ErrorCode, message: string) => number,
): number {
  if (args.includes("--help") || args.includes("-h")) {
    stdout("Usage: lookout show [--json]\n\nPrints the saved readiness report without checking.\nUse --json to print the report as JSON.\n");
    return 0;
  }
  const unknown = args.find((argument) => argument !== "--json");
  if (unknown) return fail("usage", `unknown option: ${unknown}`);
  if (args.length > 1) return fail("usage", "--json can only be used once");
  const json = args.includes("--json");
  const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
  const report = readReadiness(directory);
  if (report === undefined) stdout(json ? `${JSON.stringify({ report: null })}\n` : `${NO_REPORT_HINT}\n`);
  else stdout(json ? `${JSON.stringify(report)}\n` : table(report, dependencies.environment.NO_COLOR !== undefined));
  return 0;
}

export function helpText(): string {
  const lines = COMMANDS.map(({ name, usage }) => `  ${usage === "" ? name : `${name} ${usage}`}`);
  return ["Usage: lookout <command> [--json]", "       lookout --version [--json]", "Commands:", ...lines].join("\n");
}

export type CliDependencies = {
  info: ModuleInfo;
  runner: Runner;
  environment: Environment;
  homeDirectory: string;
  stateDirectory?: string;
  readers?: ReaderDependencies;
  now?: () => Date;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
};

/** Runs one `lookout` invocation and returns its exit code. `--json` may stand anywhere. */
export async function runCli(argv: string[], dependencies: CliDependencies): Promise<number> {
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const json = argv.includes("--json");
  const commandIndex = argv.findIndex((argument) => argument !== "--json");
  const command = commandIndex < 0 ? undefined : argv[commandIndex];
  const rest = argv.filter((_, index) => index !== commandIndex);
  const fail = (code: ErrorCode, message: string): number => {
    const error = lookoutError(code, message);
    if (json) stdout(`${JSON.stringify(errorOutput(error))}\n`);
    else stderr(`${error.message}\n`);
    return ERROR_EXIT_CODE;
  };

  if (command === undefined || command === "--help" || command === "-h") {
    stdout(`${helpText()}\n`);
    return 0;
  }
  if (command === "check") {
    return runReadiness(rest, {
      runner: dependencies.runner,
      environment: dependencies.environment,
      homeDirectory: dependencies.homeDirectory,
      stateDirectory: dependencies.stateDirectory,
      readers: dependencies.readers,
      now: dependencies.now,
      stdout,
      stderr,
    });
  }
  if (command === "show") return runShow(rest, dependencies, stdout, fail);
  return fail("usage", `usage: lookout <${COMMANDS.map(({ name }) => name).join("|")}> [--json]`);
}
