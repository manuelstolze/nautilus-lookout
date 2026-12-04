import { record } from "./json.ts";
import type { JsonRecord } from "./types.ts";

/** The contract's error categories; the category sets the exit code (docs/conventions.md). */
export const CATEGORY_EXIT_CODES = {
  usage: 1,
  "not-found": 2,
  refused: 3,
  external: 4,
} as const;

export type ErrorCategory = keyof typeof CATEGORY_EXIT_CODES;

/** Every error code the Lookout reports, with its category. */
export const ERROR_CODES = {
  usage: { category: "usage", meaning: "the command, an argument, or an option is invalid" },
  external: { category: "external", meaning: "Charts is not available, or Charts, Git, or the state folder failed" },
  "module-version-unsupported": { category: "external", meaning: "the Charts version is outside the supported range" },
  "unsupported-runtime": { category: "external", meaning: "the Node.js runtime is not supported" },
  "unknown-repository": { category: "not-found", meaning: "Charts lists no repository with the ID given to check or suggest" },
  "no-report": { category: "not-found", meaning: "no readiness report is saved yet; run lookout check first" },
  "no-terminal": { category: "refused", meaning: "lookout view needs an interactive terminal on stdin and stdout" },
} as const satisfies Record<string, { category: ErrorCategory; meaning: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;
export type LookoutError = {
  code: ErrorCode;
  message: string;
  details: JsonRecord;
};

/** The exit code of an error code, set by its category. */
export function errorExitCode(code: ErrorCode): number {
  return CATEGORY_EXIT_CODES[ERROR_CODES[code].category];
}

/** A Lookout error; a code outside ERROR_CODES, such as one passed on from Charts, becomes `external`. */
export function lookoutError(code: string, message: string, details: unknown = {}): LookoutError {
  return {
    code: code in ERROR_CODES ? code as ErrorCode : "external",
    message,
    details: record(details) ?? {},
  };
}

export function errorOutput(error: Pick<LookoutError, "code" | "message" | "details">): {
  error: { code: string; message: string; details: JsonRecord };
} {
  return { error: { code: error.code, message: error.message, details: error.details } };
}
