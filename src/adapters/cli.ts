import { ERROR_CODES, ERROR_EXIT_CODE, errorOutput, lookoutError } from "../readiness/errors.ts";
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
  {
    name: "describe",
    usage: "[--json]",
    summary: "Describes the module, its error codes, and its commands; use --json.",
    options: optionsSchema({ json: JSON_OPTION }),
    output: {
      type: "object",
      fields: {
        module: "the module name",
        version: "the module version",
        errors: "every error code with its exit code and meaning",
        commands: "every command with its usage, summary, options, output fields, and error codes",
      },
    },
    errors: ["usage"],
  },
  {
    name: "--version",
    usage: "[--json]",
    summary: "Prints the module name and version.",
    options: optionsSchema({ json: JSON_OPTION }),
    output: { type: "object", fields: { module: "the module name, lookout", version: "the module version" } },
    errors: ["usage"],
  },
];

export type Description = ModuleInfo & {
  errors: Array<{ code: ErrorCode; exit_code: number; meaning: string }>;
  commands: CommandSpec[];
};

/** What `describe --json` prints: the module, its error codes, and its commands from the command table. */
export function describeModule(info: ModuleInfo): Description {
  return {
    module: info.module,
    version: info.version,
    errors: (Object.keys(ERROR_CODES) as ErrorCode[]).map((code) => ({
      code,
      exit_code: ERROR_EXIT_CODE,
      meaning: ERROR_CODES[code].meaning,
    })),
    commands: COMMANDS,
  };
}

function describeText(description: Description): string {
  const lines = [`${description.module} ${description.version}`, "Commands:"];
  for (const command of description.commands) lines.push(`  ${usageLine(command)}`, `      ${command.summary}`);
  lines.push("Error codes:");
  for (const error of description.errors) lines.push(`  ${error.code} (exit ${error.exit_code}): ${error.meaning}`);
  return `${lines.join("\n")}\n`;
}

function usageLine({ name, usage }: { name: string; usage: string }): string {
  return usage === "" ? name : `${name} ${usage}`;
}

function printJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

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

/** Starts the readiness view; Ink loads only once the view starts. */
async function runViewCommand(
  args: string[],
  dependencies: CliDependencies,
  stdout: (text: string) => void,
  fail: (code: ErrorCode, message: string) => number,
): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    stdout("Usage: lookout view [--json]\n\nShows the saved readiness report in the terminal.\nUse --json to print errors as JSON.\n");
    return 0;
  }
  const unknown = args.find((argument) => argument !== "--json");
  if (unknown) return fail("usage", `unknown option: ${unknown}`);
  if (args.length > 1) return fail("usage", "--json can only be used once");
  const { runView } = await import("../view/app.ts");
  return runView({
    stateDirectory: dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory),
    environment: dependencies.environment,
    fail,
  });
}

export function helpText(): string {
  return ["Usage: lookout <command> [--json]", "Commands:", ...COMMANDS.map((command) => `  ${usageLine(command)}`)].join("\n");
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
  if (command === "view") return runViewCommand(rest, dependencies, stdout, fail);
  if (command === "describe" || command === "--version") {
    if (rest.some((argument) => argument !== "--json")) return fail("usage", `usage: lookout ${command} [--json]`);
    if (command === "--version") {
      const { module, version } = dependencies.info;
      stdout(json ? printJson({ module, version }) : `${module} ${version}\n`);
    } else {
      const description = describeModule(dependencies.info);
      stdout(json ? printJson(description) : describeText(description));
    }
    return 0;
  }
  return fail("usage", `usage: lookout <${COMMANDS.map(({ name }) => name).join("|")}> [--json]`);
}
