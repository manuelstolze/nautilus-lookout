import { ERROR_EXIT_CODE, errorOutput, lookoutError } from "../readiness/errors.ts";
import type { ErrorCode } from "../readiness/errors.ts";
import type { ReaderDependencies } from "../readiness/readers.ts";
import { runReadiness } from "../readiness/readiness.ts";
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
];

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
  const error = lookoutError("usage", `usage: lookout <${COMMANDS.map(({ name }) => name).join("|")}> [--json]`);
  if (json) stdout(`${JSON.stringify(errorOutput(error))}\n`);
  else stderr(`${error.message}\n`);
  return ERROR_EXIT_CODE;
}
