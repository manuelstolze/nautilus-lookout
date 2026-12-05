// The startup guidance count: an estimate of how many tokens an agent loads
// when it starts in a repository. It counts the root AGENTS.md and CLAUDE.md
// with their `@path` imports, the largest chain of nested AGENTS.md files, and
// the name and description of every agent skill (docs/readiness.md).

import { imports, resolveTarget, skillFrontmatter } from "./markdown.ts";
import { READ_BYTE_LIMIT, SYMLINK_MODE, type RepoView } from "./repo-view.ts";

/** The startup guidance in estimated tokens, split by where it comes from. */
export type GuidanceSize = { root: number; imports: number; nested: number; skills: number; total: number };

/** An agent skill: a SKILL.md directly in a subfolder of `.agents/skills/` or `.claude/skills/`. */
export type AgentSkill = { path: string; name: string; description: string };

/** The root guidance files that agents load at startup. */
export const ROOT_GUIDANCE = ["AGENTS.md", "CLAUDE.md"] as const;

/** Folders whose nested AGENTS.md files are not counted: dependencies, vendored code, and build output. */
const SKIPPED_FOLDERS = ["node_modules", "vendor", "dist", "build", ".git"];

/** The estimated tokens of a text of `characters` characters: characters ÷ 4, rounded up. */
export function tokens(characters: number): number {
  return Math.ceil(characters / 4);
}

/** A file's text, or for a file over the read cap only its size, so it counts but is not parsed. */
async function load(view: RepoView, path: string): Promise<{ characters: number; text?: string }> {
  const text = await view.read(path);
  if (text !== undefined) return { characters: text.length, text };
  const size = await view.size(path);
  return { characters: size !== undefined && size > READ_BYTE_LIMIT ? size : 0 };
}

const SKILL_FOLDER = /^\.(agents|claude)\/skills\/[^/]+$/;
const SKILL_FILE = /^\.(agents|claude)\/skills\/[^/]+\/SKILL\.md$/;

/**
 * The SKILL.md files directly in a subfolder of `.agents/skills/` or `.claude/skills/`, a linked
 * folder included, each counted once after following links, with their frontmatter fields.
 */
export async function skillFiles(view: RepoView): Promise<AgentSkill[]> {
  const candidates = view.list().flatMap((path) => {
    if (SKILL_FILE.test(path)) return [path];
    if (SKILL_FOLDER.test(path) && view.mode(path) === SYMLINK_MODE) return [`${path}/SKILL.md`];
    return [];
  });
  const seen = new Set<string>();
  const skills: AgentSkill[] = [];
  for (const candidate of candidates.sort()) {
    const resolved = await view.resolve(candidate);
    if (resolved === undefined || seen.has(resolved)) continue;
    seen.add(resolved);
    const { name, description } = skillFrontmatter((await view.read(resolved)) ?? "");
    skills.push({ path: candidate, name, description });
  }
  return skills;
}

/** The agent skills: skill files whose frontmatter has a non-empty `name` and `description`. */
export async function agentSkills(view: RepoView): Promise<AgentSkill[]> {
  return (await skillFiles(view)).filter((skill) => skill.name !== "" && skill.description !== "");
}

/** The root files and every file they import, recursively, each counted once after following links. */
async function rootAndImports(view: RepoView): Promise<{ root: number; imports: number }> {
  const counted = new Set<string>();
  let root = 0;
  let imported = 0;
  const queue: Array<{ path: string; isRoot: boolean }> = ROOT_GUIDANCE.map((path) => ({ path, isRoot: true }));
  while (queue.length > 0) {
    const next = queue.shift();
    if (next === undefined) break;
    const resolved = await view.resolve(next.path);
    if (resolved === undefined || counted.has(resolved)) continue;
    counted.add(resolved);
    const { characters, text } = await load(view, resolved);
    if (next.isRoot) root += tokens(characters);
    else imported += tokens(characters);
    if (text === undefined) continue;
    for (const target of imports(text)) {
      queue.push({ path: resolveTarget(next.path, target), isRoot: false });
    }
  }
  return { root, imports: imported };
}

/** The largest sum of nested AGENTS.md files along one folder chain from the root to a leaf. */
async function nestedChain(view: RepoView): Promise<number> {
  const nested = view
    .list()
    .filter((path) => {
      const segments = path.split("/");
      return (
        segments.length > 1 &&
        segments.at(-1) === "AGENTS.md" &&
        !segments.slice(0, -1).some((segment) => SKIPPED_FOLDERS.includes(segment))
      );
    })
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const chains = new Map<string, number>();
  let largest = 0;
  for (const path of nested) {
    const folder = path.slice(0, -"/AGENTS.md".length);
    const own = tokens((await load(view, path)).characters);
    const parents = [...chains.keys()].filter((parent) => folder.startsWith(`${parent}/`));
    const parent = parents.sort((a, b) => b.length - a.length)[0];
    const chain = own + (parent === undefined ? 0 : (chains.get(parent) ?? 0));
    chains.set(folder, chain);
    largest = Math.max(largest, chain);
  }
  return largest;
}

/** The startup guidance of a repository's default branch, in estimated tokens. */
export async function guidanceSize(view: RepoView): Promise<GuidanceSize> {
  const { root, imports: imported } = await rootAndImports(view);
  const nested = await nestedChain(view);
  const skills = (await agentSkills(view)).reduce(
    (sum, skill) => sum + tokens(skill.name.length + skill.description.length),
    0,
  );
  return { root, imports: imported, nested, skills, total: root + imported + nested + skills };
}
