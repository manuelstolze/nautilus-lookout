import { ChartCommandError, listCharts } from "./charts.ts";
import { ERROR_EXIT_CODE, errorOutput, lookoutError } from "./errors.ts";
import type { LookoutError } from "./errors.ts";
import { READINESS_CHECK_NAMES, writeReadiness, type ReadinessReport, type ReadinessTotals } from "./readiness-file.ts";
import { locateCharts } from "./modules.ts";
import { stateDirectory as defaultStateDirectory } from "./state.ts";
import { checkModuleVersion, MODULE_VERSION_RANGES } from "./versions.ts";
import type { Environment, Runner } from "./types.ts";
import { checkReadiness } from "./checks.ts";
import { readRepositories, type ReaderDependencies } from "./readers.ts";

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

function usage(): string {
  return [
    "Usage: lookout check [--json]",
    "",
    "Checks the agent readiness of repositories in Charts.",
    "Use --json to print the report as JSON.",
  ].join("\n");
}

/** The text rows and totals of a report; `noColor` writes `yes` and `no` instead of marks. */
export function table(report: ReadinessReport, noColor: boolean): string {
  const headers = ["Repository ID", "Status", "Passed", ...READINESS_CHECK_NAMES];
  const mark = (passed: boolean): string => noColor ? (passed ? "yes" : "no") : (passed ? "✓" : "✗");
  const rows = report.repositories.map((repository) => [
    repository.id,
    repository.status,
    `${repository.passed}/${repository.total}`,
    ...repository.checks.map((check) => mark(check.passed)),
  ].join(" | "));
  const totals = [
    `ready ${report.totals.ready}`,
    `partly ready ${report.totals.partly_ready}`,
    `not ready ${report.totals.not_ready}`,
    `check failed ${report.totals.check_failed}`,
    `not checked ${report.totals.not_checked}`,
  ].join(", ");
  return `${[headers.join(" | "), ...rows, `Totals: ${totals}`].join("\n")}\n`;
}

export async function runReadiness(args: string[], dependencies: ReadinessDependencies): Promise<number> {
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const json = args.includes("--json");
  const fail = (code: string, message: string, details: Record<string, unknown> = {}): number => {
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
  const unknown = args.find((argument) => !READINESS_OPTIONS.includes(argument as typeof READINESS_OPTIONS[number]));
  if (unknown) return fail("usage", `unknown option: ${unknown}`);
  if (args.filter((argument) => argument === "--json").length > 1) return fail("usage", "--json can only be used once");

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

  try {
    const entries = listCharts(dependencies.runner, charts);
    const reads = await readRepositories(entries, dependencies.readers);
    const checkedAt = (dependencies.now ?? (() => new Date()))().toISOString();
    const repositories = entries.map((entry, index) => {
      const read = reads[index];
      if (!read) throw new Error(`No repository read result for ${String(entry.id)}`);
      const evaluation = checkReadiness(read);
      return {
        id: entry.id as string,
        ...evaluation,
        checked_at: checkedAt,
      };
    });
    const totals = emptyTotals();
    for (const repository of repositories) totals[totalKey(repository.status)] += 1;
    const report: ReadinessReport = {
      checked_at: checkedAt,
      totals,
      repositories,
    };
    const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
    writeReadiness(directory, report);
    stdout(args.includes("--json")
      ? `${JSON.stringify(report)}\n`
      : table(report, dependencies.environment.NO_COLOR !== undefined));
    return 0;
  } catch (error) {
    if (error instanceof ChartCommandError) return fail(error.failure.code, error.message, error.failure.details);
    return fail("external", error instanceof Error ? error.message : String(error));
  }
}
