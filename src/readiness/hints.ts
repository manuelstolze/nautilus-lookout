// The fix hint of each readiness check: what to add when it fails, one line
// each. `lookout suggest` and `lookout view` both read this one table.

import { READINESS_CHECK_NAMES } from "./readiness-file.ts";

export type CheckName = (typeof READINESS_CHECK_NAMES)[number];

export const FIX_HINTS: Readonly<Record<CheckName, string>> = {
  "README.md": "Add a non-empty README.md at the repository root.",
  "CONTRIBUTING.md": "Add a non-empty CONTRIBUTING.md at the repository root.",
  "AGENTS.md or CLAUDE.md": "Add a non-empty AGENTS.md or CLAUDE.md at the repository root.",
  "GLOSSARY.md or GLOSSARY-MAP.md": "Add a non-empty GLOSSARY.md or GLOSSARY-MAP.md at the repository root.",
  "docs/adr/ contains a file": "Add at least one file to docs/adr/.",
  "CONSTITUTION.md": "Add a non-empty CONSTITUTION.md at the repository root.",
};

export function isCheckName(name: string): name is CheckName {
  return Object.hasOwn(FIX_HINTS, name);
}

/** A check's fix hint, or none for a check without one. */
export function fixHint(name: string): string | undefined {
  return isCheckName(name) ? FIX_HINTS[name] : undefined;
}
