// `lookout suggest <id> [--json]`: reads one repository's default branch
// fresh through the `check <id>` path, updates its row in the saved report,
// and prints every failed check with its fix hint and the repository facts
// that help draft the fix. It writes nothing to the repository.

import { ChartCommandError, showChart } from "./charts.ts";
import { ERROR_EXIT_CODE, errorOutput, lookoutError } from "./errors.ts";
import { chartsFacts, treeFacts, type RepositoryFacts } from "./facts.ts";
import { fixHint, isCheckName, type CheckName } from "./hints.ts";
import { readReadiness, writeReadiness, type CheckKind, type ReadinessRepository } from "./readiness-file.ts";
import {
  checkRepository,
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

/** The path or folder each check looks for. */
export const CHECK_PATHS: Readonly<Record<CheckName, string>> = {
  "README.md": "README.md",
  "CONTRIBUTING.md": "CONTRIBUTING.md",
  "AGENTS.md or CLAUDE.md": "AGENTS.md or CLAUDE.md",
  "GLOSSARY.md or GLOSSARY-MAP.md": "GLOSSARY.md or GLOSSARY-MAP.md",
  "docs/adr/ contains a file": "docs/adr/",
  "CONSTITUTION.md": "CONSTITUTION.md",
};

/** One failed check, as `suggest` lists it. */
export type MissingCheck = { check: string; kind: CheckKind; path: string; hint: string };

/** What `suggest --json` prints. An unread repository has a reason instead of `missing` and `facts`. */
export type SuggestOutput = {
  id: string;
  status: ReadinessRepository["status"];
  passed: number;
  total: number;
  checked_at: string;
  reason?: string;
  missing?: MissingCheck[];
  facts?: RepositoryFacts;
  report_updated: boolean;
};

/** Every failed check of a read row, required ones first, each with its path and fix hint. */
export function missingChecks(row: ReadinessRepository): MissingCheck[] {
  const failed = row.checks.filter((check) => !check.passed);
  return [...failed.filter((check) => check.kind === "required"), ...failed.filter((check) => check.kind === "recommended")]
    .map(({ name, kind }) => ({
      check: name,
      kind,
      path: isCheckName(name) ? CHECK_PATHS[name] : name,
      hint: fixHint(name) ?? "",
    }));
}

function read(row: ReadinessRepository): boolean {
  return row.status !== "check failed" && row.status !== "not checked";
}

/** The suggestion for a checked row and its facts, in the R8 shape. */
export function suggestion(row: ReadinessRepository, facts: RepositoryFacts | undefined, reportUpdated: boolean): SuggestOutput {
  const head = { id: row.id, status: row.status, passed: row.passed, total: row.total, checked_at: row.checked_at };
  if (!read(row) || facts === undefined) {
    return { ...head, reason: row.reason ?? "Could not read repository", report_updated: reportUpdated };
  }
  return { ...head, missing: missingChecks(row), facts, report_updated: reportUpdated };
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
  ];
  if (output.reason !== undefined) lines.push(`Reason: ${output.reason}`);
  if (output.missing !== undefined) {
    lines.push("");
    if (output.missing.length === 0) lines.push(NOTHING_TO_SUGGEST);
    else {
      lines.push("Missing:");
      for (const missing of output.missing) {
        lines.push(`- ${missing.check} (${missing.kind}, path ${missing.path})`, `  ${missing.hint}`);
      }
    }
  }
  if (output.facts !== undefined) {
    const { guidance, scripts, languages, charts } = output.facts;
    const sources = Object.entries(scripts).map(([source, names]) => `${source}: ${list(names)}`);
    const counts = languages.top.map(({ language, files }) => `${language} ${files}`);
    lines.push(
      "",
      "Facts:",
      `Guidance: ${list(guidance.files)}; ADR files: ${guidance.adr_files}; docs: ${list(guidance.docs)}`,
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
  const stdout = dependencies.stdout ?? ((text: string) => void process.stdout.write(text));
  const stderr = dependencies.stderr ?? ((text: string) => void process.stderr.write(text));
  const json = args.includes("--json");
  const fail: Fail = (code, message, details = {}) => {
    const error = lookoutError(code, message, details);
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
  const id = ids[0];
  if (id === undefined || ids.length > 1) return fail("usage", "usage: lookout suggest <id> [--json]");

  const charts = await supportedCharts(dependencies, fail);
  if (typeof charts === "number") return charts;
  try {
    const lookup = showChart(dependencies.runner, charts, id);
    if (!lookup.listed || (lookup.entry.type !== undefined && lookup.entry.type !== "repository")) {
      return fail("unknown-repository", `Charts does not list a repository with the ID ${id}`, { id });
    }
    const { row, inspected } = await checkRepository({ ...lookup.entry, id }, dependencies, treeFacts);
    const directory = dependencies.stateDirectory ?? defaultStateDirectory(dependencies.environment, dependencies.homeDirectory);
    const saved = readReadiness(directory);
    if (saved !== undefined) writeReadiness(directory, replaceRow(saved, row));
    const facts = inspected === undefined ? undefined : { ...inspected, charts: chartsFacts(lookup.entry) };
    const output = suggestion(row, facts, saved !== undefined);
    if (json) {
      stdout(`${JSON.stringify(output)}\n`);
      if (saved === undefined) stderr(`${NO_SAVED_REPORT_NOTE}\n`);
    } else {
      stdout(suggestionText(output));
    }
    return 0;
  } catch (error) {
    if (error instanceof ChartCommandError) return fail(error.failure.code, error.message, error.failure.details);
    return fail("external", error instanceof Error ? error.message : String(error));
  }
}
