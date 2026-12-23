import { locateBridge, moduleTransport } from "./modules.ts";
import type { CommandResult, Environment, ModuleLocation } from "./types.ts";

export const MODULE_VERSION_RANGES = {
  charts: "^0.1",
  // `bridge specify <repo> --readiness` came with Bridge v0.1.0 after the version restart. Every 0.x
  // is accepted: a release that changed the command would show its error when the fix key runs it.
  bridge: ">=0.1.0 <1.0.0",
} as const;

export type ModuleName = keyof typeof MODULE_VERSION_RANGES;
export type ModuleVersionCheck = { supported: boolean; version?: string; reason?: string };
type Version = { major: number; minor: number; patch: number };

export function parseVersion(value: unknown): Version | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function parseCaretRange(range: string): Version | undefined {
  const match = /^\^(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?$/.exec(range);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? "0") };
}

function compare(left: Version, right: Version): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

function supportsCaretRange(version: Version, minimum: Version): boolean {
  if (compare(version, minimum) < 0) return false;

  const upperBound =
    minimum.major > 0
      ? { major: minimum.major + 1, minor: 0, patch: 0 }
      : minimum.minor > 0
        ? { major: 0, minor: minimum.minor + 1, patch: 0 }
        : { major: 0, minor: 0, patch: minimum.patch + 1 };
  return compare(version, upperBound) < 0;
}

export function supportsVersion(versionValue: unknown, range: string): boolean {
  const version = parseVersion(versionValue);
  if (!version) return false;

  const parts = range.split("||").map((part) => parseRangePart(part.trim()));
  if (parts.some((part) => part === undefined)) return false;
  return parts.some((part) => part?.(version));
}

// One side of a `||`: a caret range, or `>=` and `<` comparators joined by spaces.
function parseRangePart(part: string): ((version: Version) => boolean) | undefined {
  const minimum = parseCaretRange(part);
  if (minimum) return (version) => supportsCaretRange(version, minimum);

  const comparators = part.split(/ +/).map(parseComparator);
  if (comparators.some((comparator) => comparator === undefined)) return undefined;
  return (version) => comparators.every((comparator) => comparator?.(version));
}

function parseComparator(comparator: string): ((version: Version) => boolean) | undefined {
  const match = /^(>=|<)(.+)$/.exec(comparator);
  const bound = parseVersion(match?.[2]);
  if (!match || !bound) return undefined;
  return match[1] === ">=" ? (version) => compare(version, bound) >= 0 : (version) => compare(version, bound) < 0;
}

export async function checkModuleVersion(
  location: ModuleLocation,
  module: ModuleName,
  run: (command: string, args: string[]) => CommandResult | Promise<CommandResult>,
): Promise<ModuleVersionCheck> {
  const range = MODULE_VERSION_RANGES[module];
  if (!location.available) {
    return { supported: false, reason: location.unavailableReason ?? "command was not found" };
  }

  let result: CommandResult;
  try {
    result = await moduleTransport(run)(location, ["--version"]);
  } catch {
    // Any failure to start the module means its version cannot be read.
    return { supported: false, reason: `version could not be read; supported range is ${range}` };
  }
  const version = result.code === 0 ? moduleVersion(result.stdout, module) : undefined;
  if (version !== undefined && supportsVersion(version, range)) return { supported: true, version };
  return {
    supported: false,
    ...(version === undefined ? {} : { version }),
    reason: version
      ? `version ${version} is outside supported range ${range}`
      : `version could not be read; supported range is ${range}`,
  };
}

// A supported `bridge` has a location, an unsupported one a reason, and a missing one neither.
export type BridgeLookup = { location?: ModuleLocation; reason?: string };

/**
 * Looks up the `bridge` command for the view's fix key and checks the version
 * that `bridge --version --json` gives. The Lookout works without the Bridge,
 * so a missing or unsupported one is no error.
 */
export async function supportedBridge(
  environment: Environment,
  homeDirectory: string,
  run: (command: string, args: string[]) => CommandResult | Promise<CommandResult>,
): Promise<BridgeLookup> {
  const location = locateBridge(environment, homeDirectory);
  if (!location.available) return {};
  const check = await checkModuleVersion(location, "bridge", run);
  if (check.supported) return { location };
  return check.reason === undefined ? {} : { reason: check.reason };
}

export function moduleVersion(output: string, module: ModuleName): string | undefined {
  try {
    const value: unknown = JSON.parse(output);
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    return record.module === module && typeof record.version === "string" && parseVersion(record.version)
      ? record.version
      : undefined;
  } catch {
    return undefined;
  }
}
