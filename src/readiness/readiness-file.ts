import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isMissingFile } from "../adapters/files.ts";
import { CHECK_NAMES, isProfile, type CheckName, type Profile } from "./profiles.ts";

export type CheckKind = "required" | "recommended";
export type ReadinessStatus = "not ready" | "ready" | "fully ready" | "check failed" | "not checked";
export type ReadinessCheck = { name: CheckName; kind: CheckKind; passed: boolean };

export const READINESS_FILE_NAME = "readiness.json";

/** The statuses, in the order the report's totals and the view list them. */
export const READINESS_STATUSES: readonly ReadinessStatus[] = [
  "fully ready",
  "ready",
  "not ready",
  "check failed",
  "not checked",
];

export type ReadinessTotals = {
  fully_ready: number;
  ready: number;
  not_ready: number;
  check_failed: number;
  not_checked: number;
};
export type ReadinessRepository = {
  id: string;
  status: ReadinessStatus;
  /** The profile from the repository's Charts tags, which decides the checks and their kinds. */
  profile: Profile;
  passed: number;
  /** The number of checks that apply in the profile. */
  total: number;
  /** The checks that apply in the profile, in report order. */
  checks: ReadinessCheck[];
  /** The estimated startup guidance tokens; null when the repository was not read. */
  guidance_tokens: number | null;
  reason?: string;
  /** When this row was checked; a full check gives every row the report's time. */
  checked_at: string;
};
export type ReadinessReport = {
  checked_at: string;
  totals: ReadinessTotals;
  repositories: ReadinessRepository[];
};

export const TOTAL_KEYS: readonly (keyof ReadinessTotals)[] = [
  "fully_ready",
  "ready",
  "not_ready",
  "check_failed",
  "not_checked",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseCheck(value: unknown): ReadinessCheck | undefined {
  if (!isRecord(value) || typeof value.passed !== "boolean") return undefined;
  if (!(CHECK_NAMES as readonly unknown[]).includes(value.name)) return undefined;
  if (value.kind !== "required" && value.kind !== "recommended") return undefined;
  return { name: value.name as CheckName, kind: value.kind as CheckKind, passed: value.passed };
}

function time(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** One saved row of the current form; anything else, such as a 1.x row, is undefined. */
function parseRepository(value: unknown): ReadinessRepository | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || !READINESS_STATUSES.includes(value.status as ReadinessStatus))
    return undefined;
  if (!isProfile(value.profile) || !count(value.passed) || !count(value.total) || !Array.isArray(value.checks))
    return undefined;
  const checks = value.checks.map(parseCheck);
  if (checks.some((check) => check === undefined) || checks.length !== value.total) return undefined;
  if (value.guidance_tokens !== null && !count(value.guidance_tokens)) return undefined;
  if (value.reason !== undefined && typeof value.reason !== "string") return undefined;
  if (!time(value.checked_at)) return undefined;
  return {
    id: value.id,
    status: value.status as ReadinessStatus,
    profile: value.profile,
    passed: value.passed,
    total: value.total,
    checks: checks as ReadinessCheck[],
    guidance_tokens: value.guidance_tokens,
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
    checked_at: value.checked_at,
  };
}

export function readinessPath(directory: string): string {
  return join(directory, READINESS_FILE_NAME);
}

/** A saved report of the current form; a report of an earlier form, such as 1.x, counts as no report. */
export function parseReadiness(text: string): ReadinessReport | undefined {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !time(value.checked_at)) return undefined;
    if (!isRecord(value.totals) || !Array.isArray(value.repositories)) return undefined;
    if (Object.keys(value.totals).length !== TOTAL_KEYS.length) return undefined;
    const totals = {} as ReadinessTotals;
    for (const key of TOTAL_KEYS) {
      if (!count(value.totals[key])) return undefined;
      totals[key] = value.totals[key];
    }
    const repositories = value.repositories.map(parseRepository);
    if (repositories.some((repository) => repository === undefined)) return undefined;
    return { checked_at: value.checked_at, totals, repositories: repositories as ReadinessRepository[] };
  } catch {
    return undefined;
  }
}

export function readReadiness(directory: string): ReadinessReport | undefined {
  let text: string;
  try {
    text = readFileSync(readinessPath(directory), "utf8");
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
  return parseReadiness(text);
}

export function writeReadiness(directory: string, report: ReadinessReport): void {
  mkdirSync(directory, { recursive: true });
  const path = readinessPath(directory);
  const temporaryPath = join(directory, `.readiness-${process.pid}-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(report)}\n`, { flag: "wx" });
    renameSync(temporaryPath, path);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}
