import { LOG_EVENTS, type LogEvent } from "../log/events.ts";
import { isDate, readLogFile, readableRecord } from "../log/reader.ts";
import { createLog, utcDate, type Log, type LogCommand } from "../log/writer.ts";
import { ERROR_CODES, errorExitCode, errorOutput, lookoutError } from "../readiness/errors.ts";
import type { ErrorCategory, ErrorCode } from "../readiness/errors.ts";
import type { ReaderDependencies } from "../readiness/readers.ts";
import { readReadiness } from "../readiness/readiness-file.ts";
import { runReadiness, table } from "../readiness/readiness.ts";
import type { ReadinessDependencies } from "../readiness/readiness.ts";
import { stateDirectory as defaultStateDirectory } from "../readiness/state.ts";
import { runSuggest } from "../readiness/suggest.ts";
import type { Environment, Runner } from "../readiness/types.ts";
import type { PositionalsSchema } from "./parser.ts";

/** The module's name and version, which the composition root reads from `package.json`. */
export type ModuleInfo = { module: string; version: string };

type JsonSchema = Record<string, unknown>;

/** One command of the Lookout: what `describe --json` lists and what the dispatcher runs. */
export type CommandSpec = {
  name: string;
  usage: string;
  summary: string;
  options: JsonSchema;
  /** The positional arguments, such as `check`'s `<id>`, with their meaning. */
  arguments?: Record<string, string>;
  /**
   * The positional arguments' schema, which the parser reads; `describe --json` leaves it out
   * and lists `arguments` instead. Without it a command takes no positional argument.
   */
  positionals?: PositionalsSchema;
  output: { type: "object"; fields: Record<string, string> };
  errors: ErrorCode[];
  /** The events a command writes to the Lookout log, with their severity and attributes. */
  events?: LogEvent[];
};

const JSON_OPTION: JsonSchema = { type: "boolean", description: "print JSON instead of text" };

function optionsSchema(properties: Record<string, JsonSchema> = {}): JsonSchema {
  return { type: "object", properties, required: [], additionalProperties: false };
}

const REPORT_FIELDS = {
  checked_at: "when the last full check ran, as an ISO 8601 time",
  totals: "the number of repositories per status: fully_ready, ready, not_ready, check_failed, not_checked",
  repositories: "per repository: id, status, profile, passed, total, checks (name, kind, passed), guidance_tokens, a reason when not read, and checked_at",
  "repositories[].status": "fully ready, ready, not ready, check failed, or not checked: not ready when a required check fails, ready when only recommended checks fail, fully ready when every check passes",
  "repositories[].profile": "code, infra, or config, from the repository's Charts tags; it decides which checks apply and their kinds",
  "repositories[].total": "the number of checks that apply in the profile; checks lists only those",
  "repositories[].guidance_tokens": "the estimated startup guidance tokens, characters ÷ 4; null when the repository was not read",
  "repositories[].checked_at": "when the row was checked, as an ISO 8601 time; a full check gives every row the report's checked_at",
};

/** Every command, in help order. */
export const COMMANDS: CommandSpec[] = [
  {
    name: "check",
    usage: "[<id>] [--json]",
    summary: "Checks the agent readiness of every repository in Charts and saves the report; with <id>, re-checks that repository and replaces only its row.",
    options: optionsSchema({ json: JSON_OPTION }),
    arguments: {
      id: "optional; a repository ID from Charts: checks only that repository, replaces its row and the row's checked_at in the saved report, and prints the row",
    },
    positionals: { prefixItems: [{ title: "id" }], minItems: 0, maxItems: 1 },
    output: {
      type: "object",
      fields: { ...REPORT_FIELDS, row: "with <id>, only the row object, with the same fields as a repositories entry" },
    },
    errors: ["usage", "external", "module-version-unsupported", "unknown-repository", "no-report"],
  },
  {
    name: "suggest",
    usage: "<id> [--json]",
    summary: "Re-checks one repository, updates its row in the saved report, and prints every failed check with its fix hint and the repository's facts.",
    options: optionsSchema({ json: JSON_OPTION }),
    arguments: {
      id: "required; a repository ID from Charts: reads its default branch fresh, replaces its row and checked_at in the saved report when one is saved, and prints the suggestion",
    },
    positionals: { prefixItems: [{ title: "id" }], minItems: 1, maxItems: 1 },
    output: {
      type: "object",
      fields: {
        id: "the repository ID",
        status: "the readiness status: fully ready, ready, not ready, check failed, or not checked",
        profile: "the profile from the repository's Charts tags: code, infra, or config",
        passed: "how many of the applicable checks pass",
        total: "the number of checks that apply in the profile",
        guidance_tokens: "the estimated startup guidance tokens; null when the repository was not read",
        checked_at: "when the repository was read, as an ISO 8601 time",
        reason: "only when the repository could not be read: why; missing and facts are then left out",
        missing: "every failed check, required ones first: check, kind (required or recommended), path, hint, and details such as broken links or the commands found; empty when all pass",
        "facts.guidance": "files: the root guidance files that exist and are not empty; adr_files: the number of files in docs/adr/; docs: the Markdown files directly under docs/",
        "facts.scripts": "the script names from package.json, the target names from Makefile, and the recipe names from justfile, keyed by file; a missing source is left out",
        "facts.languages": "top: the top five languages by file count, as language and files, without node_modules/, vendor/, dist/, build/, .git/, or files without an extension; partial: true when the tree was cut at 100,000 paths",
        "facts.profile": "the profile: code, infra, or config",
        "facts.tokens": "the startup guidance tokens split into root, imports, nested, and skills, with total, budget, and ceiling",
        "facts.charts": "description, system, tags, and depends-on from charts show",
        report_updated: "true when the saved report's row was replaced; false when no report is saved, which also prints a note",
      },
    },
    errors: ["usage", "external", "module-version-unsupported", "unknown-repository"],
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
    name: "log",
    usage: "[--date <YYYY-MM-DD>] [--json]",
    summary: "Prints the Lookout log of today, or of a kept earlier UTC day: one line per record; with --json, the stored lines.",
    options: optionsSchema({
      date: { type: "string", description: "a UTC day, YYYY-MM-DD, of the last 14 days that has a log file; the default is today" },
      json: { type: "boolean", description: "print the stored JSON lines unchanged instead of readable lines" },
    }),
    output: {
      type: "object",
      fields: {
        text: "one line per record: Timestamp, the repository ID or lookout, the event name without lookout., and the Body",
        Timestamp: "with --json, per line: when the event happened, UTC, ISO 8601, to the second",
        SeverityText: "with --json, per line: INFO, WARN, or ERROR, fixed per event name",
        SeverityNumber: "with --json, per line: 9 for INFO, 13 for WARN, 17 for ERROR",
        Body: "with --json, per line: the sentence of the event",
        Attributes: "with --json, per line: event.name, lookout.command (check, suggest, or view), process.pid, repository.id for an event about one repository, and the event's own attributes",
      },
    },
    errors: ["usage"],
    events: LOG_EVENTS,
  },
  {
    name: "view",
    usage: "[--json]",
    summary: "Shows the saved report in the terminal; s checks every repository, c re-checks the selected one.",
    options: optionsSchema({ json: { type: "boolean", description: "print errors as JSON" } }),
    output: {
      type: "object",
      fields: { error: "the view prints nothing on standard output; with --json, an error as code, message, and details" },
    },
    errors: ["usage", "no-terminal"],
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
  errors: Array<{ code: ErrorCode; category: ErrorCategory; exit_code: number; meaning: string }>;
  commands: Array<Omit<CommandSpec, "positionals">>;
};

/** What `describe --json` prints: the module, its error codes, and its commands from the command table. */
export function describeModule(info: ModuleInfo): Description {
  return {
    module: info.module,
    version: info.version,
    errors: (Object.keys(ERROR_CODES) as ErrorCode[]).map((code) => ({
      code,
      category: ERROR_CODES[code].category,
      exit_code: errorExitCode(code),
      meaning: ERROR_CODES[code].meaning,
    })),
    commands: COMMANDS.map(({ positionals: _positionals, ...command }) => command),
  };
}

function describeText(description: Description): string {
  const lines = [`${description.module} ${description.version}`, "Commands:"];
  for (const command of description.commands) lines.push(`  ${usageLine(command)}`, `      ${command.summary}`);
  lines.push("Error codes:");
  for (const error of description.errors) lines.push(`  ${error.code} (${error.category}, exit ${error.exit_code}): ${error.meaning}`);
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

/** `lookout log [--date <YYYY-MM-DD>] [--json]`: prints one day of the Lookout log. It writes nothing. */
function runLog(
  args: string[],
  dependencies: CliDependencies,
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  fail: (code: ErrorCode, message: string) => number,
): number {
  if (args.includes("--help") || args.includes("-h")) {
    stdout("Usage: lookout log [--date <YYYY-MM-DD>] [--json]\n\nPrints the Lookout log of today, or of a kept earlier UTC day, one line per record.\nUse --json to print the stored lines unchanged.\n");
    return 0;
  }
  const usage = "usage: lookout log [--date <YYYY-MM-DD>] [--json]";
  let date: string | undefined;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] as string;
    if (argument === "--json") {
      if (json) return fail("usage", "--json can only be used once");
      json = true;
    } else if (argument === "--date") {
      const value = args[index + 1];
      if (date !== undefined) return fail("usage", "--date can only be used once");
      if (value === undefined || value.startsWith("-")) return fail("usage", "--date needs a day, YYYY-MM-DD");
      date = value;
      index += 1;
    } else {
      return fail("usage", argument.startsWith("-") ? `unknown option: ${argument}` : usage);
    }
  }
  if (date !== undefined && !isDate(date)) return fail("usage", `not a valid date: ${date}; use YYYY-MM-DD`);
  const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
  const day = date ?? utcDate((dependencies.now ?? (() => new Date()))());
  const lines = readLogFile(directory, day);
  if (lines === undefined) return date === undefined ? 0 : fail("usage", `the Lookout log has no file for ${date}`);
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    const readable = readableRecord(line);
    if (json) {
      if (readable === undefined) stderr(`<unreadable line ${index + 1}>\n`);
      else stdout(`${line}\n`);
    } else {
      stdout(`${readable ?? `<unreadable line ${index + 1}>`}\n`);
    }
  });
  return 0;
}

/** Starts the readiness view; Ink loads only once the view starts. */
async function runViewCommand(
  args: string[],
  dependencies: CliDependencies,
  stdout: (text: string) => void,
  fail: (code: ErrorCode, message: string) => number,
  log: () => Log,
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
    log: log(),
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
  /** The Lookout log of one command; by default a file in the state folder. */
  log?: (command: LogCommand) => Log;
};

// Passes on only the optional dependencies that are set, since
// exactOptionalPropertyTypes refuses a property set to undefined.
function optionalReadinessDependencies(
  dependencies: CliDependencies,
): Pick<ReadinessDependencies, "stateDirectory" | "readers" | "now"> {
  return {
    ...(dependencies.stateDirectory === undefined ? {} : { stateDirectory: dependencies.stateDirectory }),
    ...(dependencies.readers === undefined ? {} : { readers: dependencies.readers }),
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  };
}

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
    return errorExitCode(error.code);
  };

  if (command === undefined || command === "--help" || command === "-h") {
    stdout(`${helpText()}\n`);
    return 0;
  }
  const logFor = (logCommand: LogCommand): Log =>
    dependencies.log?.(logCommand) ?? createLog({
      stateDirectory: dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory),
      now: dependencies.now ?? (() => new Date()),
      pid: process.pid,
      command: logCommand,
    });
  if (command === "check") {
    return runReadiness(rest, {
      log: logFor("check"),
      runner: dependencies.runner,
      environment: dependencies.environment,
      homeDirectory: dependencies.homeDirectory,
      ...optionalReadinessDependencies(dependencies),
      stdout,
      stderr,
    });
  }
  if (command === "suggest") {
    return runSuggest(rest, {
      log: logFor("suggest"),
      runner: dependencies.runner,
      environment: dependencies.environment,
      homeDirectory: dependencies.homeDirectory,
      ...optionalReadinessDependencies(dependencies),
      stdout,
      stderr,
    });
  }
  if (command === "show") return runShow(rest, dependencies, stdout, fail);
  if (command === "log") return runLog(rest, dependencies, stdout, stderr, fail);
  if (command === "view") return runViewCommand(rest, dependencies, stdout, fail, () => logFor("view"));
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
