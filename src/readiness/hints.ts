// The fix hint of each readiness check: what to add or change when it fails,
// one line each. `lookout suggest` and `lookout view` both read this one table.

import { CHECK_NAMES, type CheckName } from "./profiles.ts";

export type { CheckName } from "./profiles.ts";

export const FIX_HINTS: Readonly<Record<CheckName, string>> = {
  readme: "Add a non-empty README.md at the repository root.",
  contributing: "Add a non-empty CONTRIBUTING.md at the repository root.",
  guidance: "Add a non-empty AGENTS.md, and make CLAUDE.md a symbolic link to it or import it with @AGENTS.md.",
  glossary: "Add a non-empty GLOSSARY.md or GLOSSARY-MAP.md at the repository root.",
  "verify-command": "Name the command that verifies work, such as `npm test`, in backticks in AGENTS.md.",
  "guidance-ceiling":
    "Shrink the startup guidance below the ceiling: move detail out of AGENTS.md and its imports into linked docs.",
  links: "Fix or remove the relative links in README.md, CONTRIBUTING.md, and AGENTS.md that point to missing files.",
  adr: "Add at least one file to docs/adr/.",
  skills: "Add an agent skill: a SKILL.md with name and description frontmatter in .agents/skills/<name>/.",
  "guidance-index": "Link CONTRIBUTING.md and the glossary from AGENTS.md, each with a hint on when to read it.",
  "guidance-budget":
    "Shrink the startup guidance to the budget: keep AGENTS.md an index and link detail instead of importing it.",
};

/** The path or folder each check looks at. */
export const CHECK_PATHS: Readonly<Record<CheckName, string>> = {
  readme: "README.md",
  contributing: "CONTRIBUTING.md",
  guidance: "AGENTS.md and CLAUDE.md",
  glossary: "GLOSSARY.md or GLOSSARY-MAP.md",
  "verify-command": "AGENTS.md",
  "guidance-ceiling": "AGENTS.md, CLAUDE.md, their imports, nested AGENTS.md, and skills",
  links: "README.md, CONTRIBUTING.md, and AGENTS.md",
  adr: "docs/adr/",
  skills: ".agents/skills/ or .claude/skills/",
  "guidance-index": "AGENTS.md",
  "guidance-budget": "AGENTS.md, CLAUDE.md, their imports, nested AGENTS.md, and skills",
};

export function isCheckName(name: string): name is CheckName {
  return (CHECK_NAMES as readonly string[]).includes(name);
}

/** A check's fix hint, or none for a check without one. */
export function fixHint(name: string): string | undefined {
  return isCheckName(name) ? FIX_HINTS[name] : undefined;
}
