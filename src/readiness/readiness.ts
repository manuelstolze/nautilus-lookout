import { ChartCommandError, listCharts, showChart } from "./charts.ts";
import { ERROR_EXIT_CODE, errorOutput, lookoutError } from "./errors.ts";
import type { LookoutError } from "./errors.ts";
import {
  READINESS_CHECK_NAMES,
  readReadiness,
  writeReadiness,
  type ReadinessReport,
  type ReadinessRepository,
  type ReadinessTotals,
} from "./readiness-file.ts";
import { locateCharts } from "./modules.ts";
import { stateDirectory as defaultStateDirectory } from "./state.ts";
import { checkModuleVersion, MODULE_VERSION_RANGES } from "./versions.ts";
import type { Environment, JsonRecord, ModuleLocation, Runner } from "./types.ts";
import { checkReadiness, contentsOf, type RepositoryContents, type RepositoryReadResult } from "./checks.ts";
import { readRepositories, readRepositoryWith, type InspectedRead, type Inspect, type ReaderDependencies } from "./readers.ts";

export const READINESS_OPTIONS = ["--json", "--help", "-h"] as const;

export type ReadinessDependencies = {
  runner: Runner;
  environment: Environment;
  homeDirectory: string;
  stateDirectory?: string;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  renderError?: (error: LookoutError, json: boolean) => number;
  now?: () => Date;
  readers?: ReaderDependencies;
};

function emptyTotals(): ReadinessTotals {
  return { ready: 0, partly_ready: 0, not_ready: 0, check_failed: 0, not_checked: 0 };
}

function totalKey(status: ReadinessReport["repositories"][number]["status"]): keyof ReadinessTotals {
  if (status === "partly ready") return "partly_ready";
  if (status === "not ready") return "not_ready";
  if (status === "check failed") return "check_failed";
  if (status === "not checked") return "not_checked";
  return "ready";
}

/** The hint for `check <id>` without a saved report. */
export const NO_REPORT_MESSAGE = "No readiness report yet; run `lookout check` first.";

function usage(): string {
  return [
    "Usage: lookout check [<id>] [--json]",
    "",
    "Checks the agent readiness of repositories in Charts and saves the report.",
    "With <id>, checks only that repository and replaces its row in the saved report.",
    "Use --json to print the report, or the row, as JSON.",
  ].join("\n");
}

/** The totals of a report's rows. */
export function totalsOf(repositories: readonly ReadinessRepository[]): ReadinessTotals {
  const totals = emptyTotals();
  for (const repository of repositories) totals[totalKey(repository.status)] += 1;
  return totals;
}

const HEADERS = ["Repository ID", "Status", "Passed", ...READINESS_CHECK_NAMES];

function textRow(repository: ReadinessRepository, noColor: boolean): string {
  const mark = (passed: boolean): string => noColor ? (passed ? "yes" : "no") : (passed ? "✓" : "✗");
  return [
    repository.id,
    repository.status,
    `${repository.passed}/${repository.total}`,
    ...repository.checks.map((check) => mark(check.passed)),
  ].join(" | ");
}

/** The heading and text row of one repository, as `check <id>` prints it. */
export function rowTable(repository: ReadinessRepository, noColor: boolean): string {
  return `${HEADERS.join(" | ")}\n${textRow(repository, noColor)}\n`;
}

/** The text rows and totals of a report; `noColor` writes `yes` and `no` instead of marks. */
export function table(report: ReadinessReport, noColor: boolean): string {
  const rows = report.repositories.map((repository) => textRow(repository, noColor));
  const totals = [
    `ready ${report.totals.ready}`,
    `partly ready ${report.totals.partly_ready}`,
    `not ready ${report.totals.not_ready}`,
    `check failed ${report.totals.check_failed}`,
    `not checked ${report.totals.not_checked}`,
  ].join(", ");
  return `${[HEADERS.join(" | "), ...rows, `Totals: ${totals}`].join("\n")}\n`;
}

export type Fail = (code: string, message: string, details?: Record<string, unknown>) => number;

/**
 * `lookout check [<id>] [--json]`: checks every repository in Charts and saves the report,
 * or with `<id>` checks that one repository and replaces only its row in the saved report.
 */
export async function runReadiness(args: string[], dependencies: ReadinessDependencies): Promise<number> {
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const json = args.includes("--json");
  const fail: Fail = (code, message, details = {}) => {
    const error = lookoutError(code, message, details);
    if (dependencies.renderError) return dependencies.renderError(error, json);
    if (json) stdout(`${JSON.stringify(errorOutput(error))}\n`);
    else stderr(`${message}\n`);
    return ERROR_EXIT_CODE;
  };
  if (args.includes("--help") || args.includes("-h")) {
    stdout(`${usage()}\n`);
    return 0;
  }
  const unknown = args.find((argument) =>
    argument.startsWith("-") && !READINESS_OPTIONS.includes(argument as typeof READINESS_OPTIONS[number]));
  if (unknown) return fail("usage", `unknown option: ${unknown}`);
  if (args.filter((argument) => argument === "--json").length > 1) return fail("usage", "--json can only be used once");
  const ids = args.filter((argument) => !argument.startsWith("-"));
  if (ids.length > 1) return fail("usage", "usage: lookout check [<id>] [--json]");

  const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
  const id = ids[0];
  const saved = id === undefined ? undefined : readReadiness(directory);
  if (id !== undefined && saved === undefined) return fail("no-report", NO_REPORT_MESSAGE);

  const charts = await supportedCharts(dependencies, fail);
  if (typeof charts === "number") return charts;
  try {
    if (id !== undefined && saved !== undefined) {
      const lookup = showChart(dependencies.runner, charts, id);
      if (!lookup.listed || (lookup.entry.type !== undefined && lookup.entry.type !== "repository")) {
        return fail("unknown-repository", `Charts does not list a repository with the ID ${id}`, { id });
      }
      const { row } = await checkRepository({ ...lookup.entry, id }, dependencies);
      writeReadiness(directory, replaceRow(saved, row));
      stdout(json ? `${JSON.stringify(row)}\n` : rowTable(row, dependencies.environment.NO_COLOR !== undefined));
      return 0;
    }
    const { checkedAt, repositories } = await checkEntries(listCharts(dependencies.runner, charts), dependencies);
    const report: ReadinessReport = { checked_at: checkedAt, totals: totalsOf(repositories), repositories };
    writeReadiness(directory, report);
    stdout(json ? `${JSON.stringify(report)}\n` : table(report, dependencies.environment.NO_COLOR !== undefined));
    return 0;
  } catch (error) {
    if (error instanceof ChartCommandError) return fail(error.failure.code, error.message, error.failure.details);
    return fail("external", error instanceof Error ? error.message : String(error));
  }
}

/** Charts, once it is found and its version is supported; otherwise the exit code of the failure. */
export async function supportedCharts(dependencies: ReadinessDependencies, fail: Fail): Promise<ModuleLocation | number> {
  const charts = locateCharts(dependencies.environment, dependencies.homeDirectory);
  const path = charts.args[0] ?? charts.command;
  if (!charts.available) return fail("external", `Charts is not available at ${path}`, { module: "charts", path });
  const version = await checkModuleVersion(charts, "charts", (command, commandArgs) =>
    dependencies.runner.run(command, commandArgs));
  if (!version.supported) {
    return fail("module-version-unsupported", `Charts version ${version.version ?? "unknown"} is not supported. ${version.reason ?? ""}`.trim(), {
      module: "charts",
      version: version.version ?? "unknown",
      supported_range: MODULE_VERSION_RANGES.charts,
    });
  }
  return charts;
}

/**
 * Reads and checks one Charts entry, the path of `check <id>` and `suggest`. When the repository was read,
 * `inspect` sees the same default branch, so one read gives both the row and what `inspect` returns.
 */
export async function checkRepository<T = never>(
  entry: JsonRecord,
  dependencies: ReadinessDependencies,
  inspect?: Inspect<T>,
): Promise<{ row: ReadinessRepository; inspected?: T }> {
  const outcome = await readRepositoryWith(entry, dependencies.readers ?? {}, async (view) => ({
    contents: await contentsOf(view),
    inspected: inspect ? await inspect(view) : undefined,
  }));
  const checkedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const row = { id: entry.id as string, ...checkReadiness(readResult(outcome)), checked_at: checkedAt };
  const inspected = outcome.inspected?.inspected;
  return inspected === undefined ? { row } : { row, inspected };
}

function readResult(outcome: InspectedRead<{ contents: RepositoryContents }>): RepositoryReadResult {
  if (outcome.read.kind !== "read") return outcome.read;
  return { kind: "read", contents: outcome.inspected?.contents ?? { files: new Map(), adrFiles: [] } };
}

/** Reads and checks the given Charts entries; every row carries the time the reads ended. */
async function checkEntries(
  entries: JsonRecord[],
  dependencies: ReadinessDependencies,
): Promise<{ checkedAt: string; repositories: ReadinessRepository[] }> {
  const reads = await readRepositories(entries, dependencies.readers ?? {}, async (view) => ({ contents: await contentsOf(view) }));
  const checkedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const repositories = entries.map((entry, index) => {
    const read = reads[index];
    if (!read) throw new Error(`No repository read result for ${String(entry.id)}`);
    return { id: entry.id as string, ...checkReadiness(readResult(read)), checked_at: checkedAt };
  });
  return { checkedAt, repositories };
}

/**
 * The saved report with `row` in place of the row of the same ID, or added at the end when the
 * report has none. The report's `checked_at` stays the time of the last full check.
 */
export function replaceRow(report: ReadinessReport, row: ReadinessRepository): ReadinessReport {
  const found = report.repositories.some((repository) => repository.id === row.id);
  const repositories = found
    ? report.repositories.map((repository) => repository.id === row.id ? row : repository)
    : [...report.repositories, row];
  return { checked_at: report.checked_at, totals: totalsOf(repositories), repositories };
}
