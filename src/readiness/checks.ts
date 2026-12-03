// The readiness checks: eleven pure checks over a repository view, the kind
// each one has in the repository's profile, and the status rules
// (docs/readiness.md). The checks read the repository and write nothing.

import { agentSkills, guidanceSize, type GuidanceSize } from "./guidance-size.ts";
import { justfileRecipes, makefileTargets, packageScripts } from "./facts.ts";
import { commands, imports, linkLines, relativeLinks, resolveTarget } from "./markdown.ts";
import { CHECK_NAMES, checkKind, GUIDANCE_LIMITS, type CheckName, type Profile } from "./profiles.ts";
import type { RepoView } from "./repo-view.ts";

/** The status of a repository that was read. */
export type ReadStatus = "not ready" | "ready" | "fully ready";

/** One applied check: its result in the report, and what `suggest` shows about it. */
export type CheckResult = {
  name: CheckName;
  kind: "required" | "recommended";
  passed: boolean;
  /** What the check found that helps fix it, such as broken links or the commands found. */
  details: string[];
};

/** The result of the checks on a read repository. */
export type Evaluation = {
  status: ReadStatus;
  passed: number;
  total: number;
  checks: CheckResult[];
  guidance: GuidanceSize;
};

/** What one check sees: the view, the profile, and the startup guidance count. */
type CheckContext = { view: RepoView; profile: Profile; size: GuidanceSize };
type CheckOutcome = { passed: boolean; details?: string[] };
type Check = (context: CheckContext) => Promise<CheckOutcome>;

const pass = (passed: boolean, details: string[] = []): CheckOutcome => ({ passed, details });
/** An outcome whose details explain only a failure. */
const unless = (passed: boolean, details: string[]): CheckOutcome => ({ passed, details: passed ? [] : details });

/** The files whose relative links `links` follows. */
export const LINKED_FILES = ["README.md", "CONTRIBUTING.md", "AGENTS.md"] as const;

/** The glossary files that `glossary` accepts. */
export const GLOSSARY_FILES = ["GLOSSARY.md", "GLOSSARY-MAP.md"] as const;

/** Whether `CLAUDE.md` is a symbolic link to `AGENTS.md` or imports it with `@AGENTS.md`. */
async function claudeLoadsAgents(view: RepoView): Promise<boolean> {
  const agents = await view.resolve("AGENTS.md");
  if (agents !== undefined && await view.resolve("CLAUDE.md") === agents && view.mode("CLAUDE.md") === "120000") return true;
  const claude = await view.read("CLAUDE.md");
  return claude !== undefined && imports(claude).some((path) => resolveTarget("CLAUDE.md", path) === "AGENTS.md");
}

async function guidanceCheck({ view }: CheckContext): Promise<CheckOutcome> {
  const details: string[] = [];
  const agents = await view.nonEmpty("AGENTS.md");
  if (!agents) details.push("AGENTS.md is missing or empty");
  const linked = await claudeLoadsAgents(view);
  if (!linked) {
    details.push(view.exists("CLAUDE.md")
      ? "CLAUDE.md neither is a symbolic link to AGENTS.md nor contains @AGENTS.md"
      : "CLAUDE.md is missing");
  }
  return pass(agents && linked, details);
}

const PACKAGE_RUNNERS = ["npm", "pnpm", "yarn", "bun"];
const PACKAGE_BUILTINS = ["ci", "install", "i", "exec", "x", "dlx"];
const INTERPRETERS = ["bash", "sh", "zsh", "node", "python", "python3", "pwsh", "deno", "bun"];
/** The known wrappers and the file or manifest each one needs. */
const WRAPPERS: Readonly<Record<string, string>> = {
  "./gradlew": "gradlew",
  "./mvnw": "mvnw",
  mvn: "pom.xml",
  go: "go.mod",
  cargo: "Cargo.toml",
};

/** What a repository offers to verify work: package scripts, Makefile targets, justfile recipes, and wrappers. */
type VerifySources = { scripts?: string[]; targets?: string[]; recipes?: string[]; view: RepoView };

async function verifySources(view: RepoView): Promise<VerifySources> {
  const packageJson = await view.read("package.json");
  const makefile = await view.read("Makefile");
  const justfile = (await view.read("justfile")) ?? (await view.read("Justfile"));
  return {
    view,
    ...(packageJson === undefined ? {} : { scripts: packageScripts(packageJson) ?? [] }),
    ...(makefile === undefined ? {} : { targets: makefileTargets(makefile) }),
    ...(justfile === undefined ? {} : { recipes: justfileRecipes(justfile) }),
  };
}

/** Whether a command names a script, target, recipe, script file, or known wrapper that the repository has. */
export function commandMatches(command: string, sources: VerifySources): boolean {
  const words = command.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, "").split(/\s+/).filter(Boolean);
  const [first, second, third] = words;
  if (first === undefined) return false;
  const { scripts, targets, recipes, view } = sources;
  if (PACKAGE_RUNNERS.includes(first)) {
    if (scripts === undefined) return false;
    if (second === "run" || second === "run-script") return third !== undefined && scripts.includes(third);
    if (second === undefined) return false;
    return scripts.includes(second) || PACKAGE_BUILTINS.includes(second);
  }
  if (first === "npx") return second === "nx" && scripts !== undefined;
  if (first === "make") return targets !== undefined && (second === undefined || targets.includes(second));
  if (first === "just") return recipes !== undefined && (second === undefined || recipes.includes(second));
  const wrapper = WRAPPERS[first];
  if (wrapper !== undefined) return view.exists(wrapper);
  const file = (path: string | undefined): boolean => path !== undefined && view.exists(path.replace(/^\.\//, ""));
  if (INTERPRETERS.includes(first)) return file(second);
  return (first.includes("/") || first.includes(".")) && file(first);
}

/** The verify commands the repository offers, for the suggestion. */
function offeredCommands({ scripts, targets, recipes, view }: VerifySources): string[] {
  return [
    ...(scripts ?? []).map((name) => `npm run ${name}`),
    ...(targets ?? []).map((name) => `make ${name}`),
    ...(recipes ?? []).map((name) => `just ${name}`),
    ...Object.entries(WRAPPERS).filter(([, needed]) => view.exists(needed)).map(([wrapper]) => wrapper),
    ...(view.exists("package.json") ? ["npx nx"] : []),
  ];
}

async function verifyCommandCheck({ view }: CheckContext): Promise<CheckOutcome> {
  const sources = await verifySources(view);
  const named = commands((await view.read("AGENTS.md")) ?? "");
  const matched = named.filter((command) => commandMatches(command, sources));
  if (matched.length > 0) return pass(true, matched.map((command) => `AGENTS.md names ${command}`));
  const offered = offeredCommands(sources);
  return pass(false, [offered.length === 0 ? "found no commands in the repository" : `found: ${offered.join(", ")}`]);
}

/** Whether a resolved link target is a file or a folder in the tree. */
async function targetExists(view: RepoView, path: string): Promise<boolean> {
  if (path === "" || path === ".") return true;
  return await view.resolve(path) !== undefined || view.exists(`${path}/`);
}

async function linksCheck({ view }: CheckContext): Promise<CheckOutcome> {
  const broken: string[] = [];
  for (const file of LINKED_FILES) {
    const text = await view.read(file);
    if (text === undefined) continue;
    for (const target of relativeLinks(text)) {
      if (!await targetExists(view, resolveTarget(file, target))) broken.push(`${file} links ${target}, which does not exist`);
    }
  }
  return pass(broken.length === 0, broken);
}

/** Whether `AGENTS.md` links one of `targets` on a line that says more than the link. */
function indexes(text: string, targets: readonly string[]): boolean {
  return linkLines(text).some((line) =>
    line.targets.some((target) => targets.includes(resolveTarget("AGENTS.md", target))) && /\p{L}{2,}/u.test(line.rest));
}

async function guidanceIndexCheck({ view, profile }: CheckContext): Promise<CheckOutcome> {
  const text = (await view.read("AGENTS.md")) ?? "";
  const missing: string[] = [];
  if (!indexes(text, ["CONTRIBUTING.md"])) missing.push("AGENTS.md lacks a link to CONTRIBUTING.md with a hint on when to read it");
  if (checkKind("glossary", profile) !== null && !indexes(text, GLOSSARY_FILES)) {
    missing.push("AGENTS.md lacks a link to GLOSSARY.md or GLOSSARY-MAP.md with a hint on when to read it");
  }
  return pass(missing.length === 0, missing);
}

function sizeCheck(limit: "budget" | "ceiling"): Check {
  return async ({ size, profile }) => {
    const allowed = GUIDANCE_LIMITS[profile][limit];
    return pass(size.total <= allowed, [`${size.total} of ${allowed} tokens`]);
  };
}

const nonEmptyFile = (path: string): Check => async ({ view }) =>
  unless(await view.nonEmpty(path), [`${path} is missing or empty`]);

/** Each check, as a pure function over the repository view. */
const CHECKS: Readonly<Record<CheckName, Check>> = {
  readme: nonEmptyFile("README.md"),
  contributing: nonEmptyFile("CONTRIBUTING.md"),
  guidance: guidanceCheck,
  glossary: async ({ view }) => unless(
    await view.nonEmpty("GLOSSARY.md") || await view.nonEmpty("GLOSSARY-MAP.md"),
    ["GLOSSARY.md and GLOSSARY-MAP.md are missing or empty"],
  ),
  "verify-command": verifyCommandCheck,
  "guidance-ceiling": sizeCheck("ceiling"),
  links: linksCheck,
  adr: async ({ view }) => unless(view.exists("docs/adr/"), ["docs/adr/ holds no file"]),
  skills: async ({ view }) => unless((await agentSkills(view)).length > 0, ["found no SKILL.md with name and description"]),
  "guidance-index": guidanceIndexCheck,
  "guidance-budget": sizeCheck("budget"),
};

/** The status of applied checks: `not ready` on a failed required check, else `ready` on a failed recommended one, else `fully ready`. */
export function statusOf(checks: ReadonlyArray<{ kind: "required" | "recommended"; passed: boolean }>): ReadStatus {
  if (checks.some((check) => check.kind === "required" && !check.passed)) return "not ready";
  return checks.some((check) => !check.passed) ? "ready" : "fully ready";
}

/** Runs the checks that apply in `profile` over a repository's default branch. */
export async function evaluate(view: RepoView, profile: Profile): Promise<Evaluation> {
  const size = await guidanceSize(view);
  const context: CheckContext = { view, profile, size };
  const checks: CheckResult[] = [];
  for (const name of CHECK_NAMES) {
    const kind = checkKind(name, profile);
    if (kind === null) continue;
    const outcome = await CHECKS[name](context);
    checks.push({ name, kind, passed: outcome.passed, details: outcome.details ?? [] });
  }
  return {
    status: statusOf(checks),
    passed: checks.filter((check) => check.passed).length,
    total: checks.length,
    checks,
    guidance: size,
  };
}

// The 1.x evaluation below stays until the report takes the new form (NLK-0007 T07).
import { READINESS_CHECK_NAMES } from "./readiness-file.ts";
import type { CheckKind, ReadinessCheck, ReadinessStatus } from "./readiness-file.ts";
export type { CheckKind, ReadinessCheck, ReadinessStatus } from "./readiness-file.ts";
export type RepositoryContents = {
  files: ReadonlyMap<string, string>;
  adrFiles: readonly string[];
};
export type RepositoryReadResult =
  | { kind: "read"; contents: RepositoryContents }
  | { kind: "check failed" | "not checked"; reason: string };
export type ReadinessEvaluation = {
  status: ReadinessStatus;
  passed: number;
  total: 6;
  checks: ReadinessCheck[];
  reason?: string;
};

type CheckInput = { name: string; kind: CheckKind; passed: (contents: RepositoryContents) => boolean };

const checkInputs: readonly CheckInput[] = [
  { name: READINESS_CHECK_NAMES[0], kind: "required", passed: ({ files }) => nonEmpty(files, "README.md") },
  { name: READINESS_CHECK_NAMES[1], kind: "required", passed: ({ files }) => nonEmpty(files, "CONTRIBUTING.md") },
  {
    name: READINESS_CHECK_NAMES[2],
    kind: "required",
    passed: ({ files }) => nonEmpty(files, "AGENTS.md") || nonEmpty(files, "CLAUDE.md"),
  },
  {
    name: READINESS_CHECK_NAMES[3],
    kind: "recommended",
    passed: ({ files }) => nonEmpty(files, "GLOSSARY.md") || nonEmpty(files, "GLOSSARY-MAP.md"),
  },
  { name: READINESS_CHECK_NAMES[4], kind: "recommended", passed: ({ adrFiles }) => adrFiles.length > 0 },
  { name: READINESS_CHECK_NAMES[5], kind: "recommended", passed: ({ files }) => nonEmpty(files, "CONSTITUTION.md") },
];

const ROOT_FILES = ["README.md", "CONTRIBUTING.md", "AGENTS.md", "CLAUDE.md", "GLOSSARY.md", "GLOSSARY-MAP.md", "CONSTITUTION.md"];

/** The root files and ADR files the checks look at, read through the view. */
export async function contentsOf(view: RepoView): Promise<RepositoryContents> {
  const files = new Map<string, string>();
  for (const path of ROOT_FILES) {
    const text = await view.read(path);
    if (text !== undefined) files.set(path, text);
  }
  return { files, adrFiles: view.list().filter((path) => path.startsWith("docs/adr/")) };
}

function nonEmpty(files: ReadonlyMap<string, string>, name: string): boolean {
  return (files.get(name) ?? "").trim().length > 0;
}

export function checkReadiness(result: RepositoryReadResult): ReadinessEvaluation {
  if (result.kind !== "read") {
    return {
      status: result.kind,
      passed: 0,
      total: checkInputs.length as 6,
      checks: checkInputs.map(({ name, kind }) => ({ name, kind, passed: false })),
      reason: result.reason,
    };
  }

  const checks = checkInputs.map(({ name, kind, passed }) => ({ name, kind, passed: passed(result.contents) }));
  const required = checks.filter((check) => check.kind === "required");
  const requiredPassed = required.filter((check) => check.passed).length;
  const status: ReadinessStatus = requiredPassed === required.length
    ? "ready"
    : requiredPassed > 0 ? "partly ready" : "not ready";

  return {
    status,
    passed: checks.filter((check) => check.passed).length,
    total: checkInputs.length as 6,
    checks,
  };
}
