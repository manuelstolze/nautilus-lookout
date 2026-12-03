// Small Markdown readers for the readiness checks: relative links, `@path`
// imports, commands in code, and skill frontmatter. They parse text only and
// never touch the repository.

import { posix } from "node:path";

/** One line of Markdown outside code, with the link targets it holds and its text without them. */
export type LinkLine = { targets: string[]; rest: string };

const FENCE = /^\s*(```|~~~)/;
const INLINE_LINK = /!?\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s+["'(][^)]*["')])?\s*\)/g;
const REFERENCE_DEFINITION = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The lines of `text` outside fenced code blocks, with inline code spans blanked. */
function proseLines(text: string): string[] {
  const lines: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) lines.push(line.replace(/`[^`]*`/g, (span) => " ".repeat(span.length)));
  }
  return lines;
}

/** Whether a link target points into the repository: no scheme, and not only an anchor. */
export function isRelativeTarget(target: string): boolean {
  return target !== "" && !target.startsWith("#") && !SCHEME.test(target) && !target.startsWith("//");
}

/** A relative link target without its anchor or query. */
function targetPath(target: string): string {
  return decodeURIComponentSafe(target.replace(/[#?].*$/, ""));
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Every Markdown line outside code with its relative link targets, anchors and queries cut off. */
export function linkLines(text: string): LinkLine[] {
  return proseLines(text).map((line) => {
    const targets: string[] = [];
    const definition = REFERENCE_DEFINITION.exec(line);
    if (definition?.[1]) {
      if (isRelativeTarget(definition[1])) targets.push(targetPath(definition[1]));
      return { targets, rest: "" };
    }
    const rest = line.replace(INLINE_LINK, (_match, label: string, target: string) => {
      if (isRelativeTarget(target)) targets.push(targetPath(target));
      return label.trim() === "" ? " " : ` ${label} `;
    });
    return { targets, rest };
  });
}

/** The relative link targets of a Markdown text, in order, without anchors or queries. */
export function relativeLinks(text: string): string[] {
  return linkLines(text).flatMap((line) => line.targets);
}

/** A link target resolved against the folder of the file that holds it; a leading `/` means the repository root. */
export function resolveTarget(from: string, target: string): string {
  const joined = target.startsWith("/") ? target.slice(1) : posix.join(posix.dirname(from), target);
  return posix.normalize(joined).replace(/\/$/, "");
}

const IMPORT = /(?:^|\s)@((?:\.{1,2}\/|[A-Za-z0-9_])[^\s`'"()[\]<>]*\.[A-Za-z0-9]+)/g;

/** The `@path` imports of a guidance file, outside code, as Claude Code reads them; home paths are left out. */
export function imports(text: string): string[] {
  const paths: string[] = [];
  for (const line of proseLines(text)) {
    for (const match of line.matchAll(IMPORT)) {
      const path = match[1]?.replace(/[.,;:!?]+$/, "");
      if (path) paths.push(path);
    }
  }
  return paths;
}

/** The commands of a Markdown text: each inline code span, and each line of a fenced code block, without a `$ ` prompt. */
export function commands(text: string): string[] {
  const found: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      const command = line.trim().replace(/^\$\s+/, "");
      if (command && !command.startsWith("#")) found.push(command);
      continue;
    }
    for (const match of line.matchAll(/(`+)([^`]+?)\1/g)) {
      const command = match[2]?.trim().replace(/^\$\s+/, "");
      if (command) found.push(command);
    }
  }
  return found;
}

/** The `name` and `description` of a skill's YAML frontmatter; a missing field is an empty string. */
export function skillFrontmatter(text: string): { name: string; description: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { name: "", description: "" };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  const body = lines.slice(1, end < 0 ? lines.length : end);
  return { name: field(body, "name"), description: field(body, "description") };
}

/** One top-level frontmatter field: a plain or quoted scalar, or a `|` or `>` block. */
function field(lines: readonly string[], key: string): string {
  const index = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (index < 0) return "";
  const value = lines[index]?.slice(key.length + 1).trim() ?? "";
  if (/^[|>][+-]?$/.test(value) || value === "") {
    const block: string[] = [];
    for (const line of lines.slice(index + 1)) {
      if (line.trim() !== "" && !/^\s/.test(line)) break;
      block.push(line.trim());
    }
    return block.join(value.startsWith("|") ? "\n" : " ").trim();
  }
  const quoted = /^(["'])(.*)\1$/.exec(value);
  return (quoted ? quoted[2] ?? "" : value).trim();
}
