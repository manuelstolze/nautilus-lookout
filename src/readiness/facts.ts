// The repository facts that `lookout suggest` prints beside the failed checks:
// the guidance files, the build script names, the languages, the profile and
// startup guidance tokens, and the Charts context. The tree facts come from a RepoView and never run a repository's
// files; the Charts facts come from the `charts show` entry.

import type { GuidanceSize } from "./guidance-size.ts";
import type { GuidanceLimits, Profile } from "./profiles.ts";
import type { RepoView } from "./repo-view.ts";
import type { JsonRecord } from "./types.ts";

/** The guidance files `guidance` looks for at the repository root. */
export const GUIDANCE_FILES = [
  "README.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "CLAUDE.md",
  "GLOSSARY.md",
  "GLOSSARY-MAP.md",
] as const;

export type GuidanceFacts = {
  /** The guidance files that exist at the root and are not empty, in GUIDANCE_FILES order. */
  files: string[];
  /** How many files `docs/adr/` holds. */
  adr_files: number;
  /** The Markdown files directly under `docs/`. */
  docs: string[];
};

/** Script names per source; a missing source is left out. */
export type ScriptFacts = { "package.json"?: string[]; Makefile?: string[]; justfile?: string[] };

export type LanguageFacts = {
  /** The top five languages by file count. */
  top: Array<{ language: string; files: number }>;
  /** True when the tree list was cut at its cap, so the counts are incomplete. */
  partial: boolean;
};

export type ChartsFacts = { description: unknown; system: unknown; tags: unknown; "depends-on": unknown };

/** The startup guidance in estimated tokens, split by source, with the profile's budget and ceiling. */
export type TokenFacts = GuidanceSize & GuidanceLimits;

export type TreeFacts = { guidance: GuidanceFacts; scripts: ScriptFacts; languages: LanguageFacts };
export type RepositoryFacts = TreeFacts & { profile: Profile; tokens: TokenFacts; charts: ChartsFacts };

export async function guidanceFacts(view: RepoView): Promise<GuidanceFacts> {
  const files: string[] = [];
  for (const name of GUIDANCE_FILES) if (await view.nonEmpty(name)) files.push(name);
  const paths = view.list();
  return {
    files,
    adr_files: paths.filter((path) => path.startsWith("docs/adr/")).length,
    docs: paths.filter((path) => /^docs\/[^/]+\.md$/i.test(path)).sort(),
  };
}

function unique(names: Iterable<string>): string[] {
  return [...new Set(names)];
}

/** The keys of `package.json`'s `scripts`, or undefined when the file or its scripts are unusable. */
export function packageScripts(text: string): string[] | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const scripts = (value as JsonRecord).scripts;
    if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts)) return undefined;
    return Object.keys(scripts);
  } catch {
    return undefined;
  }
}

/** A Makefile's explicit target names, without special targets such as `.PHONY`, pattern rules, or variables. */
export function makefileTargets(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.includes("=")) continue;
    const match = /^([A-Za-z0-9_.-]+)\s*:/.exec(line);
    if (match?.[1] && !match[1].startsWith(".")) names.push(match[1]);
  }
  return unique(names);
}

/** A justfile's recipe names, without settings, aliases, or variables. */
export function justfileRecipes(text: string): string[] {
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.includes(":=")) continue;
    const match = /^@?([A-Za-z0-9_-]+)[^:]*:/.exec(line);
    if (match?.[1]) names.push(match[1]);
  }
  return unique(names);
}

export async function scriptFacts(view: RepoView): Promise<ScriptFacts> {
  const facts: ScriptFacts = {};
  const packageJson = await view.read("package.json");
  const scripts = packageJson === undefined ? undefined : packageScripts(packageJson);
  if (scripts) facts["package.json"] = scripts;
  const makefile = await view.read("Makefile");
  if (makefile !== undefined) facts.Makefile = makefileTargets(makefile);
  const justfile = await view.read("justfile");
  if (justfile !== undefined) facts.justfile = justfileRecipes(justfile);
  return facts;
}

/** The language of each counted file extension. */
export const LANGUAGES: Readonly<Record<string, string>> = {
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  js: "JavaScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  py: "Python",
  go: "Go",
  rs: "Rust",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  cs: "C#",
  c: "C",
  h: "C",
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  hpp: "C++",
  rb: "Ruby",
  php: "PHP",
  swift: "Swift",
  scala: "Scala",
  lua: "Lua",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  ps1: "PowerShell",
  md: "Markdown",
  mdx: "Markdown",
};

/** Folders whose files are not counted: dependencies, vendored code, build output, and Git's own. */
export const SKIPPED_FOLDERS = ["node_modules", "vendor", "dist", "build", ".git"] as const;

export function languageFacts(view: RepoView): LanguageFacts {
  const counts = new Map<string, number>();
  for (const path of view.list()) {
    const segments = path.split("/");
    if (segments.slice(0, -1).some((segment) => (SKIPPED_FOLDERS as readonly string[]).includes(segment))) continue;
    const name = segments.at(-1) ?? "";
    const dot = name.lastIndexOf(".");
    if (dot <= 0) continue;
    const language = LANGUAGES[name.slice(dot + 1).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const top = [...counts]
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .slice(0, 5)
    .map(([language, files]) => ({ language, files }));
  return { top, partial: view.partial };
}

export async function treeFacts(view: RepoView): Promise<TreeFacts> {
  return { guidance: await guidanceFacts(view), scripts: await scriptFacts(view), languages: languageFacts(view) };
}

/** The Charts context from a `charts show <id> --json` entry; a missing field is null. */
export function chartsFacts(entry: JsonRecord): ChartsFacts {
  const field = (name: string): unknown => entry[name] ?? null;
  return {
    description: field("description"),
    system: field("system"),
    tags: field("tags"),
    "depends-on": field("depends-on"),
  };
}
