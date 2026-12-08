import { dirname } from "node:path";
import { ChartCommandError, listCharts, showChart } from "./charts.ts";
import { errorExitCode, errorOutput, lookoutError, reportedCode } from "./errors.ts";
import type { ErrorCode, ForwardedError, LookoutError } from "./errors.ts";
import {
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
import { noopLog, type Log } from "../log/writer.ts";
import { evaluate, unreadChecks, type Evaluation } from "./checks.ts";
import { CHECK_NAMES, GUIDANCE_LIMITS, profileFor, type Profile } from "./profiles.ts";
import {
  readRepositories,
  readRepositoryWith,
  type InspectedRead,
  type Inspect,
  type ReaderDependencies,
} from "./readers.ts";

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
  log?: Log;
};

function emptyTotals(): ReadinessTotals {
  return { fully_ready: 0, ready: 0, not_ready: 0, check_failed: 0, not_checked: 0 };
}

function totalKey(status: ReadinessRepository["status"]): keyof ReadinessTotals {
  return status.replace(" ", "_") as keyof ReadinessTotals;
}

/** The hint for `check <id>` without a saved report. */
export const NO_REPORT_MESSAGE = "No readiness report yet; run `lookout check` first.";

/** The help text of `lookout check`. */
export function checkUsage(): string {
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

const HEADERS = ["Repository ID", "Status", "Profile", "Passed", "Guidance tokens", ...CHECK_NAMES];

/** The guidance tokens next to the profile's budget, such as `2400/3000`, or `–` when the repository was not read. */
export function tokensText(repository: Pick<ReadinessRepository, "guidance_tokens" | "profile">): string {
  return repository.guidance_tokens === null
    ? "–"
    : `${repository.guidance_tokens}/${GUIDANCE_LIMITS[repository.profile].budget}`;
}

function textRow(repository: ReadinessRepository, noColor: boolean): string {
  const mark = (passed: boolean): string => (noColor ? (passed ? "yes" : "no") : passed ? "✓" : "✗");
  const results = new Map(repository.checks.map((check) => [check.name, check.passed]));
  return [
    repository.id,
    repository.status,
    repository.profile,
    `${repository.passed}/${repository.total}`,
    tokensText(repository),
    ...CHECK_NAMES.map((name) => {
      const passed = results.get(name);
      return passed === undefined ? "–" : mark(passed);
    }),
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
    `fully ready ${report.totals.fully_ready}`,
    `ready ${report.totals.ready}`,
    `not ready ${report.totals.not_ready}`,
    `check failed ${report.totals.check_failed}`,
    `not checked ${report.totals.not_checked}`,
  ].join(", ");
  return `${[HEADERS.join(" | "), ...rows, `Totals: ${totals}`].join("\n")}\n`;
}

/** Logs one repository read: a `check failed` read as a warning with its full reason, any other status as information. */
export function logRepository(log: Log, row: ReadinessRepository, durationMs: number | undefined): void {
  const duration = durationMs ?? 0;
  if (row.status === "check failed") {
    log.write("lookout.repository.check_failed", `${row.id} could not be read`, {
      "repository.id": row.id,
      profile: row.profile,
      reason: row.reason ?? "",
      duration_ms: duration,
    });
    return;
  }
  log.write("lookout.repository.checked", `${row.id} is ${row.status}`, {
    "repository.id": row.id,
    status: row.status,
    profile: row.profile,
    passed: row.passed,
    total: row.total,
    duration_ms: duration,
    ...(row.reason === undefined ? {} : { reason: row.reason }),
  });
}

/** The milliseconds since `started`, a `performance.now()` reading. */
export function elapsedMs(started: number): number {
  return Math.round(performance.now() - started);
}

/** What `lookout check` was asked for, as the shared parser read it: one repository or all, and JSON or text. */
export type ReadinessInput = { id?: string; json: boolean };

export type Fail = (code: ErrorCode, message: string, details?: Record<string, unknown>) => number;

/**
 * `lookout check [<id>] [--json]`: checks every repository in Charts and saves the report,
 * or with `<id>` checks that one repository and replaces only its row in the saved report.
 */
export async function runReadiness(input: ReadinessInput, dependencies: ReadinessDependencies): Promise<number> {
  const started = performance.now();
  const log = dependencies.log ?? noopLog;
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const { id, json } = input;
  // Reports an error; the log keeps a forwarded code as the module gave it.
  const report = (error: LookoutError, logCode: string): number => {
    const { message } = error;
    if (logCode !== "usage") {
      log.write("lookout.check.failed", message, {
        "error.code": logCode,
        duration_ms: elapsedMs(started),
        ...(id === undefined ? {} : { "repository.id": id }),
      });
    }
    if (dependencies.renderError) return dependencies.renderError(error, json);
    if (json) stdout(`${JSON.stringify(errorOutput(error))}\n`);
    else stderr(`${message}\n`);
    return errorExitCode(error.code);
  };
  const fail: Fail = (code, message, details = {}) => report(lookoutError(code, message, details), code);
  const forward = (failure: ForwardedError, message: string): number =>
    report(lookoutError(reportedCode(failure.code), message, failure.details), failure.code);

  const directory =
    dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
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
      log.write("lookout.check.completed", `Re-checked ${id}`, {
        "repository.id": id,
        "repository.count": 1,
        duration_ms: elapsedMs(started),
      });
      stdout(json ? `${JSON.stringify(row)}\n` : rowTable(row, dependencies.environment.NO_COLOR !== undefined));
      return 0;
    }
    const { checkedAt, repositories } = await checkEntries(listCharts(dependencies.runner, charts), dependencies);
    const report: ReadinessReport = { checked_at: checkedAt, totals: totalsOf(repositories), repositories };
    writeReadiness(directory, report);
    log.write("lookout.check.completed", `Checked ${repositories.length} repositories`, {
      "repository.count": repositories.length,
      duration_ms: elapsedMs(started),
      ...Object.fromEntries(Object.entries(report.totals).map(([key, count]) => [`totals.${key}`, count])),
    });
    stdout(json ? `${JSON.stringify(report)}\n` : table(report, dependencies.environment.NO_COLOR !== undefined));
    return 0;
  } catch (error) {
    if (error instanceof ChartCommandError) return forward(error.failure, error.message);
    return fail("external", error instanceof Error ? error.message : String(error));
  }
}

/** Charts, once it is found and its version is supported; otherwise the exit code of the failure. */
export async function supportedCharts(
  dependencies: ReadinessDependencies,
  fail: Fail,
): Promise<ModuleLocation | number> {
  const charts = locateCharts(dependencies.environment, dependencies.homeDirectory);
  const path = charts.args[0] ?? charts.command;
  if (!charts.available) return fail("external", `Charts is not available at ${path}`, { module: "charts", path });
  const version = await checkModuleVersion(charts, "charts", (command, commandArgs) =>
    dependencies.runner.run(command, commandArgs),
  );
  if (!version.supported) {
    return fail(
      "module-version-unsupported",
      `Charts version ${version.version ?? "unknown"} is not supported. ${version.reason}. ${updateHint(charts)}`,
      {
        module: "charts",
        version: version.version ?? "unknown",
        supported_range: MODULE_VERSION_RANGES.charts,
      },
    );
  }
  return charts;
}

// An overridden Charts is a checkout, run as `<checkout>/bin/charts.js`;
// otherwise it is the command that Homebrew installs.
function updateHint(charts: ModuleLocation): string {
  const [script] = charts.args;
  const command =
    charts.overridden && script ? `git pull && npm ci in ${dirname(dirname(script))}` : "brew upgrade nautilus-charts";
  return `Update it with ${command}.`;
}

/** A repository row from its read and, when it was read, the checks' evaluation. */
function rowOf(
  entry: JsonRecord,
  profile: Profile,
  outcome: InspectedRead<{ evaluation: Evaluation }>,
  checkedAt: string,
): ReadinessRepository {
  const id = entry.id as string;
  const evaluation = outcome.inspected?.evaluation;
  if (outcome.read.kind !== "read" || evaluation === undefined) {
    const checks = unreadChecks(profile);
    const reason = outcome.read.kind === "read" ? "Could not read repository" : outcome.read.reason;
    const status = outcome.read.kind === "read" ? "check failed" : outcome.read.kind;
    return {
      id,
      status,
      profile,
      passed: 0,
      total: checks.length,
      checks,
      guidance_tokens: null,
      reason,
      checked_at: checkedAt,
    };
  }
  return {
    id,
    status: evaluation.status,
    profile,
    passed: evaluation.passed,
    total: evaluation.total,
    checks: evaluation.checks.map(({ name, kind, passed }) => ({ name, kind, passed })),
    guidance_tokens: evaluation.guidance.total,
    checked_at: checkedAt,
  };
}

/** The checks of one repository in its profile, run while its default branch can be read. */
function evaluateIn(profile: Profile): Inspect<{ evaluation: Evaluation }> {
  return async (view) => ({ evaluation: await evaluate(view, profile) });
}

/**
 * Reads and checks one Charts entry, the path of `check <id>` and `suggest`. When the repository was read,
 * `inspect` sees the same default branch, so one read gives the row, the evaluation, and what `inspect` returns.
 */
export async function checkRepository<T = never>(
  entry: JsonRecord,
  dependencies: ReadinessDependencies,
  inspect?: Inspect<T>,
): Promise<{ row: ReadinessRepository; evaluation?: Evaluation; inspected?: T }> {
  const profile = profileFor(entry.tags);
  const check = evaluateIn(profile);
  const outcome = await readRepositoryWith(entry, dependencies.readers ?? {}, async (view) => ({
    ...(await check(view)),
    inspected: inspect ? await inspect(view) : undefined,
  }));
  const checkedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const row = rowOf(entry, profile, outcome, checkedAt);
  logRepository(dependencies.log ?? noopLog, row, outcome.durationMs);
  const evaluation = outcome.read.kind === "read" ? outcome.inspected?.evaluation : undefined;
  const inspected = outcome.inspected?.inspected;
  return {
    row,
    ...(evaluation === undefined ? {} : { evaluation }),
    ...(inspected === undefined ? {} : { inspected }),
  };
}

/** Reads and checks the given Charts entries; every row carries the time the reads ended. */
async function checkEntries(
  entries: JsonRecord[],
  dependencies: ReadinessDependencies,
): Promise<{ checkedAt: string; repositories: ReadinessRepository[] }> {
  const profiles = entries.map((entry) => profileFor(entry.tags));
  const reads = await readRepositories(entries, dependencies.readers ?? {}, (_entry, index) =>
    evaluateIn(profiles[index] ?? "code"),
  );
  const checkedAt = (dependencies.now ?? (() => new Date()))().toISOString();
  const repositories = entries.map((entry, index) => {
    const read = reads[index];
    if (!read) throw new Error(`No repository read result for ${String(entry.id)}`);
    const row = rowOf(entry, profiles[index] ?? "code", read, checkedAt);
    logRepository(dependencies.log ?? noopLog, row, read.durationMs);
    return row;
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
    ? report.repositories.map((repository) => (repository.id === row.id ? row : repository))
    : [...report.repositories, row];
  return { checked_at: report.checked_at, totals: totalsOf(repositories), repositories };
}
