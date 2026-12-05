// `lookout suggest <id> [--json]`: reads one repository's default branch
// fresh through the `check <id>` path, updates its row in the saved report,
// and prints every failed check with its fix hint and the repository facts
// that help draft the fix. It writes nothing to the repository.

import { ChartCommandError, showChart } from "./charts.ts";
import { noopLog } from "../log/writer.ts";
import { errorExitCode, errorOutput, lookoutError, reportedCode } from "./errors.ts";
import type { ForwardedError, LookoutError } from "./errors.ts";
import { chartsFacts, treeFacts, type RepositoryFacts } from "./facts.ts";
import type { Evaluation } from "./checks.ts";
import { CHECK_PATHS, fixHint, isCheckName } from "./hints.ts";
import { GUIDANCE_LIMITS } from "./profiles.ts";
import { readReadiness, writeReadiness, type CheckKind, type ReadinessRepository } from "./readiness-file.ts";
import {
  checkRepository,
  elapsedMs,
  READINESS_OPTIONS,
  replaceRow,
  supportedCharts,
  type Fail,
  type ReadinessDependencies,
} from "./readiness.ts";
import { stateDirectory as defaultStateDirectory } from "./state.ts";

/** The note `suggest` adds when no report is saved, so nothing was updated. */
export const NO_SAVED_REPORT_NOTE = "No saved report; run `lookout check` to save one.";

/** The text `suggest` prints when every check passes. */
export const NOTHING_TO_SUGGEST = "Nothing to suggest.";

/** One failed check, as `suggest` lists it. */
export type MissingCheck = { check: string; kind: CheckKind; path: string; hint: string; details: string[] };

/** What `suggest --json` prints. An unread repository has a reason instead of `missing` and `facts`. */
export type SuggestOutput = {
  id: string;
  status: ReadinessRepository["status"];
  profile: ReadinessRepository["profile"];
  passed: number;
  total: number;
  guidance_tokens: number | null;
  checked_at: string;
  reason?: string;
  missing?: MissingCheck[];
  facts?: RepositoryFacts;
  report_updated: boolean;
};

/** Every failed check of a read row, required ones first, each with its path, fix hint, and what the check found. */
export function missingChecks(row: ReadinessRepository, evaluation?: Evaluation): MissingCheck[] {
  const failed = row.checks.filter((check) => !check.passed);
  return [...failed.filter((check) => check.kind === "required"), ...failed.filter((check) => check.kind === "recommended")]
    .map(({ name, kind }) => ({
      check: name,
      kind,
      path: isCheckName(name) ? CHECK_PATHS[name] : name,
      hint: fixHint(name) ?? "",
      details: evaluation?.checks.find((check) => check.name === name)?.details ?? [],
    }));
}

function read(row: ReadinessRepository): boolean {
  return row.status !== "check failed" && row.status !== "not checked";
}

/** The suggestion for a checked row, its evaluation, and its facts. */
export function suggestion(
  row: ReadinessRepository,
  facts: RepositoryFacts | undefined,
  reportUpdated: boolean,
  evaluation?: Evaluation,
): SuggestOutput {
  const head = {
    id: row.id,
    status: row.status,
    profile: row.profile,
    passed: row.passed,
    total: row.total,
    guidance_tokens: row.guidance_tokens,
    checked_at: row.checked_at,
  };
  if (!read(row) || facts === undefined) {
    return { ...head, reason: row.reason ?? "Could not read repository", report_updated: reportUpdated };
  }
  return { ...head, missing: missingChecks(row, evaluation), facts, report_updated: reportUpdated };
}

function list(values: readonly string[]): string {
  return values.length === 0 ? "none" : values.join(", ");
}

function value(field: unknown): string {
  if (field === null || field === undefined || field === "") return "none";
  if (Array.isArray(field)) return list(field.map(String));
  return typeof field === "string" ? field : JSON.stringify(field);
}

/** The compact text form: a status block, a missing block, and a facts block. */
export function suggestionText(output: SuggestOutput): string {
  const lines = [
    `Repository: ${output.id}`,
    `Status: ${output.status}, ${output.passed}/${output.total} passed`,
    `Profile: ${output.profile}`,
  ];
  if (output.reason !== undefined) lines.push(`Reason: ${output.reason}`);
  if (output.missing !== undefined) {
    lines.push("");
    if (output.missing.length === 0) lines.push(NOTHING_TO_SUGGEST);
    else {
      lines.push("Missing:");
      for (const missing of output.missing) {
        lines.push(`- ${missing.check} (${missing.kind}, path ${missing.path})`, `  ${missing.hint}`);
        for (const detail of missing.details) lines.push(`  · ${detail}`);
      }
    }
  }
  if (output.facts !== undefined) {
    const { guidance, scripts, languages, tokens, charts } = output.facts;
    const sources = Object.entries(scripts).map(([source, names]) => `${source}: ${list(names)}`);
    const counts = languages.top.map(({ language, files }) => `${language} ${files}`);
    lines.push(
      "",
      "Facts:",
      `Guidance: ${list(guidance.files)}; ADR files: ${guidance.adr_files}; docs: ${list(guidance.docs)}`,
      `Guidance tokens: ${tokens.total} of ${tokens.budget} budget, ${tokens.ceiling} ceiling;`
        + ` root ${tokens.root}, imports ${tokens.imports}, nested ${tokens.nested}, skills ${tokens.skills}`,
      `Scripts: ${sources.length === 0 ? "none" : sources.join("; ")}`,
      `Languages: ${list(counts)}${languages.partial ? " (partial)" : ""}`,
      `Charts: system ${value(charts.system)}; tags ${value(charts.tags)}; depends on ${value(charts["depends-on"])}`,
      `Description: ${value(charts.description)}`,
    );
  }
  if (!output.report_updated) lines.push("", NO_SAVED_REPORT_NOTE);
  return `${lines.join("\n")}\n`;
}

function usage(): string {
  return [
    "Usage: lookout suggest <id> [--json]",
    "",
    "Reads the repository's default branch, updates its row in the saved report,",
    "and prints every failed readiness check with its fix hint and the repository facts.",
    "Use --json to print the suggestion as JSON.",
  ].join("\n");
}

/** `lookout suggest <id> [--json]`. */
export async function runSuggest(args: string[], dependencies: ReadinessDependencies): Promise<number> {
  const started = performance.now();
  const log = dependencies.log ?? noopLog;
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const json = args.includes("--json");
  // Reports an error; the log keeps a forwarded code as the module gave it.
  const report = (error: LookoutError, logCode: string): number => {
    const { message } = error;
    if (logCode !== "usage") {
      const id = args.find((argument) => !argument.startsWith("-"));
      log.write("lookout.suggest.failed", message, {
        "error.code": logCode,
        duration_ms: elapsedMs(started),
        ...(id === undefined ? {} : { "repository.id": id }),
      });
    }
    if (json) stdout(`${JSON.stringify(errorOutput(error))}\n`);
    else stderr(`${message}\n`);
    return errorExitCode(error.code);
  };
  const fail: Fail = (code, message, details = {}) => report(lookoutError(code, message, details), code);
  const forward = (failure: ForwardedError, message: string): number =>
    report(lookoutError(reportedCode(failure.code), message, failure.details), failure.code);
  if (args.includes("--help") || args.includes("-h")) {
    stdout(`${usage()}\n`);
    return 0;
  }
  const unknown = args.find((argument) =>
    argument.startsWith("-") && !READINESS_OPTIONS.includes(argument as typeof READINESS_OPTIONS[number]));
  if (unknown) return fail("usage", `unknown option: ${unknown}`);
  if (args.filter((argument) => argument === "--json").length > 1) return fail("usage", "--json can only be used once");
  const ids = args.filter((argument) => !argument.startsWith("-"));
  const id = ids[0];
  if (id === undefined || ids.length > 1) return fail("usage", "usage: lookout suggest <id> [--json]");

  const charts = await supportedCharts(dependencies, fail);
  if (typeof charts === "number") return charts;
  try {
    const lookup = showChart(dependencies.runner, charts, id);
    if (!lookup.listed || (lookup.entry.type !== undefined && lookup.entry.type !== "repository")) {
      return fail("unknown-repository", `Charts does not list a repository with the ID ${id}`, { id });
    }
    const { row, evaluation, inspected } = await checkRepository({ ...lookup.entry, id }, dependencies, treeFacts);
    const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
    const saved = readReadiness(directory);
    if (saved !== undefined) writeReadiness(directory, replaceRow(saved, row));
    const facts = inspected === undefined || evaluation === undefined ? undefined : {
      ...inspected,
      profile: row.profile,
      tokens: { ...evaluation.guidance, ...GUIDANCE_LIMITS[row.profile] },
      charts: chartsFacts(lookup.entry),
    };
    const output = suggestion(row, facts, saved !== undefined, evaluation);
    log.write("lookout.suggest.completed", `Suggested fixes for ${id}`, {
      "repository.id": id,
      report_updated: saved !== undefined,
      duration_ms: elapsedMs(started),
    });
    if (json) {
      stdout(`${JSON.stringify(output)}\n`);
      if (saved === undefined) stderr(`${NO_SAVED_REPORT_NOTE}\n`);
    } else {
      stdout(suggestionText(output));
    }
    return 0;
  } catch (error) {
    if (error instanceof ChartCommandError) return forward(error.failure, error.message);
    return fail("external", error instanceof Error ? error.message : String(error));
  }
}
