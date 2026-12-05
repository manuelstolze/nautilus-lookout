// Adapted from the Bridge's readiness-fixture.ts. A readiness report shaped
// like the change owner's example: 27 repositories in the `code` profile,
// 2 fully ready, 7 ready, 11 not ready, and 7 not checked. Every checked
// repository passes README.

import { statusOf } from "../../src/readiness/checks.ts";
import { CHECK_MATRIX, CHECK_NAMES } from "../../src/readiness/profiles.ts";
import type { ReadinessCheck, ReadinessReport, ReadinessStatus } from "../../src/readiness/readiness-file.ts";

// The guidance tokens of every checked repository in the fixtures.
export const GUIDANCE_TOKENS = 1200;

// Each checked repository's six base marks: README, CONTRIBUTING, guidance,
// links, ADRs, and skills; 1 passes, 0 fails. The other checks pass.
const CHECKED: Array<[string, string]> = [
  ["herdr-config", "111000"],
  ["nautilus-bridge", "111111"],
  ["nautilus-charts", "111111"],
  ["nautilus-library", "111110"],
  ["nautilus-logbook", "111101"],
  ["backstage-templates", "110000"],
  ["bambu-filament-import", "100000"],
  ["dotfiles", "101000"],
  ["gitops-cluster", "110001"],
  ["home-assistant-config", "100000"],
  ["homelab-ansible", "111000"],
  ["infra-terraform", "111010"],
  ["k8s-manifests", "101100"],
  ["mobile-app", "110001"],
  ["notes-site", "100000"],
  ["photo-archive", "101000"],
  ["recipe-api", "111100"],
  ["terraform-modules", "110010"],
  ["web-portfolio", "100000"],
  ["zigbee-bridge", "111001"],
];

export const NOT_CHECKED_IDS = [
  "archive-legacy",
  "ci-templates",
  "design-assets",
  "old-blog",
  "sandbox-ui",
  "scratchpad",
  "wiki-export",
];

export const NOT_CHECKED_REASON = "Charts gives no local path or default branch";

// The eleven marks in report order from the six base marks.
function allMarks(marks: string): string {
  return `${marks.slice(0, 3)}111${marks.slice(3, 6)}11`;
}

// The `code` checks with the given marks, in report order.
function codeChecks(marks: string): ReadinessCheck[] {
  const full = allMarks(marks);
  return CHECK_NAMES.map((name, index) => ({
    name,
    kind: CHECK_MATRIX[name].code ?? "recommended",
    passed: full[index] === "1",
  }));
}

export function exampleReport(checkedAt = new Date().toISOString()): ReadinessReport {
  const repositories = [
    ...CHECKED.map(([id, marks]) => {
      const checks = codeChecks(marks);
      return {
        id,
        status: statusOf(checks) as ReadinessStatus,
        profile: "code" as const,
        passed: checks.filter((check) => check.passed).length,
        total: checks.length,
        checks,
        guidance_tokens: GUIDANCE_TOKENS,
        checked_at: checkedAt,
      };
    }),
    ...NOT_CHECKED_IDS.map((id) => ({
      id,
      status: "not checked" as const,
      profile: "code" as const,
      passed: 0,
      total: CHECK_NAMES.length,
      checks: codeChecks("000000").map((check) => ({ ...check, passed: false })),
      guidance_tokens: null,
      reason: NOT_CHECKED_REASON,
      checked_at: checkedAt,
    })),
  ];
  const count = (value: ReadinessStatus) => repositories.filter((repository) => repository.status === value).length;
  return {
    checked_at: checkedAt,
    totals: {
      fully_ready: count("fully ready"),
      ready: count("ready"),
      not_ready: count("not ready"),
      check_failed: count("check failed"),
      not_checked: count("not checked"),
    },
    repositories,
  };
}

// A report with every status: two of each, and IDs that contain "look" in
// several cases.
export function statusReport(checkedAt = new Date().toISOString()): ReadinessReport {
  const rows: Array<[string, ReadinessStatus, string]> = [
    ["nautilus-lookout", "ready", "111000"],
    ["alpha", "fully ready", "111111"],
    ["Lookbook", "ready", "111100"],
    ["beta", "fully ready", "111111"],
    ["outlook-sync", "not ready", "000000"],
    ["gamma", "not ready", "000100"],
    ["LOOKING-glass", "check failed", "000000"],
    ["delta", "check failed", "000000"],
    ["epsilon", "not checked", "000000"],
    ["zeta", "not checked", "000000"],
  ];
  const repositories = rows.map(([id, status, marks]) => {
    const read = status !== "check failed" && status !== "not checked";
    const checks = codeChecks(marks).map((check) => (read ? check : { ...check, passed: false }));
    return {
      id,
      status,
      profile: "code" as const,
      passed: checks.filter((check) => check.passed).length,
      total: checks.length,
      checks,
      guidance_tokens: read ? GUIDANCE_TOKENS : null,
      ...(read ? {} : { reason: "offline" }),
      checked_at: checkedAt,
    };
  });
  return {
    checked_at: checkedAt,
    totals: { fully_ready: 2, ready: 2, not_ready: 2, check_failed: 2, not_checked: 2 },
    repositories,
  };
}
