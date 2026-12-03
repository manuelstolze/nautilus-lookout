// The readiness profiles: which profile a repository gets from its Charts
// tags, and for each profile which checks apply, whether each is required or
// recommended, and the startup guidance budget and ceiling. Tune the numbers
// here; the checks read them from this one table.

import type { CheckKind } from "./readiness-file.ts";

export const PROFILES = ["code", "infra", "config"] as const;
export type Profile = (typeof PROFILES)[number];

/** The readiness checks, in the order reports list them. */
export const CHECK_NAMES = [
  "readme",
  "contributing",
  "guidance",
  "glossary",
  "verify-command",
  "guidance-ceiling",
  "links",
  "adr",
  "skills",
  "guidance-index",
  "guidance-budget",
] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

/** A check's kind in a profile, or `null` when the check does not apply there. */
export type Applicability = CheckKind | null;

const R = "required";
const r = "recommended";
const NONE = null;

/** The kind of every check per profile; `null` means the check does not apply. */
export const CHECK_MATRIX: Readonly<Record<CheckName, Readonly<Record<Profile, Applicability>>>> = {
  readme: { code: R, infra: R, config: R },
  contributing: { code: R, infra: R, config: r },
  guidance: { code: R, infra: R, config: R },
  glossary: { code: R, infra: r, config: NONE },
  "verify-command": { code: R, infra: r, config: NONE },
  "guidance-ceiling": { code: R, infra: R, config: R },
  links: { code: r, infra: r, config: r },
  adr: { code: r, infra: r, config: NONE },
  skills: { code: r, infra: r, config: r },
  "guidance-index": { code: r, infra: r, config: r },
  "guidance-budget": { code: r, infra: r, config: r },
};

/** The startup guidance budget and ceiling of a profile, in estimated tokens. */
export type GuidanceLimits = { budget: number; ceiling: number };

export const GUIDANCE_LIMITS: Readonly<Record<Profile, GuidanceLimits>> = {
  code: { budget: 3_000, ceiling: 6_000 },
  infra: { budget: 3_000, ceiling: 6_000 },
  config: { budget: 1_500, ceiling: 3_000 },
};

/** The profile each tag leads to; any other tag leads to `code`. */
const TAG_PROFILES: Readonly<Record<string, Profile>> = {
  infrastructure: "infra",
  config: "config",
};

/** The profiles from strictest to most lenient; the strictest that a repository's tags lead to wins. */
const STRICTNESS: readonly Profile[] = ["code", "infra", "config"];

/** The profile of a repository with these Charts tags: `code` for no tag, else the strictest one its tags lead to. */
export function profileFor(tags: unknown): Profile {
  const names = Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : [];
  if (names.length === 0) return "code";
  const profiles = new Set(names.map((tag) => TAG_PROFILES[tag] ?? "code"));
  return STRICTNESS.find((profile) => profiles.has(profile)) ?? "code";
}

/** A check's kind in `profile`, or null when it does not apply. */
export function checkKind(name: CheckName, profile: Profile): Applicability {
  return CHECK_MATRIX[name][profile];
}

/** The checks that apply in `profile`, in report order. */
export function applicableChecks(profile: Profile): CheckName[] {
  return CHECK_NAMES.filter((name) => checkKind(name, profile) !== null);
}

export function isProfile(value: unknown): value is Profile {
  return typeof value === "string" && (PROFILES as readonly string[]).includes(value);
}
